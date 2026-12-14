import {it,expect} from 'vitest';
import {bookEvents,lineFor,dustIndex,parseVeto,candidate,draftFor,archiveGames,answer} from '../src/public-data';
import {seedDemo} from '../src/demo';
import {mergeMatchUpdate} from '../src/match-results';
import {collect} from '../src/feed';
import {emptyProfile} from '../src/domain';
const at=Date.parse('2026-12-13T21:15:00Z');
const m={...seedDemo().matches[0],source:'PandaScore',status:'live' as const,format:3,starts:new Date(at-60000).toISOString(),updated:new Date(at).toISOString()};
const [a,b]=m.teams.map(t=>t.name);
const result={description:b+' vs '+a,link:'/esports/counter-strike-2/fixture',startTime:at,lastModified:at-3000,displayGroups:[{markets:[
 {description:'Moneyline',period:{description:'Map 1'},status:'O',outcomes:[b,a].map((name,i)=>({description:name+' - Map 1',status:'O',price:{decimal:1.6+i}}))}
]}]};
it('Карта не подменяет серию. Разворот команд, неоднозначность и время',()=>{
 const rows=bookEvents([{events:[result]}]);
 const lines=lineFor(m,rows,at);
 expect(lines[0]).toMatchObject({left:2.6,right:1.6,market:'Карта 1',date:new Date(at-3000).toISOString()});
 expect(lineFor(m,[...rows,...rows],at)).toEqual([]);
 expect(lineFor({...m,starts:new Date(0).toISOString()},rows,at)).toEqual([]);
 expect(mergeMatchUpdate({...m,odds:lines},{...m,teams:[m.teams[1],m.teams[0]]}).odds[0].left).toBe(1.6);
});
it('Разбирает только полный порядок выбора и сохраняет вето при обновлении',()=>{
 const html=['banned','picked','picked','leftover'].map((k,i)=>'<div class="standard-box map-container map-'+k+'"><div class="map-container-map-name">Map'+i+'</div><span hidden="hidden">'+[a,b][i%2]+'</span></div>').join('');
 const veto=parseVeto(html,m);
 expect(veto).toHaveLength(4);
 expect(parseVeto(html.replace('leftover','unknown'),m)).toBeUndefined();
 expect(candidate({...m,veto},at)?.map).toBe('Map1');
 expect(candidate({...m,veto,status:'finished'},at)).toBeUndefined();
 expect(mergeMatchUpdate({...m,veto},m).veto).toEqual(veto);
 expect(dustIndex('<a href="/matches/1234/a-vs-b" class="start-time"><span data-date="1000"></span></a><span class="text-ellipsis">A</span><span class="text-ellipsis">B</span>')[0].names).toEqual(['A','B']);
});
const game={team_name_radiant:b,team_name_dire:a,match_id:1234,league_id:1,game_time:24,last_update_time:at/1000,players:Array.from({length:10},(_,i)=>({hero_id:i+1,team:i<5?0:1}))};
const heroes=Object.fromEntries(game.players.map(p=>[p.hero_id,{localized_name:'hero'+p.hero_id}]));
it('Не считает неполные, запоздалые или архивные пики живыми',()=>{
 const dota={...m,game:'Dota 2' as const};
 const d=draftFor(dota,game,heroes,1,at)!;
 expect(d.heroes[0][0]).toBe('hero6');
 expect(d.radiant).toBe(m.teams[1].id);
 expect(draftFor(dota,{...game,game_time:800},heroes,1,at)).toBeUndefined();
 expect(draftFor(dota,game,{},1,at)).toBeUndefined();
 expect(candidate({...dota,drafts:[d]},at)?.number).toBe(1);
 expect(candidate({...dota,drafts:[{...d,live:false}]},at)).toBeUndefined();
 expect(archiveGames({...dota,score:[2,0]},[{series_id:1,match_id:1,radiant_name:a,dire_name:b,start_time:at/1000}])).toEqual([]);
 expect(answer.safeParse({left:70,minutes:41,thresholds:[35,55,50],reason:'тест'}).success).toBe(false);
});
it('Архив OpenDota с leagueid не создаёт прогноз задним числом при сбое букмекера',async()=>{
 const p=emptyProfile();
 p.matches=[{...m,status:'finished',format:1,score:[1,0],game:'Dota 2'}];
 const mock:Record<string,unknown>={'constants/heroes':heroes,proMatches:[{radiant_name:b,dire_name:a,match_id:1234,series_id:55,start_time:at/1000}],
 'matches/1234':{match_id:1234,series_id:55,leagueid:1,players:game.players.map(x=>({...x,player_slot:x.team*128}))}};
 const data=await collect(p,at,async key=>{if(!mock[key])throw Error();return JSON.stringify(mock[key])});
 expect(data.failures).toContain('Bovada CS2');
 expect(data.patches.get(m.id)?.drafts?.[0]).toMatchObject({live:false,number:1});
});
import {parseHistory,scout} from '../src/scouting';
import {initial,profileSchema} from '../src/domain';
import {apiAnswer} from '../src/feed';
const pair={...m,id:'panda-8',game:'Dota 2' as const,teams:[{id:'1',name:'A'},{id:'2',name:'B'}] as typeof m.teams};
const past={id:2,begin_at:'2026-12-10T15:00:00Z',end_at:'2026-12-10T16:00:00Z',videogame:{slug:'dota-2'},status:'finished',league:{name:'Cup'},opponents:[2,1].map(id=>({opponent:{id,name:id===1?'A':'B'}})),results:[{team_id:2,score:0},{team_id:1,score:1}],winner_id:1,games:[{finished:true,forfeit:false,winner:{id:1},length:2700}]};
it('История по ID команды, без дублей, техпоражений и будущих результатов',()=>{
 const rows=[past,past,{...past,id:3,forfeit:true},{...past,id:4,end_at:'2026-12-14T15:00:00Z'},{...past,id:5,videogame:{slug:'cs-go'}}];
 const archive=parseHistory(pair,0,{rows,roster:['A1']},'2026-12-13T17:00:00.000Z');
 expect(archive.rows).toHaveLength(1);
 const p=profileSchema.parse({...emptyProfile(),scouting:{'Dota 2_1':archive}});
 expect(scout(p,pair)[0]).toMatchObject({series:{wins:1,total:1},h2h:{wins:1,total:1},mapRecord:{wins:1,total:1},durations:{meanMinutes:45,overMinutes:[{min:40,count:1},{min:45,count:1},{min:55,count:0}]}});
});
it('CS2 получает историю cs-go с правильной ориентацией',()=>{
 const archive=parseHistory({...pair,game:'CS2'},1,{rows:[{...past,videogame:{slug:'cs-go'}}],roster:[]},'2026-12-13T17:00:00.000Z');
 expect(archive.rows[0]).toMatchObject({won:false,score:[0,1],opponent:'1'});
});
it('По умолчанию платный API закрыт до отправки запроса',async()=>{
 expect(initial().settings.apiEnabled).toBeFalsy();
 await expect(apiAnswer('test',{})).rejects.toThrow('Платный режим отключён');
});
import {vi} from 'vitest';
import * as storage from '../src/storage';
import {analysisContext} from '../src/feed';
it('Только спортивный контекст, без коэффициентов и прогнозов пользователя',async()=>{
 const ctx=await analysisContext({...pair,game:'CS2',chatPicks:{date:pair.starts,human:'1',ai:'2'}});
 expect(ctx).toMatchObject({scope:'series',teams:['A','B']});
 expect(ctx.scouting).toHaveLength(2);
 expect(JSON.stringify(ctx)).not.toMatch(/chatPicks|odds|profiles|accounts|predictions/);
});
it('API на тестовом ответе учитывает токены и останавливается по дневному лимиту',async()=>{
 const previous=storage.useStore.getState();
 const data=initial();
 data.mode='real';data.settings.apiEnabled=true;data.settings.model='sample';data.settings.aiLimit=1;
 storage.useStore.setState({data});
 vi.stubGlobal('localStorage',{setItem:vi.fn()});
 const request=vi.spyOn(storage,'requestPrediction').mockResolvedValue({text:JSON.stringify({left:55,reason:'тест',minutes:null,thresholds:null}),status:'completed',input:800,output:105});
 try{
  expect((await apiAnswer('sample',{scope:'series'})).left).toBe(55);
  expect(storage.useStore.getState().data.profiles.real.apiUsage?.[0]).toMatchObject({input:800,output:105});
  await expect(apiAnswer('sample',{})).rejects.toThrow('лимит');
  expect(request).toHaveBeenCalledTimes(1);
 }finally{request.mockRestore();vi.unstubAllGlobals();storage.useStore.setState(previous)}
});
