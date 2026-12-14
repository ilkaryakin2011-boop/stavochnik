import { now, openingLineSchema, uid, type Match, type Profile } from './domain';
import type { z } from 'zod';

type OpeningLine = z.infer<typeof openingLineSchema>;
export const virtualStake = 50_000;

export function parsePrice(raw: string) {
  const normalized = raw.trim().replace(',', '.');
  if (!/^\d{1,4}(?:\.\d{1,4})?$/.test(normalized)) throw Error('Введите коэффициент с точностью до четырёх знаков');
  const [whole, fraction = ''] = normalized.split('.');
  const price = Number(whole + fraction.padEnd(4, '0'));
  if (price <= 10_000 || price > 10_000_000) throw Error('Введите коэффициент больше 1 и не больше 1000');
  return price;
}

export function openingLine(match: Match, line = match.openingLine) {
  if (!line || match.teams.some(team => !line.prices[team.id])) return;
  const cutoff = match.game === 'Dota 2' ? line.draftStarts : match.starts;
  if (cutoff && Date.parse(line.date) < Date.parse(cutoff) && Date.parse(line.date) <= Date.parse(match.starts)) return line;
}

export function saveOpeningLine(profile: Profile, id: string, input: OpeningLine) {
  const match = profile.matches.find(match => match.id === id);
  if (!match) throw Error('Матч не найден');
  const parsed = openingLineSchema.safeParse(input);
  if (!parsed.success) throw Error('Проверьте время, коэффициенты и HTTPS-ссылку на источник');
  if (!openingLine(match, parsed.data)) throw Error(match.game === 'Dota 2'
    ? 'Снимок линии должен быть сделан до первого драфта и старта матча'
    : 'Снимок линии должен быть сделан до старта матча');
  if (Date.parse(parsed.data.date) > Date.now()) throw Error('Время снимка ещё не наступило');
  match.openingLine = parsed.data;
  profile.audit.push({ id: uid(), date: now(), action: ('Внесена предматчевая линия · ' + match.teams.map(team => team.name).join(' — ')).slice(0, 250) });
}

export function virtualBet(match: Match, picks: { human: string; ai: string }, complete: boolean) {
  if (!complete) return;
  const line = openingLine(match);
  const payout = (team: string) => match.winner !== team ? 0
    : line ? Math.floor((virtualStake * line.prices[team] + 5000) / 10_000) : undefined;
  return { human: payout(picks.human), ai: payout(picks.ai) };
}
