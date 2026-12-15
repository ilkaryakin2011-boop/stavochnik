import {useScouting} from './scouting';
import {captureSquads} from './roster-samples';
import {useRosterLearning} from './roster-live';
import '@fontsource-variable/inter';
import './style.css';
import { Component, Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { MotionConfig } from 'motion/react';
import { Archive, Bell, CalendarDays, ChartNoAxesColumnIncreasing, ChevronDown, Keyboard, Minus, PanelLeftClose, PanelLeftOpen, RefreshCw, Settings as Gear, Square, Trophy, Wallet, X } from 'lucide-react';
import { displayDate, games, now, uid, type Game } from './domain';
import { mergeMatchUpdate } from './match-results';
import {useFeed} from './feed';
import { pandaMatches } from './providers';
import { initialize, loadRemoteMatches, refreshLocalJournal, native, providerStatus, update, useStore } from './storage';
import { Empty, GameIcon, IconButton, Logo, Modal, Toast, gameClass } from './ui';
import { Onboarding } from './settings';

const financeModule=()=>import('./finance');
const matchesModule=()=>import('./matches');
const analyticsModule=()=>import('./analytics');
const teamsModule=()=>import('./team-profiles');
const Teams=lazy(teamsModule);
const settingsModule=()=>import('./settings');
const Finance=lazy(financeModule);
const Matches=lazy(matchesModule);
const Analytics=lazy(analyticsModule);
const History=lazy(async()=>({default:(await analyticsModule()).History}));
const Preferences=lazy(settingsModule);

const nav = [
  ['matches', 'Матчи', CalendarDays], ['duel', 'Противостояние', Trophy], ['stats', 'Статистика', ChartNoAxesColumnIncreasing],
  ['finance', 'Финансы', Wallet], ['history', 'История', Archive], ['teams', 'Команды', Trophy], ['settings', 'Настройки', Gear]
] as const;
type Page = typeof nav[number][0];
const shortcuts = [['Ctrl+1','Матчи'],['Ctrl+2','Противостояние'],['Ctrl+3','Статистика'],['Ctrl+4','Финансы'],['Ctrl+5','История'],['Ctrl+,','Настройки'],['Ctrl+R','Обновить'],['Ctrl+F','Поиск'],['Escape','Закрыть диалог'],['Alt+F4','Закрыть окно']];
const queryClient = new QueryClient();

class ErrorBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() {
    return this.state.error ? <div className="launch"><Empty icon={RefreshCw} title="Ошибка интерфейса" detail="Перезапустите экран, чтобы вернуться к сохранённым данным."
      action={<button className="primary" onClick={() => location.reload()}>Перезапустить</button>}/></div> : this.props.children;
  }
}
function Splash({ phase, error }: { phase: string; error: string }) {
  return <div className="launch"><Logo/><h1>Esports Arena</h1><p>Human vs AI</p>
    {error ? <><div className="negative" role="alert">Не удалось загрузить локальные данные.</div><button className="secondary" onClick={() => void initialize()}>Повторить запуск</button></> :
      <><div className="loading-track"><span/></div><span className="muted" role="status">{phase}</span></>}
    <small>0.1.17</small></div>;
}
function Loading() {
  return <div className="skeleton-screen" aria-label="Загрузка страницы" role="status"><div/><div className="skeleton-row"><i/><i/><i/><i/></div><div className="skeleton-chart"/></div>;
}
function WindowControls() {
  if (!native) return null;
  const window = getCurrentWindow();
  return <div className="window-controls"><IconButton icon={Minus} label="Свернуть" onClick={() => void window.minimize()}/><IconButton icon={Square} label="Развернуть или восстановить" onClick={() => void window.toggleMaximize()}/><IconButton icon={X} label="Закрыть окно" className="close-window" onClick={() => void window.close()}/></div>;
}

