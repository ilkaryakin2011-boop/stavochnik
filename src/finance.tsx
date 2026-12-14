import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CalendarDays, ChartNoAxesColumnIncreasing, Check, CircleDollarSign, CreditCard, Crosshair, Download, Filter, Gamepad2, Pencil, Plus, Search, ShieldCheck, TrendingUp, Upload, Wallet, X } from 'lucide-react';
import { Account, Currency, Game, Kind, Operation, Profile, Settings, Status, asInput, currencies, displayDate, filterDate, financials, games, kinds, labels, localInput, money, now, parseMoney, percent, profit, setOperation, settled, statuses, uid } from './domain';
import { csv, readOperations } from './records';
import { update } from './storage';
import { Empty, GameBadge, IconButton, Modal, Period } from './ui';
import { FinanceChart } from './finance-charts';

type Props = { profile: Profile; settings: Settings; enabled: Game[]; demo: boolean; notify: (value: string) => void };
const valueClass = (value: number) => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
const tablePage = 6;

function Metric({ label, value, icon: Icon, tone = '', detail }: { label: string; value: string; icon: typeof Wallet; tone?: string; detail: string }) {
  return <article className="metric panel"><div className="metric-icon"><Icon size={22} strokeWidth={1.65}/></div><div><div className="metric-label">{label}</div><strong className={tone}>{value}</strong><small>{detail}</small></div></article>;
}

