import {useState} from 'react';
import {comparisons,games,percent,displayDate,type Game,type Match} from './domain';
import {aiSeriesPick} from './match-display';
import type {ViewProps} from './matches';

function groupBy<T>(rows:T[],key:(row:T)=>string){
 const groups=new Map<string,T[]>();
 for(const row of rows){
   const name=key(row);
   if(!groups.has(name))groups.set(name,[]);
   groups.get(name)!.push(row);
 }
 return groups;
}
export default function TeamProfiles({profile,settings,enabled}:ViewProps){
 const [query,search]=useState('');
 const [selected,select]=useState('');
 const tier=profile.matches.filter(m=>enabled.includes(m.game)&&m.tier.startsWith('Tier-1'));
 const teams=new Map<string,{name:string;id:string;game:Game}>();
 for(const match of tier)for(const t of match.teams)teams.set(match.game+':'+t.id,{id:t.id,name:t.name,game:match.game});
 const options=[...teams.entries()].filter(([,t])=>t.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>a[1].name.localeCompare(b[1].name));
 const active=teams.get(selected);
 return <><header className="page-header"><div><h1>Команды</h1><p>Тир 1 · статистика по матчам в журнале</p></div></header>
  <div className="match-toolbar"><label className="search"><input aria-label="Поиск команды" type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Найти команду"/></label>
   <select aria-label="Команда" value={selected} onChange={e=>select(e.target.value)}><option value="">Выберите команду</option>{games.map(game=><optgroup key={game} label={game}>{options.filter(([,t])=>t.game===game).map(([key,t])=><option key={key} value={key}>{t.name}</option>)}</optgroup>)}</select></div>
  {!active?<section className="panel analytics-panel">{options.length?'Выберите команду, чтобы открыть профиль.':'Команды не найдены.'}</section>:<>
   <TeamProfile profile={profile} settings={settings} team={active}/>
  </>}
 </>;
}

export function TeamProfile({profile,settings,team:active}:{profile:ViewProps["profile"];settings:ViewProps["settings"];team:{id:string;name:string;game:Game}}){
 const matches=profile.matches.filter(m=>m.tier.startsWith('Tier-1')&&m.game===active.game&&m.status==='finished'&&m.teams.some(t=>t.id===m.winner)&&m.teams.some(t=>t.id===active.id));
 const opponent=(m:Match)=>m.teams.find(t=>t.id!==active.id)?.name??'—';
 const groups=(key:(m:Match)=>string)=>Array.from(groupBy(matches,key),([name,rows])=>({name,total:rows.length,wins:rows.filter(m=>m.winner===active.id).length})).sort((a,b)=>b.total-a.total);
 const accuracy=(hits:number,total:number)=>total?percent(hits/total*100)+' · '+hits+' из '+total:'—';
 const duel=comparisons({...profile,matches});
 const ai=matches.flatMap(m=>{const pick=aiSeriesPick(profile,m);return pick?[pick.id!==m.winner]:[]});
 const cards=matches.flatMap(m=>(m.mapResults??[]).map(r=>({name:r.map??'Карта '+r.number,win:r.winner===active.id})));
 const mapGroups=Array.from(groupBy(cards,r=>r.name),([name,rows])=>({name,total:rows.length,wins:rows.filter(r=>r.win).length})).sort((a,b)=>b.total-a.total);
 const results=[['По турнирам',groups(m=>m.tournament)],['По соперникам',groups(opponent)],['По картам',mapGroups]] as const;
 return <>
   <section className="panel analytics-panel"><h2>{active.name} · {active.game}</h2><p>Победы в сериях · {accuracy(matches.filter(m=>m.winner===active.id).length,matches.length)}</p>
    <p>Ошибки ИИ · {accuracy(ai.filter(Boolean).length,ai.length)}</p>
    {settings.compareHuman&&<p>Ошибки пользователя · {accuracy(duel.filter(x=>!x.human).length,duel.length)}</p>}
   </section>
   <div className="analytics-grid">{results.map(([title,rows])=><section className="panel analytics-panel" key={title}><h2>{title}</h2><ul className="simple-list">{rows.map(row=><li key={row.name}><span>{row.name}</span><b>{accuracy(row.wins,row.total)}</b></li>)}</ul>{!rows.length&&<p className="muted">Нет подтверждённых результатов</p>}</section>)}</div>
   <section className="panel analytics-panel"><h2>Последние серии</h2><ul className="simple-list">{[...matches].sort((a,b)=>b.starts.localeCompare(a.starts)).slice(0,12).map(m=><li key={m.id}><span>{opponent(m)} · {displayDate(m.starts,settings,false)}</span><b className={m.winner===active.id?'positive':'negative'}>{m.teams[0].id===active.id?m.score.join(' : '):[...m.score].reverse().join(' : ')}</b></li>)}</ul></section>
 </>;
}
