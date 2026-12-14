import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';
import {TeamProfile} from './team-profiles';
import type {Game,Profile,Settings} from './domain';

export function TeamPopover({children,team,profile,settings}:{
  children:ReactNode;team:{id:string;name:string;game:Game};profile:Profile;settings:Settings;
}){
 const id=useId();
 const trigger=useRef<HTMLButtonElement>(null);
 const panel=useRef<HTMLElement>(null);
 const timer=useRef<ReturnType<typeof setTimeout>>(undefined);
 const ignoreFocus=useRef(false);
 const [mode,setMode]=useState<'preview'|'pinned'>();
 const open=mode!==undefined;

 function preview(){
   clearTimeout(timer.current);
   setMode(current=>current??'preview');
 }
 function leave(){
   clearTimeout(timer.current);
   timer.current=setTimeout(()=>setMode(current=>current==='preview'?undefined:current),200);
 }
 function close(restoreFocus=false){
   clearTimeout(timer.current);
   setMode(undefined);
   if(restoreFocus&&trigger.current){
     ignoreFocus.current=true;
     trigger.current.focus({preventScroll:true});
     ignoreFocus.current=false;
   }
 }
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useEffect(()=>{
   if(!open)return;
   function outside(event:PointerEvent){
     if(event.target instanceof Node&&!trigger.current?.contains(event.target)&&!panel.current?.contains(event.target))close();
   }
   function keyboard(event:KeyboardEvent){
     if(event.key==='Escape'){
       event.preventDefault();
       close(panel.current?.contains(document.activeElement));
     }
   }
   function another(event:Event){
     if((event as CustomEvent<string>).detail!==id)close();
   }
   document.addEventListener('pointerdown',outside);
   document.addEventListener('keydown',keyboard);
   document.addEventListener('arena-team-open',another);
   document.dispatchEvent(new CustomEvent('arena-team-open',{detail:id}));
   return ()=>{
     document.removeEventListener('pointerdown',outside);
     document.removeEventListener('keydown',keyboard);
     document.removeEventListener('arena-team-open',another);
   };
 },[open,id]);
 useLayoutEffect(()=>{
   if(!open)return;
   function place(){
     const button=trigger.current,popup=panel.current;
     if(!button||!popup)return;
     const rect=button.getBoundingClientRect();
     const topBar=document.querySelector('.utility')?.getBoundingClientRect().bottom??0;
     const topLimit=Math.max(12,topBar+6);
     const width=popup.offsetWidth;
     const naturalHeight=Math.min(popup.scrollHeight,520);
     const below=window.innerHeight-rect.bottom-12;
     const above=rect.top-topLimit-6;
     const useBelow=below>=Math.min(naturalHeight,260)||below>=above;
     const height=Math.min(Math.max(132,useBelow?below:above),window.innerHeight-topLimit-12,520);
     popup.style.maxHeight=height+'px';
     popup.style.left=Math.max(10,Math.min(rect.left+(rect.width-width)/2,window.innerWidth-width-10))+'px';
     const intended=useBelow?rect.bottom+6:rect.top-popup.offsetHeight-6;
     popup.style.top=Math.max(topLimit,Math.min(intended,window.innerHeight-popup.offsetHeight-8))+'px';
   }
   place();
   window.addEventListener('resize',place);
   window.addEventListener('scroll',place,true);
   return ()=>{
     window.removeEventListener('resize',place);
     window.removeEventListener('scroll',place,true);
   };
 },[open,profile]);
 return <>
   <button ref={trigger} type="button" className="team team-profile-trigger" aria-label={'Профиль команды '+team.name}
     aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined}
     onPointerEnter={event=>{if(event.pointerType==='mouse')preview()}}
     onPointerLeave={event=>{if(event.pointerType==='mouse')leave()}}
     onFocus={()=>{if(!ignoreFocus.current)preview()}}
     onBlur={event=>{if(!panel.current?.contains(event.relatedTarget))leave()}}
     onClick={event=>{
       clearTimeout(timer.current);
       if(mode==='pinned'){close();return;}
       setMode('pinned');
       if(event.detail===0)requestAnimationFrame(()=>panel.current?.focus({preventScroll:true}));
     }}>{children}</button>
   {open&&createPortal(<section id={id} role="dialog" aria-label={'Профиль команды '+team.name} className="team-popover"
     ref={panel} tabIndex={0} onPointerEnter={()=>clearTimeout(timer.current)} onPointerLeave={leave}
     onFocus={()=>clearTimeout(timer.current)} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))leave()}}>
     <div className="team-popover-header"><small>Профиль команды · Тир 1</small>
       <button type="button" className="icon-button" aria-label="Закрыть профиль" onClick={()=>close(true)}><X size={15}/></button></div>
     <TeamProfile profile={profile} settings={settings} team={team}/>
   </section>,document.body)}
 </>;
}