export default function Finance({ profile, settings, enabled, demo, notify }: Props) {
  const [period, setPeriod] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [currency, setCurrency] = useState<Currency>(settings.currency);
  const [cancel, setCancel] = useState<Operation>();
  const [saving,setSaving]=useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [state, setState] = useState('all');
  const [sort, setSort] = useState('new');
  const [page, setPage] = useState(0);
  const [operation, setOperationForm] = useState<Operation | 'new' | null>(null);
  const [accountDialog, setAccountDialog] = useState(false);
  const [imported, setImported] = useState<{ rows: Operation[]; duplicates: number }>();
  const input = useRef<HTMLInputElement>(null);
  const accounts = useMemo(() => profile.accounts.filter(x => x.currency === currency), [profile.accounts, currency]);
  const all = useMemo(() => {
    const ids = new Set(accounts.map(x => x.id));
    return profile.operations.filter(x => !x.removed && ids.has(x.accountId));
  }, [profile.operations, accounts]);
  const scope = useMemo(() => all.filter(x => (x.kind !== 'bet' || enabled.includes(x.game)) && filterDate(x.date, period, settings.timezone, from, to)), [all, enabled, period, settings.timezone, from, to]);
  const stats = useMemo(() => financials(accounts, all, scope, settings.timezone), [accounts, all, scope, settings.timezone]);
  const monthly = useMemo(() => {
    const rows = all.filter(x => filterDate(x.date, '30', settings.timezone));
    const format = new Intl.DateTimeFormat('sv-SE', { timeZone: settings.timezone, year: 'numeric', month: '2-digit' });
    const month = format.format(new Date());
    const active = rows.filter(x => format.format(new Date(x.date)) === month);
    return { loss: Math.max(0, -active.reduce((sum, row) => sum + profit(row), 0)),
      spend: active.reduce((sum, row) => sum + (row.kind === 'expense' || (row.kind === 'bet' && row.status !== 'cancelled') ? row.amount : 0), 0) };
  }, [all, settings.timezone]);
  const betRows = scope.filter(x => x.kind === 'bet');
  const share = games.map(game => betRows.filter(x => x.game === game).length);
  const cut = betRows.length ? share[0] / betRows.length * 100 : 0;
  const rows = scope.filter(x => (state === 'all' || x.kind === state || (x.kind === 'bet' && x.status === state))
    && [x.match, x.provider, x.note, kinds[x.kind], x.game].some(value => value.toLowerCase().includes(search.toLowerCase().trim())))
    .sort((a, b) => sort === 'old' ? a.date.localeCompare(b.date) : sort === 'amount' ? b.amount - a.amount : b.date.localeCompare(a.date));
  const pages = Math.max(1, Math.ceil(rows.length / tablePage));
  const shownPage = Math.min(page, pages - 1);
  const statsRows: [typeof Wallet, string, ReactNode][] = [
    [CircleDollarSign, 'Всего ставок', betRows.length], [Check, 'Выигрышных', stats.wins], [X, 'Проигрышных', stats.losses],
    [Crosshair, 'Доля выигрышных', percent(stats.bets ? stats.wins / stats.bets * 100 : null)],
    [Wallet, 'В ожидании', money(stats.pending, currency)], [ArrowDownLeft, 'Пополнения', money(stats.deposit, currency)], [ArrowUpRight, 'Выводы', money(stats.withdrawal, currency)]
  ];

  function add() { if (accounts.length) setOperationForm('new'); else setAccountDialog(true); }
  return <>
    <header className="page-header"><div><h1>Финансы</h1><p>Личный финансовый учёт</p></div><div className="header-actions">
      <Period value={period} change={value => { setPeriod(value); setPage(0); }} from={from} to={to} setFrom={setFrom} setTo={setTo}/>
      <select className="small-select" aria-label="Валюта" value={currency} onChange={e => { setCurrency(e.target.value as Currency); setPage(0); }}>{currencies.map(value => <option key={value}>{value}</option>)}</select>
    </div></header>
    <div className="metric-grid">
      <Metric icon={Wallet} label="Текущий банкролл" value={money(stats.balance, currency)} detail={accounts.length ? 'Учтённый баланс' : 'Счета не добавлены'}/>
      <Metric icon={TrendingUp} label="Чистая прибыль" value={money(stats.net, currency, true)} tone={valueClass(stats.net)} detail={stats.roi === null ? 'ROI · нет данных' : 'ROI ' + percent(stats.roi)}/>
      <Metric icon={ChartNoAxesColumnIncreasing} label="Завершённые ставки" value={money(stats.stake, currency)} detail={stats.bets + ' операций'}/>
      <Metric icon={Crosshair} label="Полученные выплаты" value={money(stats.payout, currency)} detail={stats.bets ? stats.wins + ' выигрышей · ' + stats.losses + ' проигрышей' : 'Нет завершённых операций'}/>
    </div>
    <div className="finance-grid">
      <section className="panel chart-panel">
        <div className="panel-head"><h2>Динамика банкролла</h2></div>
        <FinanceChart points={stats.points} mode="balance" currency={currency} settings={settings}/>
      </section>
      <section className="panel bets-panel"><div className="panel-head"><h2>Статистика ставок</h2></div>
        <dl className="stat-rows">{statsRows.map(([Icon, label, value]) => <div key={label}><dt><Icon size={16}/>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      <section className="panel journal-panel">
        <div className="panel-head"><h2>Финансовый журнал</h2><div className="inline">
          <IconButton icon={Filter} label="Фильтры журнала" className={showFilters ? 'selected-icon' : ''} onClick={() => setShowFilters(x => !x)}/>
          <IconButton icon={Upload} label="Импорт CSV" onClick={() => input.current?.click()}/>
          <IconButton icon={Download} label="Экспорт CSV" disabled={!rows.length} onClick={() => csv('financial-operations.csv', rows)}/>
          <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={async e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) try { setImported(await readOperations(file, profile)); } catch (error) { notify(String(error)); } }}/>
        </div></div>
        {showFilters && <div className="journal-filters">
          <label className="search"><Search size={15}/><input placeholder="Поиск по журналу" aria-label="Поиск по журналу" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }}/></label>
          <select aria-label="Тип или статус операции" value={state} onChange={e => { setState(e.target.value); setPage(0); }}><option value="all">Все операции</option>{Object.entries(kinds).map(([id,text]) => <option key={id} value={id}>{text}</option>)}{statuses.map(id => <option key={id} value={id}>{labels[id]}</option>)}</select>
          <select aria-label="Сортировка" value={sort} onChange={e => { setSort(e.target.value); setPage(0); }}><option value="new">Сначала новые</option><option value="old">Сначала старые</option><option value="amount">По сумме</option></select>
        </div>}
        {rows.length ? <>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Таблица операций"><table><thead><tr><th>Дата</th><th>Матч / операция</th><th>Сумма</th><th>Коэфф.</th><th>Статус</th><th>Результат</th><th><span className="sr-only">Действия</span></th></tr></thead>
          <tbody>{rows.slice(shownPage * tablePage, (shownPage + 1) * tablePage).map(row => <tr key={row.id}>
            <td className="date-cell">{displayDate(row.date, settings)}</td><td><div className="table-match">{row.kind === 'bet' && <GameBadge game={row.game}/>}<span className="truncate" title={row.provider}>{row.kind === 'bet' ? row.match || 'Без названия' : kinds[row.kind]}</span></div></td>
            <td>{money(row.amount, currency)}</td><td>{row.odds || '—'}</td><td>{row.kind === 'bet' ? <span className={'status-pill ' + row.status}>{labels[row.status]}</span> : 'Проведено'}</td>
            <td className={valueClass(profit(row))}>{settled(row) ? money(profit(row), currency, true) : '—'}</td>
            <td><IconButton icon={Pencil} label="Исправить операцию" onClick={() => setOperationForm(row)}/><button className="subtle" aria-label="Отменить запись" onClick={()=>setCancel(row)}>Отменить</button></td>
          </tr>)}</tbody></table></div>
          <div className="pagination"><span>{shownPage * tablePage + 1}–{Math.min((shownPage + 1) * tablePage, rows.length)} из {rows.length}</span><div className="inline"><button className="subtle" disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)}>Назад</button><button className="subtle" disabled={shownPage + 1 === pages} onClick={() => setPage(shownPage + 1)}>Далее</button></div></div>
        </> : <Empty icon={Banknote} title={search || state !== 'all' ? 'Совпадений нет' : 'Журнал пока пуст'} detail={search || state !== 'all' ? 'Измените запрос или фильтры.' : 'Здесь появятся фактические операции по выбранной валюте.'}/>}
      </section>
      <aside className="finance-side">
        <section className="panel distribution"><div className="panel-head"><h2>По дисциплинам</h2></div>
          <div className="distribution-body">
            <div className="donut" role="img" aria-label={games.map((game, i) => game + ': ' + share[i]).join(', ')} style={{ background: betRows.length ? 'conic-gradient(#d9d9dc 0% ' + cut + '%, #5a5a62 ' + cut + '% 100%)' : '#29292e' }}><div><strong>{betRows.length}</strong><span>ставок</span></div></div>
            <div className="legend">{games.map((game, i) => <div key={game}><span className={'swatch swatch-' + i}/><span>{game}</span><strong>{betRows.length ? percent(share[i] / betRows.length * 100) : '—'}</strong></div>)}</div>
          </div>
        </section>
        <button className="primary add-record" onClick={add}><Plus size={21}/> Добавить запись</button>
        <button className="secondary accounts-button" onClick={() => setAccountDialog(true)}><CreditCard size={16}/> Счета и карты <span>{accounts.length}</span></button>
        {currency === settings.currency && (settings.spendLimit > 0 || settings.lossLimit > 0) && <section className="panel limits-panel"><div className="panel-head"><h2>Месячные лимиты</h2></div>
          {([['Расходы', monthly.spend, settings.spendLimit], ['Убыток', monthly.loss, settings.lossLimit]] as const).filter(x => x[2] > 0).map(([label, used, limit]) => <div key={label} className={used >= limit ? 'warning' : ''}>{label} · {used >= limit ? 'Лимит достигнут' : 'Осталось ' + money(limit - used, currency)}</div>)}</section>}
      </aside>
    </div>
    {journalSummary(stats, currency)}
    {operation && <OperationForm entry={operation === 'new' ? undefined : operation} accounts={accounts} profile={profile} demo={demo} close={() => setOperationForm(null)} notify={notify}/>}
    {cancel && <Modal title="Отменить запись?" onClose={()=>{if(!saving)setCancel(undefined)}}>
      <p>{displayDate(cancel.date,settings)} · {cancel.match || kinds[cancel.kind]} · {money(cancel.amount,currency)}</p>
      <p>Баланс и статистика пересчитаются. Запись останется в истории изменений.</p>
      <div className="dialog-actions"><button className="secondary" disabled={saving} onClick={()=>setCancel(undefined)}>Оставить</button>
      <button className="danger" disabled={saving} onClick={async()=>{
        setSaving(true);
        try {
          await update(root=>{
            const p=root.profiles[demo?'demo':'real'];
            const row=p.operations.find(x=>x.id===cancel.id);
            if(!row||row.removed||JSON.stringify(row)!==JSON.stringify(cancel))throw Error('Запись изменилась. Проверьте журнал.');
            setOperation(p,{...row,removed:true},true);
          });
          notify('Запись отменена');
        }catch(e){notify(String(e))}finally{setSaving(false);setCancel(undefined)}
      }}>Подтвердить отмену</button></div></Modal>}
    {accountDialog && <Accounts profile={profile} currency={currency} demo={demo} close={() => setAccountDialog(false)} notify={notify}/>}
    {imported && <Modal title="Предпросмотр импорта" onClose={() => setImported(undefined)} wide><p>Допустимых операций: {imported.rows.length}. Дубликатов: {imported.duplicates}.</p>
      <div className="preview-list">{imported.rows.slice(0, 8).map(row => <div key={row.id}>{displayDate(row.date, settings)} · {row.match || kinds[row.kind]} · {money(row.amount, profile.accounts.find(x => x.id === row.accountId)?.currency ?? currency)}</div>)}</div>
      <div className="dialog-actions"><button className="secondary" onClick={() => setImported(undefined)}>Отмена</button><button className="primary" disabled={!imported.rows.length} onClick={async () => {
        try { await update(root => { const p = root.profiles[demo ? 'demo' : 'real']; imported.rows.forEach(row => setOperation(p, row, false)); }); notify('Операции импортированы'); setImported(undefined); }
        catch (error) { notify(String(error)); }
      }}>Импортировать</button></div></Modal>}
  </>;
}

