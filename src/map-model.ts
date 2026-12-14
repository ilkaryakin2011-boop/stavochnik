import { z } from 'zod';
import type { Match } from './domain';

const name = z.string().trim().min(1).max(100);
const date = z.iso.datetime();
const lineup = z.array(name).length(5);
const draft = z.tuple([lineup,lineup]).refine(x => new Set(x.flat().map(n => n.toLowerCase())).size === 10);
const teams = z.tuple([name,name]).refine(t => t[0] !== t[1]);
const context = z.object({
  version:z.literal(1), matchId:name, game:z.enum(['CS2','Dota 2']), teams,
  number:z.number().int().min(1).max(9), confirmedAt:date, source:name,
  map:name.optional(), draft:draft.optional(), startedAt:date.optional(),
  line:z.object({book:name, at:date, url:z.url({protocol:/^https$/}).max(1000),
    prices:z.tuple([z.number().gt(1),z.number().gt(1)])}).optional()
});
const count = z.number().int().min(0).max(5000);
export const mapResult = context.extend({
  created:date, samples:count, median:z.number(), thresholds:z.array(count).length(3),
  left:z.number().min(0).max(100).nullable(), evidence:z.tuple([count,count])
});
export type MapResult = z.infer<typeof mapResult>;
export const request = context.extend({history:z.array(z.object({
  id:name, endedAt:date, teams, winner:name, minutes:z.number().positive().max(600),
  map:name.optional(), draft:draft.optional()
})).min(5).max(5000)});
export function template(m:Match, number:number){
  return {version:1,matchId:m.id,game:m.game,teams:m.teams.map(t=>t.id),number,confirmedAt:'',
    source:'',...(m.game==='CS2'?{map:''}:{draft:[[],[]]}),history:[]};
}
export function estimate(raw:unknown,m:Match,clock=new Date().toISOString()){
  const parsed=request.safeParse(raw);
  if(!parsed.success) throw Error('Проверьте поле '+parsed.error.issues[0].path.join('.')+' и формат данных v1');
  const {history,...x}=parsed.data;
  const time=Date.parse(clock), confirmed=Date.parse(x.confirmedAt);
  if(!['live','upcoming'].includes(m.status)||m.id!==x.matchId||m.game!==x.game||
    x.teams.some((id,i)=>id!==m.teams[i].id)||x.number>m.format||x.number<=m.score[0]+m.score[1])
    throw Error('Проверьте матч, порядок команд и номер незавершённой карты');
  if(confirmed>time|| (x.startedAt && (Date.parse(x.startedAt)>time || Date.parse(x.startedAt)<confirmed))
    ||(x.line && (Date.parse(x.line.at)>time||Date.parse(x.line.at)<confirmed)))
    throw Error('Проверьте время вето, драфта, линии и начала карты');
  const cs=m.game==='CS2';
  if(cs?(!x.map||x.draft):(!x.draft||x.map)) throw Error(cs?'Нужна карта после вето':'Нужны два полных пика по 5 героев');
  const seen=new Set<string>(), wins=[0,0], n=[0,0], durations:number[]=[];
  for(const h of history){
    if(seen.has(h.id)||Date.parse(h.endedAt)>=confirmed||!h.teams.includes(h.winner))
      throw Error('Повтор карты, неверный победитель или результат из будущего');
    seen.add(h.id);
    if(cs && h.map?.toLowerCase()!==x.map!.toLowerCase()) continue;
    if(!cs && !h.draft) continue;
    let relevant=false;
    for(const i of [0,1]){
      const team=h.teams.indexOf(x.teams[i]);
      // Count a historical side only when at least two of its heroes match this pick.
      let side=team;
      if(!cs){
        const hits=h.draft!.map(p=>p.filter(a=>x.draft![i].some(b=>a.toLowerCase()===b.toLowerCase())).length);
        if(hits[0]===hits[1]||Math.max(...hits)<2) continue;
        side=hits[0]>hits[1]?0:1;
      }
      if(side<0) continue;
      relevant=true; n[i]++; if(h.teams[side]===h.winner) wins[i]++;
    }
    if(relevant && (!x.startedAt || h.minutes >= (time-Date.parse(x.startedAt))/60000)) durations.push(h.minutes);
  }
  durations.sort((a,b)=>a-b);
  const samples=durations.length;
  if(samples<5) throw Error('Нужно хотя бы 5 похожих карт длительностью не меньше уже прошедшего времени');
  const rate=n.map((v,i)=>(wins[i]+2)/(v+4));
  const left=Math.min(...n)<3?null:Math.round(100*rate[0]/(rate[0]+rate[1]));
  const mid=Math.floor(samples/2);
  return mapResult.parse({...x,created:clock,samples,left,evidence:n,
    median:Math.round((durations[mid]+durations[Math.floor((samples-1)/2)])/2),
    thresholds:[40,45,55].map(t=>durations.filter(v=>v>=t).length)});
}
