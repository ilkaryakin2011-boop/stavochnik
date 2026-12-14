import {useEffect,useState} from 'react';
import {prepare,scout} from './scouting';
import type {Match,Profile} from './domain';
import {native} from './storage';

const ratio=({wins,total}:{wins:number,total:number})=>total?wins+'/'+total+' · '+Math.round(100*wins/total)+'%':'нет выборки';
export function ScoutingPanel({match,profile}:{match:Match,profile:Profile}){
 const [loading,set]=useState(false);
 const active=match.status==='live'||match.status==='upcoming';
 useEffect(()=>{
  if(!native||!active)return;
  let mounted=true;
  set(true);void prepare(match).finally(()=>{if(mounted)set(false)});
  return ()=>{mounted=false};
 },[match.id,active]);
 if(!active)return <details><summary>Составы и форма</summary><p>Для завершённых встреч текущая форма не подставляется задним числом.</p></details>;
 const rows=scout(profile,match);
 return <details className="scout-panel"><summary>Составы и форма · {loading?'Загрузка…':rows.map(x=>x.series.total).join(' / ')+' серий'}</summary>
  <div className="scout-grid">{rows.map((x,i)=><article key={match.teams[i].id}>
    <strong>{x.team}</strong>
    <small>{x.fetched?'PandaScore · '+new Date(x.fetched).toLocaleString('ru-RU'):'Локальная история · архив команды не загружен'}</small>
    <span>Игроки клуба · {x.roster.join(', ')||'нет данных'}</span>
    <div>Победы · <b>{ratio(x.series)}</b></div>
    <span>Последние 5 · {ratio(x.last5)}</span>
    <span>Очные встречи · {ratio(x.h2h)}</span>
    <span>Тот же тир турнира · {ratio(x.sameTier)}</span>
    <span>Карты · {ratio(x.mapRecord)}</span>
    {'maps' in x&&<span>Dust2.us · {x.maps.map(r=>r.name+' '+r.wins+'/'+r.total).join(' · ')||'нет результатов по названиям карт'}</span>}
    {'picks' in x&&x.picks.length?<span>Пики · {x.picks.join(', ')}</span>:null}
    {'bans' in x&&x.bans.length?<span>Баны · {x.bans.join(', ')}</span>:null}
    {'durations' in x&&<>
     <span>Среднее время · {x.durations.count?x.durations.meanMinutes+' мин по '+x.durations.count+' картам':'нет данных'}</span>
     {!!x.durations.count&&<span>{x.durations.overMinutes.map(t=>t.min+'+ мин · '+t.count+'/'+x.durations!.count).join('  /  ')}</span>}
     <span>Radiant · {ratio(x.radiant)} / Dire · {ratio(x.dire)}</span>
     {!!x.heroes.length&&<span>Герои · {x.heroes.slice(0,5).map(h=>h.name+' '+h.wins+'/'+h.total).join(' · ')}</span>}
    </>}
    {x.recent.map((r,j)=><small key={j}>{r.date} · {r.against} <b className={r.won?'positive':'negative'}>{r.score.join(' : ')}</b></small>)}
   </article>)}</div>
   <small>До 30 завершённых серий за 180 дней. Дробь показывает победы из сыгранных встреч. Состав клуба может отличаться от заявки. Данные карт и сторон из Dust2.us и OpenDota доступны частично.</small>
 </details>;
}
