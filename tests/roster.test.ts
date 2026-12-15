import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { unpack } from '../src/roster-net';
import { rosterComment } from '../src/feed';
import { emptyProfile, initial, profileSchema, type Match } from '../src/domain';
import {captureSquads, samples, currentClubs} from '../src/roster-samples';
import {fitLive} from '../src/roster-live';
import {mergeMatchUpdate} from '../src/match-results';
import * as storage from '../src/storage';

function network(game: string) {
  return unpack(JSON.parse(readFileSync('src/assets/roster/'+game+'.json', 'utf8')));
}
const clock=Date.parse('2026-12-15T18:00:00Z');
const date=(hours:number)=>new Date(clock+hours*3600000).toISOString();
function series(id:number, offset=-5):Match {
  return {id:'panda-'+id,game:'CS2',format:3,tier:'Тир B',tournament:'Cup',stage:'Final',
    source:'PandaScore',status:'finished',starts:date(offset),ended:date(offset+1),updated:date(offset+2),
    teams:[{id:'11',name:'new-club-11'},{id:'22',name:'new-club-22'}],score:[2,1],winner:'11',odds:[]};
}
function club(id:string) {
  const members=Array.from({length:5},(_,i)=>({name:'new-roster-'+id+'-'+i,pandaId:id+i}));
  return {fetched:date(-7),members,roster:members.map(m=>m.name),rows:[]};
}
it('берёт только известные на момент прогноза результаты и не удваивает историю команд',()=>{
  const p=emptyProfile();
  p.matches=[series(1),{...series(2),status:'live'},series(3,-1),{...series(4),updated:date(1)},
    {...series(5),resultEntry:{date:date(-1)}},{...series(6),score:[1,1]},{...series(7),forfeit:true},
    {...series(8),winner:'22'},{...series(9),game:'Dota 2'},series(10,-2400),{...series(11),source:'Демо-данные'}];
  const row={starts:date(-7),end:date(-6),opponent:'22',against:'B',won:true,tier:'B',score:[2,0] as [number,number]};
  p.scouting={CS2_11:{roster:[],fetched:date(-1),rows:[1,2,5,12,13].map(id=>({...row,id:'panda-'+id}))},
    CS2_22:{roster:[],fetched:date(-2),rows:[{...row,id:'panda-12',won:false,opponent:'11',score:[0,2]},
      {...row,id:'panda-13',won:true,opponent:'11'}]}};
  expect(samples(p,'CS2',clock).map(x=>x.id)).toEqual(['panda-12','panda-1']);
  expect(samples(p,'CS2',clock,'panda-1').map(x=>x.id)).toEqual(['panda-12']);
  expect(samples(p,'Dota 2',clock).map(x=>x.id)).toEqual(['panda-9']);
});
it('фиксирует только предматчевую пятёрку, даже если источник меняет порядок команд и состав после игры',()=>{
  const p=emptyProfile(),m=series(21);
  p.matches=[{...m,status:'upcoming',ended:undefined,winner:undefined,updated:date(-7)}];
  p.scouting={CS2_11:club('11'),CS2_22:club('22')};
  p.scouting.CS2_22.roster.push('reserve');
  captureSquads(p,date(-6));
  p.scouting.CS2_11=club('99');
  p.scouting.CS2_11.fetched=date(-4);
  captureSquads(p,date(-4));
  expect(currentClubs(p,m,clock)[0]).toBeUndefined();
  p.matches[0]=mergeMatchUpdate(p.matches[0],{...m,teams:[m.teams[1],m.teams[0]],score:[1,2]});
  const [r]=samples(profileSchema.parse(p),'CS2',clock);
  expect(r.a.players).toEqual([]);
  expect(r.b.players).toEqual(club('11').members);
  expect(r.won).toBe(false);
  p.matches[0].starts=date(-6.5);
  expect(samples(p,'CS2',clock)[0].b.players).toEqual([]);
});
it.each(['cs','dota'])('дообучает %s на новых игроках, не меняя исходную сеть и не удваивая вес при перезапуске',async game=>{
  const net=network(game);
  const a={id:'11',team:'new-club-11',players:club('11').members}, b={id:'22',team:'new-club-22',players:club('22').members};
  const baseline=()=>net({team:a.team,players:[]},{team:b.team,players:[]}).left;
  expect(baseline()).toBe(50);
  const rows=[1,2,3].map(n=>({a,b,won:true,id:'panda-'+n,end:clock-(4-n)*3600000}));
  const one=await fitLive(net,rows.slice(0,1),clock);
  expect(one.predict(a,b).coverage[0].playersKnown).toBe(0);
  const trained=await fitLive(net,rows,clock);
  const score=trained.predict(a,b);
  expect(score.left).toBeGreaterThan(one.predict(a,b).left);
  expect(score.coverage[0].playersKnown).toBe(5);
  expect(trained.predict(b,a).left).toBeCloseTo(100-score.left,8);
  const renamed={...a,players:a.players.map(p=>({...p,name:p.name+'-new'}))};
  expect(trained.predict(renamed,b).left).toBeCloseTo(score.left,8);
  expect(trained.predict({...a,players:[]},{...b,players:[]}).left).toBeLessThan(score.left);
  expect((await fitLive(net,structuredClone(rows),clock)).predict(a,b)).toEqual(score);
  expect((await fitLive(net,rows.map(r=>({...r,won:false})),clock)).predict(a,b).left).toBeLessThan(50);
  expect(baseline()).toBe(50);
});
it('matches PyTorch on the archived CS series, including a side swap', () => {
  const score = network('cs');
  const a = {team:'EC Kyiv',players:['amster','byr9','s4ltovsk1yy','smash','uqlutzavr']};
  const b = {team:'Into the Breach',players:['adam9130','cypher','dobbo','rusty','smooya']};
  expect(score(a,b).left).toBeCloseTo(48.1439977884,4);
  expect(score(b,a).left).toBeCloseTo(51.8560022116,4);
  expect(score(a,{...b,players:[...b.players].reverse()}).left).toBeCloseTo(score(a,b).left,8);
  expect(() => score(a,{...b,players:a.players})).toThrow('обеих команд');
});
it('maps Dota from team names and Steam accounts, and handles unknown inputs', () => {
  const score = network('dota');
  const a = {team:'8756469',players:['122459461','151719715','238483369','358831217','392277500']};
  const b = {team:'8746860',players:['144733344','153743768','164948665','399885807','424459428']};
  expect(score(a,b).left).toBeCloseTo(64.534235,4);
  const registry = JSON.parse(readFileSync('src/assets/roster/dota.json','utf8'));
  expect(registry.exact_teams['Team Liquid']).toBeGreaterThan(0);
  expect(registry.players.puppey).toBeGreaterThan(0);
  const unknown = {team:'team outside the vocabulary',players:[]};
  expect(score(unknown,unknown)).toEqual({left:50,coverage:[{teamKnown:false,playersKnown:0},{teamKnown:false,playersKnown:0}]});
});
it('a paid roster explanation uses the API quota and only returns its text', async () => {
  const previous=storage.useStore.getState(), data=initial();
  data.settings.apiEnabled=true;data.settings.model='test';data.settings.aiLimit=1;
  storage.useStore.setState({data});
  vi.stubGlobal('localStorage',{setItem:vi.fn()});
  const request=vi.spyOn(storage,'requestPrediction').mockResolvedValue({
    status:'completed',input:101,output:14,text:JSON.stringify({left:99,reason:'Стартовые составы неполные.'})
  });
  try {
    const context={scope:'roster_comment',probabilities:[42,58]};
    expect(await rosterComment('test',context)).toBe('Стартовые составы неполные.');
    expect(request).toHaveBeenCalledWith('test',context);
    await expect(rosterComment('test',context)).rejects.toThrow('лимит');
    expect(request).toHaveBeenCalledTimes(1);
  } finally {request.mockRestore();vi.unstubAllGlobals();storage.useStore.setState(previous)}
});
