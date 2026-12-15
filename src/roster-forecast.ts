import { canPredict, type Analysis, type Match, type Profile, type Prediction } from './domain';
import { loadRosterNet, playerList, rosterVersion, seasonAccuracy } from './roster-net';
import { scout } from './scouting';

export type LineupEdits = [string | undefined, string | undefined];
export const percentage = (n: number) => n.toLocaleString('ru-RU', {maximumFractionDigits: 2}) + '%';

export async function rosterForecast(match: Match, profile: Profile, edits: LineupEdits) {
  const scouts = scout(profile, match);
  const inputs = match.teams.map((team, i) => {
    const club = scouts[i];
    const available = club.fetched && Date.parse(club.fetched) < Date.parse(match.starts) &&
      Date.parse(club.fetched) <= Date.now() && club.roster.length <= 5 ? club.roster : [];
    const listed = edits[i] === undefined ? available : playerList(edits[i]!);
    const source = !listed.length ? 'нет' : edits[i] === undefined ? 'заявка клуба' : 'ручной ввод';
    return {team: team.name, players: listed, source};
  });
  const evaluate = await loadRosterNet(match.game);
  if (!canPredict(match)) throw Error('Серия уже началась');
  const {left, coverage} = evaluate(inputs[0], inputs[1]);
  if (left === 50) throw Error('RosterNet · 50% / 50%. Сеть не выбрала победителя. Проверьте имена и стартовые составы.');
  const winner = inputs[left > 50 ? 0 : 1].team;
  const reason = 'Прогноз на серию · ' + winner + ' · ' + percentage(Math.max(left, 100-left));
  const sides = inputs.map((side, i) => ({...side, ...coverage[i]})) as NonNullable<Prediction['roster']>['sides'];
  const uncertainty = [match.game === 'CS2' ? 'Историческая проверка проведена на CS:GO' : 'Веса зафиксированы до 1 июля 2022'];
  if (inputs.some(s => s.source === 'заявка клуба')) uncertainty.push('Заявка клуба может отличаться от стартовой пятёрки');
  const analysis: Analysis = { left: Math.round(left), right: 100 - Math.round(left), pick: left > 50 ? 'left' : 'right', reason, uncertainty,
    missing: sides.flatMap(s => [
      ...(!s.teamKnown ? ['Команда вне словаря · '+s.team] : []),
      ...(s.playersKnown < 5 ? [s.team+' · распознано игроков '+s.playersKnown+'/5'] : []),
    ]) };
  return { analysis, roster: {left, sides}, context: {scope:'roster_comment', game:match.game,
    teams:inputs.map(s => s.team), probabilities:[left, 100-left], winner, sides,
    version:rosterVersion, historicalAccuracy:seasonAccuracy[match.game]} };
}
