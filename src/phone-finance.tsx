import {useState,type FormEvent} from 'react';
import {accountSchema,cardSchema,currencies,games,kinds,labels,operationSchema,parseMoney,asInput,now,statuses,type Operation,type Profile,type Kind,type Currency} from './domain';

const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
export type FinanceEditor='account'|'card'|'operation'|Operation;
export function PhoneFinanceEditor({profile,editor,busy,hideOdds,send,close}:{
  profile:Profile;editor:FinanceEditor;busy:boolean;hideOdds:boolean;send:(payload:string)=>void;close:()=>void;
}){
 const before=typeof editor==='object'?editor:undefined;
 const type=typeof editor==='string'?editor:'operation';
 const [kind,setKind]=useState<Kind>(before?.kind??'deposit');
 const [status,setStatus]=useState(before?.status??'pending');
 const [account,setAccount]=useState(before?.accountId??profile.accounts[0]?.id??'');
 const [error,setError]=useState('');
 const [recordId]=useState(()=>before?.id??newId());
 const [auditId]=useState(()=>newId());
 const [created]=useState(now);
 const currency=profile.accounts.find(a=>a.id===account)?.currency??'RUB';
 function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const data=new FormData(event.currentTarget);
  const get=(name:string)=>String(data.get(name)??'').trim();
  try{
   let row;
   if(type==='account'){
    const selected=get('currency') as Currency;
    row=accountSchema.parse({id:recordId,name:get('name'),currency:selected,opening:parseMoney(get('opening')||'0',selected),created});
   }else if(type==='card')row=cardSchema.parse({id:recordId,name:get('name'),accountId:account,last4:get('last4')});
   else{
    const amount=parseMoney(get('amount'),currency);
    const payout=kind!=='bet'||['pending','loss','cancelled'].includes(status)?0:status==='refund'?amount:parseMoney(get('payout'),currency);
    row=operationSchema.parse({id:recordId,accountId:account,date:before?.date??created,kind,game:get('game')||'CS2',
     amount,payout,odds:kind==='bet'?(hideOdds?before?.odds??'':get('odds').replace(',','.')):'',status:kind==='bet'?status:'pending',
     match:get('match'),provider:get('provider'),note:get('note'),removed:false});
   }
   setError('');
   send(JSON.stringify({kind:type,row,before,audit_id:auditId,date:created}));
  }catch{setError('Проверьте сумму, обязательные поля и статус операции.')}
 }
 return <form className="panel phone-editor" onSubmit={save}>
 <h2>{type==='account'?'Новый счёт':type==='card'?'Новая карта':before?'Исправить операцию':'Новая операция'}</h2>
 {type!=='operation'&&<label>Название<input name="name" required maxLength={100}/></label>}
 {type==='account'?<>
  <label>Валюта<select name="currency">{currencies.map(c=><option key={c}>{c}</option>)}</select></label>
  <label>Начальный баланс<input name="opening" inputMode="decimal" placeholder="0"/></label>
 </>:<label>Счёт<select value={account} onChange={e=>setAccount(e.target.value)} required>{profile.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></label>}
 {type==='card'&&<label>Последние 4 цифры<input name="last4" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required/></label>}
 {type==='operation'&&<>
  <label>Тип<select value={kind} onChange={e=>setKind(e.target.value as Kind)}>{Object.entries(kinds).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
  <label>Сумма · {currency}<input name="amount" inputMode="decimal" required defaultValue={before?asInput(before.amount,profile.accounts.find(a=>a.id===before.accountId)?.currency??currency):''}/></label>
  {kind==='bet'&&<>
   <label>Дисциплина<select name="game" defaultValue={before?.game}>{games.map(g=><option key={g}>{g}</option>)}</select></label>
   <label>Матч<input name="match" maxLength={250} defaultValue={before?.match}/></label>
   <label>Букмекер<input name="provider" maxLength={250} defaultValue={before?.provider}/></label>
   {!hideOdds&&<label>Коэффициент<input name="odds" inputMode="decimal" defaultValue={before?.odds}/></label>}
   <label>Статус<select value={status} onChange={e=>setStatus(e.target.value as Operation['status'])}>{statuses.map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label>
   {['win','partial','cashout'].includes(status)&&<label>Выплата<input name="payout" required inputMode="decimal" defaultValue={before?asInput(before.payout,profile.accounts.find(a=>a.id===before.accountId)?.currency??currency):''}/></label>}
  </>}
  <label>Примечание<textarea name="note" maxLength={500} defaultValue={before?.note}/></label>
 </>}
 {error&&<p role="alert">{error}</p>}
 <div className="pline"><button type="button" disabled={busy} onClick={close}>Закрыть</button><button className="pprimary" disabled={busy}>Сохранить</button></div>
 {before&&<button type="button" disabled={busy} onClick={()=>{if(confirm('Отменить операцию? Она останется в истории.'))send(JSON.stringify({kind:type,row:{...before,removed:true},before,audit_id:auditId,date:created}))}}>Отменить операцию</button>}
 </form>;
}
