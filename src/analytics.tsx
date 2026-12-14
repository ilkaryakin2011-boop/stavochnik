import {aiSeriesPick} from './match-display';
import {MapResults} from './map-view';
import { useMemo, useState, type ReactNode } from 'react';
import { Archive, ChartNoAxesCombined, Download, Plus, Search, Sparkles, Target, Trophy, UserRound } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import { comparisons, displayDate, filterDate, kinds, labels, percent, type Match } from './domain';
import { DuelStakes } from './duel-stakes';
import { MatchResultDialog } from './match-result-dialog';
import { AnalysisDetail, Source, type ViewProps } from './matches';
import { csv, download } from './records';
import { Empty, Period } from './ui';

const tooltip = { background: '#18181a', border: '1px solid #36363c', borderRadius: 10 };
type Comparison = ReturnType<typeof comparisons>[number];
type Group = { name: string; n: number; human: number; ai: number };
function groupRows(list: Comparison[], key: (match: Match) => string[]) {
  const values = new Map<string, { n: number; human: number; ai: number }>();
  for (const row of list) for (const name of new Set(key(row.match))) {
    const group = values.get(name) ?? { n: 0, human: 0, ai: 0 };
    group.n++; group.human += Number(row.human); group.ai += Number(row.ai); values.set(name, group);
  }
  return [...values].map(([name,value]) => ({ name, ...value })).sort((a,b) => b.n - a.n || a.name.localeCompare(b.name));
}
function GroupTable({ label, rows }: { label: string; rows: Group[] }) {
  const [cap, setCap] = useState(8);
  return <section className="panel analytics-panel"><h2>{label}</h2><div className="table-scroll"><table><thead><tr><th>Группа</th><th>Матчи</th><th>Человек</th><th>AI</th></tr></thead>
    <tbody>{rows.slice(0,cap).map(row => <tr key={row.name}><td>{row.name}</td><td>{row.n}</td><td>{percent(row.human / row.n * 100)}</td><td>{percent(row.ai / row.n * 100)}</td></tr>)}</tbody></table></div>
    {rows.length > cap && <button className="subtle" onClick={() => setCap(cap + 8)}>Показать ещё</button>}</section>;
}
function Details({ collapse, children }: { collapse: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  if (!collapse) return children;
  return <details className="panel analytics-panel duel-details" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Подробная статистика</summary>
    {expanded && children}
  </details>;
}
export default function Analytics({ profile, enabled, settings, demo, section }: ViewProps & { section: 'duel' | 'stats' }) {
  const [period, setPeriod] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('all');
  const inPeriod = (match: Match) => enabled.includes(match.game) && filterDate(match.starts, period, settings.timezone, from, to);
  const list = useMemo(() => comparisons(profile).filter(x => enabled.includes(x.match.game) && filterDate(x.match.starts, period, settings.timezone, from, to)), [profile, enabled, period, settings.timezone, from, to]);
  const count = list.length;
  const humans = list.filter(x => x.human).length;
  const ai = list.filter(x => x.ai).length;
  const calibrated = list.flatMap(row => row.calibration ? [row.calibration] : []);
  const brier = calibrated.length ? calibrated.reduce((sum,row) => sum + row.brier, 0) / calibrated.length : null;
  let left = 0, right = 0;
  const history = list.map((row, i) => { left += Number(row.human); right += Number(row.ai); return { name: displayDate(row.match.starts, settings, false), human: left / (i + 1) * 100, ai: right / (i + 1) * 100 }; });
  const buckets = Array.from({length: 5}, (_, i) => {
    const points = calibrated.filter(row => Math.min(4, Math.floor(row.probability * 5)) === i);
    return { name: (i * 20) + '–' + ((i + 1) * 20) + '%', n: points.length,
      expected: points.length ? points.reduce((sum,x)=>sum + x.probability * 100,0) / points.length : 0,
      actual: points.length ? points.reduce((sum,x)=>sum + x.observed * 100,0) / points.length : 0 };
  });
  const outcomes = [['both','Оба правы'],['human','Прав пользователь'],['ai','Прав AI'],['none','Оба ошиблись']] as const;
  const outcome = (x: Comparison) => x.human ? x.ai ? 'both' : 'human' : x.ai ? 'ai' : 'none';
  if(!settings.compareHuman){
    const series=profile.matches.filter(m=>m.status==='finished'&&m.winner&&inPeriod(m)).flatMap(m=>{
      const pick=aiSeriesPick(profile,m);
      return pick?[{m,pick}]:[];
    });
    const cards=profile.matches.filter(inPeriod).flatMap(m=>(m.reports??[]).flatMap(r=>{
      const actual=m.mapResults?.find(x=>x.number===r.number);
      if(!actual||r.left===50)return [];
      return [(r.left>50)===(actual.winner===r.first)];
    }));
    return <><header className="page-header"><div><h1>Статистика</h1><p>Прогнозы ИИ</p></div><Period value={period} change={setPeriod} from={from} to={to} setFrom={setFrom} setTo={setTo}/></header>
      <div className="analytic-metrics">{[['Серии',series.filter(x=>x.pick.id===x.m.winner).length,series.length],['Карты',cards.filter(Boolean).length,cards.length]].map(([label,hits,total])=><section className="panel analytic-metric" key={label}><Sparkles size={23}/><div><h2>{label}</h2><strong>{percent(Number(total)?Number(hits)/Number(total)*100:null)}</strong><small>{hits} из {total} верных</small></div></section>)}</div>
    </>;
  }
  return <>
    <header className="page-header"><div><h1>{section === 'duel' ? 'Противостояние' : 'Статистика'}</h1>{section === 'stats' && <p>Точность прогнозов, вероятности и калибровка</p>}</div><Period value={period} change={setPeriod} from={from} to={to} setFrom={setFrom} setTo={setTo}/></header>
    {section === 'duel' && <DuelStakes matches={profile.matches.filter(inPeriod)} profile={profile} demo={demo} settings={settings}/>}
    <div className={'analytic-metrics' + (section === 'duel' ? ' duel-accuracy' : '')}>
      <section className="panel analytic-metric"><UserRound size={23}/><div><h2>Пользователь</h2><strong>{percent(count ? humans / count * 100 : null)}</strong><small>{humans} из {count} верных</small></div></section>
      <section className="panel analytic-metric"><Sparkles size={23}/><div><h2>Искусственный интеллект</h2><strong>{percent(count ? ai / count * 100 : null)}</strong><small>{ai} из {count} верных</small></div></section>
      <section className="panel analytic-metric"><Target size={23}/>{section === 'duel'
        ? <div><h2>Лидер по точности</h2><strong>{!count ? '—' : humans === ai ? 'Ничья' : humans > ai ? 'Человек' : 'ИИ'}</strong><small>{count} завершённых сравнений</small></div>
        : <div><h2>Brier Score</h2><strong>{brier === null ? '—' : brier.toFixed(3).replace('.', ',')}</strong><small>Выборка · {calibrated.length} матчей</small></div>}</section>
    </div>
    {!count ? <section className="panel"><Empty icon={ChartNoAxesCombined} title="Нет завершённых сравнений" detail="Для расчёта нужны зафиксированные прогнозы обеих сторон и подтверждённый результат матча."/></section> : <Details collapse={section === 'duel'}>
      <div className="analytics-grid">
        <section className="panel analytics-panel"><h2>{section === 'duel' ? 'Динамика точности' : 'Распределение вероятностей AI'}</h2>
          <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">{section === 'duel' ?
            <LineChart data={history}><CartesianGrid vertical={false} stroke="var(--chart-grid)"/><XAxis dataKey="name" minTickGap={30}/><YAxis domain={[0,100]} tickFormatter={value => value + '%'}/><Tooltip contentStyle={tooltip} formatter={value => percent(Number(value))}/><Legend/><Line type="linear" dataKey="human" name="Пользователь" stroke="#f5f5f5" strokeWidth={2} dot={false} isAnimationActive={false}/><Line type="linear" dataKey="ai" name="AI" stroke="#9c9ca3" strokeDasharray="4 4" strokeWidth={2} dot={false} isAnimationActive={false}/></LineChart> :
            <BarChart data={buckets}><CartesianGrid vertical={false} stroke="var(--chart-grid)"/><XAxis dataKey="name"/><YAxis allowDecimals={false}/><Tooltip contentStyle={tooltip}/><Bar dataKey="n" name="Матчи" fill="#dadadd" radius={[4,4,0,0]} isAnimationActive={false}/></BarChart>}</ResponsiveContainer></div>
        </section>
        <section className="panel analytics-panel"><h2>Калибровка AI</h2>{calibrated.length ? <><p className="muted">Шкалы показывают прогноз и наблюдаемую долю побед.</p>
          <div className="analytics-chart small-chart"><ResponsiveContainer width="100%" height="100%"><ScatterChart><CartesianGrid stroke="var(--chart-grid)"/><XAxis dataKey="expected" name="Прогноз" domain={[0,100]} type="number" unit="%"/><YAxis dataKey="actual" name="Доля побед" domain={[0,100]} type="number" unit="%"/><Tooltip contentStyle={tooltip}/><Scatter data={buckets.filter(x=>x.n)} fill="#f3f3f4" isAnimationActive={false}/></ScatterChart></ResponsiveContainer></div></>
          : <p className="muted">Для калибровки нужны прогнозы с вероятностями.</p>}
        </section>
      </div>
      {section === 'duel' && <section className="panel analytics-panel outcomes"><h2>Исходы сравнений</h2><div className="segments"><button aria-pressed={category === 'all'} onClick={() => setCategory('all')}>Все · {count}</button>{outcomes.map(([key,text]) => <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{text} · {list.filter(x => outcome(x) === key).length}</button>)}</div>
        <ul className="simple-list">{list.filter(x => category === 'all' || outcome(x) === category).slice().reverse().slice(0,20).map(row => <li key={row.match.id}><span>{row.match.teams.map(x => x.name).join(' vs ')}</span><small>{row.match.game} · {outcomes.find(x => x[0] === outcome(row))?.[1]}</small></li>)}</ul></section>}
      <div className="analytics-grid data-groups"><GroupTable label="По турнирам" rows={groupRows(list, m => [m.tournament])}/>
        {section === 'stats' && <><GroupTable label="По дисциплинам" rows={groupRows(list, m => [m.game])}/><GroupTable label="По командам" rows={groupRows(list, m => m.teams.map(x => x.name))}/><GroupTable label="По формату" rows={groupRows(list, m => ['BO' + m.format])}/></>}</div>
    </Details>}
  </>;
}

