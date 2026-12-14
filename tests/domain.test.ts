import { describe, expect, it } from 'vitest';
import { analysisSchema, comparisons, delta, financials, filterDate, initial, localDay, lockHuman, operationSchema, parseMoney, profit, rootSchema, setOperation, type Operation } from '../src/domain';
import { demoAnalysis, seedDemo } from '../src/demo';
import { pandaMatches } from '../src/providers';
import { mergeMatchUpdate, saveMatchResult } from '../src/match-results';
import { parsePrice, saveOpeningLine, virtualBet } from '../src/duel';

const date = '2026-01-08T10:00:00.000Z';
const deposit: Operation = { id: 'one', accountId: 'rub', kind: 'deposit', date, game: 'CS2', amount: 14000, payout: 0,
  match: '', provider: '', odds: '', status: 'pending', note: '', removed: false };
const bet: Operation = { ...deposit, id: 'two', kind: 'bet', amount: 100000, payout: 180000, status: 'win' };
const rub = { id: 'rub', name: 'RUB', currency: 'RUB', opening: 1_000_000, created: date } as const;

it('сравнивает архивные прогнозы и рассчитывает 500 рублей только по линии до драфта', () => {
  const profile = initial().profiles.real;
  const starts = '2026-01-08T09:00:00.000Z';
  saveMatchResult(profile, { game: 'Dota 2', tournament: 'Турнир', teams: ['Первая', 'Вторая'], starts, format: 3 }, { score: [0, 2] }, date);
  const [match] = profile.matches;
  const [left, right] = match.teams;
  match.chatPicks = { human: left.id, ai: right.id, date };
  const [comparison] = comparisons(profile);
  expect(comparison).toMatchObject({ human: false, ai: true, calibration: undefined });
  expect(virtualBet(match, comparison.picks, true)).toEqual({ human: 0, ai: undefined });
  const draftStarts = '2026-01-08T08:55:00.000Z';
  const line = { date: draftStarts, provider: 'Test', url: 'https://example.com/line', draftStarts,
    prices: { [left.id]: parsePrice('1,6'), [right.id]: parsePrice('2.3123') } };
  expect(() => saveOpeningLine(profile, match.id, line)).toThrow('до первого драфта');
  saveOpeningLine(profile, match.id, { ...line, date: '2026-01-08T08:54:59.000Z' });
  expect(virtualBet(match, comparison.picks, true)).toEqual({ human: 0, ai: 115615 });
  expect(virtualBet(match, comparison.picks, false)).toBeUndefined();
  expect(profile.operations).toEqual([]);
});

it('сохраняет ручной результат и выбор команд при обновлении порядка команд', () => {
  const profile = initial().profiles.real;
  const fixture = { game: 'CS2' as const, tournament: 'Турнир', teams: ['Первая', 'Вторая'] as [string, string],
    starts: '2026-01-08T09:00:00.000Z', format: 3 };
  expect(() => saveMatchResult(profile, fixture, { score: [1, 1] }, date)).toThrow('BO3');
  const url = 'https://example.com/result';
  saveMatchResult(profile, fixture, { score: [2, 0], url }, date);
  const first = profile.matches[0];
  const [left, right] = first.teams;
  const chatPicks = { date, human: left.id, ai: right.id };
  saveMatchResult(profile, first.id, { score: [2, 1], url }, date);
  expect(profile.matches).toHaveLength(1);
  expect(profile.audit.at(-1)?.action).toContain('ранее 2:0');
  const merged = mergeMatchUpdate({ ...profile.matches[0], chatPicks },
    { ...first, teams: [right, left], score: [2, 0], winner: right.id });
  expect(merged).toMatchObject({ score: [1, 2], winner: left.id, resultEntry: { url }, chatPicks });
});

