import {Component,useEffect,useState,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {ChartNoAxesColumnIncreasing,CalendarDays,Wallet,Settings,RefreshCw,Search,ChevronDown, Trophy, TrendingUp} from 'lucide-react';
import {currencies,comparisons,financials,filterDate,money,percent,delta,labels,kinds,games,pairedPicks,type Profile,type Match,type Currency} from './domain';
import {PhoneFinanceEditor,type FinanceEditor} from './phone-finance';
import {virtualBet,virtualStake} from './duel';
import {aiSeriesPick,scheduleStatus,tierLabel} from './match-display';
import {MapView} from './map-view';
import cs from './assets/cs2.png';
import dota from './assets/dota2.jpg';
import '@fontsource-variable/inter';
import './style.css';
import './phone.css';

type Data={financeWrite?:boolean,page?:number,profile:Profile,syncedAt:number,timezone?:string,hideOdds?:boolean,compareHuman?:boolean,message:string,busy:boolean,widgets:number[][]};
const nav=['Матчи','Статистика','Финансы','Настройки'];
const icons=[CalendarDays,ChartNoAxesColumnIncreasing,Wallet,Settings];
const date=(v:string|number)=>new Date(v).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const tone=(v:number)=>v>0?'positive':v<0?'negative':'';
type PhoneHost={dispatch:(command:string)=>void};
const host=()=>(window as Window & {ArenaHost?:PhoneHost}).ArenaHost;
const action=(cmd:string)=>{if(host())host()?.dispatch(cmd);else location.href='arena://local/'+cmd};
function Tabs({items,value,set}:{items:readonly string[],value:number,set:(i:number)=>void}){
 return <div className="ptabs">{items.map((s,i)=><button key={s} aria-pressed={i===value} onClick={()=>set(i)}>{s}</button>)}</div>
}
function Badge({game}:{game:string}){
 const c=game==='CS2';
 return <span className={'game-chip '+(c?'game-cs2':'game-dota')}><img className="game-icon" src={c?cs:dota} alt=""/>{game}</span>
}
const states={live:'LIVE',upcoming:'Скоро',finished:'Завершён',postponed:'Перенесён',cancelled:'Отменён',unconfirmed:'Статус уточняется'};
function Fixture({m,p,hide,compare}:{m:Match,p:Profile,hide?:boolean,compare:boolean}){
 const picks=pairedPicks(m,p.predictions[m.id]);
 const name=(id:string)=>m.teams.find(t=>t.id===id)?.name;
 const playing=['live','finished'].includes(m.status);
 return <details className="panel fixture-p"><summary>
 <div className="pline"><Badge game={m.game}/><small>{m.status==='upcoming'?new Date(m.starts).toLocaleDateString('ru-RU',{day:'numeric',month:'long'}):date(m.starts)} · BO{m.format}</small><ChevronDown size={16}/></div>
 <div className="face">{m.teams.map(t=><b className={m.winner===t.id?'positive':''} key={t.id}>{t.name}</b>)}<div><small className={m.status==='live'?'positive':''}>{states[scheduleStatus(m)]}</small><strong>{playing?m.score.join(' : '):m.status==='upcoming'?date(m.starts).slice(-5):'—'}</strong></div></div>
 <small>{m.tournament} · {m.stage||m.tier}</small>{(!!m.maps?.length||!!m.reports?.length)&&<small>Прогнозов по картам · {(m.maps?.length??0)+(m.reports?.length??0)}</small>}</summary>
 <div className="pdetail">{!compare&&aiSeriesPick(p,m)&&<b>ИИ · {aiSeriesPick(p,m)?.name}</b>}{compare&&picks&&<b>Ты · {name(picks.human)} / ИИ · {name(picks.ai)}</b>}
 {(picks||!compare)&&p.predictions[m.id]?.analysis.reason}
 <MapView match={m} hide={hide}/>
 {!hide&&m.odds.map((o,i)=><p key={i}>{o.market} · {o.left.toFixed(2)} / {o.right.toFixed(2)}<br/>{o.provider} · {date(o.date)} {o.observed&&' · получено '+date(o.observed)}</p>)}
 {!hide&&!m.odds.length&&!m.maps?.length&&<small>Нет данных о коэффициентах</small>}
 <small>{m.source} · {date(m.updated)} · {tierLabel(m.tier)}</small></div></details>
}
function Matches({data,rows}:{data:Data,rows:Match[]}){
 const [query,q]=useState(''),[status,s]=useState(0),[tier,t]=useState(false),[max,more]=useState(15);
 const order=Object.keys(states);
 const shown=rows.filter(m=>(!tier||m.tier.startsWith('Tier-1'))&&(!status||scheduleStatus(m)===order[status-1])&&
 [m.tournament,...m.teams.map(t=>t.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 .sort((a,b)=>order.indexOf(scheduleStatus(a))-order.indexOf(scheduleStatus(b))||(a.status==='upcoming'?1:-1)*a.starts.localeCompare(b.starts));
 return <><Tabs value={status} set={s} items={['Все','LIVE','Скоро','Итоги']}/>
 <div className="pline"><label className="psearch"><Search size={16}/><input aria-label="Поиск" placeholder="Команда или турнир" type="search" value={query} onChange={e=>q(e.target.value)}/></label>
 <button aria-pressed={tier} onClick={()=>t(!tier)}>Tier-1</button></div>
 <small>{shown.length} встреч · {data.profile.refreshed?'PandaScore '+date(data.profile.refreshed):'Локальный журнал'}</small>
 {shown.slice(0,max).map(m=><Fixture key={m.id} m={m} p={data.profile} hide={data.hideOdds} compare={data.compareHuman!==false}/>)}
 {!shown.length&&<p>Нет матчей по этим фильтрам</p>}
 {shown.length>max&&<button onClick={()=>more(max+15)}>Показать ещё</button>}</>
}
function Stats({p,rows,compare}:{p:Profile,rows:Match[],compare:boolean}){
 const list=comparisons({...p,matches:rows}).reverse();
 const [max,more]=useState(10);
 if(!compare){const series=rows.filter(m=>m.status==='finished'&&m.winner&&aiSeriesPick(p,m));
 return <div className="panel"><h2>Прогнозы ИИ</h2><b>{series.filter(m=>aiSeriesPick(p,m)?.id===m.winner).length} из {series.length} верных прогнозов серий</b></div>;
 }
 return <><div className="panel"><h2><Trophy size={18}/> Human vs AI</h2>
 {(['human','ai'] as const).map(key=>{
 const hits=list.filter(x=>x[key]).length;
 const pct=list.length?100*hits/list.length:0;
 const payouts=list.flatMap(r=>virtualBet(r.match,r.picks,true)?.[key]??[]);
 const net=payouts.reduce((a,b)=>a+b-virtualStake,0);
 return <div className="side" key={key}><div className="pline"><b>{key==='human'?'Ты':'ИИ'} · {hits} из {list.length}</b><strong>{list.length?percent(pct):'—'}</strong></div>
 <div className="meter"><i style={{width:pct+'%'}}/></div>
 <div className="pline"><small>Поставлено {money(list.length*virtualStake,'RUB')}</small><b className={tone(net)}>{payouts.length?money(net,'RUB',true):'—'}</b></div>
 {payouts.length<list.length&&<small>Неполный итог · без линии {list.length-payouts.length}</small>}</div>})}
 <small>Условная ставка 500 ₽ на серию. Учитываются только завершённые сравнения.</small></div>
 <h2>История прогнозов</h2>{!list.length&&<small>Нет парных прогнозов с результатом</small>}
 {list.slice(0,max).map(({match:m,picks,human,ai})=><div className="panel" key={m.id}><div className="pline"><Badge game={m.game}/><small>{date(m.starts)}</small></div>
 <h3>{m.teams[0].name} {m.score.join(' : ')} {m.teams[1].name}</h3>
 <div className="pline"><span className={human?'positive':'negative'}>Ты · {m.teams.find(t=>t.id===picks.human)?.name}</span><span className={ai?'positive':'negative'}>ИИ · {m.teams.find(t=>t.id===picks.ai)?.name}</span></div></div>)}
 {list.length>max&&<button onClick={()=>more(max+10)}>Ещё</button>}</>
}
function Finance({data,game,period}:{data:Data,game:number,period:string}){
 const p=data.profile,zone=data.timezone||'Europe/Moscow';
 const [cur,set]=useState<Currency>(p.accounts[0]?.currency??'RUB'),[plot,mode]=useState(0),[max,more]=useState(12);
 const [editor,setEditor]=useState<FinanceEditor>();
 useEffect(()=>{if(data.message==='Запись сохранена')setEditor(undefined)},[data.message]);
 const controls=data.financeWrite?<section className="panel">
  <div className="pline"><button onClick={()=>setEditor('account')}>Добавить счёт</button><button disabled={!p.accounts.length} onClick={()=>setEditor('card')}>Добавить карту</button></div>
  <button className="pprimary" disabled={!p.accounts.length} onClick={()=>setEditor('operation')}>Новая операция</button>
  {!!p.cards?.length&&<small>{p.cards.map(c=>c.name+' · •••• '+c.last4).join(' / ')}</small>}
  {editor&&<PhoneFinanceEditor key={typeof editor==='string'?editor:editor.id} profile={p} editor={editor} busy={data.busy} hideOdds={!!data.hideOdds}
   send={payload=>action('finance/'+payload)} close={()=>setEditor(undefined)}/>}
 </section>:<p className="panel">Для записи нужен обновлённый Esports Arena на ноутбуке, подключённый через NetBird.</p>;
 const accounts=p.accounts.filter(a=>a.currency===cur), ids=new Set(accounts.map(a=>a.id));
 const all=p.operations.filter(o=>!o.removed&&ids.has(o.accountId));
 const selected=all.filter(o=>(!game||o.kind!=='bet'||o.game===games[game-1])&&filterDate(o.date,period,zone)).sort((a,b)=>b.date.localeCompare(a.date));
 const f=financials(accounts,all,selected,zone);
 const points=f.points.map(x=>plot?x.profit:x.balance),lo=Math.min(...points),hi=Math.max(...points);
 const line=points.map((y,i)=>[i*300/Math.max(1,points.length-1),hi===lo?55:100-92*(y-lo)/(hi-lo)].join(',')).join(' ');
 if(!p.accounts.length)return controls;
 return <>{controls}<div className="panel balance"><div className="pline"><h2><Wallet size={18}/> Банкролл</h2>
 <select aria-label="Валюта" value={cur} onChange={e=>set(e.target.value as Currency)}>{[...new Set(p.accounts.map(a=>a.currency))].map(c=><option key={c}>{c}</option>)}</select></div>
 <strong>{money(f.balance,cur)}</strong><small>Текущий остаток по всем счетам в {cur}</small>
 <Tabs items={['Банкролл','Прибыль']} value={plot} set={mode}/>
 {points.length>1&&selected.length?<><svg viewBox="0 0 300 110" role="img" aria-label="Динамика за период"><defs><linearGradient id="fade" x2="0" y2="1"><stop stopColor="white" stopOpacity=".33"/><stop offset="1" stopColor="white" stopOpacity="0"/></linearGradient></defs>
 {[10,40,70,100].map(y=><path key={y} d={'M0 '+y+'h300'} stroke="#353539"/>)}
 <polygon points={'0,110 '+line+' 300,110'} fill="url(#fade)"/><polyline points={line} fill="none" stroke="white" strokeWidth="2.4" strokeLinejoin="round"/></svg>
 <div className="pline"><small>{f.points[0].day}</small><small>{f.points[points.length-1].day}</small></div></>:<small>Для графика нужны операции за несколько дней</small>}</div>
 <div className="panel"><h2><TrendingUp size={18}/> Ставки за период</h2>
 {Object.entries({'Сумма рассчитанных ставок':money(f.stake,cur),'Прибыль':money(f.net,cur,true),ROI:percent(f.roi),'Выиграно':f.wins+' из '+f.bets,'В ожидании':money(f.pending,cur)}).map(([k,v])=><div className="pline" key={k}><span>{k}</span><b className={['Прибыль','ROI'].includes(k)?tone(f.net):''}>{v}</b></div>)}</div>
 <h2>Операции · {selected.length}</h2>
 {selected.slice(0,max).map(o=><details className="panel" key={o.id}><summary><div className="pline"><b>{o.match||kinds[o.kind]}</b><b className={tone(delta(o))}>{money(delta(o),cur,true)}</b></div>
 <small>{date(o.date)} · {o.kind==='bet'?labels[o.status]:kinds[o.kind]}</small></summary>
 <p>{accounts.find(a=>a.id===o.accountId)?.name} · {money(o.amount,cur)} {o.provider} {!data.hideOdds&&o.odds} {o.note}</p>{data.financeWrite&&<button onClick={()=>setEditor(o)}>Исправить</button>}</details>)}
 {selected.length>max&&<button onClick={()=>more(max+12)}>Показать ещё</button>}</>
}
function Widgets({data}:{data:Data}){
 const [size,resize]=useState(1),[kind,choose]=useState(0),[game,set]=useState(0),[id,edit]=useState(0);
 const what=['Результаты','Расписание','LIVE','Статистика',...currencies.map(c=>'Финансы · '+c)];
 const financial=kind>=4;
 const currency=currencies[kind-4]??'RUB';
 const accountIds=new Set(data.profile.accounts.filter(a=>a.currency===currency).map(a=>a.id));
 const ops=financial?data.profile.operations.filter(o=>!o.removed&&accountIds.has(o.accountId)):[];
 const wallet=financial?financials(data.profile.accounts.filter(a=>accountIds.has(a.id)),ops,ops.filter(o=>!game||o.kind!=='bet'||o.game===games[game-1]),data.timezone||'Europe/Moscow'):null;
 const available=currencies.filter(c=>data.profile.accounts.some(a=>a.currency===c));
 const relevant=data.profile.matches.filter(m=>!game||m.game===games[game-1]);
 const matches=relevant.filter(m=>scheduleStatus(m)===['finished','upcoming','live'][kind]&&m.source.startsWith('PandaScore')&&!m.resultEntry)
  .sort((a,b)=>(kind===1?1:-1)*a.starts.localeCompare(b.starts)).slice(0,[1,2,4][size]);
 const scores=kind===3&&data.compareHuman!==false?comparisons({...data.profile,matches:relevant}):[];
 const rate=(key:'human'|'ai')=>Math.round(scores.filter(r=>r[key]).length*100/scores.length)+'%';
 return <><div className="panel"><h2>На рабочем столе</h2>
 <select aria-label="Виджет" value={id} onChange={e=>{const n=Number(e.target.value);edit(n);const opt=data.widgets.find(w=>w[0]===n);if(opt){choose(opt[1]);set(opt[2]);resize(opt[3])}}}>
 <option value="0">Новый виджет</option>{data.widgets.map(([i,k,g])=><option key={i} value={i}>№{i} · {what[k]} · {['Все',...games][g]}</option>)}</select>
 {!id&&<Tabs items={['2 × 1','3 × 2','4 × 3']} value={size} set={resize}/>}
 <div className={'widgetdemo w'+size}><small>{what[kind]} · {['Все',...games][game]} · {new Date(data.syncedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</small>
 {wallet?(accountIds.size?<><b>{money(wallet.balance,currency)}</b>{size>0&&<b className={tone(wallet.net)}>Ставки · {money(wallet.net,currency,true)}</b>}{size===2&&<small>Ожидают · {money(wallet.pending,currency)}</small>}</>:<b>Нет счетов в {currency}</b>):kind===3?(data.compareHuman===false?<b>{relevant.filter(m=>m.status==='finished'&&m.winner&&aiSeriesPick(data.profile,m)?.id===m.winner).length} верных прогнозов ИИ</b>:scores.length?<><b>Ты {rate('human')} · ИИ {rate('ai')}</b>{size>0&&<small>Матчей · {scores.length}</small>}</>:<b>Нет сравнений</b>):
 matches.length?matches.map(m=><b key={m.id}>{kind===1?(size?date(m.starts):date(m.starts).slice(-5)):m.score.join(':')}　{m.teams.map(t=>t.name).join(' — ')}</b>):<b>Нет матчей</b>}</div>
 <Tabs items={['Матчи','Финансы','Статистика']} value={financial?1:kind===3?2:0} set={i=>choose(i===0?0:i===2?3:4+currencies.indexOf(available[0]??'RUB'))}/>
 {kind<3&&<Tabs items={what.slice(0,3)} value={kind} set={choose}/>}
 {financial&&<><select aria-label="Валюта виджета" value={currency} onChange={e=>choose(4+currencies.indexOf(e.target.value as Currency))}>{currencies.map(c=><option key={c} disabled={!available.includes(c)}>{c}</option>)}</select>
 <small>Баланс виден на рабочем столе. Фильтр игры влияет только на итог ставок и сумму в ожидании.</small></>}
 {(!financial||size>0)&&<Tabs items={['Все',...games]} value={game} set={set}/>}
 {kind===3&&<h3>{data.compareHuman===false?'Точность ИИ':'Точность · Human vs AI'}</h3>}
 {kind===3&&<p>Точность прогнозов будет видна на рабочем столе.</p>}
 <button className="pprimary" disabled={financial&&!accountIds.size} onClick={()=>action('widget/'+id+'/'+kind+'/'+game+'/'+size)}>{id?'Сохранить':'Добавить виджет'}</button>
 <small>Для изменения размера удерживайте виджет и потяните за край. Сетка зависит от рабочего стола.</small></div></>
}
function PhoneSettings({data}:{data:Data}){
 const [widgets,show]=useState(false);
 return widgets?<><button onClick={()=>show(false)}>Назад в настройки</button><Widgets data={data}/></>
  :<section className="panel"><button onClick={()=>show(true)}>Виджеты</button><button onClick={()=>action('disconnect')}>Отвязать ноутбук</button></section>;
}
function App({data}:{data:Data}){
 const [page,go]=useState(data.page??0),[game,g]=useState(0),[period,s]=useState(0);
 useEffect(()=>{host()?.dispatch('ready')},[]);
 const range=['all','7','30'][period],p=data.profile;
 const rows=p.matches.filter(m=>(!game||games[game-1]===m.game)&&(page!==1||filterDate(m.starts,range,data.timezone||'Europe/Moscow')));
 return <div className="phone phone-opening"><header className="pline"><span className="arena-logo"><i/><i/></span><div><b>Esports Arena</b><small>{data.busy?'Обновляем…':'Синхронизация · '+date(data.syncedAt)}</small></div>
 <button disabled={data.busy} aria-label="Обновить" onClick={()=>action('refresh')}><RefreshCw className={data.busy?'spinning':''} size={18}/></button></header>
 {data.message&&<p role="status">{data.message}</p>}
 <main key={page}><h1>{nav[page]}</h1>
 {page!==3&&<Tabs items={['Все игры',...games]} value={game} set={g}/>}
 {(page===1||page===2)&&<Tabs items={['Всё время','7 дней','30 дней']} value={period} set={s}/>}
 {page===0?<Matches rows={rows} data={data}/>:page===1?<Stats rows={rows} p={p} compare={data.compareHuman!==false}/>:page===2?<Finance game={game} period={range} data={data}/>:<PhoneSettings data={data}/>}</main>
 <nav>{icons.map((Icon,i)=><button key={i} aria-current={page===i?'page':undefined} onClick={()=>{go(i);host()?.dispatch('page/'+i);window.scrollTo(0,0)}}><Icon size={20}/>{nav[i]}</button>)}</nav></div>
}
const root=createRoot(document.getElementById('root')!);
class PhoneBoundary extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(){host()?.dispatch('recovery')}
 render(){return this.state.failed?<p role="alert">Не удалось открыть интерфейс. <button onClick={()=>action('recovery')}>Открыть сохранённые матчи</button></p>:this.props.children}
}
Object.assign(window,{showArena:(data:Data)=>root.render(<PhoneBoundary><App data={data}/></PhoneBoundary>)});

