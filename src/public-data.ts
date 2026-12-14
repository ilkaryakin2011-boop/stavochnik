import {z} from 'zod';
import {odds,type Match} from './domain';

const alias:Record<string,string>={christmas4pirates:'4pirates',natusvincere:'navi',natusvincerejunior:'navijunior',lvlup:'levelup'};
const normalize=(value:string)=>{
 const s=value.trim().toLowerCase().replace(/^team\s+|\s+team$/g,'').replace(/[^a-zа-яё0-9]/g,'');
 return alias[s]??s;
};
export function orientation(m:Match,names:string[]){
 if(names.length!==2||names.some(n=>typeof n!=='string'))return -1;
 const [a,b]=names.map(normalize),[x,y]=m.teams.map(t=>normalize(t.name));
 return !x||!y||x===y?-1:a===x&&b===y?0:a===y&&b===x?1:-1;
}
const outcome=z.object({description:z.string(),status:z.literal('O'),price:z.object({decimal:z.coerce.number().gt(1).max(1000)})});
const market=z.object({description:z.literal('Moneyline'),status:z.literal('O'),period:z.object({description:z.string()}),outcomes:z.tuple([outcome,outcome])});
const event=z.object({description:z.string(),link:z.string().regex(/^\/esports\/[a-z0-9./_-]+$/i),startTime:z.number(),lastModified:z.number(),displayGroups:z.array(z.object({markets:z.array(z.unknown())}))});
export function bookEvents(raw:unknown){
 return z.array(z.object({events:z.array(z.unknown())})).parse(raw).flatMap(g=>g.events.flatMap(e=>event.safeParse(e).data??[]));
}
export function lineFor(m:Match,events:ReturnType<typeof bookEvents>,at:number){
 const found=events.filter(e=>Math.abs(e.startTime-Date.parse(m.starts))<90*60000&&orientation(m,e.description.split(/ vs /i))>=0);
 if(found.length!==1)return [];
 const e=found[0];
 if(e.lastModified>at+60000||e.lastModified<at-7*86400000)return [];
 return e.displayGroups.flatMap(g=>g.markets.flatMap(row=>{
   const r=market.safeParse(row).data;
   if(!r)return [];
   const period=r.period.description;
   if(period!=='Game'&&(!/^Map [1-9]$/.test(period)||Number(period.slice(4))>m.format))return [];
   const i=orientation(m,r.outcomes.map(o=>o.description.replace(/ - Map \d+$/i,'')));
   if(i===-1)return [];
   const result=odds.safeParse({provider:'Bovada',market:period==='Game'?'Победитель серии':'Карта '+period.slice(4),
    left:r.outcomes[i].price.decimal,right:r.outcomes[1-i].price.decimal,date:new Date(e.lastModified).toISOString(),
    observed:new Date(at).toISOString(),url:'https://www.bovada.lv/sports'+e.link});
   return result.data??[];
 })).slice(0,20);
}