describe('расчёт журнала', () => {
  it('хранит точные суммы и учитывает разрядность валюты', () => {
    expect(parseMoney('1 234,56', 'RUB')).toBe(123456);
    expect(parseMoney('1200', 'JPY')).toBe(1200);
    expect(() => parseMoney('2.34', 'JPY')).toThrow();
    expect(() => parseMoney('1,001', 'EUR')).toThrow();
    expect(() => parseMoney('1e3', 'RUB')).toThrow();
  });
  it('учитывает только фактические выплаты', () => {
    expect(profit(bet)).toBe(80000);
    expect(profit({ ...bet, status: 'loss', payout: 0 })).toBe(-100000);
    expect(profit({ ...bet, status: 'refund', payout: 100000 })).toBe(0);
    expect(profit({ ...bet, status: 'partial', payout: 45000 })).toBe(-55000);
    expect(profit({ ...bet, status: 'cashout', payout: 52500 })).toBe(-47500);
    expect(delta({ ...bet, status: 'pending', payout: 0 })).toBe(-100000);
    expect(delta({ ...bet, status: 'cancelled', payout: 0 })).toBe(0);
    expect(operationSchema.safeParse({ ...bet, status: 'refund', payout: 0 }).success).toBe(false);
  });
  it('исправляет или отменяет существующую запись с аудитом', () => {
    const profile = initial().profiles.real;
    profile.accounts.push(rub);
    setOperation(profile, deposit, false);
    expect(() => setOperation(profile, deposit, false)).toThrow('уже существует');
    setOperation(profile, { ...deposit, amount: 20000 }, true);
    expect(profile.operations).toHaveLength(1);
    expect(financials(profile.accounts, profile.operations, profile.operations, 'UTC').balance).toBe(1020000);
    setOperation(profile, { ...deposit, amount: 20000, removed: true }, true);
    expect(financials(profile.accounts, profile.operations, profile.operations, 'UTC').balance).toBe(rub.opening);
    expect(profile.audit.map(x => x.before?.amount)).toEqual([undefined, 14000, 20000]);
  });
  it('считает ROI отдельно от пополнений, выводов и открытых ставок', () => {
    const rows = [deposit, bet, { ...deposit, id: 'three', kind: 'withdrawal', amount: 5000 } as const,
      { ...bet, id: 'four', status: 'pending', payout: 0 } as const];
    expect(financials([rub], rows, rows, 'UTC')).toMatchObject({ balance: 989000, roi: 80, net: 80000, payout: 180000, pending: 100000, bets: 1 });
    expect(financials([rub], rows, [deposit], 'UTC').roi).toBeNull();
  });
  it('сохраняет демо и реальные данные независимо', () => {
    const root = initial();
    root.profiles.demo = seedDemo();
    const validated = rootSchema.parse(root);
    expect(validated.profiles.demo.operations).toHaveLength(136);
    expect(validated.profiles.real.operations).toHaveLength(0);
  });
  it('фильтрует календарный день в указанном часовом поясе', () => {
    expect(localDay('2026-01-08T22:00:00.000Z', 'Europe/Moscow')).toBe('2026-01-09');
    expect(filterDate('2026-01-08T22:00:00.000Z', '1', 'Europe/Moscow', '', '', '2026-01-09T12:00:00.000Z')).toBe(true);
  });
});

describe('Human vs AI', () => {
  it('проверяет вероятности и сохраняет единственный выбор пользователя', () => {
    const profile = seedDemo();
    const match = profile.matches[0];
    const before = new Date(Date.parse(match.starts) - 1000).toISOString();
    const dayBefore = new Date(Date.parse(match.starts) - 2000).toISOString();
    const analysis = demoAnalysis(0);
    expect(analysisSchema.safeParse({ ...analysis, right: 3 }).success).toBe(false);
    expect(analysisSchema.safeParse({ ...analysis, pick: 'right' }).success).toBe(false);
    profile.predictions[match.id] = { analysis, model: 'Demo', version: 'demo-1', date: dayBefore, snapshot: match };
    expect(() => lockHuman(profile, match.id, match.teams[0].id, match.starts)).toThrow();
    lockHuman(profile, match.id, match.teams[0].id, before);
    expect(() => lockHuman(profile, match.id, match.teams[1].id, before)).toThrow();
    expect(profile.predictions[match.id].human?.team).toBe(match.teams[0].id);
    const count = comparisons(profile).length;
    match.status = 'finished';
    match.winner = match.teams[0].id;
    const updated = comparisons(profile);
    expect(updated).toHaveLength(count + 1);
    expect(updated.find(row => row.match.id === match.id)).toMatchObject({ human: true, ai: true, calibration: { brier: (0.63 - 1) ** 2 } });
    match.status = 'cancelled';
    expect(comparisons(profile)).toHaveLength(count);
  });
  it('не блокирует повторную загрузку матча, но отклоняет фиксацию после переноса', () => {
    const profile = seedDemo();
    const match = profile.matches[0];
    profile.predictions[match.id] = { analysis: demoAnalysis(0), model:'Demo', version:'demo-1', date, snapshot: { ...match, starts: date } };
    expect(() => lockHuman(profile, match.id, match.teams[0].id, '2026-01-08T11:00:00.000Z')).toThrow();
  });
  it('нормализует данные PandaScore и не изобретает ссылки или цены', () => {
    const source = { id: 8, status: 'finished', begin_at: date, number_of_games: 3,
      opponents: [{ opponent: { id: 1, name: 'Left', image_url: 'javascript:alert(1)' } }, { opponent: { id: 2, name: 'Right' } }],
      league: { name: 'Example' }, tournament: { id: 123, name: 'Final', tier: 's' }, winner_id: 1,
      results: [{ team_id:1, score:2 },{ team_id:2, score:1 }] };
    const rows = pandaMatches([{ game: 'csgo', rows: [source, source, {}] }], '', date);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ game: 'CS2', winner: '1', score: [2,1], tier: 'Tier-1 · PandaScore', odds: [] });
    expect(rows[0].teams[0].logo).toBeUndefined();
  });
});
