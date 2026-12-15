import { test, expect } from '@playwright/test';
import { initial } from '../src/domain';
import { seedDemo } from '../src/demo';
test('новый результат автоматически обучает RosterNet Live и не переписывает прогноз после исправления', async({page})=>{
  const data=initial(),p=data.profiles.real, at=Date.now();
  data.onboarded=true;
  Object.assign(data.settings,{compareHuman:false,tierOnly:false,launchMotion:false,autoMaps:'off'});
  const date=(hours:number)=>new Date(at+hours*3600000).toISOString();
  const teams=[{id:'101',name:'Roster Test North'},{id:'102',name:'Roster Test South'}] as const;
  p.scouting={};
  for(const t of teams) {
    const members=Array.from({length:5},(_,i)=>({name:'test-new-'+t.id+'-'+i,pandaId:t.id+i}));
    p.scouting['CS2_'+t.id]={members,roster:members.map(m=>m.name),rows:[],fetched:date(-0.1)};
  }
  for (const n of [1,2,3]) {
    const start=n===3?1:-n*3;
    p.matches.push({game:'CS2',tier:'Тир B',tournament:'Cup',stage:'',source:'PandaScore',teams:[...teams],odds:[],
      format:3,id:'panda-'+n,starts:date(start),status:n===1?'finished':n===2?'live':'upcoming',updated:date(-0.1),
      ended:n===1?date(start+1):undefined,score:n===1?[2,0]:[0,0],winner:n===1?'101':undefined,
      squads:teams.map(t=>({team:t.id,seen:date(start-1),fetched:date(start-1),players:p.scouting!['CS2_'+t.id].members!}))});
  }
  await page.addInitScript(root=>{
    let revision=0,refresh=0;
    Object.defineProperty(window,'isTauri',{value:true});
    Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
      metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,unregisterCallback:()=>{},
      async invoke(cmd:string,args:{data?:typeof root}){
        if(cmd==='read_state')return {revision,data:root};
        if(cmd==='write_state'&&args.data){root=args.data;return ++revision}
        if(cmd==='key_status')return {openai:false,pandascore:true};
        if(cmd==='load_matches'){
          if(++refresh===1)return [];
          const m=root.profiles.real.matches.find(x=>x.id==='panda-2')!;
          const winner=refresh===2?101:102;
          return [{game:'csgo',rows:[{id:2,status:'finished',begin_at:m.starts,end_at:new Date(Date.parse(m.starts)+3600000).toISOString(),
            league:{name:'Cup'},number_of_games:3,opponents:m.teams.map(opponent=>({opponent})),winner_id:winner,
            results:m.teams.map(t=>({team_id:t.id,score:Number(t.id)===winner?2:0}))}]}];
        }
        return 1;
      }
    }});
  },data);
  await page.goto('/');
  const detail=page.getByRole('article').filter({hasText:'Предстоящий'}).first();
  await detail.getByLabel('Раскрыть матч').click();
  const button=page.getByRole('button',{name:'Прогноз RosterNet',exact:true});
  await button.click();
  await expect(page.getByRole('alert')).toContainText('Недостаточно данных');
  await page.getByLabel('Обновить данные').click();
  await expect(page.getByText('Завершён',{exact:true})).toHaveCount(2);
  await button.click();
  await expect(page.getByText('RosterNet Live',{exact:true})).toBeVisible();
  await expect(page.getByText(/Серий в обучении: 2/)).toBeVisible();
  const pick=page.getByText(/Прогноз на серию · Roster Test North/);
  const original=await pick.innerText();
  await page.getByLabel('Обновить данные').click();
  await expect(page.locator('.score').getByText('0 : 2',{exact:true})).toBeVisible();
  await expect(pick).toHaveText(original);
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Настройки'}).click();
  await page.getByRole('button',{name:'Искусственный интеллект'}).click();
  await expect(page.getByText(/из них с двумя пятёрками: 2/)).toBeVisible();
  await page.getByRole('checkbox',{name:'Обучать на новых результатах PandaScore'}).uncheck();
  await expect(page.getByText('Автообучение приостановлено.')).toBeVisible();
});
test('архивные веса дают прогноз в карточке и он сохраняется после перезапуска', async ({page}) => {
  const root=initial(); root.mode='demo';root.demoSeeded=true;root.onboarded=true;
  root.settings.compareHuman=false;root.settings.tierOnly=false;root.settings.launchMotion=false;
  const profile=seedDemo(), match=profile.matches[0];
  match.teams=[{id:'panda-left',name:'EC Kyiv'},{id:'panda-right',name:'Into the Breach'}];
  profile.matches=[match]; profile.predictions={};root.profiles.demo=profile;
  await page.addInitScript(value=>{
    if(!localStorage.getItem('esports-arena-preview-v1')) localStorage.setItem('esports-arena-preview-v1',JSON.stringify(value));
  }, root);
  const open=async()=>{
    await page.goto('/');
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Матчи',exact:true}).click();
    await page.getByRole('button',{name:'Раскрыть матч'}).first().click();
  };
  await open();
  await page.getByText('Стартовые составы для RosterNet').click();
  await page.getByLabel('Состав EC Kyiv').fill('amster,byr9,s4ltovsk1yy,smash,uqlutzavr');
  await page.getByLabel('Состав Into the Breach').fill('adam9130,cypher,dobbo,rusty,smooya');
  await page.getByRole('button',{name:'Прогноз RosterNet',exact:true}).click();
  await expect(page.getByText('Прогноз на серию · Into the Breach · 51,86%')).toBeVisible();
  await expect(page.getByText('Точность за 2022/23 · 58,19% (CS:GO)')).toBeVisible();
  await open();
  await expect(page.getByText('Прогноз на серию · Into the Breach · 51,86%')).toBeVisible();
});

