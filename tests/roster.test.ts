import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { unpack } from '../src/roster-net';
import { rosterComment } from '../src/feed';
import { initial } from '../src/domain';
import * as storage from '../src/storage';

function network(game: string) {
  return unpack(JSON.parse(readFileSync('src/assets/roster/'+game+'.json', 'utf8')));
}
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
