import { useRef, useState, type FormEvent } from 'react';
import { games, localInput, now, type Game, type Match } from './domain';
import { saveMatchResult } from './match-results';
import { update } from './storage';
import { Modal } from './ui';

export function MatchResultDialog({ match, demo, onClose, notify }: {
  match?: Match; demo: boolean; onClose: () => void; notify: (message: string) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? '');
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const fixture = match?.id ?? {
        game: value('game') as Game, tournament: value('tournament'), teams: [value('team-left'), value('team-right')] as [string, string],
        starts: new Date(value('starts')).toISOString(), format: Number(value('format'))
      };
      await update(root => saveMatchResult(root.profiles[demo ? 'demo' : 'real'], fixture, {
        score: [Number(value('score-left')), Number(value('score-right'))], url: value('url')
      }));
      onClose();
      notify('Результат сохранён');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <Modal title={match ? 'Результат матча' : 'Добавить результат'} onClose={() => { if (!saving.current) onClose(); }}>
    <form className="form-grid" onSubmit={submit}>
      {match ? <p className="full">{match.teams.map(team => team.name).join(' — ')} · BO{match.format}</p> : <>
        <label>Дисциплина<select name="game">{games.map(game => <option key={game}>{game}</option>)}</select></label>
        <label>Формат серии<select name="format" defaultValue="3">{[1,2,3,5,7,9].map(format => <option key={format} value={format}>BO{format}</option>)}</select></label>
        <label className="full">Турнир<input name="tournament" required maxLength={120}/></label>
        <label>Первая команда<input name="team-left" required maxLength={100}/></label>
        <label>Вторая команда<input name="team-right" required maxLength={100}/></label>
        <label className="full">Дата и время матча<input name="starts" type="datetime-local" required defaultValue={localInput(now())}/></label>
      </>}
      <label>{match?.teams[0].name ?? 'Первая команда'} · карты<input name="score-left" type="number" inputMode="numeric" min={0} max={5} step={1} required defaultValue={match?.score[0]}/></label>
      <label>{match?.teams[1].name ?? 'Вторая команда'} · карты<input name="score-right" type="number" inputMode="numeric" min={0} max={5} step={1} required defaultValue={match?.score[1]}/></label>
      <label className="full">Источник результата (необязательно)<input name="url" type="url" maxLength={2048} placeholder="https://…" defaultValue={match?.resultEntry?.url}/></label>
      {error && <p className="full negative" role="alert">{error}</p>}
      <div className="dialog-actions full"><button type="button" className="subtle" disabled={busy} onClick={onClose}>Отмена</button><button className="primary" disabled={busy}>Сохранить результат</button></div>
    </form>
  </Modal>;
}
