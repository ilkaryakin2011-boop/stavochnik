import {CodexSettings} from './codex-settings';
import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Database, Download, KeyRound, Monitor, ShieldCheck, SlidersHorizontal, Sparkles, Upload } from 'lucide-react';
import { currencies, displayDate, games, parseMoney, asInput, type Currency, type Game, type Root, type Settings } from './domain';
import { useLiveStatus } from './roster-live';
import { seedDemo } from './demo';
import { backup, readBackup } from './records';
import { credential, listModels, loadRemoteMatches, native, providerStatus, update, type Provider } from './storage';
import { GameIcon, Logo, Modal } from './ui';
import { reclassify } from './providers';
import { PhoneSettings } from './phone-settings';

const zones = ['Europe/Moscow','Europe/Kaliningrad','Europe/London','Europe/Berlin','UTC','Asia/Dubai','Asia/Yekaterinburg','Asia/Novosibirsk','Asia/Vladivostok','America/New_York','America/Los_Angeles'];
const supportedZones = [...new Set([...zones, ...Intl.supportedValuesOf('timeZone')])];
type Props = { data: Root; notify: (text: string) => void; navigate: (target: 'matches' | 'finance') => void; changed: () => void };
function RosterSettings({data,change}:{data:Root;change:(s:Partial<Settings>)=>void}) {
  const status=useLiveStatus(),s=data.settings;
  const enabled=s.rosterLearning!==false;
  return <section className="settings-ai" aria-label="RosterNet Live">
    <h3>RosterNet Live</h3>
    <label className="check"><input type="checkbox" checked={enabled} disabled={s.disableAI}
      onChange={e=>change({rosterLearning:e.target.checked})}/>Обучать на новых результатах PandaScore</label>
    <p>В личном профиле сеть обновляется на этом компьютере, пока открыто приложение. Используются завершённые серии за 90 дней. Запросы к OpenAI не нужны.</p>
    {data.mode==='demo' ? <p>В деморежиме обучение приостановлено.</p> :
     s.disableAI || !enabled ? <p>Автообучение приостановлено.</p> : games.map(game=>{
       const info=status[game];
       return <p key={game}><strong>{game}</strong> · {!info?'Подготовка…':info==='error'?'Не удалось обновить модель':
         !info.latest?'Нет подходящих результатов. Проверьте подключение PandaScore.':
         'Серий в обучении: '+info.series+', из них с двумя пятёрками: '+info.withSquads+'. Последний результат: '+displayDate(info.latest,s)}</p>;
     })}
    <small className="muted">Состав клуба может отличаться от стартового. Зафиксированные прогнозы не меняются.</small>
  </section>;
}
function SecretField({ provider, label, notify, changed }: { provider: Provider; label: string; notify: Props['notify']; changed: () => void }) {
  const key = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function save(remove: boolean) {
    if (!native || busy || (!remove && !key.current?.value.trim())) return;
    setBusy(true);
    try {
      await credential(provider, remove ? '' : key.current?.value ?? '');
      if (key.current) key.current.value = '';
      notify(remove ? 'Ключ удалён' : 'Ключ сохранён в хранилище Windows');
      changed();
    } catch (error) { notify(String(error)); } finally { setBusy(false); }
  }
  return <div className="key-row"><label>{label}<input ref={key} type="password" autoComplete="new-password" placeholder={native ? 'Введите API-ключ' : 'Доступно в приложении Windows'} disabled={!native || busy}/></label>
    <button className="secondary" disabled={!native || busy} onClick={() => void save(false)}>Сохранить ключ</button>
    <button className="subtle" disabled={!native || busy} onClick={() => void save(true)}>Удалить ключ</button></div>;
}