function journalSummary(stats: ReturnType<typeof financials>, currency: Currency) {
  if (!stats.bets) return null;
  return <div className="finance-foot"><span><ShieldCheck size={14}/> Фактические выплаты</span><span>Чистые выигрыши <strong className={valueClass(stats.gain)}>{money(stats.gain, currency, true)}</strong></span><span>Убытки <strong className={valueClass(-stats.loss)}>{money(-stats.loss, currency, true)}</strong></span></div>;
}

function OperationForm({ entry, accounts, profile, demo, close, notify }: { entry?: Operation; accounts: Account[]; profile: Profile; demo: boolean; close: () => void; notify: Props['notify'] }) {
  const [kind, setKind] = useState<Kind>(entry?.kind ?? 'bet');
  const [status, setStatus] = useState<Status>(entry?.status ?? 'pending');
  const [accountId, setAccount] = useState(entry?.accountId ?? accounts[0]?.id ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const account = accounts.find(x => x.id === accountId);
  const currency = account?.currency ?? 'RUB';
  const requestClose = () => { if (!busy && (!dirty || confirm('Закрыть форму и сбросить изменения?'))) close(); };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || busy) return;
    setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    try {
      const amount = parseMoney(value('amount'), currency);
      const payout = kind !== 'bet' || status === 'pending' || status === 'loss' || status === 'cancelled' ? 0 : status === 'refund' ? amount : parseMoney(value('payout'), currency);
      const data: Operation = { id: entry?.id ?? uid(), accountId, kind, date: new Date(value('date')).toISOString(), game: (value('game') || 'CS2') as Game,
        match: value('match'), provider: value('provider'), amount, payout, odds: value('odds').replace(',', '.'), status: kind === 'bet' ? status : 'pending', note: value('note'), removed: false };
      await update(root => setOperation(root.profiles[demo ? 'demo' : 'real'], data, Boolean(entry)));
      close(); notify(entry ? 'Исправление сохранено в журнале' : 'Операция добавлена');
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); } finally { setBusy(false); }
  }
  return <Modal title={entry ? 'Исправить операцию' : 'Добавить запись'} onClose={requestClose} wide>
    <form onSubmit={submit} onChange={() => setDirty(true)} className="form-grid">
      <label>Тип операции<select value={kind} onChange={e => setKind(e.target.value as Kind)}>{Object.entries(kinds).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label>
      <label>Счёт<select value={accountId} onChange={e => setAccount(e.target.value)} required>{accounts.map(row => <option key={row.id} value={row.id}>{row.name} · {row.currency}</option>)}</select></label>
      <label>Дата и время<input name="date" type="datetime-local" required defaultValue={localInput(entry?.date ?? now())}/></label>
      <label>Сумма · {currency}<input name="amount" inputMode="decimal" placeholder="0,00" required defaultValue={entry ? asInput(entry.amount, currency) : ''}/></label>
      {kind === 'bet' && <>
        <label>Дисциплина<select name="game" defaultValue={entry?.game}>{games.map(game => <option key={game}>{game}</option>)}</select></label>
        <label>Статус<select value={status} onChange={e => setStatus(e.target.value as Status)}>{statuses.map(key => <option key={key} value={key}>{labels[key]}</option>)}</select></label>
        <label>Матч<input name="match" list="match-list" maxLength={250} defaultValue={entry?.match}/><datalist id="match-list">{profile.matches.slice(0,200).map(x => <option key={x.id} value={x.teams.map(t => t.name).join(' vs ')}/>)}</datalist></label>
        <label>Букмекер<input name="provider" maxLength={250} defaultValue={entry?.provider}/></label>
        <label>Фактический коэффициент<input name="odds" inputMode="decimal" maxLength={10} defaultValue={entry?.odds}/></label>
        {['win', 'partial', 'cashout'].includes(status) && <label>Фактическая выплата<input name="payout" inputMode="decimal" required defaultValue={entry ? asInput(entry.payout, currency) : ''}/></label>}
      </>}
      <label className="full">Примечание<textarea name="note" maxLength={2000} rows={2} defaultValue={entry?.note}/></label>
      {error && <p className="full negative" role="alert">{error}</p>}
      <div className="full dialog-actions">
        {entry && <button type="button" className="danger push" disabled={busy} onClick={async () => {
          if (!confirm('Отменить операцию? Запись сохранится в журнале изменений.')) return;
          setBusy(true);
          try { await update(root => setOperation(root.profiles[demo ? 'demo' : 'real'], { ...entry, removed: true }, true)); close(); notify('Операция отменена'); }
          catch (failure) { setError(String(failure)); } finally { setBusy(false); }
        }}>Отменить операцию</button>}
        <button type="button" className="secondary" onClick={requestClose}>Закрыть</button><button className="primary" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить'}</button>
      </div>
    </form>
  </Modal>;
}