export function dustIndex(html:string){
 const rows=[];
 for(const a of html.matchAll(/href="\/(matches\/\d+\/[a-z0-9-]+)" class="(?:start-time|match-time-info)"/gi)){
   const block=html.slice(a.index,a.index+6000).split(/class="(?:match-list-top|match text-ellipsis) /)[0];
   const start=Number(block.match(/data-date="(\d+)"/)?.[1]);
   const names=Array.from(block.matchAll(/<(?:span class="text-ellipsis"|div class="match-team-name text-ellipsis")>([^<]+)</g),r=>r[1].trim());
   if(start&&names.length>=2)rows.push({path:a[1],start,names:names.slice(0,2)});
 }
 return rows;
}
export function parseVeto(html:string,m:Match):Match['veto']{
 const steps:NonNullable<Match['veto']>=[];
 for(const block of html.split('class="standard-box map-container map-').slice(1)){
   const action=({banned:'ban',picked:'pick',leftover:'decider'} as const)[block.split('"')[0] as 'picked'|'banned'|'leftover'];
   const map=block.match(/class="map-container-map-name">([a-z0-9 _-]{2,30})</i)?.[1];
   const team=block.match(/hidden="hidden">([^<]{1,100})</)?.[1];
   if(!action||!map||action!=='decider'&&(!team||!m.teams.some(t=>normalize(t.name)===normalize(team))))return;
   steps.push({map,action,team:action==='decider'?'':team!});
 }
 if(steps.length>=m.format && steps.length<=12 && steps.filter(s=>s.action!=='ban').length===m.format
   &&new Set(steps.map(s=>s.map)).size===steps.length&&steps.at(-1)?.action==='decider')return steps;
}
export function csMapResults(html:string,m:Match,veto:NonNullable<Match['veto']>):NonNullable<Match['mapResults']>{
 const maps=veto.filter(step=>step.action!=='ban');
 return html.split('class="standard-box map-container map-').slice(1).flatMap(block=>{
   const map=block.match(/class="map-container-map-name">([^<]+)</)?.[1];
   const number=maps.findIndex(step=>step.map===map)+1;
   const box=block.split('class="map-container-score">')[1];
   if(!number||!box)return [];
   const names=Array.from(box.matchAll(/class="map-container-logo-score-team-logo-container"><img alt="([^"]+)"/g),x=>x[1]).slice(0,2);
   const order=orientation(m,names);
   const scores=['left','right'].map(side=>box.match(new RegExp('class="map-container-score-'+side+'">(\\d+)<'))?.[1]);
   if(order===-1||scores.some(x=>x===undefined))return [];
   const [a,b]=scores.map(Number);
   if(a===b||!box.includes('map-won')||!box.includes('map-lost'))return [];
   return [{number,map,winner:m.teams[a>b?order:1-order].id,score:order===0?[a,b]:[b,a],source:'Dust2.us'}];
 });
}
export type HeroTable=Record<string,{localized_name:string}>;
export type LiveGame={team_name_radiant:string,team_name_dire:string,league_id:number,match_id:number,last_update_time:number,game_time:number,players:{team:number,hero_id:number}[]};
export type ProGame={duration?:number,radiant_name:string,dire_name:string,start_time:number,match_id:number,series_id:number,radiant_win?:boolean};
export function draftFor(m:Match,game:LiveGame,heroes:HeroTable,number:number,at:number,live=true):NonNullable<Match['drafts']>[number]|undefined{
 const side=orientation(m,[game.team_name_radiant,game.team_name_dire]);
 if(side===-1||!game.match_id||!game.league_id||number<1||number>m.format||!Array.isArray(game.players)||game.players.length!==10)return;
 if(live&&(Math.abs(game.last_update_time*1000-at)>180000||game.game_time>600||game.game_time< -180||Math.abs(at-game.game_time*1000-Date.parse(m.starts))>7*3600000))return;
 const picks=([side,1-side].map(n=>game.players.filter(p=>p.team===n).map(p=>heroes[p.hero_id]?.localized_name))) as [string[],string[]];
 if(picks.some(p=>p.length!==5||p.some(x=>!x))||new Set(picks.flat()).size!==10)return;
 return {number,heroes:picks,radiant:m.teams[side].id,steamId:String(game.match_id),seen:new Date(at).toISOString(),live};
}
export function archiveGames(m:Match,rows:ProGame[]){
 const group=rows.filter(g=>orientation(m,[g.radiant_name,g.dire_name])>=0&&Math.abs(g.start_time*1000-Date.parse(m.starts))<7*3600000).sort((a,b)=>a.start_time-b.start_time);
 if(!group[0]?.series_id||new Set(group.map(g=>g.series_id)).size!==1||group.length!==m.score[0]+m.score[1]||Math.abs(group[0].start_time*1000-Date.parse(m.starts))>60*60000)return [];
 return group;
}
export const answer=z.object({left:z.number().int().min(0).max(100),reason:z.string().trim().min(1).max(800),minutes:z.number().min(10).max(200).nullable(),thresholds:z.array(z.number().min(0).max(100)).length(3).refine(a=>a[0]>=a[1]&&a[1]>=a[2]).nullable()});
export function candidate(m:Match,at:number){
 const number=m.score[0]+m.score[1]+1;
 if(m.status!=='live'||number>m.format||at-Date.parse(m.updated)>240000||m.maps?.some(x=>x.number===number)||m.reports?.some(x=>x.number===number))return;
 const step=m.veto?.filter(s=>s.action!=='ban')[number-1];
 const draft=m.drafts?.find(d=>d.live&&d.number===number&&at-Date.parse(d.seen)<180000);
 if(m.game==='CS2'?!step:!draft)return;
 return {key:m.id+'_'+number+'_'+(step?.map??draft?.steamId),number,game:m.game,teams:m.teams.map(t=>t.name),
   map:step?.map,veto:m.veto,draft:draft?.heroes,radiant:m.teams.find(t=>t.id===draft?.radiant)?.name};
}
