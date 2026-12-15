import {rosterForecast, percentage, type LineupEdits} from './roster-forecast';
import {seasonAccuracy} from './roster-net';
import {prepare} from './scouting';
import {currentClubs} from './roster-samples';
import {rosterComment} from './feed';
import {ScoutingPanel} from './scouting-panel';
import {scheduleStatus,tierLabel,aiSeriesPick} from './match-display';
import {forecast,analysisContext,reserveCodex,codexAnswer,apiAnswer} from './feed';
import {candidate} from './public-data';
import {TeamPopover} from './team-popover';
import {MapPanel} from './map-panel';
import { useMemo, useState } from 'react';
import { ArrowUpRight, CalendarDays, ChevronDown, ClipboardCopy, Filter, MessageSquare, Search, Sparkles, Star, Trophy } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { analysisSchema, canPredict, comparisons, displayDate, games, localDay, lockHuman, now, percent, uid, type Game, type Match, type Prediction, type Profile, type Settings } from './domain';
import { demoAnalysis } from './demo';
import { native, update } from './storage';
import { MatchResultDialog } from './match-result-dialog';
import { importManualForecast, sameFixture, startManualForecast } from './manual-forecast';
import { Empty, GameBadge, GameIcon, IconButton, gameClass } from './ui';

export type ViewProps = { profile: Profile; settings: Settings; enabled: Game[]; demo: boolean; notify: (text: string) => void };
const statusLabel = { unconfirmed:'Статус уточняется', upcoming: 'Предстоящий', live: 'LIVE', finished: 'Завершён', cancelled: 'Отменён', postponed: 'Перенесён' };
const requests = new Set<string>();