export default function Preferences({ data, notify, navigate, changed }: Props) {
  const { settings } = data;
  const [models, setModels] = useState<string[]>([]);
  const [restoring, setRestoring] = useState<Root>();
  const [backupAction, setBackupAction] = useState<'save' | File>();
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [keys, setKeys] = useState('');
  const [testing, setTesting] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState('general');
  const categories = [['general','Общие', SlidersHorizontal], ['display','Внешний вид', Monitor], ['sources','Источники', KeyRound], ['ai','Искусственный интеллект', Sparkles], ['data','Данные', Database], ['about','О приложении', ShieldCheck]] as const;
  const patch = async (delta: Partial<Settings>) => {
    try { await update(root => { Object.assign(root.settings, delta); }); notify('Настройки сохранены'); }
    catch (error) { notify(String(error)); }
  };
  async function general(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currency = form.get('currency') as Currency;
    try {
      await patch({ timezone: String(form.get('timezone')), currency, clock24: form.get('clock') === '24',
        spendLimit: parseMoney(String(form.get('spend') || '0'), currency), lossLimit: parseMoney(String(form.get('loss') || '0'), currency) });
    } catch { notify('Введите корректную сумму лимита'); }
  }
  async function test(provider: Provider) {
    if (testing) return;
    setTesting(true);
    try {
      if (provider === 'openai') {
        const available = await listModels();
        setModels(available);
        if (!available.length) notify('Список моделей пуст');
        else notify('Подключение OpenAI работает');
      } else {
        const fixtures = await loadRemoteMatches();
        notify('PandaScore ответил · ' + fixtures.reduce((total,x) => total + x.rows.length,0) + ' записей');
      }
    } catch (error) { notify(String(error)); } finally { setTesting(false); }
  }
  async function switchMode() {
    try {
      const mode = data.mode === 'demo' ? 'real' : 'demo';
      await update(root => {
        if (mode === 'demo' && !root.demoSeeded) { root.profiles.demo = seedDemo(); root.demoSeeded = true; }
        root.mode = mode;
      });
      navigate(mode === 'demo' ? 'finance' : 'matches');
    } catch (error) { notify(String(error)); }
  }
  return <>
    <header className="page-header"><div><h1>Настройки</h1><p>Интерфейс, источники и локальные данные</p></div></header>
    <div className="settings-layout">
      <nav className="panel settings-nav" aria-label="Категории настроек">{categories.map(([id,text,Icon]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><Icon size={17}/> {text}</button>)}</nav>
      <section className="panel settings-content" key={tab}>
        {tab === 'general' && <><h2>Общие</h2><form className="form-grid" onSubmit={general}>
          <label>Язык интерфейса<select aria-label="Язык" defaultValue="ru"><option value="ru">Русский</option></select></label>
          <label>Часовой пояс<select name="timezone" defaultValue={settings.timezone}>{supportedZones.map(x => <option key={x}>{x}</option>)}</select></label>
          <label>Валюта<select name="currency" defaultValue={settings.currency}>{currencies.map(x => <option key={x}>{x}</option>)}</select></label>
          <label>Формат времени<select name="clock" defaultValue={settings.clock24 ? '24' : '12'}><option value="24">24 часа</option><option value="12">12 часов</option></select></label>
          <label>Месячный лимит расходов<input name="spend" inputMode="decimal" defaultValue={asInput(settings.spendLimit,settings.currency)}/></label>
          <label>Месячный лимит убытков<input name="loss" inputMode="decimal" defaultValue={asInput(settings.lossLimit,settings.currency)}/></label>
          <div className="full dialog-actions"><button className="primary">Сохранить</button></div>
        </form></>}
        {tab === 'display' && <><h2>Внешний вид</h2><div className="switch-list">
          {([['compact','Компактный режим'],['motion','Анимации'],['launchMotion','Анимация запуска'],['compareHuman','Сравнение человека и ИИ'],['collapsed','Свёрнутая боковая панель'],['hideOdds','Скрывать справочные коэффициенты'],['notifications','Уведомления об обновлениях и ошибках']] as const).map(([field,text]) => <label className="check" key={field}><input type="checkbox" checked={settings[field]} onChange={e => void patch({ [field]: e.target.checked })}/>{text}</label>)}
          <label>Масштаб интерфейса<select value={settings.scale} onChange={e => void patch({ scale: Number(e.target.value) })}>{[85,90,100,110,125].map(x => <option value={x} key={x}>{x}%</option>)}</select></label>
        </div></>}
        {tab === 'sources' && <><h2>Источники данных</h2><p className="muted">PandaScore · расписание, результаты и статусы матчей. Справочные коэффициенты доступны в демонстрационном профиле.</p>
          <SecretField provider="pandascore" label="PandaScore API" notify={notify} changed={changed}/>
          <div className="settings-buttons"><button className="secondary" disabled={!native || testing} onClick={() => void test('pandascore')}>Проверить подключение</button>
            <button className="subtle" disabled={!native} onClick={async () => { try { const keys = await providerStatus(); setKeys(keys.pandascore ? 'Ключ сохранён' : 'Ключ отсутствует'); } catch (error) { notify(String(error)); } }}>Статус ключа</button><span className="muted">{keys}</span></div>
          <form className="form-grid section-divider" onSubmit={async e => {
            e.preventDefault(); const f = new FormData(e.currentTarget);
            const tierList = String(f.get('tiers') ?? '');
            try { await update(root => {
              root.settings.tierOnly = f.get('tierOnly') === 'on';
              root.settings.interval = Number(f.get('interval'));
              root.settings.tierList = tierList;
              root.profiles.real.matches = root.profiles.real.matches.map(x => reclassify(x, tierList));
            }); notify('Источники настроены'); } catch (error) { notify(String(error)); }
          }}><label>Интервал обновления, мин<input name="interval" type="number" min={2} max={120} required defaultValue={settings.interval}/></label>
            <label className="check"><input name="tierOnly" type="checkbox" defaultChecked={settings.tierOnly}/> Только тир 1</label>
            <label className="full">ID турниров тира 1 · по одному в строке<textarea name="tiers" maxLength={5000} rows={3} defaultValue={settings.tierList}/></label>
            <div className="full dialog-actions"><button className="primary">Сохранить</button></div>
          </form></>}
        {tab === 'ai' && <><h2>Искусственный интеллект</h2><RosterSettings data={data} change={value=>void patch(value)}/><CodexSettings settings={settings} profile={data.profiles[data.mode]} change={value=>void patch(value)}/><h3>Серии и карты · OpenAI API</h3><p className="muted">По умолчанию используется Codex через подписку ChatGPT. Платный API запускается только отдельной кнопкой в матче. Автоматический анализ карт остаётся на подписке.</p>
          <SecretField provider="openai" label="OpenAI API" notify={notify} changed={changed}/>
          <div className="settings-buttons"><button className="secondary" disabled={!native || testing} onClick={() => void test('openai')}>{testing ? 'Проверяем…' : 'Проверить и загрузить модели'}</button></div>
          <form className="form-grid section-divider" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void patch({ apiEnabled:f.get('apiEnabled')==='on', model: String(f.get('model') ?? ''), aiLimit: Number(f.get('limit')), disableAI: f.get('disabled') === 'on' }); }}>
            <label className="check full"><input name="apiEnabled" type="checkbox" defaultChecked={settings.apiEnabled??false}/> Разрешить платные запросы по кнопке</label>
            <p className="muted full">Расход API по полученным ответам за 30 дней · {(data.profiles.real.apiUsage??[]).filter(x=>Date.parse(x.date)>Date.now()-30*86400000).reduce((n,r)=>n+r.input+r.output,0).toLocaleString('ru-RU')} токенов</p>
            <label>Модель<select name="model" defaultValue={settings.model}><option value="">Выберите модель</option>{[...new Set([...(settings.model ? [settings.model] : []), ...models])].map(model => <option key={model}>{model}</option>)}</select></label>
            <label>Запросов API в день<input name="limit" type="number" min={1} max={50} required defaultValue={settings.aiLimit}/></label>
            <label className="check full"><input name="disabled" type="checkbox" defaultChecked={settings.disableAI}/> Отключить прогнозы</label>
            <div className="full dialog-actions"><button className="primary">Сохранить</button></div>
          </form></>}
        {tab === 'data' && <><h2>Локальные данные</h2><p className="muted">Активный профиль · {data.mode === 'demo' ? 'Демонстрационный' : 'Личный'}. Резервная копия содержит оба профиля и настройки.</p>
          <div className="settings-buttons"><button className="secondary" onClick={switchMode}>{data.mode === 'demo' ? 'Перейти в личный режим' : 'Открыть демо-режим'} <ArrowRight size={16}/></button></div>
          <div className="settings-buttons section-divider"><button className="secondary" onClick={() => { setBackupError(''); setBackupAction('save'); }}><Download size={16}/> Резервная копия</button><button className="secondary" onClick={() => upload.current?.click()}><Upload size={16}/> Восстановить</button>
            <input ref={upload} type="file" accept=".json,application/json" hidden onChange={async event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              try {
                const decoded = await readBackup(file);
                if (decoded) setRestoring(decoded);
                else { setBackupError(''); setBackupAction(file); }
              } catch (error) { notify('Копия недействительна · ' + String(error)); }
            }}/></div>
          <button className="subtle" onClick={async () => { try { await update(root => {
            const profile = root.profiles[root.mode];
            profile.matches = profile.matches.filter(m => profile.predictions[m.id] || profile.manualDrafts[m.id] || m.resultEntry || m.chatPicks || m.openingLine || m.status === 'finished');
            profile.refreshed = null;
          }); notify('Кэш без истории очищен'); } catch (error) { notify(String(error)); } }}>Очистить кэш матчей</button>
          <PhoneSettings notify={notify}/>
        </>}
        {tab === 'about' && <><div className="about-logo"><Logo/><div><h2>Esports Arena</h2><p>Human vs AI · v0.1.17</p></div></div><div className="simple-list"><p>React · TypeScript · Tauri 2 · Rust · SQLite</p><p>{native ? 'Нативное окно Windows' : 'Локальный предпросмотр React'}</p><p>Приложение хранит учёт в локальном профиле.</p></div></>}
      </section>
    </div>
    {backupAction && <Modal title={backupAction === 'save' ? 'Зашифровать резервную копию' : 'Открыть зашифрованную копию'} onClose={() => { if (!backupBusy) setBackupAction(undefined); }}>
      <form className="form-grid" onSubmit={async event => {
        event.preventDefault();
        if (backupBusy) return;
        const password = String(new FormData(event.currentTarget).get('password') ?? '');
        setBackupBusy(true);
        setBackupError('');
        try {
          if (backupAction === 'save') await backup(data, password);
          else setRestoring(await readBackup(backupAction, password));
          setBackupAction(undefined);
        } catch (error) { setBackupError(error instanceof Error ? error.message : String(error)); }
        finally { setBackupBusy(false); }
      }}>
        <label className="full">Пароль копии<input name="password" type="password" autoComplete={backupAction === 'save' ? 'new-password' : 'current-password'} required minLength={backupAction === 'save' ? 12 : 1}/></label>
        {backupError && <p className="negative full" role="alert">{backupError}</p>}
        <div className="dialog-actions full"><button className="primary" disabled={backupBusy}>{backupAction === 'save' ? 'Скачать копию' : 'Открыть копию'}</button></div>
      </form>
    </Modal>}
    {restoring && <Modal title="Восстановить резервную копию?" onClose={() => setRestoring(undefined)}><p>Текущие профили и настройки будут заменены. Личных операций в копии: {restoring.profiles.real.operations.length}.</p>
      <div className="dialog-actions"><button className="secondary" onClick={() => setRestoring(undefined)}>Отмена</button><button className="danger" onClick={async () => {
        try { await update(root => Object.assign(root, restoring)); setRestoring(undefined); notify('Резервная копия восстановлена'); } catch (error) { notify(String(error)); }
      }}>Восстановить копию</button></div></Modal>}
  </>;
}

