import { z } from 'zod';
import { matchSchema, now, type Match } from './domain';

const identifier = z.union([z.number(), z.string()]).transform(String);
const providerTeam = z.object({ id: identifier, name: z.string().max(250), image_url: z.string().nullish() });
const remoteMatch = z.object({
  forfeit: z.boolean().nullish(),
  id: identifier, status: z.string(), end_at:z.string().nullish(), begin_at: z.string().nullish(), scheduled_at: z.string().nullish(),
  number_of_games: z.number().nullish(), opponents: z.array(z.object({ opponent: providerTeam })).max(2),
  league: z.object({ name: z.string().max(160), url: z.string().nullish() }),
  serie: z.object({ full_name: z.string().max(250).nullish() }).nullish(),
  tournament: z.object({ name: z.string().max(250), id: identifier, tier: z.string().nullish() }).nullish(),
  results: z.array(z.object({ team_id: identifier, score: z.number().int().min(0) })).nullish(),
  winner_id: identifier.nullish()
});
const statuses = { not_started: 'upcoming', running: 'live', finished: 'finished', canceled: 'cancelled', postponed: 'postponed' } as const;
function https(value?: string | null) {
  try { const url = new URL(value ?? ''); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; }
  catch { return undefined; }
}

export function pandaMatches(groups: { game: string; rows: unknown[] }[], localTiers: string, fetchedAt = now()) {
  const local = new Set(localTiers.split(/[\r\n,]+/).map(x => x.trim()).filter(Boolean));
  const result = new Map<string, Match>();
  for (const {game, rows} of groups) for (const raw of rows) {
    const parsed = remoteMatch.safeParse(raw);
    if (!parsed.success) continue;
    const m = parsed.data;
    const status = statuses[m.status as keyof typeof statuses];
    const starts = m.begin_at ?? m.scheduled_at;
    if (!status || !starts || m.opponents.length !== 2 || !Number.isFinite(Date.parse(starts))) continue;
    const tier = local.has(m.tournament?.id ?? '') ? 'Tier-1 · локальный список'
      : /^(s|tier[- ]?1)$/i.test(m.tournament?.tier ?? '') ? 'Tier-1 · PandaScore' : m.tournament?.tier ? 'Тир ' + m.tournament.tier.toUpperCase() + ' · PandaScore' : 'Тир не указан';
    const candidate = matchSchema.safeParse({
      id: 'panda-' + m.id, game: game === 'csgo' ? 'CS2' : 'Dota 2', tournament: (m.serie?.full_name || m.league.name).slice(0,250),
      stage: m.tournament?.name ?? '', tier, format: m.number_of_games || 3, starts: new Date(starts).toISOString(),
      status, forfeit:m.forfeit??undefined, ended:m.end_at&&Number.isFinite(Date.parse(m.end_at))?new Date(m.end_at).toISOString():undefined, updated: fetchedAt, teams: m.opponents.map(x => ({ id: x.opponent.id, name: x.opponent.name, logo: https(x.opponent.image_url) })),
      score: m.opponents.map(x => m.results?.find(row => row.team_id === x.opponent.id)?.score ?? 0),
      winner: m.winner_id ?? undefined, source: m.tournament ? 'PandaScore · турнир ' + m.tournament.id : 'PandaScore',
      url: https(m.league.url), odds: []
    });
    if (candidate.success) result.set(candidate.data.id, candidate.data);
  }
  return [...result.values()];
}

export function reclassify(match: Match, list: string): Match {
  const id = match.source.match(/^PandaScore · турнир (.+)$/)?.[1];
  if (!id) return match;
  const local = new Set(list.split(/[\r\n,]+/).map(x => x.trim()).filter(Boolean));
  if (local.has(id)) return { ...match, tier: 'Tier-1 · локальный список' };
  return match.tier === 'Tier-1 · локальный список' ? { ...match, tier: 'Тир не указан' } : match;
}
