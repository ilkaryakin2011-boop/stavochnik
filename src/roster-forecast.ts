import { canPredict, type Analysis, type Match, type Profile, type Prediction } from './domain';
import { loadRosterNet, playerList, rosterVersion, liveVersion, seasonAccuracy } from './roster-net';
import { liveModel } from './roster-live';
import { currentClubs, identify } from './roster-samples';

export type LineupEdits = [string | undefined, string | undefined];
export const percentage = (n: number) => n.toLocaleString('ru-RU', {maximumFractionDigits: 2}) + '%';

export async function rosterForecast(match: Match, profile: Profile, edits: LineupEdits, mode:'live'|'archive'|'demo'='live') {
  if (!canPredict(match)) throw Error('Серия уже началась');
  const at=Date.now();
  const clubs=currentClubs(profile,match,at);
  const inputs = match.teams.map((team, i) => {
    const club = clubs[i];
    const available = club && club.roster.length <= 5 ? club.roster : [];
    const listed = edits[i] === undefined ? available : playerList(edits[i]!);
    const source = !listed.length ? 'нет' : edits[i] === undefined ? 'заявка клуба' : 'ручной ввод';
    return {team: team.name, players: listed, source};
  });
  const evaluate = await loadRosterNet(match.game);
  const base = evaluate(inputs[0], inputs[1]);
  const model = mode==='live' && match.source.startsWith('PandaScore') ?
    await liveModel(profile,match.game,at,match.id) : undefined;
  const sidesForTraining=inputs.map((s,i)=>({id:match.teams[i].id,team:s.team,players:identify(s.players,clubs[i]?.members)}));
  const adapted=model?.predict(sidesForTraining[0],sidesForTraining[1]);
  const live=adapted?.adapted && model?.report.latest ? {
    baseLeft:base.left,series:model.report.series,latest:model.report.latest,teamSeries:adapted.teamSeries
  } : undefined;
  const {left, coverage}=live && adapted ? adapted : base;
  if (!canPredict(match)) throw Error('Серия уже началась');
  if (mode!=='demo' && coverage.some(s=>s.playersKnown<3)) {
    const counts=coverage.map((s,i)=>inputs[i].team+' '+s.playersKnown+'/5').join(', ');
    throw Error('Недостаточно данных: '+counts+'. Нужно распознать минимум 3 игроков у каждой команды. Проверьте стартовые составы.');
  }
  if (left === 50) throw Error('RosterNet · 50% / 50%. Сеть не выбрала победителя. Проверьте имена и стартовые составы.');
  const winner = inputs[left > 50 ? 0 : 1].team;
  const reason = 'Прогноз на серию · ' + winner + ' · ' + percentage(Math.max(left, 100-left));
  const sides = inputs.map((side, i) => ({...side, ...coverage[i]})) as NonNullable<Prediction['roster']>['sides'];
  const uncertainty = [live ? 'Точность обновляемой модели пока не измерена' :
    match.game === 'CS2' ? 'Историческая проверка проведена на CS:GO' : 'Веса зафиксированы до 1 июля 2022'];
  if (inputs.some(s => s.source === 'заявка клуба')) uncertainty.push('Заявка клуба может отличаться от стартовой пятёрки');
  const analysis: Analysis = { left: Math.round(left), right: 100 - Math.round(left), pick: left > 50 ? 'left' : 'right', reason, uncertainty,
    missing: sides.flatMap(s => [
      ...(!s.teamKnown ? ['Команда вне словаря · '+s.team] : []),
      ...(s.playersKnown < 5 ? [s.team+' · распознано игроков '+s.playersKnown+'/5'] : []),
    ]) };
  const version=live?liveVersion:rosterVersion;
  return { analysis, version, roster: {left, sides, live}, context: {scope:'roster_comment', game:match.game,
    teams:inputs.map(s => s.team), probabilities:[left, 100-left], winner, sides,
    version,...(live ? {recentSeries:live.teamSeries,latestResult:live.latest} : {historicalAccuracy:seasonAccuracy[match.game]})} };
}