function App() {
  const { data, phase, ready, error, busy } = useStore();
  const [navigation, setNavigation] = useState<{ page: Page; mode: 'demo' | 'real' }>();
  const [modulesReady,setModulesReady]=useState(false);
  const [dialog, setDialog] = useState<'notices' | 'shortcuts' | ''>('');
  const [toast, setToast] = useState('');
  const [seen, setSeen] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const notify = useCallback((text: string) => setToast(text), []);
  const dismiss = useCallback(() => setToast(''), []);
  const demo = data.mode === 'demo';
  const navigated = navigation?.mode === data.mode;
  const page = navigated ? (!data.settings.compareHuman&&navigation.page==='duel'?'stats':navigation.page) : demo ? 'finance' : 'matches';
  const setPage = useCallback((target: Page) => setNavigation({ page: target, mode: useStore.getState().data.mode }), []);
  const settings = data.settings;
  const profile = data.profiles[data.mode];

  useEffect(()=>{const timer=setInterval(refreshLocalJournal,5000);return ()=>clearInterval(timer)},[]);
  useEffect(() => {
    void initialize();
    void Promise.allSettled([financeModule(),matchesModule(),analyticsModule(),settingsModule(),teamsModule()]).then(()=>setModulesReady(true));
  }, []);
  const keys = useQuery({ queryKey: ['keys'], queryFn: providerStatus, retry: false, enabled: ready });
  const changed = useCallback(() => { void queryClient.invalidateQueries({queryKey: ['keys']}); }, []);
  useScouting(ready&&data.onboarded&&online&&!demo&&!!keys.data?.pandascore);
  useRosterLearning(data.profiles.real,ready&&data.onboarded&&!demo&&!settings.disableAI&&settings.rosterLearning!==false);
  useFeed(ready && data.onboarded && online && !demo && !!profile.matches.length,notify);
  const matchQuery = useQuery({
    queryKey: ['panda-matches'], queryFn: async () => ({ rows: await loadRemoteMatches(), date: now() }),
    enabled: native && ready && data.onboarded && !demo && !!keys.data?.pandascore && online,
    staleTime: settings.interval * 60_000, refetchInterval: profile.matches.some(m=>m.status==='live'||(m.status==='upcoming'&&Math.abs(Date.parse(m.starts)-Date.now())<1200000))?120000:settings.interval * 60_000,
    refetchIntervalInBackground: true, retry: 1, retryDelay: 2000, refetchOnWindowFocus: false
  });
  const refreshing = matchQuery.isFetching && !demo;
  useEffect(() => {
    const connection = () => setOnline(navigator.onLine);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    return () => { window.removeEventListener('online', connection); window.removeEventListener('offline', connection); };
  }, []);
  useEffect(() => {
    if (!matchQuery.data || demo || matchQuery.data.date === profile.refreshed) return;
    const result = matchQuery.data;
    void update(root => {
      const current = root.profiles.real;
      if (current.refreshed && current.refreshed >= result.date) return;
      const before = new Map(current.matches.map(x => [x.id,x]));
      const mapped = pandaMatches(result.rows, root.settings.tierList, result.date);
      for (const match of mapped) {
        const previous = before.get(match.id);
        const entry = mergeMatchUpdate(previous, match);
        before.set(match.id, entry);
        if (root.settings.notifications && previous && (previous.status === 'live' || previous.status === 'upcoming') && entry.status === 'finished') {
          current.notices.unshift({ id: uid(), date: result.date, title: 'Матч завершён', text: entry.teams.map(x => x.name).join(' vs ') + ' · ' + entry.score.join(' : ') });
        }
      }
      const merged = [...before.values()].sort((a,b) => b.starts.localeCompare(a.starts));
      const pinned = (match: typeof merged[number]) => current.predictions[match.id] || current.manualDrafts[match.id] || match.reports || match.maps || match.resultEntry || match.chatPicks || match.openingLine;
      const keep = merged.filter(pinned);
      current.matches = [...keep, ...merged.filter(x => !pinned(x)).slice(0, Math.max(0, 6000 - keep.length))];
      if (root.mode==='real' && !root.settings.disableAI && root.settings.rosterLearning!==false) captureSquads(current,now());
      current.notices = current.notices.slice(0,80);
      current.refreshed = result.date;
    }).catch(error => notify(String(error)));
  }, [matchQuery.data, demo, profile.refreshed, notify]);
  useEffect(() => {
    if (!matchQuery.error || !settings.notifications || demo) return;
    const text = String(matchQuery.error);
    void update(root => {
      const current = root.profiles.real;
      if (current.notices.some(item => item.title === 'Ошибка PandaScore' && item.text === text)) return;
      current.notices.unshift({ id: uid(), date: now(), title: 'Ошибка PandaScore', text: text.slice(0,600) });
      current.notices = current.notices.slice(0,80);
    }).catch(() => undefined);
  }, [matchQuery.error, settings.notifications, demo]);

  const refresh = useCallback(() => {
    if (!online) { notify('Нет подключения к интернету'); return; }
    if (demo) { notify('Демонстрационные записи доступны локально'); return; }
    if (!keys.data?.pandascore) { notify('Подключите PandaScore в настройках'); return; }
    void matchQuery.refetch().then(result => notify(result.error ? String(result.error) : 'Матчи обновлены'));
  }, [online, demo, keys.data?.pandascore, matchQuery.refetch, notify]);
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (!data.onboarded || !e.ctrlKey || e.altKey || e.shiftKey || document.querySelector('dialog[open]')) return;
      const number = Number(e.key);
      const target = number >= 1 && number <= 5 ? nav[number - 1][0] : e.key === ',' ? 'settings' : null;
      if (target) { e.preventDefault(); setPage(target); }
      if (e.key.toLowerCase() === 'r') { e.preventDefault(); refresh(); }
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        const field = document.querySelector<HTMLInputElement>('.main-content input[type="search"], .main-content input[aria-label*="Поиск"]');
        if (field) field.focus();
        else { setPage('matches'); setTimeout(() => document.querySelector<HTMLInputElement>('input[aria-label="Поиск матчей"]')?.focus(), 250); }
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [data.onboarded, refresh, setPage]);
  useEffect(() => {
    if (!native) return;
    let dispose: (() => void) | undefined;
    let mounted = true;
    void getCurrentWindow().onCloseRequested(event => {
      if (useStore.getState().busy) { event.preventDefault(); notify('Дождитесь сохранения'); }
      else if (document.querySelector('dialog[open] form') && !confirm('Закрыть приложение и сбросить несохранённую форму?')) event.preventDefault();
    }).then(unlisten => { if (mounted) dispose = unlisten; else unlisten(); });
    return () => { mounted = false; dispose?.(); };
  }, [notify]);
  function toggleGame(game: Game) {
    void update(root => { root.enabled = root.enabled.includes(game) ? root.enabled.filter(item => item !== game) : [...root.enabled,game]; }).catch(error => notify(String(error)));
  }
  const motionSetting = settings.motion ? 'user' : 'always';
  if (!ready) return <><div data-tauri-drag-region className="launch-window"><WindowControls/></div><Splash phase={phase} error={error}/></>;
  if (settings.motion&&settings.launchMotion&&!modulesReady) return <><div data-tauri-drag-region className="launch-window"><WindowControls/></div><Splash phase="Загрузка разделов" error=""/></>;
  if (!data.onboarded) return <MotionConfig reducedMotion={motionSetting}><div data-tauri-drag-region className="launch-window"><WindowControls/></div>
    <Onboarding notify={notify} finish={() => setNavigation(undefined)} changed={changed}/><Toast text={toast} dismiss={dismiss}/></MotionConfig>;
  const props = { profile, settings, enabled: data.enabled, demo, notify };
  const noticesUnread = profile.notices.length > 0 && seen !== profile.notices[0].id;
  return <MotionConfig reducedMotion={motionSetting}>
    <div className={'shell' + (settings.collapsed ? ' collapsed' : '') + (settings.compact ? ' compact' : '') + (!settings.motion ? ' no-motion' : '')} style={{ zoom: settings.scale / 100 }}>
      <aside className="sidebar">
        <div className="brand"><Logo/><div><strong>Esports Arena</strong><small>{settings.compareHuman?'Human vs AI':'Прогнозы ИИ'}</small></div></div>
        <nav className="nav" aria-label="Основная навигация">{nav.filter(([key])=>settings.compareHuman||key!=='duel').map(([key,label,Icon]) => <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => setPage(key)} aria-label={label} title={label}><Icon size={20} strokeWidth={1.75}/><span>{label}</span></button>)}</nav>
        <div className="disciplines"><h2>Дисциплины</h2>{games.map(game => <label key={game} title={game} className={gameClass(game)}><input type="checkbox" checked={data.enabled.includes(game)} onChange={() => toggleGame(game)}/><GameIcon game={game}/> <span>{game}</span></label>)}</div>
        <div className="sidebar-footer"><div className="status-block"><span className={'connection-dot' + (!online ? ' offline' : '')}/><div><strong>{demo ? 'Локальные данные' : !online ? 'Офлайн' : matchQuery.error ? 'Ошибка источника' : keys.data?.pandascore ? 'PandaScore' : 'Источник не подключён'}</strong><small>{profile.refreshed ? 'Обновлено ' + displayDate(profile.refreshed, settings) : demo ? 'Демонстрационный профиль' : 'Финансы доступны офлайн'}</small></div></div>
          <div className="footer-line"><span>v0.1.17</span><div className="inline"><IconButton icon={RefreshCw} label="Обновить данные" className={refreshing ? 'spinning' : ''} disabled={refreshing} onClick={refresh}/><IconButton icon={settings.collapsed ? PanelLeftOpen : PanelLeftClose} label={settings.collapsed ? 'Развернуть меню' : 'Свернуть меню'} onClick={() => void update(root => { root.settings.collapsed = !root.settings.collapsed; }).catch(error => notify(String(error)))}/></div></div></div>
      </aside>
      <div className="workspace">
        <header className="utility" data-tauri-drag-region>
          <div className="utility-path"><span>Esports Arena</span><ChevronDown size={11}/><strong>{nav.find(x=>x[0]===page)?.[1]}</strong></div>
          <div className="utility-actions">
            {demo && <button className="demo-badge" title="Открыть настройки профиля" onClick={() => setPage('settings')}><span/>Демо-режим</button>}
            <IconButton icon={Keyboard} label="Горячие клавиши" onClick={() => setDialog('shortcuts')}/>
            <div className="notice-trigger"><IconButton icon={Bell} label="Уведомления" onClick={() => {setSeen(profile.notices[0]?.id ?? '');setDialog('notices');}}/>{noticesUnread && <i/>}</div>
            <WindowControls/>
          </div>
        </header>
        <main className="main-content" aria-busy={busy} key={data.mode}>
          <Suspense fallback={<Loading/>}><div key={page} className={navigated && settings.motion ? 'page page-enter' : settings.motion&&settings.launchMotion?'page launch-enter':'page'}>
            {page === 'finance' ? <Finance {...props}/> : page === 'matches' ? <Matches {...props}/> : page === 'history' ? <History {...props}/> : page==='teams'?<Teams {...props}/> : page === 'settings' ?
              <Preferences data={data} notify={notify} navigate={setPage} changed={changed}/> : <Analytics {...props} section={page}/>}
          </div></Suspense>
        </main>
      </div>
    </div>
    {dialog === 'notices' && <Modal title="Уведомления" onClose={() => setDialog('')}><div className="notification-list">{profile.notices.length ? profile.notices.map(notice => <div key={notice.id}><strong>{notice.title}</strong><small>{displayDate(notice.date,settings)}</small><p>{notice.text}</p></div>) : <Empty icon={Bell} title="Уведомлений нет" detail="Здесь появятся важные события и ошибки источников."/>}</div></Modal>}
    {dialog === 'shortcuts' && <Modal title="Горячие клавиши" onClose={() => setDialog('')}><dl className="shortcuts">{shortcuts.map(([key,text]) => <div key={key}><dt>{text}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl></Modal>}
    <Toast text={toast} dismiss={dismiss}/>
  </MotionConfig>;
}

createRoot(document.getElementById('root')!).render(<ErrorBoundary><QueryClientProvider client={queryClient}><App/></QueryClientProvider></ErrorBoundary>);
