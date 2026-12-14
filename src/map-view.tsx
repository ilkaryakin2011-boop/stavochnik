export function MapResults({match}:{match:Match}){
  if(!match.mapResults?.length)return null;
  return <section className="map-report"><strong>Результаты по картам</strong>
    {[...match.mapResults].sort((a,b)=>a.number-b.number).map(row=><div key={row.number}>
      Карта {row.number}{row.map&&' · '+row.map} · <b className="positive">Победитель · {match.teams.find(t=>t.id===row.winner)?.name}</b>
      {row.score&&' · '+row.score.join(' : ')} <small> · {row.source}</small>
    </div>)}
  </section>;
}
import type { Match } from './domain';
const when=(d:string)=>new Date(d).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
export function MapView({match,hide=false}:{match:Match,hide?:boolean}){
  return <>
    <MapResults match={match}/>
    {match.veto&&<section className="map-report"><strong>Вето · Dust2.us</strong>
      {match.veto.map(v=><div className={v.action==='ban'?'muted':''} key={v.map}>{v.action==='ban'?'Бан':v.action==='pick'?'Выбор':'Решающая'} · {v.map} {v.team&&' · '+v.team}</div>)}</section>}
    {match.drafts?.map(d=><section className="map-report" key={d.steamId}><strong>Драфт · карта {d.number} · OpenDota</strong>
     {d.heroes.map((side,i)=><div key={i}><b>{match.teams[i].name} · {match.teams[i].id===d.radiant?'Radiant':'Dire'}</b><p>{side.join(', ')}</p></div>)}
     <small>{d.live?'Получено в игре':'Архив'} · {when(d.seen)} · ID {d.steamId}</small></section>)}
    {match.reports?.map(r=>{
      const winner=match.teams.find(t=>(t.id===r.first)===(r.left>50));
      return <section className="map-report" key={r.key}><strong>{r.model??"Codex"} · карта {r.number} · {when(r.created)}</strong>
       <b>{r.left===50?'Равные шансы':winner?.name+' · '+Math.max(r.left,100-r.left)+'%'}</b>
       <p>{r.reason}</p>
       {r.minutes&&<div>Ориентир · {r.minutes} мин</div>}
       {r.thresholds&&<div>{r.thresholds.map((v,i)=>[40,45,55][i]+'+ мин · '+v+'%').join(' / ')}</div>}
       <small>Оценка модели по данным карты</small></section>
    })}
    {match.maps?.map(r=>{
    const names=r.teams.map(id=>match.teams.find(t=>t.id===id)?.name);
    return <section className="map-report" key={r.number}>
      <strong>Карта {r.number} · {r.map || 'После драфта'} · {when(r.created)}</strong>
      {r.draft?.map((d,i)=><div key={i}>{names[i]} · {d.join(', ')}</div>)}
      <b>{r.left===null?'Мало данных по одной из сторон':r.left===50?'Равные шансы':'По истории · '+names[r.left>50?0:1]+' · '+Math.max(r.left,100-r.left)+'%'}</b>
      <div>Ориентир · {r.median} мин {r.startedAt && ' · около '+when(new Date(Date.parse(r.startedAt)+r.median*60000).toISOString())+' без пауз'}</div>
      <div>Не раньше · {[40,45,55].map((t,i)=>t+' мин — '+Math.round(100*r.thresholds[i]/r.samples)+'%').join(' / ')}</div>
      <small>Пороги рассчитаны по {r.samples} картам · {r.source} · выборки сторон {r.evidence.join(' / ')}. Оценка по истории, без учёта текущего счёта.</small>
      {!hide && (r.line?<div>Снимок линии на карту · {r.line.book} · {when(r.line.at)} · {new URL(r.line.url).hostname}<br/>{names.map((n,i)=>n+' '+r.line!.prices[i]).join(' / ')}</div>:<small>Нет линии на карту</small>)}
    </section>
  })}</>
}
