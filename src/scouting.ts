import {invoke} from '@tauri-apps/api/core';
import {useEffect} from 'react';
import {z} from 'zod';
import {now,type Match,type Profile} from './domain';
import {native,update,useStore} from './storage';
import {pandaMatches} from './providers';
import {captureSquads} from './roster-samples';

type Archive=NonNullable<Profile['scouting']>[string];
const key=(m:Match,i:number)=>m.game+'_'+m.teams[i].id;
const hour=3600000;
const recent=(m:Match,p:Profile,i:number)=>{
 const at=Date.now(),age=at-Date.parse(p.scouting?.[key(m,i)]?.fetched??'');
 const near=m.status==='upcoming'&&Date.parse(m.starts)>at&&Date.parse(m.starts)-at<2*hour;
 return age>=0&&age<(near?hour/2:8*hour);
};
const pending=new Map<string,Promise<void>>();
const retry=new Map<string,number>();
const payload=z.object({rows:z.array(z.unknown()).max(30),roster:z.array(z.string().max(100)).max(12),
 members:z.array(z.object({name:z.string().max(100),pandaId:z.string().regex(/^[1-9]\d{0,19}$/).optional()})).max(12).optional()});
export function parseHistory(m:Match,i:number,data:unknown,fetched=now()):Archive{
 const {rows,roster,members}=payload.parse(data);
 const team=m.teams[i].id, game=m.game==='CS2'?'csgo':'dota2';
 const valid=rows.filter((r):r is {id:number,end_at:string}=>{
  const v=r as {videogame?:{slug:string},end_at:string,forfeit?:boolean};
  return typeof v?.videogame?.slug==='string'&&v.videogame.slug.replace(/-/g,'')===game&&!v.forfeit&&Date.parse(v.end_at)<=Date.parse(fetched);
 });
 const ends=new Map(valid.map(r=>['panda-'+r.id,new Date(r.end_at).toISOString()]));
 const games=new Map(valid.map(x=>['panda-'+x.id,z.object({games:z.array(z.object({
  finished:z.literal(true),forfeit:z.literal(false),winner:z.object({id:z.number()}),length:z.number().nullable().optional()
 }).catch(()=>({finished:true as const,forfeit:false as const,winner:{id:0}}))).max(9)}).safeParse(x).data?.games??[]]));
 const records:Archive['rows']=[];
 for(const x of pandaMatches([{game,rows:valid}],'',fetched)){
  const n=x.teams.findIndex(t=>t.id===team),end=ends.get(x.id);
  if(n<0||!end||end<=x.starts||x.status!=='finished'||!x.teams.some(t=>t.id===x.winner)||x.score[0]===x.score[1]||x.teams[Number(x.score[1]>x.score[0])].id!==x.winner)continue;
  const played=(games.get(x.id)??[]).filter(g=>x.teams.some(t=>t.id===String(g.winner.id))).map(g=>({won:String(g.winner.id)===team,seconds:g.length&&g.length>0?g.length:undefined}));
  records.push({id:x.id,games:played,starts:x.starts,end,opponent:x.teams[1-n].id,against:x.teams[1-n].name,won:x.winner===team,tier:x.tier,score:[x.score[n],x.score[1-n]]});
 }
 return {fetched,rows:records,roster,members};
}
async function load(m:Match,i:number){
 const k=key(m,i),id=Number(m.teams[i].id);
 if(!native||!m.id.startsWith('panda-')||!Number.isSafeInteger(id)||id<=0||recent(m,useStore.getState().data.profiles.real,i))return;
 if(pending.has(k))return pending.get(k);
 if((retry.get(k)??0)>Date.now())return;
 const task=(async()=>{
  try{
   const archive=parseHistory(m,i,await invoke('team_history',{id}));
   await update(root=>{
    const p=root.profiles.real;
    if(root.mode!=='real')return;
    const cache=p.scouting??={};
    cache[k]=archive;
    if (!root.settings.disableAI && root.settings.rosterLearning!==false) captureSquads(p,now());
    if(Object.keys(cache).length>300)delete cache[Object.keys(cache).sort((a,b)=>cache[a].fetched.localeCompare(cache[b].fetched))[0]];
   });
  }catch{retry.set(k,Date.now()+hour/2)}
  finally{pending.delete(k)}
 })();
 pending.set(k,task);return task;
}
export async function prepare(m:Match){
 await Promise.all([load(m,0),load(m,1)]);
 return useStore.getState().data.profiles.real;
}
export function useScouting(enabled:boolean){
 useEffect(()=>{
  if(!enabled||!native)return;
  const run=()=>{
   const {profiles:{real:p},mode}=useStore.getState().data;
   if(mode!=='real'||pending.size)return;
   const at=Date.now();
   const rank=(m:Match)=>Number(m.status==='upcoming'&&Date.parse(m.starts)-at<2*hour)*8+Number(m.status==='live')*4+Number(m.tier.startsWith('Tier-1'))*2+Number(p.favorites.includes(m.id));
   const list=p.matches.filter(m=>m.id.startsWith('panda-')&&(m.status==='live'||m.status==='finished'&&m.tier.startsWith('Tier-1')&&Date.parse(m.starts)>at-7*24*hour||m.status==='upcoming'&&Date.parse(m.starts)>at&&Date.parse(m.starts)<at+48*hour))
     .sort((a,b)=>rank(b)-rank(a)||(a.status==='finished'&&b.status==='finished'?b.starts.localeCompare(a.starts):a.starts.localeCompare(b.starts)));
   for(const m of list)for(const i of [0,1])if(!recent(m,p,i)&&(retry.get(key(m,i))??0)<=at){void load(m,i);return}
  };
  const first=setTimeout(run,5000),timer=setInterval(run,30000);
  return ()=>{clearTimeout(first);clearInterval(timer)};
 },[enabled]);
}
const tally=(a:boolean[])=>({wins:a.filter(Boolean).length,total:a.length});
export function scout(p:Profile,m:Match){
 const cutoff=Math.min(Date.now(),Date.parse(m.starts));
 return m.teams.map((t,i)=>{
  const saved=p.scouting?.[key(m,i)];
  const valid=(s:string)=>Date.parse(s)<cutoff&&Date.parse(s)>cutoff-180*24*hour;
  const local=p.matches.filter(x=>x.game===m.game&&x.id!==m.id&&x.source.startsWith('PandaScore')&&x.status==='finished'&&!x.resultEntry&&x.winner&&valid(x.starts)&&Date.parse(x.ended??x.updated)<cutoff&&x.teams.some(y=>y.id===t.id));
  const byId=new Map<string,Archive['rows'][number]>();
  for(const x of local){
   const n=Number(x.teams[1].id===t.id);
   if(x.score[n]===x.score[1-n]||x.teams[Number(x.score[1]>x.score[0])].id!==x.winner)continue;
   byId.set(x.id,{id:x.id,starts:x.starts,end:x.updated,opponent:x.teams[1-n].id,against:x.teams[1-n].name,won:x.winner===t.id,score:[x.score[n],x.score[1-n]],tier:x.tier});
  }
  for(const x of saved?.rows??[])if(x.id!==m.id&&valid(x.starts)){if(Date.parse(x.end)<cutoff)byId.set(x.id,x);else byId.delete(x.id)}
  const rows=[...byId.values()].sort((a,b)=>b.starts.localeCompare(a.starts)).slice(0,30);
  const sample=local.filter(x=>rows.some(y=>y.id===x.id));
  const maps=sample.flatMap(x=>(x.mapResults??[]).map(r=>({r,won:r.winner===t.id,d:x.drafts?.find(d=>d.number===r.number),n:Number(x.teams[1].id===t.id)})));
  const seconds=rows.flatMap(x=>{
   const lengths=x.games?.flatMap(g=>g.seconds?[g.seconds]:[])??[];
   return lengths.length?lengths:sample.find(y=>y.id===x.id)?.mapResults?.flatMap(r=>r.seconds?[r.seconds]:[])??[];
  });
  const veto=sample.flatMap(x=>x.veto?.filter(v=>v.team.toLowerCase()===t.name.toLowerCase())??[]);
  const heroes=maps.flatMap(x=>(x.d?.heroes[x.n]??[]).map(hero=>({hero,won:x.won})));
  const group=(keys:string[],wins:(k:string)=>boolean[])=>[...new Set(keys)].map(name=>({name,...tally(wins(name))})).sort((a,b)=>b.total-a.total).slice(0,12);
  return {team:t.name,roster:saved?.roster??[],fetched:saved?.fetched,mapRecord:tally(rows.flatMap(x=>x.games?.map(g=>g.won)??[])),series:tally(rows.map(x=>x.won)),last5:tally(rows.slice(0,5).map(x=>x.won)),
   h2h:tally(rows.filter(x=>x.opponent===m.teams[1-i].id).map(x=>x.won)),sameTier:tally(rows.filter(x=>!m.tier.includes('не указан')&&x.tier===m.tier).map(x=>x.won)),
   recent:rows.slice(0,6).map(x=>({date:x.starts.slice(0,10),against:x.against.slice(0,64),won:x.won,score:x.score,tier:x.tier})),
   ...(m.game==='CS2'?{picks:veto.filter(v=>v.action==='pick').map(v=>v.map).slice(0,10),bans:veto.filter(v=>v.action==='ban').map(v=>v.map).slice(0,10),maps:group(maps.flatMap(x=>x.r.map?[x.r.map]:[]),k=>maps.filter(x=>x.r.map===k).map(x=>x.won))}:
   {radiant:tally(maps.filter(x=>x.r.radiant===t.id).map(x=>x.won)),dire:tally(maps.filter(x=>x.r.radiant&&x.r.radiant!==t.id).map(x=>x.won)),
   durations:{count:seconds.length,meanMinutes:seconds.length?Math.round(seconds.reduce((a,b)=>a+b,0)/seconds.length/60):null,overMinutes:[40,45,55].map(min=>({min,count:seconds.filter(x=>x>=min*60).length}))},
   heroes:group(heroes.map(x=>x.hero),h=>heroes.filter(x=>x.hero===h).map(x=>x.won))})};
 });
}

