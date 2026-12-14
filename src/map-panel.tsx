import {useState} from 'react';
import {estimate,template} from './map-model';
import {MapView} from './map-view';
import {update} from './storage';
import type {Match} from './domain';

export function MapPanel({match,demo,hide}:{match:Match,demo:boolean,hide:boolean}){
  const [message,set]=useState('');
  async function load(file:File){
    try{
      if(file.size>5000000) throw Error('Файл больше 5 МБ');
      const raw=JSON.parse(await file.text());
      await update(root=>{
        const current=root.profiles[demo?'demo':'real'].matches.find(x=>x.id===match.id);
        if(!current) throw Error('Матч недоступен');
        const result=estimate(raw,current);
        if(current.maps?.some(x=>x.number===result.number)) throw Error('Прогноз уже зафиксирован');
        current.maps=[...current.maps??[],result].sort((a,b)=>a.number-b.number);
      });
      set('Прогноз сохранён');
    }catch(e){set(e instanceof SyntaxError?'Нужен корректный JSON':String(e))}
  }
  return <><MapView match={match} hide={hide}/>
    {['live','upcoming'].includes(match.status)&&<details className="map-tools"><summary>Прогноз по карте · {match.game==='CS2'?'после вето':'после драфта'}</summary>
    <p>Локальный расчёт по истории. Скопируйте шаблон для скрипта и загрузите заполненный файл.  Нужны {match.game==='CS2'?'название карты и матчи команд на ней':'по пять героев и история похожих пиков'}. Линия букмекера необязательна. Первый прогноз карты фиксируется.</p>
    <button className="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify(template(match,1+match.score[0]+match.score[1]),null,2));set('Шаблон скопирован')}catch{set('Буфер обмена недоступен')}}}>Скопировать шаблон JSON</button>
    <label> Импорт данных v1 <input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/></label>
    <p role="status">{message}</p></details>}</>
}
