import { matchSchema, now, uid, type Game, type Match, type Profile } from './domain';

type NewFixture = { game: Game; tournament: string; teams: [string, string]; starts: string; format: number };
type ResultInput = { score: [number, number]; url?: string };

export function saveMatchResult(profile: Profile, fixture: string | NewFixture, input: ResultInput, clock = now()) {
  const existing = typeof fixture === 'string' ? profile.matches.find(match => match.id === fixture) : undefined;
  if (typeof fixture === 'string' && !existing) throw Error('Матч не найден');

  const match = existing ?? makeMatch(fixture as NewFixture, clock);
  const [left, right] = input.score;
  const target = Math.floor(match.format / 2) + 1;
  if (match.status === 'cancelled') throw Error('Отменённый матч не имеет результата');
  if (match.starts > clock) throw Error('Дата матча ещё не наступила');
  const draw = match.format % 2 === 0 && left === right && left + right === match.format;
  if ([left, right].some(value => !Number.isInteger(value) || value < 0) || (!draw && (Math.max(left, right) !== target || left === right || left + right > match.format))) {
    throw Error('Проверьте счёт серии BO' + match.format + '. Победитель должен взять ' + target + ' карт.');
  }
  const url = input.url?.trim() || undefined;
  if (url) {
    try { if (new URL(url).protocol !== 'https:') throw Error(); }
    catch { throw Error('Укажите HTTPS-ссылку на источник'); }
  }
  if (!existing && profile.matches.some(row => row.game === match.game && row.starts === match.starts && row.teams.every(team => match.teams.some(other => other.name.toLowerCase() === team.name.toLowerCase())))) {
    throw Error('Этот матч уже есть в списке');
  }
  if (existing?.resultEntry && existing.score[0] === left && existing.score[1] === right && existing.resultEntry.url === url) return;
  const entry = matchSchema.parse({
    ...match, status: 'finished', score: input.score, winner: draw ? undefined : match.teams[left > right ? 0 : 1].id, updated: clock, resultEntry: { date: clock, url }
  });
  profile.matches = existing ? profile.matches.map(row => row.id === entry.id ? entry : row) : [...profile.matches, entry];

  const prior = existing?.status === 'finished' ? ' (ранее ' + existing.score.join(':') + ')' : '';
  const label = (entry.teams.map(team => team.name).join(' — ') + ' · ' + entry.score.join(':') + prior).slice(0, 218);
  profile.audit.push({ id: uid(), date: clock, action: 'Внесён результат · ' + label });
}

function makeMatch(input: NewFixture, clock: string): Match {
  const [left, right] = input.teams.map(name => name.trim());
  const tournament = input.tournament.trim();
  if (!left || !right || left.toLowerCase() === right.toLowerCase() || !tournament) throw Error('Укажите турнир и две разные команды');
  if (![1, 2, 3, 5, 7, 9].includes(input.format)) throw Error('Выберите формат серии');
  if (!Number.isFinite(Date.parse(input.starts))) throw Error('Укажите дату и время матча');
  return matchSchema.parse({
    id: 'manual-' + uid(), game: input.game, tournament, stage: '', tier: 'Ручной матч', format: input.format, starts: input.starts, updated: clock,
    status: 'upcoming', teams: [{ id: uid(), name: left }, { id: uid(), name: right }], score: [0, 0], source: 'Ручной ввод', odds: []
  });
}

export function mergeMatchUpdate(previous: Match | undefined, fetched: Match): Match {
  if (!previous) return fetched;
  if (previous.status === 'finished' && fetched.status !== 'finished') return previous;
  const indices = fetched.teams.map(team => previous.teams.findIndex(prior => prior.id === team.id));
  if ((previous.reports || previous.veto || previous.drafts || previous.maps || previous.resultEntry || previous.chatPicks || previous.openingLine) && indices.includes(-1)) return previous;
  const same = previous.starts===fetched.starts || fetched.status!=='upcoming';
  const lines=previous.odds.filter(o=>o.provider==='Bovada').map(o=>indices[0]===1?{...o,left:o.right,right:o.left}:o);
  const preserved = { ...fetched, ...(same&&!indices.includes(-1)?{
    squads:previous.game===fetched.game?previous.squads?.filter(s=>Date.parse(s.seen)<Date.parse(fetched.starts)):undefined,
    odds:lines.length?lines:fetched.odds, veto:previous.veto,dustUrl:previous.dustUrl,
    drafts:indices[0]===1?previous.drafts?.map(d=>({...d,heroes:[d.heroes[1],d.heroes[0]] as [string[],string[]]})):previous.drafts,
    mapResults:previous.mapResults?.map(r=>indices[0]===1&&r.score?{...r,score:[r.score[1],r.score[0]] as [number,number]}:r), reports:previous.reports}:{}), maps:previous.maps, chatPicks: previous.chatPicks, openingLine: previous.openingLine };
  if (!previous.resultEntry) return preserved;
  return {
    ...preserved, resultEntry: previous.resultEntry, status: 'finished', winner: previous.winner,
    score: [previous.score[indices[0]], previous.score[indices[1]]]
  };
}
