import {test,expect} from '@playwright/test';
import {seedDemo} from '../src/demo';
import {initial} from '../src/domain';
import {readFileSync} from 'node:fs';

for(const width of [320,390])test('Мобильная панель '+width,async({page})=>{
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.setViewportSize({width,height:820});
 await page.route('https://arena.invalid/**',r=>{
   const name=r.request().url().split('/').pop();
   return name?r.fulfill({contentType:name==='phone.js'?'application/javascript':'text/css',body:readFileSync((process.env.ARENA_PHONE_ASSETS ?? 'android/build/web')+'/'+name)}):
   r.fulfill({contentType:'text/html',body:readFileSync(process.env.ARENA_PHONE_ASSETS ? process.env.ARENA_PHONE_ASSETS+'/index.html' : 'android/dashboard.html')});
 });
 await page.addInitScript(()=>{
  Object.assign(window,{arenaCommands:[] as string[],ArenaHost:{dispatch:(command:string)=>{
   (window as any).arenaCommands.push(command);
  }}});
 });
 await page.goto('https://arena.invalid/');
 await page.evaluate(profile=>(window as any).showArena({profile,syncedAt:Date.now(),widgets:[[42,1,1,1]]}),seedDemo());
 await expect.poll(()=>page.evaluate(()=>(window as any).arenaCommands)).toContain('ready');
 await page.getByRole('button',{name:'Обновить',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).arenaCommands)).toContain('refresh');
 for(const tab of ['Матчи','Статистика','Финансы','Настройки']){
  await page.getByRole('navigation').getByText(tab).click();
  await expect(page.getByRole('heading',{level:1})).toHaveText(tab);
  if(tab==='Матчи'){await page.locator('summary').first().click();await page.getByRole('button',{name:'Dota 2',exact:true}).click();await page.getByText('Все игры',{exact:true}).click()}
  if(tab==='Финансы'){await expect(page.locator('.balance strong')).toHaveText(/124\s080\s₽/);await page.getByRole('button',{name:'Прибыль'}).click()}
  if(tab==='Настройки'){await page.getByRole('button',{name:'Виджеты',exact:true}).click();await page.getByText('4 × 3').click();await page.locator('main').getByRole('button',{name:'Статистика',exact:true}).click();await expect(page.locator('.widgetdemo')).toContainText('Ты 54% · ИИ 54%');await page.getByLabel('Виджет',{exact:true}).selectOption('42');await expect(page.getByText('Сохранить',{exact:true})).toBeVisible();await page.getByLabel('Виджет',{exact:true}).selectOption('0');await page.getByText('4 × 3').click();await page.locator('main').getByRole('button',{name:'Финансы',exact:true}).click();await expect(page.locator('.widgetdemo')).toHaveText(/124\s080\s₽/);await expect(page.locator('.widgetdemo')).toContainText('Ставки')}
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:'test-results/phone-'+width+'-'+tab+'.png'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
 }
 expect(errors).toEqual([]);
});
test('Уровни матчей и импорт истории карты',async({page})=>{
 const root=initial();root.onboarded=true;
 const m=seedDemo().matches.find(m=>m.game==='CS2')!;
 Object.assign(m,{tier:'Уровень d',status:'upcoming',score:[0,0],starts:new Date(Date.now()+3600000).toISOString()});
 root.profiles.real.matches=[m];
 await page.addInitScript(r=>localStorage.getItem('esports-arena-preview-v1')||localStorage.setItem('esports-arena-preview-v1',JSON.stringify(r)),root);
 await page.goto('/');
 await page.getByText(/Показать все тиры/).click();
 await page.getByLabel('Раскрыть матч').click();
 await page.getByText(/Прогноз по карте/).click();
 const teams=m.teams.map(t=>t.id);
 const history=[34,40,45,55,61].map((minutes,i)=>({id:String(i),teams,minutes,endedAt:'2025-01-01T10:00:00Z',winner:teams[i%3===0?1:0],map:'Nuke'}));
 const data={version:1,matchId:m.id,game:m.game,teams,number:1,confirmedAt:'2026-01-01T12:00:00Z',source:'test',map:'Nuke',history};
 await page.getByLabel(/Импорт данных/).setInputFiles({name:'one.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await expect(page.locator('.map-report')).toContainText('45 мин — 60%');
 await page.reload();await page.getByLabel('Раскрыть матч').click();
 await expect(page.locator('.map-report')).toContainText('Nuke');
});
test('Панель закреплена, старый матч исключён из предстоящих, сравнение отключается',async({page})=>{
 const root=initial();root.onboarded=true;root.settings.tierOnly=false;
 const demo=seedDemo();
 const old={...demo.matches[0],id:'stale-match',status:'upcoming' as const,starts:'2026-11-22T18:00:00Z',teams:[{id:'lph',name:'LPH Gaming'},{id:'lk',name:'los kogutos'}] as typeof demo.matches[0]['teams']};
 root.profiles.real.matches=[old,...demo.matches];
 await page.addInitScript(r=>{if(!localStorage.getItem('esports-arena-preview-v1'))localStorage.setItem('esports-arena-preview-v1',JSON.stringify(r))},root);
 await page.goto('/');
 const toolbar=page.locator('.utility');
 await expect(toolbar).toBeVisible();
 await page.evaluate(()=>window.scrollTo(0,500));
 await expect.poll(async()=>Math.round((await toolbar.boundingBox())!.y)).toBe(0);
 await page.getByRole('button',{name:'Предстоящие',exact:true}).click();
 await expect(page.getByText('LPH Gaming',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Все',exact:true}).click();
 await page.getByRole('searchbox').fill('LPH Gaming');
 await expect(page.getByText('Статус уточняется')).toBeVisible();
 await page.evaluate(()=>{
  const key='esports-arena-preview-v1',state=JSON.parse(localStorage.getItem(key)!);
  state.settings.compareHuman=false;state.settings.launchMotion=false;
  localStorage.setItem(key,JSON.stringify(state));
 });
 await page.reload();
 await expect(page.getByRole('heading',{name:'Матчи',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Противостояние',exact:true})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Human vs AI'})).toHaveCount(0);
 await expect(page.locator('.launch-enter')).toHaveCount(0);
});

test('Финансы отправляют точные суммы и удерживают вкладку при смене размера',async({page})=>{
 const profile=seedDemo();
 await page.addInitScript(()=>Object.assign(window,{sent:[] as string[],ArenaHost:{dispatch:(s:string)=>(window as any).sent.push(s)}}));
 await page.route('https://arena.invalid/**',r=>{
  const item=r.request().url().split('/').pop();
  return r.fulfill({contentType:item?item.endsWith('.js')?'application/javascript':'text/css':'text/html',
    body:readFileSync(item?'android/build/web/'+item:'android/dashboard.html')});
 });
 await page.setViewportSize({width:390,height:820});
 await page.goto('https://arena.invalid/');
 await page.evaluate(p=>(window as any).showArena({profile:p,syncedAt:Date.now(),widgets:[],financeWrite:true}),profile);
 await page.getByRole('navigation').getByText('Финансы').click();
 await page.getByRole('button',{name:'Новая операция'}).click();
 await page.getByLabel('Сумма · RUB').fill('15,07');
 await page.setViewportSize({width:820,height:390});
 await expect(page.getByRole('heading',{name:'Финансы',exact:true})).toBeVisible();
 await expect(page.getByLabel('Сумма · RUB')).toHaveValue('15,07');
 await page.getByRole('button',{name:'Сохранить',exact:true}).click();
 const payload=await page.evaluate(()=>(window as any).sent.find((s:string)=>s.startsWith('finance/')));
 expect(JSON.parse(payload.slice(8)).row).toMatchObject({amount:1507,kind:'deposit',payout:0});
});
test('Профиль команды считает матчи тира 1 и ошибки прогноза',async({page})=>{
 const root=initial();root.onboarded=true;
 root.profiles.real=seedDemo();
 await page.addInitScript(r=>localStorage.setItem('esports-arena-preview-v1',JSON.stringify(r)),root);
 await page.goto('/');
 await page.getByRole('navigation').getByRole('button',{name:'Команды',exact:true}).click();
 await page.getByRole('combobox',{name:'Команда',exact:true}).selectOption({label:'Vitality'});
 await expect(page.getByRole('heading',{name:'Vitality · CS2'})).toBeVisible();
 for(const title of ['По турнирам','По соперникам','По картам'])await expect(page.getByRole('heading',{name:title})).toBeVisible();
 await expect(page.getByText('Ошибки ИИ ·',{exact:false})).toBeVisible();
});
