import {mapResult} from './map-model';
import { z } from 'zod';

export const games = ['CS2', 'Dota 2'] as const;
export const currencies = ['RUB', 'USD', 'EUR', 'GBP', 'JPY'] as const;
export const statuses = ['pending', 'win', 'loss', 'refund', 'partial', 'cashout', 'cancelled'] as const;
export const labels = { pending: 'Ожидает результата', win: 'Выигрыш', loss: 'Проигрыш', refund: 'Возврат', partial: 'Частичный расчёт', cashout: 'Досрочный расчёт', cancelled: 'Отменено' };
export const kinds = { bet: 'Ставка', deposit: 'Пополнение', withdrawal: 'Вывод', expense: 'Расход' };
export type Game = typeof games[number];
export type Currency = typeof currencies[number];
export type Kind = keyof typeof kinds;
export type Status = typeof statuses[number];
const short = z.string().max(250);
const id = z.string().min(1).max(100);
const date = z.iso.datetime();
const minor = z.number().int().min(0).max(100_000_000_000);
const httpUrl = z.url({ protocol: /^https$/ }).max(2048);
export const accountSchema = z.object({ id, name: short.min(1), currency: z.enum(currencies), opening: minor, created: date });
export const cardSchema = z.object({ id, accountId: id, name: short.min(1), last4: z.string().regex(/^[0-9]{4}$/) });
export const operationSchema = z.object({
  id, accountId: id, kind: z.enum(['bet', 'deposit', 'withdrawal', 'expense']), date,
  game: z.enum(games), match: short, provider: short, amount: minor.min(1), payout: minor,
  odds: z.string().regex(/^(?:[0-9]{1,5}(?:\.[0-9]{1,4})?)?$/), status: z.enum(statuses),
  note: z.string().max(2000), removed: z.boolean()
}).superRefine((entry, ctx) => {
  const valid = entry.kind !== 'bet' ? entry.payout === 0 && entry.status === 'pending'
    : entry.status === 'loss' || entry.status === 'pending' || entry.status === 'cancelled' ? entry.payout === 0
    : entry.status === 'refund' ? entry.payout === entry.amount
    : entry.status === 'win' ? entry.payout > entry.amount : true;
  if (!valid) ctx.addIssue({ code: 'custom', message: 'Выплата не соответствует статусу', path: ['payout'] });
  if (entry.kind === 'bet' && entry.odds && Number(entry.odds) <= 1) ctx.addIssue({ code: 'custom', message: 'Коэффициент должен быть больше 1', path: ['odds'] });
});
export type Account = z.infer<typeof accountSchema>;
export type Operation = z.infer<typeof operationSchema>;
const team = z.object({ id, name: short, logo: httpUrl.optional() });
const clubPlayer = z.object({name:short, pandaId:id.optional()});
export type ClubPlayer = z.infer<typeof clubPlayer>;
const pregameSquad = z.object({team:id, fetched:date, seen:date, players:z.array(clubPlayer).length(5)});
export const odds = z.object({ provider: short, left: z.number().min(1), right: z.number().min(1), market: short, date, observed:date.optional(), url: httpUrl.optional() });
export const openingLineSchema = z.object({
  provider: short.min(1), url: httpUrl, date, draftStarts: date.optional(),
  prices: z.record(id, z.number().int().min(10001).max(10_000_000))
});
export const matchSchema = z.object({
  squads: z.array(pregameSquad).max(2).optional(), forfeit: z.boolean().optional(),
  id, game: z.enum(games), tournament: short, stage: short, tier: short, format: z.number().int().min(1).max(9),
  starts: date, ended:date.optional(), updated: date, status: z.enum(['upcoming', 'live', 'finished', 'cancelled', 'postponed']),
  teams: z.tuple([team, team]), score: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
  winner: id.optional(), source: short, url: httpUrl.optional(), odds: z.array(odds).max(20),
  resultEntry: z.object({ date, url: httpUrl.optional() }).optional(),
  chatPicks: z.object({ date, human: id, ai: id }).optional(),
  veto:z.array(z.object({map:short,action:z.enum(['ban','pick','decider']),team:short})).max(12).optional(),
  dustUrl:httpUrl.optional(),
  drafts:z.array(z.object({number:z.number().int().positive(),steamId:id,heroes:z.tuple([z.array(short).length(5),z.array(short).length(5)]),radiant:id,live:z.boolean(),seen:date})).max(9).optional(),
  reports:z.array(z.object({model:short.optional(),number:z.number().int().positive(),key:short,created:date,first:id,left:z.number().int().min(0).max(100),reason:z.string().max(800),minutes:z.number().nullable(),thresholds:z.array(z.number()).length(3).nullable()})).max(9).optional(),
  mapResults:z.array(z.object({number:z.number().int().min(1).max(9),winner:id,seconds:z.number().positive().optional(),radiant:id.optional(),
    map:short.optional(),score:z.tuple([z.number().int().nonnegative(),z.number().int().nonnegative()]).optional(),
    source:z.enum(['OpenDota','Dust2.us'])})).max(9).optional(),
  maps:z.array(mapResult).max(9).optional(), openingLine: openingLineSchema.optional()
});
export type Match = z.infer<typeof matchSchema>;
export const analysisSchema = z.object({
  left: z.number().int().min(0).max(100), right: z.number().int().min(0).max(100),
  pick: z.enum(['left', 'right']), reason: z.string().min(1).max(3000),
  uncertainty: z.array(short).max(12), missing: z.array(short).max(12)
}).refine(value => value.left + value.right === 100 && (value.pick === 'left' ? value.left >= value.right : value.right >= value.left), 'Проверьте вероятности и выбранную команду');
export type Analysis = z.infer<typeof analysisSchema>;
const humanPick = z.object({ team: id, date });
export const manualVersion = 'chatgpt-manual-1';
const manualDraft = z.object({ snapshot: matchSchema, human: humanPick, prompt: z.string().max(14000) });
const rosterSide = z.object({team:short, players:z.array(short).max(5), source:short, teamKnown:z.boolean(), playersKnown:z.number().int().min(0).max(5)});
const predictionSchema = z.object({
  roster: z.object({left:z.number().min(0).max(100),sides:z.tuple([rosterSide,rosterSide]),
    live:z.object({baseLeft:z.number().min(0).max(100),series:z.number().int().positive(),
      latest:date,teamSeries:z.tuple([z.number().int().nonnegative(),z.number().int().nonnegative()])}).optional()
  }).optional(),
  model: short, version: short, date, snapshot: matchSchema, analysis: analysisSchema,
  human: humanPick.optional(), prompt: z.string().max(14000).optional()
});
export type Prediction = z.infer<typeof predictionSchema>;
const timeZone = short.refine(value => { try { new Intl.DateTimeFormat('ru', { timeZone: value }); return true; } catch { return false; } });
export const settingsSchema = z.object({
  rosterLearning: z.boolean().optional(),
  currency: z.enum(currencies), timezone: timeZone, clock24: z.boolean(), collapsed: z.boolean(), compact: z.boolean(),
  launchMotion:z.boolean().default(true), compareHuman:z.boolean().default(true),
  apiEnabled:z.boolean().optional(),
  codexLimit:z.number().int().min(1).max(50).optional(), codexGames:z.array(z.enum(games)).max(2).optional(),
  motion: z.boolean(), hideOdds: z.boolean(), disableAI: z.boolean(), notifications: z.boolean(), autoMaps:z.enum(['off','top','all']).optional(), aiLimit: z.number().int().min(1).max(50),
  interval: z.number().int().min(2).max(120), model: short, tierOnly: z.boolean(), tierList: z.string().max(5000),
  spendLimit: minor, lossLimit: minor, scale: z.number().int().min(85).max(125)
});
export const defaultSettings = {
  currency: 'RUB', timezone: 'Europe/Moscow', clock24: true, collapsed: false, compact: false, motion: true, launchMotion:true, compareHuman:true, hideOdds: false,
  disableAI: false, notifications: true, aiLimit: 5, interval: 10, model: '', tierOnly: true, tierList: '', spendLimit: 0, lossLimit: 0, scale: 100
} satisfies z.infer<typeof settingsSchema>;
export const profileSchema = z.object({
  accounts: z.array(accountSchema).max(1000), cards: z.array(cardSchema).max(2000),
  operations: z.array(operationSchema).max(15000), matches: z.array(matchSchema).max(6000),
  predictions: z.record(id, predictionSchema), manualDrafts: z.record(id, manualDraft).default({}), favorites: z.array(id).max(6000),
  audit: z.array(z.object({ id, date, action: short, before: operationSchema.optional(), after: operationSchema.optional() })).max(25000),
  notices: z.array(z.object({ id, title: short, text: z.string().max(600), date })).max(80),
  scouting:z.record(id,z.object({
    fetched:date,roster:z.array(short).max(12),members:z.array(clubPlayer).max(12).optional(),
    rows:z.array(z.object({id,starts:date,end:date,games:z.array(z.object({won:z.boolean(),seconds:z.number().positive().optional()})).max(9).optional(),opponent:id,against:short,won:z.boolean(),tier:short,score:z.tuple([z.number(),z.number()])})).max(30)
  })).optional(),
  apiUsage:z.array(z.object({date,model:short,input:z.number().int().nonnegative(),output:z.number().int().nonnegative()})).max(2000).optional(),
  mapAttempts:z.array(z.object({key:short,date})).max(100).optional(),
  attempts: z.array(date).max(200), refreshed: date.nullable()
}).superRefine((data, ctx) => {
  const accounts = new Set(data.accounts.map(account => account.id));
  const unique = [data.accounts, data.cards, data.operations, data.matches, data.audit, data.notices]
    .every(rows => new Set(rows.map(row => row.id)).size === rows.length);
  const links = [...data.cards, ...data.operations].every(row => accounts.has(row.accountId));
  const predictions = Object.entries(data.predictions).every(([key, p]) => key === p.snapshot.id
    && p.snapshot.status === 'upcoming' && p.date < p.snapshot.starts
    && (!p.human || (p.human.date < p.snapshot.starts && (p.version === manualVersion ? p.human.date <= p.date : p.human.date >= p.date)
      && p.snapshot.teams.some(team => team.id === p.human?.team)))
    && (p.version !== manualVersion || Boolean(p.human && p.prompt)));
  const drafts = Object.entries(data.manualDrafts).every(([key, draft]) => key === draft.snapshot.id && !data.predictions[key]
    && draft.snapshot.status === 'upcoming' && draft.human.date < draft.snapshot.starts && draft.snapshot.teams.some(team => team.id === draft.human.team));
  if (!unique || !links || !predictions || !drafts) ctx.addIssue({ code: 'custom', message: 'Нарушена целостность записей' });
});
export type Profile = z.infer<typeof profileSchema>;
export const rootSchema = z.object({
  version: z.literal(1), mode: z.enum(['real', 'demo']), onboarded: z.boolean(), demoSeeded: z.boolean(),
  settings: settingsSchema, enabled: z.array(z.enum(games)).max(2), profiles: z.object({ real: profileSchema, demo: profileSchema })
});
export type Root = z.infer<typeof rootSchema>;
export type Settings = Root['settings'];
export const emptyProfile = (): Profile => ({ accounts: [], cards: [], operations: [], matches: [], predictions: {}, manualDrafts: {}, favorites: [], audit: [], notices: [], attempts: [], refreshed: null });
export const initial = (): Root => ({ version: 1, mode: 'real', onboarded: false, demoSeeded: false, settings: { ...defaultSettings }, enabled: [...games], profiles: { real: emptyProfile(), demo: emptyProfile() } });
export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();

