import {it,expect} from 'vitest';
import {estimate} from '../src/map-model';
import {seedDemo} from '../src/demo';
const match=seedDemo().matches.find(m=>m.game==='Dota 2')!;
match.status='live';match.score=[0,0];
const teams=match.teams.map(t=>t.id);
const draft=[['A','B','C','D','E'],['F','G','H','I','J']];
const history=[33,40,45,55,60].map((minutes,i)=>({draft,teams,minutes,id:String(i),winner:teams[i===4?1:0],endedAt:'2025-01-01T10:00:00Z'}));
const input={version:1,matchId:match.id,teams,game:match.game,confirmedAt:'2025-02-01T12:00:00Z',source:'test',number:1,draft,history};
it('Меняет фаворита при обмене пиками и считает пороги включительно',()=>{
 const r=estimate(input,match);
 expect(r.thresholds).toEqual([4,3,2]);expect(r.median).toBe(45);
 expect(r.left).toBeGreaterThan(50);expect(estimate({...input,draft:[...draft].reverse()},match).left).toBeLessThan(50);
});
it('Отклоняет повторы, неполные драфты, неактуальную линию и утечки результата',()=>{
 for(const bad of [{draft:[]},{draft:[draft[0],draft[0]]},{history:[...history,history[0]]},{confirmedAt:'2024-01-01T00:00:00Z'},{line:{book:'test',at:'2024-01-01T00:00:00Z',prices:[1.5,2],url:'https://example.org'}}]){
 expect(()=>estimate({...input,...bad},match)).toThrow();
 }
});
