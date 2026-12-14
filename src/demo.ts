import { emptyProfile, type Match, type Operation, type Profile, type Analysis } from './domain';

const pairs = [
  ['Vitality', 'NAVI'], ['Team Spirit', 'Team Liquid'], ['FaZe', 'G2'], ['BetBoom', 'Tundra'],
  ['MOUZ', 'Spirit'], ['FURIA', 'The MongolZ'], ['PARIVISION', 'Team Falcons'], ['Aurora', 'HEROIC']
];
const relative = (days: number, hour = 18) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
export function demoAnalysis(index: number): Analysis {
  const left = [63, 54, 41, 58, 46, 70, 64, 48][index % 8];
  return { left, right: 100 - left, pick: left >= 50 ? 'left' : 'right',
    reason: 'Учебный прогноз на основе демонстрационного сценария. В условной серии преимущество определяют стабильность состава и форма команды на последних картах.',
    uncertainty: ['Небольшая выборка условных встреч', 'Доступность карт может повлиять на результат'],
    missing: ['Пики и баны', 'Подтверждённые составы'] };
}
export function seedDemo(): Profile {
  const profile = emptyProfile();
  const accountId = 'demo-rub';
  profile.accounts.push({ id: accountId, name: 'Основной банкролл', currency: 'RUB', opening: 10_000_000, created: relative(-26) });
  const payouts = [1000, -800, 1500, 3200, -1000, 2300, -900, 1100, 1750, -500, 3000, -1800, 800, 1100, 2500, -320, 600, 900, 2700, -600, 1800, 3800, -450, 1150, 1250];
  const sizes = [5000, 3000, 4000, 2500, 2000, 1500, 1000];
  for (let day = 0, index = 0; day < 25; day++) {
    const n = day < 11 ? 6 : 5;
    let used = 0;
    for (let slot = 0; slot < n; slot++, index++) {
      const fixture = pairs[(135 - index) % pairs.length];
      const isDota = fixture[0] === 'Team Spirit' || fixture[0] === 'BetBoom' || fixture[0] === 'PARIVISION';
      const game = isDota ? 'Dota 2' : 'CS2';
      const base = sizes[(index * 5 + 6) % sizes.length];
      const last = slot === n - 1;
      const result = last ? payouts[day] - used : (index % 9 < 6 ? Math.round(base * (0.53 + (index % 5) * 0.05)) : -base);
      const stake = result < 0 ? -result : base;
      used += result;
      profile.operations.push({
        id: 'demo-op-' + index, accountId, kind: 'bet', date: relative(day - 24, 10 + slot),
        game, match: fixture.join(' vs '), provider: 'Демо-источник', amount: stake * 100, payout: (stake + result) * 100,
        odds: (result > 0 ? Math.max(1.01, 1 + result / stake) : 1.65 + (index % 6) * 0.07).toFixed(2), status: result > 0 ? 'win' : result < 0 ? 'loss' : 'refund',
        note: 'Демонстрационная операция', removed: false
      } satisfies Operation);
    }
  }
  for (let i = 0; i < 32; i++) {
    const fixture = pairs[i % pairs.length];
    const game = [1, 3, 6].includes(i % 8) ? 'Dota 2' : 'CS2';
    const starts = relative(i < 4 ? i + 1 : i < 6 ? 0 : 5 - i, i < 4 ? 15 + i : 11 + i % 8);
    const teams: Match['teams'] = fixture.map(name => ({id: name.toLowerCase().replace(/ /g, '-'), name})) as Match['teams'];
    const status = i < 4 ? 'upcoming' : i < 6 ? 'live' : 'finished';
    const winner = status === 'finished' ? teams[(i % 5 === 0 || i % 3 === 0) ? 1 : 0].id : undefined;
    const match: Match = { id: 'demo-match-' + i, game, tournament: game === 'CS2' ? ['IEM Katowice', 'BLAST Open', 'PGL Major'][i % 3] : ['DreamLeague', 'ESL One', 'The International'][i % 3],
      stage: ['Групповой этап', 'Плей-офф', 'Полуфинал'][i % 3], tier: 'Tier-1 · Демо', format: i % 7 === 0 ? 5 : 3, starts, updated: relative(0, 9), status, teams,
      score: status === 'finished' ? winner === teams[0].id ? [2, i % 2] : [i % 2, 2] : status === 'live' ? [1, 0] : [0, 0],
      winner, source: 'Демо-данные', odds: [{ provider: 'Демонстрационный источник', left: 1.65 + i % 4 / 10, right: 2.10 + i % 3 / 10, market: 'Победитель серии', date: relative(0, 9) }] };
    profile.matches.push(match);
    if (i >= 6) profile.predictions[match.id] = { analysis: demoAnalysis(i), model: 'Демонстрационный сценарий', version: 'demo-1',
      date: relative(4 - i, 8), snapshot: { ...match, updated: relative(4 - i, 8), status: 'upcoming', score: [0, 0], winner: undefined, odds: [] },
      human: { team: teams[i % 4 === 0 ? 1 : 0].id, date: relative(4 - i, 9) } };
  }
  profile.notices.push({ id: 'demo-notice', title: 'Демонстрационный режим', text: 'Все матчи, прогнозы и финансовые записи в этом режиме являются примерами.', date: new Date().toISOString() });
  return profile;
}
