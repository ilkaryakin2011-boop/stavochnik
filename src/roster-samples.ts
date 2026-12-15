import type { ClubPlayer, Game, Match, Profile } from './domain';

export type TrainingSide = {id:string; team:string; players:ClubPlayer[]};
export type Sample = {id:string; end:number; a:TrainingSide; b:TrainingSide; won:boolean};
const hour = 3600000;
const teamId = /^[1-9]\d*$/;
const pandaId = /^panda-[1-9]\d*$/;
const nick = (name:string) => name.trim().toLowerCase();

export function currentClubs(profile:Profile,m:Match,at=Date.now()) {
  return m.teams.map(t=>{
    const saved=profile.scouting?.[m.game+'_'+t.id];
    const fetched=Date.parse(saved?.fetched??'');
    return saved && fetched<=at && at-fetched<=8*hour && fetched<Date.parse(m.starts) ? saved : undefined;
  });
}

// A provider ID is never a Steam account ID or a row number in the 2022 network.
export function playerKey(p:ClubPlayer) {
  return p.pandaId && teamId.test(p.pandaId) ? 'panda:'+p.pandaId : 'nick:'+nick(p.name);
}

export function identify(names:string[], members:ClubPlayer[] = []) {
  return names.map(name => {
    const matches = members.filter(m => nick(m.name) === nick(name));
    return {name, pandaId:matches.length === 1 ? matches[0].pandaId : undefined};
  });
}

function complete(players:ClubPlayer[]) {
  return players.length === 5 && players.every(p => nick(p.name) && p.name.length <= 100)
    && new Set(players.map(p=>nick(p.name))).size === 5 && new Set(players.map(playerKey)).size === 5;
}

// Preserve the last pre-start club list. It is evidence of membership, not confirmation of play.
export function captureSquads(p:Profile, clock:string) {
  const at = Date.parse(clock);
  for (const m of p.matches) {
    const start = Date.parse(m.starts);
    if (m.status !== 'upcoming' || !pandaId.test(m.id) || !m.source.startsWith('PandaScore') ||
        m.resultEntry || start <= at || start > at + 8*hour) continue;
    const squads:NonNullable<Match['squads']> = [];
    for (const t of m.teams) {
      const saved = p.scouting?.[m.game+'_'+t.id];
      const prior = m.squads?.find(s=>s.team===t.id);
      if (!saved || (prior && Date.parse(prior.fetched)>=Date.parse(saved.fetched))) {
        if (prior) squads.push(prior);
        continue;
      }
      const fetched = Date.parse(saved.fetched);
      if (fetched > at || start-fetched > 8*hour) continue;
      const players = identify(saved.roster,saved.members);
      if (complete(players)) squads.push({team:t.id,fetched:saved.fetched,seen:clock,players});
    }
    m.squads = squads.length ? squads : undefined;
  }
}

function side(m:Match, i:number, p:Profile):TrainingSide {
  const {id,name:team} = m.teams[i];
  const squad = m.squads?.find(s=>s.team===id && Date.parse(s.seen)<Date.parse(m.starts) &&
    Date.parse(s.fetched)<=Date.parse(s.seen) && Date.parse(m.starts)-Date.parse(s.fetched)<=8*hour);
  const pred = p.predictions[m.id];
  const recorded = pred?.roster?.sides[pred.snapshot.teams.findIndex(t=>t.id===id)];
  // A manually specified five takes priority over a club list. Never read the pick or probabilities.
  const manual = recorded?.source==='ручной ввод' && pred.snapshot.game===m.game &&
    pred.snapshot.teams.every(t=>m.teams.some(x=>x.id===t.id)) && Date.parse(pred.date)<Date.parse(m.starts);
  const players = manual ? identify(recorded.players,squad?.players) : squad?.players??[];
  return {id,team,players:complete(players)?players:[]};
}

// Rebuild from the bounded journal instead of appending on each refresh. A correction
// replaces one training example; an identical poll cannot weight the example twice.
export function samples(p:Profile, game:Game, at:number, exclude?:string) {
  const from = at - 90*24*hour;
  const local = new Set(p.matches.map(m=>m.id));
  const rows = new Map<string,Sample|null>();
  function add(row:Sample, start:number, fetched:number, score:number[]) {
    const {id,end,a,b,won} = row;
    if (id===exclude || !pandaId.test(id) || !teamId.test(a.id) || !teamId.test(b.id) || a.id===b.id ||
        !(from < end && start < end && end <= fetched && fetched <= at && end < at) ||
        score[0]===score[1] || (score[0]>score[1])!==won) return;
    const previous = rows.get(id);
    if (previous===null) return;
    if (previous) {
      const winner = (s:Sample)=>s.won?s.a.id:s.b.id;
      if (winner(previous)!==winner(row) || ![a.id,b.id].includes(previous.a.id) ||
          ![a.id,b.id].includes(previous.b.id) || previous.end!==end) rows.set(id,null);
      return;
    }
    const ids = new Set(a.players.map(playerKey));
    if (b.players.some(v=>ids.has(playerKey(v)))) {
      row.a={...a,players:[]}; row.b={...b,players:[]};
    }
    rows.set(id,row);
  }
  const names = new Map<string,string>();
  for (const m of p.matches) {
    if (m.game!==game || m.resultEntry || !m.source.startsWith('PandaScore') || Date.parse(m.updated)>at) continue;
    for (const t of m.teams) names.set(t.id,t.name);
    if (m.status!=='finished' || m.forfeit || !m.ended || !m.teams.some(t=>t.id===m.winner)) continue;
    add({id:m.id,end:Date.parse(m.ended),a:side(m,0,p),b:side(m,1,p),won:m.winner===m.teams[0].id},
        Date.parse(m.starts),Date.parse(m.updated),m.score);
  }
  for (const [key,archive] of Object.entries(p.scouting??{})) {
    if (!key.startsWith(game+'_')) continue;
    const id = key.slice(game.length+1);
    for (const r of archive.rows) {
      // The primary feed wins, including live, manually edited and cancelled matches.
      if (local.has(r.id)) continue;
      add({id:r.id,end:Date.parse(r.end),won:r.won,a:{id,team:names.get(id)??'',players:[]},
        b:{id:r.opponent,team:r.against,players:[]}},Date.parse(r.starts),Date.parse(archive.fetched),r.score);
    }
  }
  return [...rows.values()].filter((r):r is Sample=>r!==null)
    .sort((a,b)=>a.end-b.end || a.id.localeCompare(b.id)).slice(-6000);
}
