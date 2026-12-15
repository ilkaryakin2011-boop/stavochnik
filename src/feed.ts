import {invoke} from '@tauri-apps/api/core';
import {useEffect} from 'react';
import {localDay,now,uid,type Match,type Profile} from './domain';
import {answer,archiveGames,csMapResults,bookEvents,candidate,draftFor,dustIndex,lineFor,orientation,parseVeto,type LiveGame,type ProGame,type HeroTable} from './public-data';
import {prepare,scout} from './scouting';
import {requestPrediction,native,update,useStore} from './storage';

type Patch=Partial<Pick<Match,'veto'|'mapResults'|'dustUrl'|'drafts'|'odds'>>;
const cache=new Map<string,{date:number,value:string}>();
async function get(key:string,ttl=60000){
 const prior=cache.get(key);
 if(prior&&Date.now()-prior.date<ttl)return prior.value;
 const value=await invoke<string>('public_feed',{key});
 if(cache.size>80)cache.clear();
 cache.set(key,{date:Date.now(),value});return value;
}
const minute=60000;
export async function collect(p:Profile,at:number,read=get){
 const active=p.matches.filter(m=>m.source.startsWith('PandaScore')&&(!m.resultEntry||m.status==='finished')&&Date.parse(m.starts)>at-72*3600000);
 const patches=new Map<string,Patch>();
 const failures:string[]=[];
 const patch=(m:Match,item:Patch)=>patches.set(m.id,{...patches.get(m.id),...item});
 const attempt=async(name:string,task:()=>Promise<void>)=>{try{await task()}catch{failures.push(name)}};
 const book=async(game:Match['game'])=>attempt('Bovada '+game,async()=>{
  const events=bookEvents(JSON.parse(await read(game==='CS2'?'counter-strike-2':'dota-2',120000)));
  for(const m of active.filter(m=>m.game===game&&['upcoming','live'].includes(m.status))){
    const rows=lineFor(m,events,at);
    if(rows.length||m.odds.some(o=>o.provider==='Bovada'))patch(m,{odds:rows});
  }
 });
 const cs=active.filter(m=>m.game==='CS2'&&(!m.veto||(m.status!=='upcoming'&&(m.mapResults?.length??0)<m.score[0]+m.score[1]))&&Date.parse(m.starts)<at+30*minute&&['upcoming','live','finished'].includes(m.status));
 const dota=active.filter(m=>m.game==='Dota 2');
 await Promise.all([book('CS2'),book('Dota 2'),attempt('Dust2.us',async()=>{
   let budget=4;
   for(const end of [false,true]){
    const targets=cs.filter(m=>(m.status==='finished')===end).sort((a,b)=>Number(!!b.chatPicks)-Number(!!a.chatPicks));
    if(!targets.length)continue;
    const index=dustIndex(await read(end?'results':'matches',end?30*minute:minute));
    if(!index.length)throw Error();
    for(const m of targets){
      const hits=index.filter(r=>orientation(m,r.names)>=0&&Math.abs(r.start-Date.parse(m.starts))<90*minute);
      const path=m.dustUrl?.replace(/^https:\/\/www\.dust2\.us\//,'') ?? (hits.length===1?hits[0].path:undefined);
      if(!path||budget<=0)continue;
      budget--;
      const html=await read(path,end?3600000:minute);
      const veto=parseVeto(html,m);
      if(!veto)continue;
      const mapResults=csMapResults(html,m,veto);
      if(mapResults.length>(m.mapResults?.length??0))patch(m,{mapResults});
      if(!m.veto)patch(m,{veto,dustUrl:'https://www.dust2.us/'+path});
    }
   }
 }),attempt('OpenDota',async()=>{
   const playing=dota.filter(m=>m.status==='live');
   const history=dota.filter(m=>m.status==='finished'&&(m.mapResults?.some(x=>!x.seconds)||(m.drafts?.length??0)<m.score[0]+m.score[1]||(m.mapResults?.length??0)<m.score[0]+m.score[1]));
   if(!playing.length&&!history.length)return;
   const heroes:HeroTable=JSON.parse(await read('constants/heroes',86400000));
   const games:ProGame[]=JSON.parse(await read('proMatches',playing.length?minute:15*minute));
   if(playing.length){
    const live:LiveGame[]=JSON.parse(await read('live',minute));
    for(const m of playing){
      const drafts=live.flatMap(g=>draftFor(m,g,heroes,m.score[0]+m.score[1]+1,at)??[]);
      if(drafts.length!==1)continue;
      const pick=drafts[0];
      if(games.some(g=>String(g.match_id)===pick.steamId)||m.drafts?.some(d=>d.steamId===pick.steamId||d.number===pick.number))continue;
      const prior=games.filter(g=>orientation(m,[g.radiant_name,g.dire_name])>=0&&g.start_time*1000>Date.parse(m.starts)-15*minute);
      if(prior.length!==pick.number-1)continue;
      patch(m,{drafts:[...m.drafts??[],pick]});
    }
   }
   let budget=5;
   for(const m of history.sort((a,b)=>Number(!!b.chatPicks)-Number(!!a.chatPicks))){
    const rows=archiveGames(m,games);
    const mapResults=rows.flatMap((g,i)=>{
      const side=orientation(m,[g.radiant_name,g.dire_name]);
      if(side===-1||typeof g.radiant_win!=='boolean')return [];
      return [{number:i+1,seconds:g.duration&&g.duration>0?g.duration:undefined,radiant:m.teams[side].id,winner:m.teams[g.radiant_win?side:1-side].id,source:'OpenDota' as const}];
    });
    if(mapResults.length>(m.mapResults?.length??0)||mapResults.length===m.mapResults?.length&&mapResults.some((r,i)=>r.seconds&&!m.mapResults?.[i].seconds))patch(m,{mapResults});
    const drafts=[...m.drafts??[]];
    for(const [i,g] of rows.entries()){
     if(!budget||drafts.some(d=>d.number===i+1||d.steamId===String(g.match_id)))continue;
     budget--;
     const v=JSON.parse(await read('matches/'+g.match_id,3600000));
     if(v.match_id!==g.match_id||v.series_id!==g.series_id)continue;
     const pick=draftFor(m,{...v,league_id:v.leagueid,team_name_radiant:g.radiant_name,team_name_dire:g.dire_name,
       players:v.players.map((x:{player_slot:number,hero_id:number})=>({team:x.player_slot>=128?1:0,hero_id:x.hero_id}))},heroes,i+1,at,false);
     if(pick)drafts.push(pick);
    }
    if(drafts.length!==(m.drafts?.length??0))patch(m,{drafts:drafts.sort((a,b)=>a.number-b.number)});
   }
 })]);
 return {patches,failures};
}

export async function analysisContext(m:Match,card?:NonNullable<ReturnType<typeof candidate>>){
 const p=await prepare(m);
 const scouting=scout(p,m);
 const context={...(card??{scope:'series',game:m.game,teams:m.teams.map(t=>t.name)}),format:m.format,tier:m.tier,scouting};
 if(m.game!=='Dota 2')return context;
 const [patches,stats]=await Promise.all(['constants/patch','heroStats'].map(async k=>{
   try{return JSON.parse(await get(k,6*3600000))}catch{return []}
 }));
 const patch=Array.isArray(patches)?patches.filter(x=>Date.parse(x?.date)<=Date.now()).at(-1)?.name:null;
 const heroes=Array.isArray(stats)?stats.filter(h=>card?.draft?.flat().includes(h?.localized_name)).slice(0,10)
  .map(h=>({hero:h.localized_name,proGames:h.pro_pick,wins:h.pro_win,bans:h.pro_ban})):[];
 return {...context,openDota:{latestKnownPatch:patch,heroStats:heroes}};
}
async function paidResponse(model:string,context:unknown):Promise<unknown>{
 await update(root=>{
  if(root.mode!=='real'||!root.settings.apiEnabled||model!==root.settings.model||root.settings.disableAI)throw Error('Платный режим отключён');
  const p=root.profiles.real,tz=root.settings.timezone,date=now();
  const attempts=p.attempts.filter(x=>localDay(x,tz)===localDay(date,tz));
  if(attempts.length>=root.settings.aiLimit)throw Error('Дневной лимит API исчерпан');
  p.attempts=[...attempts,date];
 });
 const r=await requestPrediction(model,context);
 const {input,output}=r;
 if(input!==null&&output!==null)await update(root=>{
  const p=root.profiles.real;
  p.apiUsage=[...(p.apiUsage??[]),{model,date:now(),input,output}].slice(-2000);
 });
 if(r.status!=='completed'||!r.text)throw Error('API не завершил ответ. Проверьте модель и лимит токенов.');
 return JSON.parse(r.text);
}
export async function apiAnswer(model:string,context:unknown){
 return answer.parse(await paidResponse(model,context));
}
export async function rosterComment(model:string,context:unknown){
 const result=await paidResponse(model,context);
 if(!result||typeof result!=='object'||!('reason' in result)||typeof result.reason!=='string'||!result.reason.trim()||result.reason.length>800)
   throw Error('API вернул пустой или слишком длинный комментарий');
 return result.reason.trim();
}
export async function codexAnswer(context:unknown){
 const raw=await invoke<string>('map_analysis',{context});
 try{return answer.parse(JSON.parse(raw.trim().replace(/^`{3}(?:json)?|`{3}$/gi,'')))}
 catch{throw Error('Codex вернул неполный прогноз. Повторите запрос.')}
}
export async function reserveCodex(key:string){
 await update(root=>{
  if(root.mode!=='real'||root.settings.disableAI)throw Error('Анализ отключён');
  const clock=now(),tz=root.settings.timezone;
  const rows=root.profiles.real.mapAttempts?.filter(a=>localDay(a.date,tz)===localDay(clock,tz))??[];
  if(rows.length>=(root.settings.codexLimit??root.settings.aiLimit))throw Error('Дневной лимит Codex исчерпан');
  root.profiles.real.mapAttempts=[...rows,{key,date:clock}];
 });
}
let forecastInProgress=false;
export async function forecast(notify:(s:string)=>void,matchId?:string,paid=false){
 if(forecastInProgress){if(matchId)notify('Codex уже анализирует карту');return;}
 forecastInProgress=true;
 try{
 const {profiles:{real:p},settings:s,enabled,mode}=useStore.getState().data;
 if(mode!=='real'||s.disableAI||(!matchId&&s.autoMaps==='off'))return;
 const clock=now(),today=localDay(clock,s.timezone);
 const attempts=p.mapAttempts?.filter(a=>localDay(a.date,s.timezone)===today)??[];
 if(!paid&&attempts.length>=(s.codexLimit??s.aiLimit)){if(matchId)notify('Дневной лимит Codex исчерпан');return;}
 for(const m of p.matches){
  if(matchId ? m.id!==matchId : !enabled.includes(m.game)||!(s.codexGames??enabled).includes(m.game)||!(s.autoMaps==='all'||p.favorites.includes(m.id)||m.tier.startsWith('Tier-1')))continue;
  const c=candidate(m,Date.now());
  if(!c||(!matchId&&attempts.some(x=>x.key===c.key)))continue;
  if(paid&&(!matchId||!s.apiEnabled||!s.model))return;
  const model=paid?s.model:'Codex';
  try{
   if(matchId)notify(model+' анализирует карту '+c.number);
   const context=await analysisContext(m,c);
   const current=useStore.getState().data.profiles.real.matches.find(x=>x.id===m.id);
   if(!current||candidate(current,Date.now())?.key!==c.key)throw Error('Данные карты устарели');
   if(!paid)await reserveCodex(c.key);
   const prediction=paid?await apiAnswer(model,context):await codexAnswer(context);
   const created=now();
   await update(root=>{
    const current=root.profiles.real,match=current.matches.find(x=>x.id===m.id);
    if(!match||root.settings.disableAI||(!matchId&&root.settings.autoMaps==='off')||candidate(match,Date.now())?.key!==c.key||match.teams[0].id!==m.teams[0].id)throw Error('Данные карты изменились. Прогноз не записан.');
    const report={...prediction,model,first:m.teams[0].id,number:c.number,key:c.key,created};
    match.reports=[...match.reports??[],report];
    const title='Карта '+c.number+' · '+c.teams.join(' — ');
    const text=(prediction.left===50?'Равные шансы':c.teams[prediction.left>50?0:1]+' · '+Math.max(prediction.left,100-prediction.left)+'%')+' · '+prediction.reason;
    if(root.settings.notifications){
      current.notices.unshift({id:uid(),title:title.slice(0,240),text:text.slice(0,590),date:created});
      current.notices=current.notices.slice(0,80);
    }
   });
  if(matchId)notify('Прогноз карты сохранён');
  }catch(error){notify(error instanceof Error?error.message:typeof error==='string'?error:'Не удалось проверить ответ Codex')}
  return;
 }
 if(matchId)notify('Нет подтверждённых данных текущей карты');
 }finally{forecastInProgress=false;}
}
let busy=false,previous='';
export function useFeed(enabled:boolean,notify:(s:string)=>void){
 useEffect(()=>{
  if(!native||!enabled)return;
  let stopped=false;
  async function run(){
    if(busy||stopped)return;
    busy=true;
    try{
     const p=useStore.getState().data.profiles.real;
     const {patches,failures}=await collect(p,Date.now());
     if(stopped)return;
     const warning=failures.join(', ');
     if(warning&&warning!==previous)notify('Нет ответа · '+warning);
     previous=warning;
     if(patches.size)await update(root=>{
       for(const m of root.profiles.real.matches){
        const patch=patches.get(m.id);
        if(!patch)continue;
        const old=p.matches.find(row=>row.id===m.id);
        if(old&&m.status===old.status&&old.starts===m.starts&&m.teams.every((t,i)=>t.id===old.teams[i].id)&&m.score.join()===old.score.join())Object.assign(m,patch);
       }
     });
     if(!stopped)await forecast(notify);
    }catch{if(!stopped)notify('Не удалось обновить данные карт')}
    finally{busy=false}
  }
  const first=setTimeout(run,2500),timer=setInterval(run,75000);
  return ()=>{stopped=true;clearTimeout(first);clearInterval(timer)};
 },[enabled,notify]);
}