export function parseMoney(input: string, currency: Currency) {
  const digits = currency === 'JPY' ? 0 : 2;
  const [whole, fraction = '', overflow] = input.trim().replace(/\s/g, '').replace(',', '.').split('.');
  if (overflow !== undefined || !/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > digits) throw Error('Введите сумму в формате валюты');
  return minor.parse(Number(whole + fraction.padEnd(digits, '0')));
}

export function asInput(amount: number, currency: Currency) {
  if (currency === 'JPY') return String(amount);
  return (amount / 100).toFixed(2);
}

export function money(amount: number, currency: Currency, signed = false) {
  const digits = currency === 'JPY' || amount % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: digits, minimumFractionDigits: digits, signDisplay: signed ? 'exceptZero' : 'auto' })
    .format(amount / (currency === 'JPY' ? 1 : 100));
}
export const percent = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value) + '%';
export const settled = (op: Operation) => op.kind === 'bet' && !op.removed && op.status !== 'pending' && op.status !== 'cancelled';
export const profit = (op: Operation) => settled(op) ? op.payout - op.amount : 0;
export function delta(op: Operation) {
  if (op.removed || (op.kind === 'bet' && op.status === 'cancelled')) return 0;
  if (op.kind === 'deposit') return op.amount;
  if (op.kind !== 'bet') return -op.amount;
  return op.payout - op.amount;
}
export function localDay(date: string, zone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(date));
}
export function displayDate(date: string, settings: Settings, includeTime = true) {
  return new Intl.DateTimeFormat('ru-RU', { timeZone: settings.timezone, day: 'numeric', month: 'short',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit', hour12: !settings.clock24 } : {}) }).format(new Date(date));
}
export function localInput(date: string, seconds = false) {
  const value = new Date(date);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, seconds ? 19 : 16);
}
export function filterDate(date: string, period: string, zone: string, from = '', to = '', clock = now()) {
  const day = localDay(date, zone);
  if (period === 'all') return true;
  if (period === 'custom') return (!from || day >= from) && (!to || day <= to);
  const end = localDay(clock, zone);
  const start = new Date(end + 'T12:00:00Z');
  start.setUTCDate(start.getUTCDate() - (Number(period) - 1));
  return day >= start.toISOString().slice(0, 10) && day <= end;
}

export function financials(accounts: Account[], all: Operation[], selected: Operation[], zone: string) {
  const bets = selected.filter(settled);
  const sum = (rows: Operation[], pick: (entry: Operation) => number) => rows.reduce((a, b) => a + pick(b), 0);
  const opening = accounts.reduce((value, account) => value + account.opening, 0);
  const balance = opening + sum(all, delta);
  const stake = sum(bets, x => x.amount);
  const net = sum(bets, profit);
  const payout = sum(bets, x => x.payout);
  const wins = bets.filter(x => x.status === 'win').length;
  const losses = bets.filter(x => x.status === 'loss').length;
  const activated = new Set(selected.map(x => x.id));
  const daily = new Map<string, { day: string, balance: number, profit: number, deposits: number, withdrawals: number, expenses: number }>();
  const events = accounts.map(account => ({ date: account.created, account })).concat([]);
  const timeline = [...events, ...all.map(operation => ({ date: operation.date, operation }))].sort((a, b) => a.date.localeCompare(b.date));
  let running = 0, runningProfit = 0, deposits = 0, withdrawals = 0, expenses = 0;
  const firstDay = selected.length ? selected.reduce((first, entry) => entry.date < first ? entry.date : first, selected[0].date) : '';
  const lastDay = selected.length ? selected.reduce((last, entry) => entry.date > last ? entry.date : last, selected[0].date) : '';
  for (const event of timeline) {
    if ('account' in event) running += event.account.opening;
    else {
      const row = event.operation;
      running += delta(row);
      if (activated.has(row.id)) {
        runningProfit += profit(row);
        if (row.kind === 'deposit') deposits += row.amount;
        if (row.kind === 'withdrawal') withdrawals += row.amount;
        if (row.kind === 'expense') expenses += row.amount;
      }
    }
    const day = localDay(event.date, zone);
    if (!firstDay || (day >= localDay(firstDay, zone) && day <= localDay(lastDay, zone))) daily.set(day, { day, balance: running, profit: runningProfit, deposits, withdrawals, expenses });
  }
  return { balance, net, stake, payout, wins, losses, bets: bets.length, roi: stake ? 100 * net / stake : null,
    pending: sum(selected.filter(x => x.kind === 'bet' && x.status === 'pending'), x => x.amount),
    deposit: sum(selected.filter(x => x.kind === 'deposit'), x => x.amount),
    withdrawal: sum(selected.filter(x => x.kind === 'withdrawal'), x => x.amount),
    loss: -sum(bets.filter(x => profit(x) < 0), profit), gain: sum(bets.filter(x => profit(x) > 0), profit), points: [...daily.values()] };
}

export function setOperation(profile: Profile, data: Operation, editing: boolean) {
  const row = operationSchema.parse(data);
  const before = profile.operations.find(x => x.id === row.id);
  if (editing && !before) throw Error('Операция недоступна');
  if (!editing && before) throw Error('Операция уже существует');
  if (!profile.accounts.some(x => x.id === row.accountId)) throw Error('Счёт не найден');
  profile.operations = before ? profile.operations.map(x => x.id === row.id ? row : x) : [...profile.operations, row];
  profile.audit.push({ id: uid(), date: now(), action: row.removed ? 'Операция отменена' : before ? 'Операция исправлена' : 'Операция добавлена', before, after: row });
}
export function canPredict(match: Match, clock = now()) {
  return match.status === 'upcoming' && match.starts > clock;
}
export function lockHuman(profile: Profile, matchId: string, team: string, clock = now()) {
  const current = profile.matches.find(x => x.id === matchId);
  const locked = profile.predictions[matchId];
  if (!current || !locked || locked.human || !canPredict(current, clock) || current.starts !== locked.snapshot.starts || clock < locked.date || !locked.snapshot.teams.some(x => x.id === team)) throw Error('Фиксация прогноза недоступна');
  locked.human = { team, date: clock };
  profile.audit.push({ id: uid(), date: clock, action: 'Прогноз пользователя зафиксирован' });
}
export function comparisons(profile: Profile) {
  return profile.matches.flatMap(match => {
    const p = profile.predictions[match.id];
    const winner = match.winner;
    const picks = pairedPicks(match, p);
    if (match.status !== 'finished' || !winner || !match.teams.some(team => team.id === winner) || !picks) return [];
    const probability = !match.chatPicks && p ? p.analysis.left / 100 : undefined;
    const observed = probability !== undefined && p ? Number(p.snapshot.teams[0].id === winner) : undefined;
    const calibration = probability !== undefined && observed !== undefined ? { probability, observed, brier: (probability - observed) ** 2 } : undefined;
    return [{ match, picks, human: picks.human === winner, ai: picks.ai === winner, calibration }];
  }).sort((a, b) => a.match.starts.localeCompare(b.match.starts));
}

export function pairedPicks(match: Match, prediction?: Prediction) {
  const picks = match.chatPicks ?? (prediction?.human && {
    human: prediction.human.team,
    ai: prediction.snapshot.teams[prediction.analysis.pick === 'left' ? 0 : 1].id
  });
  if (picks && match.teams.some(team => team.id === picks.human) && match.teams.some(team => team.id === picks.ai)) {
    return { human: picks.human, ai: picks.ai };
  }
}
