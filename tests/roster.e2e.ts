import { test, expect } from '@playwright/test';
import { initial } from '../src/domain';
import { seedDemo } from '../src/demo';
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
