import {localDay,now,games,type Profile,type Settings} from './domain';

export function CodexSettings({settings,profile,change}:{settings:Settings;profile:Profile;change:(v:Partial<Settings>)=>void}){
 const scope=settings.autoMaps??'top';
 const enabled=settings.codexGames??[...games];
 const today=localDay(now(),settings.timezone);
 const used=profile.mapAttempts?.filter(a=>localDay(a.date,settings.timezone)===today).length??0;
 return <section className="settings-ai" aria-label="Прогнозы Codex">
  <h3>Прогнозы Codex </h3>
  <p>До старта раскройте матч и нажмите «Прогноз серии через Codex». Для карт во время игры выберите режим ниже. Лимит общий.</p>
  <div className="settings-buttons" aria-label="Автопрогнозы карт">
   {([['off','Вручную'],['top','Тир 1 и избранное'],['all','Все тиры']] as const).map(([v,label])=><button type="button" className={scope===v?'primary':'secondary'} aria-pressed={scope===v} disabled={settings.disableAI} key={v} onClick={()=>change({autoMaps:v})}>{label}</button>)}
  </div>
  <p className="muted">{scope==='off'?'Запуск из карточки матча.':'Запуск после получения драфта или вето.'} Использует вход ChatGPT на ноутбуке.</p>
  <div className="settings-buttons">
   {games.map(game=><label key={game} className="check"><input type="checkbox" checked={enabled.includes(game)} onChange={e=>change({codexGames:e.target.checked?[...enabled,game]:enabled.filter(g=>g!==game)})}/>{game}</label>)}
   <label>Лимит Codex <select aria-label="Лимит Codex" value={settings.codexLimit??settings.aiLimit} onChange={e=>change({codexLimit:Number(e.target.value)})}>{Array.from({length:50},(_,i)=>i+1).map(n=><option key={n}>{n}</option>)}</select></label>
   <small className="muted">Сегодня · {used} из {settings.codexLimit??settings.aiLimit}</small>
  </div>
 </section>;
}