export function History({ profile, enabled, settings, demo, notify }: ViewProps) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('matches');
  const [limit, setLimit] = useState(15);
  const [result, setResult] = useState<Match | 'new'>();
  const completed = profile.matches.filter(m => enabled.includes(m.game) && (m.status === 'finished' || m.status === 'cancelled' || profile.predictions[m.id] || m.chatPicks || m.resultEntry))
    .filter(m => [m.tournament, ...m.teams.map(t => t.name)].some(x => x.toLowerCase().includes(search.toLowerCase())))
    .sort((a,b) => b.starts.localeCompare(a.starts));
  const audit = profile.audit.slice().reverse().filter(row => [row.action, row.after?.match ?? '', row.after?.kind ? kinds[row.after.kind] : ''].some(x => x.toLowerCase().includes(search.toLowerCase())));
  const archive = completed.map(match => {
    const prediction = profile.predictions[match.id];
    const winner = match.status === 'finished' ? match.winner : undefined;
    const checked = prediction?.human && winner && prediction.snapshot.teams.some(team => team.id === winner);
    return { match, prediction: prediction?.human || !settings.compareHuman ? prediction : undefined, humanCorrect: checked ? prediction.human?.team === winner : undefined,
      aiCorrect: checked ? prediction.snapshot.teams[prediction.analysis.pick === 'left' ? 0 : 1].id === winner : undefined };
  });
  const exportCsv = () => tab === 'audit' ? csv('audit.csv', audit.map(x => ({ id:x.id, date:x.date, action:x.action, before: JSON.stringify(x.before), after: JSON.stringify(x.after) }))) :
    csv('match-history.csv', archive.map(x => ({ date:x.match.starts, game:x.match.game, tournament:x.match.tournament, match:x.match.teams.map(t=>t.name).join(' vs '), status:x.match.status, winner:x.match.teams.find(t=>t.id===x.match.winner)?.name, score:x.match.score.join(':'), model:x.prediction?.model, human:x.prediction?.human?.team, human_locked:x.prediction?.human?.date, ai:x.prediction?.analysis.pick, ai_locked:x.prediction?.date, human_correct:x.humanCorrect, ai_correct:x.aiCorrect, result_source:x.match.resultEntry?.url, chat_human:x.match.chatPicks?.human, chat_ai:x.match.chatPicks?.ai })));
  return <>
    <header className="page-header"><div><h1>История</h1><p>Архив матчей, прогнозов и изменений</p></div><div className="header-actions"><button className="primary" onClick={() => setResult('new')}><Plus size={15}/> Добавить результат</button><button className="secondary" onClick={exportCsv} disabled={!(tab === 'audit' ? audit.length : archive.length)}><Download size={15}/> CSV</button><button className="secondary" onClick={() => download('arena-history.json', JSON.stringify(tab === 'audit' ? audit : archive, null, 2), 'application/json')} disabled={!(tab === 'audit' ? audit.length : archive.length)}><Download size={15}/> JSON</button></div></header>
    <div className="match-toolbar"><div className="segments"><button aria-pressed={tab === 'matches'} onClick={() => {setTab('matches');setLimit(15);}}>Матчи и прогнозы</button><button aria-pressed={tab === 'audit'} onClick={() => {setTab('audit');setLimit(15);}}>Изменения</button></div>
      <label className="search"><Search size={16}/><input aria-label="Поиск по истории" value={search} placeholder="Поиск по истории" onChange={event => setSearch(event.target.value)}/></label></div>
    <section className="panel history-panel">
      {tab === 'matches' ? archive.slice(0,limit).map(({ match, prediction, humanCorrect, aiCorrect }) => <details className="archive-item" key={match.id}>
        <summary><span><strong>{match.teams.map(t=>t.name).join(' vs ')}</strong><small>{match.game} · {match.tournament} · {displayDate(match.starts, settings, false)}</small></span><span>{match.status === 'finished' ? match.score.join(' : ') : match.status === 'cancelled' ? 'Отменён' : 'Без итога'}</span></summary>
        <div className="archive-content">
          <div className="header-actions">
            {match.status !== 'cancelled' && <button className="secondary" onClick={() => setResult(match)}>{match.status === 'finished' ? 'Исправить результат' : 'Внести результат'}</button>}
            {match.resultEntry && <span className="muted">Результат внесён вручную</span>}
            {match.resultEntry?.url && <Source url={match.resultEntry.url} text="Источник результата"/>}
          </div>
          <MapResults match={match}/>{!settings.compareHuman&&match.chatPicks&&<p>Прогноз ИИ · {aiSeriesPick(profile,match)?.name}</p>}
          {settings.compareHuman && match.chatPicks && <p><strong>Прогнозы из чата</strong> · Ты: {nameOf(match, match.chatPicks.human)}{match.winner && (match.winner === match.chatPicks.human ? ' ✓' : ' ✗')} · AI: {nameOf(match, match.chatPicks.ai)}{match.winner && (match.winner === match.chatPicks.ai ? ' ✓' : ' ✗')}</p>}
          {!settings.compareHuman ? prediction&&<AnalysisDetail prediction={prediction} settings={settings} showSnapshot/> : prediction?.human ? <><p>Ваш выбор · {prediction.snapshot.teams.find(t=>t.id === prediction.human?.team)?.name} · {displayDate(prediction.human.date, settings)}</p>
          {humanCorrect !== undefined && <p>Пользователь · {humanCorrect ? 'верно' : 'ошибка'} · AI · {aiCorrect ? 'верно' : 'ошибка'}</p>}
          <AnalysisDetail prediction={prediction} settings={settings} showSnapshot/></> : !match.chatPicks && <p className="muted">Пары раскрытых прогнозов нет.</p>}</div>
      </details>) : audit.slice(0,limit).map(row => <details className="archive-item" key={row.id}><summary><span><strong>{row.action}</strong><small>{row.after?.match || (row.after?.kind ? kinds[row.after.kind] : '')}</small></span><span>{displayDate(row.date,settings)}</span></summary>
        <div className="archive-content">{row.after ? <><span>{row.before ? 'Ранее · ' + labels[row.before.status] + ' → ' : ''}{labels[row.after.status]}</span><pre>{JSON.stringify({ before: row.before, after: row.after }, null, 2)}</pre></> : <p className="muted">Событие зафиксировано.</p>}</div></details>)}
      {!(tab === 'matches' ? completed.length : audit.length) && <Empty icon={Archive} title="История пуста" detail={search ? 'Проверьте поисковый запрос.' : 'Здесь появятся матчи, прогнозы и записи об изменениях.'}/>}
    </section>
    {result && <MatchResultDialog match={result === 'new' ? undefined : result} demo={demo} notify={notify} onClose={() => setResult(undefined)}/>}
    {(tab === 'matches' ? completed.length : audit.length) > limit && <button className="secondary load-more" onClick={() => setLimit(limit + 15)}>Показать ещё</button>}
  </>;
}

function nameOf(match: Match, team: string) {
  return match.teams.find(row => row.id === team)?.name ?? '—';
}
