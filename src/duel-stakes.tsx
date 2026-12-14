import { useState, type FormEvent } from 'react';
import { displayDate, localInput, money, pairedPicks, type Match } from './domain';
import { openingLine, parsePrice, saveOpeningLine, virtualBet, virtualStake } from './duel';
import { Source, type ViewProps } from './matches';
import { update } from './storage';
import { Modal } from './ui';

const rub = (amount: number, signed = false) => money(amount, 'RUB', signed);
const price = (value: number) => new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value / 10_000);
type Total = { count: number; net: number };

export function DuelStakes({ matches, profile, demo, settings }: Pick<ViewProps, 'profile' | 'demo' | 'settings'> & { matches: Match[] }) {
  const [edit, setEdit] = useState<Match>();
  const [limit, setLimit] = useState(10);
  const rows = matches.flatMap(match => {
    const picks = pairedPicks(match, profile.predictions[match.id]);
    if (!picks) return [];
    const complete = match.status === 'finished' && match.teams.some(team => team.id === match.winner);
    return [{ match, picks, complete, line: openingLine(match), payout: virtualBet(match, picks, complete) }];
  }).sort((a, b) => b.match.starts.localeCompare(a.match.starts));
  const finished = rows.filter(row => row.complete);
  const totals = (side: 'human' | 'ai') => finished.reduce<Total>((total, { payout }) => {
    const paid = payout?.[side];
    if (paid !== undefined) { total.count++; total.net += paid - virtualStake; }
    return total;
  }, { count: 0, net: 0 });
  const side = (name: string, { count, net }: Total) => <li>
    <strong>{name}</strong>
    <span>Ставки {rub(finished.length * virtualStake)}</span>
    <strong className={count ? net > 0 ? 'positive' : net < 0 ? 'negative' : '' : ''}>
      {count ? rub(net, true) : '—'}{count < finished.length && <small>Итог неполный</small>}
    </strong>
  </li>;
  return <section className="panel analytics-panel duel-stakes">
    <h2>Условные ставки по {rub(virtualStake)}</h2>
    <ul className="simple-list">{side('Ты', totals('human'))}{side('ИИ', totals('ai'))}</ul>
    {rows.length > 0 && <details className="duel-match-list">
    <summary>По матчам</summary>
    {rows.slice(0, limit).map(({ match, picks, line, payout, complete }) => {
      const choice = (teamId: string, paid?: number) => <>{match.teams.find(team => team.id === teamId)?.name}
        {line && !settings.hideOdds && ' × ' + price(line.prices[teamId])}{paid !== undefined ? ' · ' + rub(paid - virtualStake, true)
          : complete && (match.game === 'Dota 2' ? ' · нет коэффициента до драфта' : ' · нет коэффициента до старта')}</>;
      const settled = payout?.human !== undefined && payout.ai !== undefined;
      return <details className="archive-item" key={match.id}>
        <summary><span><strong>{match.teams.map(team => team.name).join(' vs ')}</strong><small>{match.game} · {displayDate(match.starts, settings)}</small></span><span>{match.status === 'finished' ? match.score.join(' : ') : match.status === 'cancelled' ? 'Отменён' : 'Ждём итог'}</span></summary>
        <div className="archive-content">
          {complete && <p><strong>Победитель · {match.teams.find(team => team.id === match.winner)?.name}</strong>{!settled && ' · Итог ставок неполный'}</p>}
          <p>Ты · {choice(picks.human, payout?.human)}</p>
          <p>ИИ · {choice(picks.ai, payout?.ai)}</p>
          {line && !settings.hideOdds && <p>{line.provider} · {displayDate(line.date, settings)} · <Source url={line.url} text="Источник коэффициентов"/></p>}
          {!settings.hideOdds && <button className="secondary" onClick={() => setEdit(match)}>{line ? 'Исправить линию' : 'Внести коэффициенты'}</button>}
        </div>
      </details>;
    })}
    {rows.length > limit && <button className="subtle" onClick={() => setLimit(limit + 10)}>Показать ещё</button>}
    </details>}
    {edit && <LineDialog match={edit} demo={demo} close={() => setEdit(undefined)}/>}
  </section>;
}

function LineDialog({ match, demo, close }: { match: Match; demo: boolean; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const line = match.openingLine;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      const data = {
        provider: field('provider'), url: field('url'), date: new Date(field('date')).toISOString(),
        draftStarts: match.game === 'Dota 2' ? new Date(field('draft')).toISOString() : undefined,
        prices: Object.fromEntries(match.teams.map((team, index) => [team.id, parsePrice(field('team-' + index))]))
      };
      await update(root => saveOpeningLine(root.profiles[demo ? 'demo' : 'real'], match.id, data));
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="Предматчевая линия" onClose={() => { if (!busy) close(); }}>
    <form className="form-grid" onSubmit={submit}>
      <p className="full">Укажите последние подтверждённые коэффициенты одного букмекера на победу в серии.</p>
      {match.teams.map((team, index) => <label key={team.id}>{team.name}<input name={'team-' + index} inputMode="decimal" maxLength={9} required defaultValue={line && line.prices[team.id] !== undefined ? line.prices[team.id] / 10_000 : undefined}/></label>)}
      <label className="full">Букмекер<input name="provider" maxLength={250} required defaultValue={line?.provider}/></label>
      <label className="full">Ссылка на источник<input name="url" type="url" maxLength={2048} required defaultValue={line?.url}/></label>
      <label className="full">Время записи коэффициентов<input name="date" type="datetime-local" step="1" required defaultValue={line && localInput(line.date, true)}/></label>
      {match.game === 'Dota 2' && <label className="full">Время начала первого драфта<input name="draft" type="datetime-local" step="1" required defaultValue={line?.draftStarts && localInput(line.draftStarts, true)}/></label>}
      {error && <p className="full negative" role="alert">{error}</p>}
      <div className="dialog-actions full"><button type="button" className="subtle" disabled={busy} onClick={close}>Отмена</button><button className="primary" disabled={busy}>Сохранить</button></div>
    </form>
  </Modal>;
}