function Accounts({ profile, currency, demo, close, notify }: { profile: Profile; currency: Currency; demo: boolean; close: () => void; notify: Props['notify'] }) {
  const [tab, setTab] = useState('account');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const node = event.currentTarget;
    const f = new FormData(node);
    const name = String(f.get('name')).trim();
    setSaving(true); setError('');
    try {
      await update(root => {
        const p = root.profiles[demo ? 'demo' : 'real'];
        if (tab === 'account') {
          const currency = f.get('currency') as Currency;
          p.accounts.push({ id: uid(), name, currency, opening: parseMoney(String(f.get('opening') || '0'), currency), created: now() });
        } else p.cards.push({ id: uid(), name, accountId: String(f.get('account')), last4: String(f.get('last4')).trim() });
        p.audit.push({ id: uid(), date: now(), action: tab === 'account' ? 'Счёт добавлен' : 'Карта добавлена' });
      });
      node.reset(); notify(tab === 'account' ? 'Счёт добавлен' : 'Карта добавлена');
    } catch (failure) { setError(String(failure)); } finally { setSaving(false); }
  }
  return <Modal title="Счета и карты" onClose={close}>
    {profile.accounts.length > 0 && <div className="account-list">{profile.accounts.map(account => <div key={account.id}><strong><Wallet size={15}/> {account.name}</strong><span>{account.currency}</span>{profile.cards.filter(card => card.accountId === account.id).map(card => <small key={card.id}><CreditCard size={13}/> {card.name} · •••• {card.last4}</small>)}</div>)}</div>}
    <div className="segments account-tabs"><button aria-pressed={tab === 'account'} onClick={() => setTab('account')}>Новый счёт</button><button disabled={!profile.accounts.length} aria-pressed={tab === 'card'} onClick={() => setTab('card')}>Новая карта</button></div>
    <form onSubmit={save} className="form-grid" key={tab}>
      <label className="full">Название<input name="name" required maxLength={120} placeholder={tab === 'account' ? 'Например, банкролл' : 'Например, основная карта'}/></label>
      {tab === 'account' ? <><label>Валюта<select name="currency" defaultValue={currency}>{currencies.map(x => <option key={x}>{x}</option>)}</select></label><label>Начальный остаток<input name="opening" inputMode="decimal" placeholder="0"/></label></>
        : <><label>Счёт<select name="account">{profile.accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label><label>Последние 4 цифры<input name="last4" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required/></label></>}
      {error && <div className="full negative">{error}</div>}
      <div className="full dialog-actions"><button className="primary" disabled={saving}><Plus size={16}/> {tab === 'account' ? 'Добавить счёт' : 'Добавить карту'}</button></div>
    </form>
  </Modal>;
}