export function Onboarding({ notify, changed, finish }: Pick<Props, 'notify' | 'changed'> & { finish: (mode: Root['mode']) => void }) {
  const [step, setStep] = useState(0);
  const [enabled, setEnabled] = useState<Game[]>([...games]);
  const [currency, setCurrency] = useState<Currency>('RUB');
  const [working, setWorking] = useState(false);
  const titles = ['Esports Arena', 'Дисциплины', 'Валюта журнала', 'Источник матчей', 'Прогнозы AI', 'Всё готово'];
  async function open(mode: Root['mode']) {
    if (working) return;
    setWorking(true);
    try {
      await update(root => {
        root.mode = mode; root.onboarded = true; root.enabled = enabled; root.settings.currency = currency;
        if (mode === 'demo' && !root.demoSeeded) { root.profiles.demo = seedDemo(); root.demoSeeded = true; }
      });
      finish(mode);
    } catch (error) { notify(String(error)); } finally { setWorking(false); }
  }
  return <div className="onboarding"><section className="panel onboarding-panel"><Logo/><p className="onboarding-brand">HUMAN <span>VS</span> AI</p><h1>{titles[step]}</h1>
    {step === 0 && <p>Профессиональный киберспорт, сравнение прогнозов и личный финансовый журнал.</p>}
    {step === 1 && <div className="onboarding-fields">{games.map(game => <label className="check" key={game}><input type="checkbox" checked={enabled.includes(game)} onChange={e => setEnabled(e.target.checked ? [...enabled,game] : enabled.filter(x => x !== game))}/><GameIcon game={game}/>{game}</label>)}</div>}
    {step === 2 && <div className="onboarding-fields"><label>Основная валюта<select value={currency} onChange={e => setCurrency(e.target.value as Currency)}>{currencies.map(x => <option key={x}>{x}</option>)}</select></label></div>}
    {step === 3 && <><p>Подключите PandaScore, чтобы получать расписание и результаты.</p><SecretField provider="pandascore" label="PandaScore API" notify={notify} changed={changed}/></>}
    {step === 4 && <><p>Подключите OpenAI. Модель можно выбрать после запуска в настройках.</p><SecretField provider="openai" label="OpenAI API" notify={notify} changed={changed}/></>}
    {step === 5 && <p>Откройте личный журнал или отдельный демонстрационный профиль с примерами.</p>}
    <div className="onboarding-progress" aria-label={'Шаг ' + (step + 1) + ' из ' + titles.length}>{titles.map((title,i) => <span className={i <= step ? 'done' : ''} key={title}/>)}</div>
    <div className="onboarding-actions">{step < 5 ? <><button className="secondary" disabled={!step || working} onClick={() => setStep(step - 1)}>Назад</button><button className="primary" disabled={!enabled.length || working} onClick={() => setStep(step + 1)}>{step === 0 ? 'Начать' : 'Продолжить'}<ArrowRight size={16}/></button></> :
      <><button className="secondary" disabled={working} onClick={() => void open('real')}>Личный режим</button><button className="primary" disabled={working} onClick={() => void open('demo')}>Демо-режим <ArrowRight size={16}/></button></>}</div>
    {step === 0 && <button className="subtle demo-shortcut" disabled={working} onClick={() => void open('demo')}>Сразу открыть демо</button>}
  </section></div>;
}