function Team({ team, game, profile, settings }: { team: Match['teams'][number]; game:Game; profile?:Profile; settings:Settings }) {
  const [failed, setFailed] = useState<string>();
  const [loaded, setLoaded] = useState<string>();
  const logo = team.logo && failed !== team.logo ? team.logo : undefined;
  const initials = team.name.trim().split(/\s+/).map(part => part[0]).join('').slice(0, 3);
  const mark = initials.length === 1 ? team.name.trim().slice(0, 3) : initials;
  const showLogo = logo && loaded === logo;
  const content=<><span className={'team-mark' + (showLogo ? ' has-logo' : '')}>
    {!showLogo && <span>{mark.toUpperCase()}</span>}
    {logo && <img src={logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      className={showLogo ? undefined : 'loading-logo'} onLoad={() => setLoaded(logo)} onError={() => setFailed(logo)}/>}
  </span><strong>{team.name}</strong></>;
  return profile?<TeamPopover team={{...team,game}} profile={profile} settings={settings}>{content}</TeamPopover>:<div className="team">{content}</div>;
}
export function Source({ url, text }: { url: string; text: string }) {
  if (native) return <button className="text-button" onClick={() => void invoke('open_source', {url}).catch(error => alert(String(error)))}>{text}<ArrowUpRight size={13}/></button>;
  return <a className="text-button" href={url} target="_blank" rel="noopener noreferrer">{text}<ArrowUpRight size={13}/></a>;
}
export function AnalysisDetail({ prediction, settings, showSnapshot = false }: { prediction: Prediction; settings: Settings; showSnapshot?: boolean }) {
  const { analysis, snapshot } = prediction;
  return <div className="analysis-detail">
    <div className="analysis-meta"><Sparkles size={16}/> <strong>{prediction.model}</strong><span>{displayDate(prediction.date, settings)}</span></div>
    <div className="probability-label"><span>{snapshot.teams[0].name} <strong>{prediction.roster ? percentage(prediction.roster.left) : analysis.left+"%"}</strong></span><span>{snapshot.teams[1].name} <strong>{prediction.roster ? percentage(100-prediction.roster.left) : analysis.right+"%"}</strong></span></div>
    <div className="probability-track"><span style={{ width: analysis.left + '%' }}/></div>
    <p>{analysis.reason}</p>
    {prediction.roster && <div className="muted">{prediction.roster.live ? <>
      <div>Серий в обучении: {prediction.roster.live.series} · последний результат {displayDate(prediction.roster.live.latest,settings)}</div>
      <div>Серий по командам: {prediction.roster.live.teamSeries.join(' / ')} · исходная сеть: {percentage(prediction.roster.live.baseLeft)} / {percentage(100-prediction.roster.live.baseLeft)}</div>
    </> : <div>Точность за 2022/23 · {seasonAccuracy[snapshot.game]}</div>}
      {prediction.roster.sides.map((s,i)=><div key={i}>{s.team} · {s.source} · {s.players.join(', ') || 'состав не указан'} · распознано {s.playersKnown}/5</div>)}</div>}
    <div className="analysis-notes"><div><strong>Факторы неопределённости</strong><ul>{analysis.uncertainty.map((x, i) => <li key={i}>{x}</li>)}</ul></div><div><strong>Недостающие данные</strong><ul>{analysis.missing.map((x, i) => <li key={i}>{x}</li>)}</ul></div></div>
    <div className="muted">Оценка модели · {snapshot.source} · инструкция {prediction.version}</div>
    {showSnapshot && <details><summary>Предматчевый снимок</summary><pre>{JSON.stringify(snapshot, null, 2)}</pre></details>}
    {showSnapshot && prediction.prompt && <details><summary>Запрос для ChatGPT</summary><pre>{prediction.prompt}</pre></details>}
  </div>;
}

function MatchDetail({ match, ...props }: ViewProps & { match: Match }) {
  const { profile, settings, demo, notify } = props;
  const p = profile.predictions[match.id];
  const [pick, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultOpen, setResultOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [answer, setAnswer] = useState('');
  const pending = profile.manualDrafts[match.id];
  const draft = pending && sameFixture(match, pending.snapshot) ? pending : undefined;
  const permitted = canPredict(match);
  const archive = p && canPredict(match) && match.starts !== p.snapshot.starts;
  const market = settings.hideOdds ? [] : match.odds;
  const [edits, setEdits] = useState<LineupEdits>([undefined, undefined]);
  const clubRosters = currentClubs(profile, match).map(club=>club?.roster??[]);
  async function generate(mode:'api'|'codex'|'roster'|'roster-api'='api') {
    const codex = mode === 'codex';
    const local = mode === 'roster' || mode === 'roster-api';
    if (!permitted || p || pending || settings.disableAI || requests.has(match.id)) return;
    if (mode !== 'roster' && !demo && (!native || (!codex&&(!settings.apiEnabled||!settings.model)))) { setError('Подключите OpenAI и выберите модель в настройках.'); return; }
    requests.add(match.id); setBusy(true); setError('');
    try {
      let roster: Prediction['roster'];
      let version = demo ? 'demo-1' : 'arena-v1';
      let model: string, analysis: Prediction['analysis'];
      let feedback = 'Прогноз AI зафиксирован';
      if (local) {
        const source = native && !demo ? await prepare(match) : profile;
        const computed = await rosterForecast(match, source, edits, demo?'demo':settings.rosterLearning===false?'archive':'live');
        version = computed.version;
        roster = computed.roster;
        analysis = computed.analysis;
        model = roster.live ? 'RosterNet Live' : 'RosterNet';
        if (mode === 'roster-api') {
          try {
            const comment = await rosterComment(settings.model, computed.context);
            analysis.reason += ' · Комментарий OpenAI: ' + comment;
            model += ' + ' + settings.model;
          } catch (err) {
            feedback = 'Сохранён прогноз RosterNet. Комментарий OpenAI недоступен: ' + String(err);
          }
        }
      } else {
        model = demo ? 'Демонстрационный сценарий' : codex?'Codex · ChatGPT':settings.model;
        const context=demo?null:await analysisContext(match);
        if(!canPredict(match))throw Error('Матч уже начался');
        if(codex)await reserveCodex("series_"+match.id);
        const series=demo?null:codex?await codexAnswer(context):await apiAnswer(model,context);
        const recent=context?.scouting.map(x=>x.recent)??[];
        if(series?.left===50)throw Error('Равные шансы. '+series.reason);
        const result = series?{left:series.left,right:100-series.left,pick:series.left>50?'left':'right',reason:series.reason,uncertainty:['Оценка до начала серии'],missing:recent.flatMap((rows,i)=>rows.length?[]:['Нет истории команды '+match.teams[i].name])}:demoAnalysis(Number(match.id.split('-').at(-1)));
        analysis = analysisSchema.parse(result);
      }
      await update(root => {
        const profile = root.profiles[demo ? 'demo' : 'real'];
        const current = profile.matches.find(x => x.id === match.id);
        const date = now();
        if (root.mode !== (demo ? 'demo' : 'real') || root.settings.disableAI || !current || !canPredict(current, date) || !sameFixture(current, match) || profile.predictions[match.id] || profile.manualDrafts[match.id]) throw Error('Матч начался, перенесён или прогноз уже зафиксирован');
        profile.predictions[match.id] = { analysis, roster, model, date, snapshot: { ...match, odds: [] }, version };
        profile.audit.push({ id: uid(), date, action: 'Независимый прогноз AI зафиксирован' });
      });
      notify(feedback);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { requests.delete(match.id); setBusy(false); }
  }
  async function makePick() {
    if (!pick || busy) return;
    setBusy(true); setError('');
    try { await update(root => lockHuman(root.profiles[demo ? 'demo' : 'real'], match.id, pick)); notify('Прогнозы раскрыты'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); } finally { setBusy(false); }
  }
  async function manual(change: (profile: Profile) => void, message: string) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await update(root => {
        if (root.settings.disableAI) throw Error('Анализ отключён в настройках');
        change(root.profiles[demo ? 'demo' : 'real']);
      });
      notify(message);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }
  async function copyPrompt(prompt: string) {
    try { await navigator.clipboard.writeText(prompt); notify('Запрос скопирован'); }
    catch { setError('Скопируйте текст из поля «Запрос для ChatGPT» вручную.'); }
  }
  return <div className="match-detail">
    {!demo&&native&&match.status==='live'&&<button className="secondary" disabled={settings.disableAI||!candidate(match,Date.now())} onClick={()=>void forecast(notify,match.id).catch(e=>notify(String(e)))}>Запустить анализ карты в Codex</button>}
    <MapPanel match={match} demo={demo} hide={settings.hideOdds}/>
    {!demo&&native&&settings.apiEnabled&&settings.model&&match.status==='live'&&<button className="secondary" disabled={settings.disableAI||!candidate(match,Date.now())} onClick={()=>void forecast(notify,match.id,true).catch(e=>notify(String(e)))}>Анализ карты · платный API</button>}
    <div className="match-context"><div><h3>О матче</h3><span>{match.tournament} · {match.stage || 'Стадия не указана'}</span><span>{tierLabel(match.tier)} · BO{match.format}</span></div>
      <div><h3>Источник</h3><span>{match.source} · {displayDate(match.updated, settings)}</span>{match.url ? <Source url={match.url} text="Страница лиги"/> : <span>Ссылка на событие недоступна</span>}</div>
    </div>
    {match.dustUrl&&<Source url={match.dustUrl} text="Вето на Dust2.us"/>}
    {match.status !== 'cancelled' && <div><button className="secondary" onClick={() => setResultOpen(true)}>{match.status === 'finished' ? 'Исправить результат' : 'Внести результат'}</button></div>}
    {match.resultEntry?.url && <Source url={match.resultEntry.url} text="Источник результата"/>}
    {resultOpen && <MatchResultDialog match={match} demo={demo} notify={notify} onClose={() => setResultOpen(false)}/>}
    {!demo&&<ScoutingPanel match={match} profile={profile}/>}
    {!demo&&match.status==='live'&&(match.game==='Dota 2'?!match.drafts?.some(d=>d.number===1+match.score[0]+match.score[1]):!match.veto)&&<small className="muted">{match.game==='Dota 2'?'OpenDota · ждём подтверждения десяти героев текущей карты':'Dust2.us · ждём подтверждения вето'}</small>}
    {!settings.hideOdds && <section className="odds-detail"><h3>Справочные коэффициенты</h3>
      {market.length ? market.map(row => <div key={row.provider + row.market}><strong>{row.left.toFixed(2)} / {row.right.toFixed(2)}</strong> · {row.market} · {row.provider} · {row.observed?'событие обновлено ':''}{displayDate(row.date, settings)} {row.observed&&' · получено '+displayDate(row.observed,settings)} · {Date.now() - Date.parse(row.date) > 3600000 ? 'Устарели' : 'Снимок'} {row.url ? <Source url={row.url} text="Источник"/> : '· Ссылка недоступна'}</div>) : <p className="muted">Bovada · нет подтверждённой открытой линии для этой пары и времени начала.</p>}
    </section>}
    <section className="ai-detail"><div className="panel-head"><h3><Sparkles size={17}/> Анализ AI</h3>{settings.compareHuman&&p?.human && <span className="status-pill">Оба прогноза зафиксированы</span>}</div>
      {permitted && !p && !pending && !settings.disableAI && <div>
        <details><summary>Стартовые составы для RosterNet</summary>
          <p className="muted">До пяти ников через запятую. Для Dota 2 также подходят числовые Steam account ID. Если в заявке больше пяти игроков, выберите стартовую пятёрку.</p>
          {!demo && <p className="muted">Для прогноза нужно распознать хотя бы 3 из 5 игроков с каждой стороны. {settings.rosterLearning!==false?'Новые игроки учитываются после двух серий с сохранённым составом.':'Автообучение отключено.'}</p>}
          {match.teams.map((team,i)=><label key={team.id}>{team.name}
            <input aria-label={'Состав '+team.name} maxLength={600} value={edits[i] ?? (clubRosters[i].length<=5 ? clubRosters[i].join(', ') : '')}
              onChange={e=>{const next:LineupEdits=[...edits]; next[i]=e.target.value; setEdits(next);}}/>
            {clubRosters[i].length>5&&<small>{clubRosters[i].join(', ')}</small>}
          </label>)}
        </details>
        <div className="forecast-actions"><button className="secondary" disabled={busy} onClick={()=>void generate('roster')}>Прогноз RosterNet</button>
          {!demo&&native&&settings.apiEnabled&&settings.model&&<button className="secondary" disabled={busy} onClick={()=>void generate('roster-api')}>RosterNet + OpenAI</button>}
        </div>
      </div>}
      {!demo&&native&&permitted&&!p&&!pending&&!settings.disableAI&&<div className="forecast-actions">
        <button className="primary" disabled={busy} onClick={()=>void generate('codex')}><Sparkles size={15}/>{busy?'Идёт анализ…':'Прогноз серии через Codex'}</button>
        <small className="muted">Через вход ChatGPT · 1 запрос{settings.compareHuman?' · результат откроется после вашего выбора':''}</small>
      </div>}
      {!settings.compareHuman ? p ? <AnalysisDetail prediction={p} settings={settings}/> : <>
        {match.chatPicks&&<p>Прогноз ИИ · {aiSeriesPick(profile,match)?.name}</p>}
        {(demo||(native&&settings.apiEnabled&&settings.model))&&<button className="secondary" disabled={!permitted||busy||settings.disableAI||Boolean(pending)} onClick={()=>void generate()}>{busy?'Формируем прогноз…':'Через платный API'}</button>}
      </> : p?.human ? <><p className="muted">Ваш прогноз · {p.snapshot.teams.find(x => x.id === p.human?.team)?.name} · {displayDate(p.human.date, settings)}</p><AnalysisDetail prediction={p} settings={settings}/></>
        : p ? <><p className="muted">{archive ? 'Расписание изменилось. Сохранён исходный прогноз, фиксация закрыта.' : permitted ? 'Анализ сохранён и раскроется после фиксации вашего прогноза.' : 'Срок фиксации истёк. Прогноз остался закрытым.'}</p>
          {permitted && !archive && <div className="pick-row"><label>Предполагаемый победитель<select value={pick} onChange={event => choose(event.target.value)}><option value="">Выберите команду</option>{p.snapshot.teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}</select></label><button className="primary" disabled={!pick || busy} onClick={makePick}>Зафиксировать прогноз</button></div>}</>
          : <><p className="muted">{settings.disableAI ? 'Анализ отключён в настройках.' : permitted ? 'Выберите способ получить прогноз до начала матча.' : 'Анализ доступен до начала встречи.'}</p>
            <div className="forecast-actions">
              <button className="secondary" disabled={!permitted || busy || settings.disableAI} onClick={() => {setManualOpen(true); setError('');}}><MessageSquare size={15}/> Через ChatGPT</button>
              {(demo || (native && settings.apiEnabled && settings.model)) && <button className="secondary" disabled={!permitted || busy || settings.disableAI || Boolean(pending)} onClick={()=>void generate()}>{busy && !manualOpen ? 'Формируем прогноз…' : demo ? 'Сформировать прогноз' : 'Через платный API'}</button>}
            </div>
            {(manualOpen || draft) && permitted && !settings.disableAI && <div className="manual-forecast">
              {!draft ? <>
                {pending && <p className="muted">Матч перенесён или состав участников изменился. Зафиксируйте выбор для нового снимка.</p>}
                <p className="muted">Зафиксируйте свой выбор, затем отправьте готовый запрос в ChatGPT и вставьте ответ сюда.</p>
                <div className="pick-row"><label>Ваш прогноз<select value={pick} onChange={event => choose(event.target.value)}><option value="">Выберите команду</option>{match.teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}</select></label>
                  <button className="primary" disabled={!pick || busy} onClick={() => void manual(x => startManualForecast(x, match.id, pick), 'Ваш выбор зафиксирован')}>Зафиксировать выбор</button></div>
              </> : <>
                <p className="muted">Ваш выбор зафиксирован. Отправьте запрос в ChatGPT и вставьте ответ целиком.</p>
                <div className="forecast-actions"><button className="secondary" onClick={() => void copyPrompt(draft.prompt)}><ClipboardCopy size={15}/> Скопировать запрос</button><Source url="https://chatgpt.com/" text="Открыть ChatGPT"/></div>
                <details><summary>Запрос для ChatGPT</summary><textarea aria-label="Запрос для ChatGPT" value={draft.prompt} readOnly rows={5}/></details>
                <label>Ответ ChatGPT<textarea value={answer} onChange={event => setAnswer(event.target.value)} maxLength={15000} rows={4} placeholder="Вставьте JSON из ответа ChatGPT"/></label>
                <button className="primary" disabled={!answer.trim() || busy} onClick={() => void manual(x => importManualForecast(x, match.id, answer), 'Прогноз ChatGPT сохранён')}>Сохранить прогноз ChatGPT</button>
              </>}
            </div>}
          </>}
      {error && <p className="negative" role="alert">{error}</p>}
    </section>
  </div>;
}

export default function Matches(props: ViewProps) {
  const { profile, settings, enabled, demo, notify } = props;
  const tierTeams=useMemo(()=>new Set(profile.matches.filter(m=>m.tier.startsWith('Tier-1')).flatMap(m=>m.teams.map(t=>m.game+':'+t.id))),[profile.matches]);
  const [status, setStatus] = useState('all');
  const [game, setGame] = useState('all');
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('');
  const [tournament, setTournament] = useState('');
  const [format, setFormat] = useState('');
  const [forecast, setForecast] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [expandFilters, setExpandFilters] = useState(false);
  const [open, setOpen] = useState('');
  const [max, setMax] = useState(12);
  const summary = useMemo(() => comparisons(profile).filter(x => enabled.includes(x.match.game)), [profile, enabled]);
  const eligible = profile.matches.filter(m => enabled.includes(m.game))
    .filter(m => (game === 'all' || game === m.game) && (status === 'all' || status === scheduleStatus(m)) &&
    (!date || date === localDay(m.starts, settings.timezone)) && (!tournament || tournament === m.tournament) && (!format || Number(format) === m.format) &&
    (!forecast || (forecast === 'yes') === Boolean(profile.predictions[m.id])) && (!favorite || profile.favorites.includes(m.id)) &&
    [m.tournament, m.teams[0].name, m.teams[1].name].some(name => name.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => {
      const priorities = { live: 0, upcoming: 1, finished: 2, postponed: 3, cancelled: 4, unconfirmed:5 };
      return priorities[scheduleStatus(a)] - priorities[scheduleStatus(b)] || (a.status === 'upcoming' ? a.starts.localeCompare(b.starts) : b.starts.localeCompare(a.starts)); });
  const hidden = eligible.filter(m=>scheduleStatus(m)==='upcoming'&&!m.tier.startsWith('Tier-1')).length;
  const selected=eligible.filter(m=>!settings.tierOnly||m.tier.startsWith('Tier-1'));
  const accuracy = (key: 'human' | 'ai') => summary.length ? summary.filter(row => row[key]).length / summary.length * 100 : null;
  const tournaments = [...new Set(profile.matches.map(x => x.tournament))].sort();
  const formats = [...new Set(profile.matches.map(x => x.format))].sort((a,b) => a-b);
  function toggle(id: string) {
    void update(root => {
      const current = root.profiles[demo ? 'demo' : 'real'];
      current.favorites = current.favorites.includes(id) ? current.favorites.filter(item => item !== id) : [...current.favorites, id];
    }).catch(error => notify(String(error)));
  }
  return <>
    <header className="page-header"><div><h1>Матчи</h1><p>{settings.tierOnly ? 'Встречи тира 1' : 'Профессиональные встречи'} · CS2 и Dota 2</p></div><label className="select-shell date-select"><CalendarDays size={16}/><input aria-label="Дата матча" type="date" value={date} onChange={e => setDate(e.target.value)}/>{date && <button className="subtle" onClick={() => setDate('')}>Сбросить</button>}</label></header>
    {settings.compareHuman&&<section className="panel duel-strip"><div className="strip-title"><Trophy size={21}/><div><h2>Human vs AI</h2><p>{summary.length} завершённых сравнений</p></div></div>
      <div><small>Пользователь</small><strong>{percent(accuracy('human'))}</strong><span>{summary.filter(x => x.human).length} верных</span></div><div><small>Искусственный интеллект</small><strong>{percent(accuracy('ai'))}</strong><span>{summary.filter(x => x.ai).length} верных</span></div>
    </section>}
    <div className="tier-switch"><label className="check"><input type="checkbox" checked={settings.tierOnly} onChange={e=>{const value=e.target.checked;void update(root=>{root.settings.tierOnly=value}).catch(e=>notify(String(e)))}}/> Только тир 1</label>
    {settings.tierOnly && hidden>0 && <button className="text-button" onClick={()=>void update(root=>{root.settings.tierOnly=false}).catch(e=>notify(String(e)))}>Показать все тиры · скрыто предстоящих матчей {hidden}</button>}</div>
    {!demo&&<div className="tier-switch"><label className="inline">Прогнозы Codex
      <select aria-label="Автопрогнозы карт" disabled={settings.disableAI} value={settings.disableAI?'off':settings.autoMaps??'top'}
       onChange={e=>{const v=e.target.value as 'top'|'off'|'all';void update(r=>{r.settings.autoMaps=v}).catch(e=>notify(String(e)))}}>
       <option value="top">Тир 1 и избранное</option><option value="all">Все тиры</option><option value="off">Вручную</option>
      </select></label><small className="muted">ChatGPT · до {settings.codexLimit??settings.aiLimit} запросов в день · {profile.mapAttempts?.filter(a=>localDay(a.date,settings.timezone)===localDay(now(),settings.timezone)).length??0} запросов сегодня</small></div>}
    <div className="match-toolbar"><div className="segments"><button aria-pressed={game === 'all'} onClick={() => setGame('all')}>Все игры</button>{games.map(x => <button aria-pressed={game === x} key={x} onClick={() => setGame(x)}><GameIcon game={x}/> {x}</button>)}</div>
      <div className="segments">{[['all','Все'],['live','Live'],['upcoming','Предстоящие'],['finished','Завершённые']].map(([key,text]) => <button aria-pressed={status === key} key={key} onClick={() => setStatus(key)}>{text}</button>)}</div>
      <label className="search"><Search size={16}/><input type="search" aria-label="Поиск матчей" placeholder="Поиск матчей" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <IconButton icon={Filter} label="Дополнительные фильтры" className={expandFilters ? 'selected-icon' : ''} onClick={() => setExpandFilters(!expandFilters)}/>
    </div>
    {expandFilters && <div className="panel match-extra"><select aria-label="Турнир" value={tournament} onChange={e => setTournament(e.target.value)}><option value="">Все турниры</option>{tournaments.map(x => <option key={x}>{x}</option>)}</select>
      <select aria-label="Формат" value={format} onChange={e => setFormat(e.target.value)}><option value="">Все форматы</option>{formats.map(x => <option value={x} key={x}>BO{x}</option>)}</select>
      <select aria-label="Прогноз" value={forecast} onChange={e => setForecast(e.target.value)}><option value="">Любой прогноз</option><option value="yes">Есть прогноз</option><option value="no">Без прогноза</option></select>
      <label className="check"><input type="checkbox" checked={favorite} onChange={e => setFavorite(e.target.checked)}/> Избранное</label></div>}
    {!selected.length && <section className="panel"><Empty icon={CalendarDays} title={profile.matches.length ? 'Матчи не найдены' : 'Нет загруженных матчей'}
      detail={profile.matches.length ? 'Проверьте выбранные даты, дисциплины и фильтры.' : 'Подключите PandaScore в настройках или откройте демонстрационный режим.'}/></section>}
    <div className="match-list">{selected.slice(0,max).map(match => {
      const prediction = profile.predictions[match.id];
      const currentStatus=scheduleStatus(match);
      const odds = !settings.hideOdds && match.odds[0];
      return <article className={'panel match-card ' + gameClass(match.game) + (open === match.id ? ' expanded' : '')} key={match.id}>
        <div className="match-row">
          <div className="fixture-meta"><GameBadge game={match.game}/><strong>{match.tournament}</strong><small>{tierLabel(match.tier)} · BO{match.format}</small></div>
          <div className="fixture"><Team key={match.teams[0].id} team={match.teams[0]} game={match.game} settings={settings} profile={tierTeams.has(match.game+':'+match.teams[0].id)?profile:undefined}/><div className="score"><span className={'status-pill ' + currentStatus}>{statusLabel[currentStatus]}</span><strong>{match.status === 'live' || match.status === 'finished' ? match.score.join(' : ') : displayDate(match.starts, settings)}</strong>{!settings.compareHuman ? (prediction||match.chatPicks)&&<small>Прогноз ИИ</small> : prediction ? <small>{prediction.human ? 'Прогнозы открыты' : 'AI зафиксирован'}</small> : (profile.manualDrafts[match.id] || match.chatPicks) && <small>Выбор зафиксирован</small>}</div><Team key={match.teams[1].id} team={match.teams[1]} game={match.game} settings={settings} profile={tierTeams.has(match.game+':'+match.teams[1].id)?profile:undefined}/></div>
          <div className="fixture-actions">{!settings.hideOdds && <div className="odds-summary">{odds ? <><strong>{odds.left.toFixed(2)} · {odds.right.toFixed(2)}</strong><small>{demo ? 'Демо-коэффициенты' : odds.provider+' · '+odds.market}</small></> : <small>Коэфф. · нет данных</small>}</div>}
            <IconButton icon={Star} label={profile.favorites.includes(match.id) ? 'Убрать из избранного' : 'В избранное'} className={profile.favorites.includes(match.id) ? 'favorite' : ''} onClick={() => toggle(match.id)}/>
            <IconButton icon={ChevronDown} label={open === match.id ? 'Свернуть подробности' : 'Раскрыть матч'} className={open === match.id ? 'rotate' : ''} onClick={() => setOpen(open === match.id ? '' : match.id)}/>
          </div>
        </div>
        {open === match.id && <MatchDetail match={match} {...props}/>}
      </article>;
    })}</div>
    {selected.length > max && <button className="secondary load-more" onClick={() => setMax(max + 12)}>Показать ещё · {selected.length - max}</button>}
  </>;
}
