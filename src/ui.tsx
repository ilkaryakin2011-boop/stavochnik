import { useEffect, useRef, type ReactNode } from 'react';
import { CalendarDays, ChevronDown, X, type LucideIcon } from 'lucide-react';
import type { Game } from './domain';
import cs2Icon from './assets/cs2.png';
import dota2Icon from './assets/dota2.jpg';
import { AnimatePresence, motion } from 'motion/react';

export function Logo({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={'arena-logo ' + className}><i/><i/></span>;
}

export function IconButton({ icon: Icon, label, onClick, className = '', disabled = false }: { icon: LucideIcon; label: string; onClick: () => void; className?: string; disabled?: boolean }) {
  return <button type="button" className={'icon-button ' + className} title={label} aria-label={label} onClick={onClick} disabled={disabled}><Icon size={18}/></button>;
}

export function Empty({ icon: Icon, title, detail, action }: { icon: LucideIcon; title: string; detail: string; action?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Icon size={23}/></span><strong>{title}</strong><p>{detail}</p>{action}</div>;
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const node = ref.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby="modal-heading" onCancel={event => { event.preventDefault(); close.current(); }}
    onClick={event => { if (event.target === event.currentTarget) close.current(); }}>
    <motion.div className="dialog-inner" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .18 }}>
      <div className="dialog-title"><h2 id="modal-heading">{title}</h2><IconButton icon={X} label="Закрыть" onClick={onClose}/></div>
      {children}
    </motion.div>
  </dialog>;
}

export const periods = [['all', 'Всё время'], ['1', 'Сегодня'], ['7', 'Неделя'], ['30', 'Месяц'], ['90', 'Три месяца'], ['custom', 'Свой период']];
export function Period({ value, change, from, to, setFrom, setTo }: { value: string; change: (value: string) => void; from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void }) {
  return <div className="period-filter">
    <label className="select-shell"><CalendarDays size={16}/><select aria-label="Период" value={value} onChange={event => change(event.target.value)}>{periods.map(([id,text]) => <option value={id} key={id}>{text}</option>)}</select><ChevronDown size={14}/></label>
    {value === 'custom' && <><input type="date" aria-label="Начало периода" value={from} onChange={event => setFrom(event.target.value)}/><input type="date" aria-label="Конец периода" value={to} onChange={event => setTo(event.target.value)}/></>}
  </div>;
}

export function Toast({ text, dismiss }: { text: string; dismiss: () => void }) {
  useEffect(() => {
    if (!text) return;
    const timeout = setTimeout(dismiss, 5000);
    return () => clearTimeout(timeout);
  }, [text, dismiss]);
  return <AnimatePresence>{text && <motion.div className="toast" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
    {text}<IconButton icon={X} label="Скрыть уведомление" onClick={dismiss}/>
  </motion.div>}</AnimatePresence>;
}

export function gameClass(game: Game) {
  return game === 'CS2' ? 'game-cs2' : 'game-dota';
}
const gameIcons = { CS2: cs2Icon, 'Dota 2': dota2Icon } satisfies Record<Game, string>;

export function GameIcon({ game }: { game: Game }) {
  return <img className="game-icon" src={gameIcons[game]} alt="" aria-hidden="true" width={16} height={16}/>;
}
export function GameBadge({ game }: { game: Game }) {
  return <span className={'game-chip ' + gameClass(game)}><GameIcon game={game}/> {game}</span>;
}
