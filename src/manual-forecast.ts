import { z } from 'zod';
import { analysisSchema, canPredict, manualVersion, now, uid, type Match, type Profile } from './domain';

const envelope = z.object({ matchId: z.string(), starts: z.string(), analysis: analysisSchema });

export function sameFixture(a: Match, b: Match) {
  return a.id === b.id && a.starts === b.starts && a.teams.every((team, index) => team.id === b.teams[index].id);
}

export function startManualForecast(profile: Profile, matchId: string, team: string, clock = now()) {
  const match = profile.matches.find(row => row.id === matchId);
  const pending = profile.manualDrafts[matchId];
  if (!match || !canPredict(match, clock) || profile.predictions[matchId] || (pending && sameFixture(match, pending.snapshot))) throw Error('Фиксация прогноза недоступна');
  if (!match.teams.some(option => option.id === team)) throw Error('Выберите команду этого матча');
  const recent = profile.matches.filter(row => row.game === match.game && row.status === 'finished' && row.winner && row.starts < clock && row.updated <= clock)
    .sort((a, b) => b.starts.localeCompare(a.starts));
  const history = match.teams.map(team => ({
    team: team.name,
    results: recent.filter(row => row.teams.some(opponent => opponent.id === team.id)).slice(0, 5).map(row => ({
      teams: row.teams.map(opponent => opponent.name), starts: row.starts, score: row.score, winner: row.teams.find(opponent => opponent.id === row.winner)?.name
    }))
  }));
  const snapshot = { ...match, odds: [] };
  const input = {
    matchId: match.id, starts: match.starts, discipline: match.game, tournament: match.tournament, stage: match.stage,
    format: 'BO' + match.format, left: match.teams[0].name, right: match.teams[1].name, source: match.source, recentResults: history
  };
  const shape = { matchId: match.id, starts: match.starts, analysis: { left: 50, right: 50, pick: 'left', reason: '', uncertainty: [], missing: [] } };
  const prompt = [
    'Оцени вероятности победы в указанной серии. Используй только снимок ниже. Не ищи результат матча и не выдумывай факты.',
    'Если данных мало, отрази это в оценке. Не давай рекомендаций по ставкам.',
    'Верни только корректный JSON в блоке кода. Сохрани matchId и starts без изменений.',
    'В analysis.left и analysis.right укажи целые проценты с суммой 100. В pick укажи left или right с большей вероятностью.',
    'Заполни reason кратким обоснованием по-русски, uncertainty и missing — массивами строк.',
    'Структура ответа:', JSON.stringify(shape), 'Предматчевые данные:', JSON.stringify(input, null, 2)
  ].join('\n');
  profile.manualDrafts[matchId] = { snapshot, human: { team, date: clock }, prompt };
  profile.audit.push({ id: uid(), date: clock, action: 'Выбор пользователя зафиксирован для ChatGPT' });
}

export function importManualForecast(profile: Profile, matchId: string, input: string, clock = now()) {
  const current = profile.matches.find(row => row.id === matchId);
  const draft = profile.manualDrafts[matchId];
  if (!current || !draft || !sameFixture(current, draft.snapshot) || !canPredict(current, clock) || profile.predictions[matchId] || clock < draft.human.date) throw Error('Матч изменился, начался или прогноз уже сохранён');
  if (input.length > 15000) throw Error('Ответ ChatGPT слишком длинный');
  let result: unknown;
  const text = input.trim();
  const fenced = /^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i.exec(text);
  try { result = JSON.parse(fenced?.[1] ?? text); } catch { throw Error('Вставьте JSON из ответа ChatGPT целиком'); }
  const parsed = envelope.safeParse(result);
  if (!parsed.success) throw Error('Проверьте поля прогноза и сумму вероятностей. Вставьте полный ответ ChatGPT.');
  if (parsed.data.matchId !== matchId || parsed.data.starts !== draft.snapshot.starts) throw Error('Этот ответ относится к другому матчу или времени начала');
  profile.predictions[matchId] = {
    ...draft, model: 'ChatGPT · ручной импорт', version: manualVersion, date: clock, analysis: parsed.data.analysis
  };
  delete profile.manualDrafts[matchId];
  profile.audit.push({ id: uid(), date: clock, action: 'Прогноз ChatGPT импортирован' });
}