test('кнопка RosterNet + OpenAI сохраняет вероятности сети и комментарий в личном профиле', async ({page}) => {
  const root=initial();root.onboarded=true;root.settings.apiEnabled=true;root.settings.model='test-model';
  root.settings.compareHuman=false;root.settings.tierOnly=false;root.settings.launchMotion=false;
  const match=seedDemo().matches[0];
  match.teams=[{id:'panda-left',name:'EC Kyiv'},{id:'panda-right',name:'Into the Breach'}];
  root.profiles.real.matches=[match];
  await page.addInitScript(data=>{
    let revision=0;
    Object.defineProperty(window,'isTauri',{value:true});
    Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
      metadata:{currentWindow:{label:'main'}},transformCallback:()=>1, unregisterCallback:()=>{},
      async invoke(cmd:string,args:{expectedRevision?:number,data?:typeof data,model?:string,context?:unknown}){
        if(cmd==='read_state')return {revision,data};
        if(cmd==='write_state'&&args.data){data=args.data;return ++revision;}
        if(cmd==='key_status')return {openai:true,pandascore:false};
        if(cmd==='request_prediction'){
          if(args.model!=='test-model')throw Error('Неверная модель');
          const context=args.context as {scope:string;probabilities:number[]};
          if(context.scope!=='roster_comment'||Math.abs(context.probabilities[0]-48.143998)>0.0001)
            throw Error('Неверный контекст');
          return {status:'completed',input:150,output:20,text:JSON.stringify({reason:'Составы введены пользователем.'})};
        }
        return 1;
      }
    }});
  }, root);
  await page.goto('/');
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Матчи',exact:true}).click();
  await page.getByRole('button',{name:'Раскрыть матч'}).first().click();
  await page.getByText('Стартовые составы для RosterNet').click();
  await page.getByLabel('Состав EC Kyiv').fill('amster,byr9,s4ltovsk1yy,smash,uqlutzavr');
  await page.getByLabel('Состав Into the Breach').fill('adam9130,cypher,dobbo,rusty,smooya');
  await page.getByRole('button',{name:'RosterNet + OpenAI',exact:true}).click();
  await expect(page.getByText('RosterNet + test-model')).toBeVisible();
  await expect(page.getByText('Прогноз на серию · Into the Breach · 51,86% · Комментарий OpenAI: Составы введены пользователем.')).toBeVisible();
});
