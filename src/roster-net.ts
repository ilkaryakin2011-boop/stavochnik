// Inference for the frozen PyTorch RosterNet. The portable weights are float32, row-major.
import type { Game } from './domain';
import {playerKey, type Sample, type TrainingSide} from './roster-samples';
import csUrl from './assets/roster/cs.json?url';
import dotaUrl from './assets/roster/dota.json?url';

export const rosterVersion = 'roster-2022-07-v1';
export const liveVersion = 'roster-live-v1';
export const seasonAccuracy = {CS2: '58,19% (CS:GO)', 'Dota 2': '56,07% (Dota 2)'};
export type SideInput = { team: string; players: string[] };
type Table = Record<string, number>;
export type PackedNet = {
  version: number; teams: Table; players: Table; exact_teams: Table; exact_players: Table;
  layers: Record<string, string>;
};
const normalized = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

function dictionary(aliases: Table, exact: Table) {
  const names = new Map(Object.entries(aliases)), exceptions = new Map(Object.entries(exact));
  return (s: string) => exceptions.get(s.trim()) ?? names.get(normalized(s)) ?? 0;
}

function dense(input: number[], weights: Float32Array, bias: Float32Array, relu: boolean) {
  const output:number[] = [];
  for(let r=0; r<bias.length; r++) {
    let sum=0;
    for(let c=0; c<input.length; c++) sum+=input[c]*weights[r*input.length+c];
    output.push(relu ? Math.max(0,sum+bias[r]) : sum+bias[r]);
  }
  return output;
}

export function unpack(net: PackedNet) {
  if (net.version !== 1) throw Error('Неизвестная версия весов RosterNet');
  const layer = (id: string) => new Float32Array(Uint8Array.from(atob(net.layers[id]), c => c.charCodeAt(0)).buffer);
  const teams = layer('team.weight'), players = layer('player.weight');
  const teamId = dictionary(net.teams, net.exact_teams), playerId = dictionary(net.players, net.exact_players);
  const hidden = ['score.0', 'score.3', 'score.5'].map(k => [layer(k + '.weight'), layer(k + '.bias')]);
  function features(team:number,ids:number[]) {
    const x = Array.from(teams.subarray(team * 12, team * 12 + 12));
    for (let col = 0; col < 12; col++)
      x.push(ids.reduce((sum, id) => sum + players[id * 12 + col], 0) / 5);
    return x;
  }
  function side(input: SideInput) {
    const names = input.players.map(x => x.trim()).filter(Boolean);
    if (names.some(n => n.length > 100)) throw Error('Ник игрока должен быть короче 101 символа');
    if (names.length > 5) throw Error('Укажите до пяти игроков каждой команды');
    const team = teamId(input.team), ids = names.map(playerId);
    const known = ids.filter(Boolean);
    if (new Set(names.map(x => x.toLowerCase())).size !== names.length || new Set(known).size !== known.length)
      throw Error('Один игрок указан в составе несколько раз');
    const x = features(team, ids);
    const score = hidden.reduce((a, [w, b], i) => dense(a, w, b, i < 2), x)[0];
    return { score, known, teamKnown: Boolean(team), playersKnown: known.length };
  }
  function evaluate(left: SideInput, right: SideInput) {
    const a = side(left), b = side(right);
    if (a.known.some(id => b.known.includes(id))) throw Error('Один игрок указан у обеих команд');
    return {
      left: 100 / (1 + Math.exp(b.score - a.score)),
      coverage: [a, b].map(s => ({ teamKnown: s.teamKnown, playersKnown: s.playersKnown })),
    };
  };
  // New local vectors are offsets from the immutable archive. Backpropagate
  // through the original ReLU layers, never writing to the shared model.
  function adapter() {
    type Offset = {v:Float64Array; seen:number};
    const teamTable = new Map<string,Offset>(), playerTable = new Map<string,Offset>();
    function get(table:Map<string,Offset>,key:string) {
      let item=table.get(key);
      if (!item) { item={v:new Float64Array(12),seen:0}; table.set(key,item); }
      return item;
    }
    function forward(s:TrainingSide) {
      const club=get(teamTable,s.id), members=s.players.map(p=>get(playerTable,playerKey(p)));
      const ids=s.players.map(p=>playerId(p.name));
      const x=features(teamId(s.team),ids);
      for(let i=0;i<12;i++) {
        x[i]+=club.v[i];
        for (const player of members) x[i+12]+=player.v[i]/5;
      }
      const layers=[x];
      hidden.forEach(([w,b],i)=>layers.push(dense(layers[i],w,b,i<2)));
      return {club,members,layers,score:layers[3][0],coverage:{
        teamKnown:Boolean(teamId(s.team))||club.seen>=2,
        playersKnown:ids.filter((id,i)=>id||members[i].seen>=2).length
      }};
    }
    function backward(side:ReturnType<typeof forward>, residual:number) {
      let grad=[1];
      for(let i=hidden.length-1;i>=0;i--) {
        const width=side.layers[i].length;
        const dx=new Array<number>(width).fill(0);
        for(let row=0;row<grad.length;row++) {
          if (i<2 && side.layers[i+1][row]<=0) continue;
          for(let col=0;col<width;col++) dx[col]+=hidden[i][0][row*width+col]*grad[row];
        }
        grad=dx;
      }
      // Normalize by squared gradient length to limit how far one result can move the logit.
      const norm=grad.reduce((s,x,i)=>s+x*x*(i<12?1:side.members.length/25),0);
      const step=0.14*residual/Math.max(1,norm);
      function adjust(offset:Offset,start:number,scale:number) {
        offset.seen++;
        for(let i=0;i<12;i++) offset.v[i]=0.995*offset.v[i]+step*scale*grad[start+i];
      }
      adjust(side.club,0,1);
      for(const player of side.members) adjust(player,12,1/5);
    }
    function learn(row:Sample,asOf:number) {
      const a=forward(row.a),b=forward(row.b);
      const probability=1/(1+Math.exp(b.score-a.score));
      const residual=(Number(row.won)-probability)*2**(Math.min(0,row.end-asOf)/(30*86400000));
      backward(a,residual);
      backward(b,-residual);
    }
    function predict(left:TrainingSide,right:TrainingSide) {
      const keys=[...left.players,...right.players].map(playerKey);
      if (new Set(keys).size!==keys.length) throw Error('Один игрок указан несколько раз');
      const a=forward(left),b=forward(right);
      return {left:100/(1+Math.exp(b.score-a.score)),coverage:[a.coverage,b.coverage],
        teamSeries:[a.club.seen,b.club.seen] as [number,number],
        adapted:[a,b].some(s=>s.club.seen || s.members.some(m=>m.seen))};
    }
    return {learn,predict};
  }
  return Object.assign(evaluate,{adapter});
}

const cache = new Map<Game, Promise<ReturnType<typeof unpack>>>();
export function loadRosterNet(game: Game) {
  let ready = cache.get(game);
  if (!ready) {
    ready = fetch(game === 'CS2' ? csUrl : dotaUrl)
      .then(res => { if (!res.ok) throw Error('Не удалось открыть веса RosterNet'); return res.json(); })
      .then(unpack).catch(err => { cache.delete(game); throw err; });
    cache.set(game, ready);
  }
  return ready;
}

export function playerList(text: string) {
  return text.split(/[,;\n]/).map(n => n.trim()).filter(Boolean);
}
