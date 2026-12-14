import { expect, test, type Page } from '@playwright/test';
import {seedDemo} from '../src/demo';
import { initial } from '../src/domain';
import { saveMatchResult } from '../src/match-results';

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1, exact: true });
async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Сразу открыть демо' }).click();
  await expect(heading(page, 'Финансы')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Демо-режим' })).toBeVisible();
}
async function tab(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
  await expect(heading(page, name)).toBeVisible();
}

test('Противостояние считает прогнозы из чата и условные выплаты', async ({ page }) => {
  const root = initial();
  root.onboarded = true;
  const profile = root.profiles.real;
  const starts = '2026-01-08T09:00:00.000Z';
  const entered = '2026-01-08T12:00:00.000Z';
  saveMatchResult(profile, { game: 'Dota 2', tournament: 'Турнир', teams: ['Quartz Otters', 'Nebula Badgers'], starts, format: 3 }, { score: [1, 2] }, entered);
  const [match] = profile.matches;
  match.chatPicks = { date: entered, human: match.teams[0].id, ai: match.teams[1].id };
  await page.addInitScript(root => {
    const key = 'esports-arena-preview-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(root));
  }, root);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/');
  await tab(page, 'Противостояние');
  await expect(page.getByText('0 из 1 верных')).toBeVisible();
  await expect(page.getByText('1 из 1 верных')).toBeVisible();
  const stakes = page.locator('.duel-stakes');
  await expect(stakes.getByRole('list').getByText('Итог неполный', { exact: true })).toBeVisible();
  await expect(stakes.getByText('ИИ · Nebula Badgers', { exact: false })).toBeHidden();
  await stakes.getByText('По матчам', { exact: true }).click();
  await expect(stakes.locator('.archive-item summary')).toContainText('1 : 2');
  await stakes.locator('.archive-item summary').click();
  await expect(stakes.getByText('Победитель · Nebula Badgers')).toBeVisible();
  await expect(stakes.getByText(/Ты · Quartz Otters · [−-]500/)).toBeVisible();
  await expect(stakes.getByText('ИИ · Nebula Badgers · нет коэффициента до драфта')).toBeVisible();
  await page.getByRole('button', { name: 'Внести коэффициенты' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Quartz Otters').fill('2,5');
  await dialog.getByLabel('Nebula Badgers').fill('1,6');
  await dialog.getByLabel('Букмекер').fill('Тестовый источник');
  await dialog.getByLabel('Ссылка на источник').fill('https://example.com/line');
  const local = (iso: string) => page.evaluate(iso => {
    const date = new Date(iso);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  }, iso);
  await dialog.getByLabel('Время записи коэффициентов').fill(await local('2026-01-08T08:54:59.000Z'));
  await dialog.getByLabel('Время начала первого драфта').fill(await local('2026-01-08T08:55:00.000Z'));
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(stakes.locator('.simple-list li')).toHaveCount(2);
  await expect(stakes.locator('.simple-list li').first()).toContainText('Ставки 500');
  await expect(page.locator('.duel-stakes .simple-list')).toContainText('+300');
  await expect(page.locator('.duel-stakes .simple-list')).toContainText(/[−-]500/);
  await page.reload();
  await tab(page, 'Противостояние');
  await expect(page.locator('.duel-stakes .simple-list')).toContainText('+300');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('ручной результат на узком экране можно добавить и исправить', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openDemo(page);
  await tab(page, 'История');
  await page.getByRole('button', { name: 'Добавить результат' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Турнир', { exact: true }).fill('Тестовый турнир');
  await dialog.getByLabel('Первая команда', { exact: true }).fill('Тест А');
  await dialog.getByLabel('Вторая команда', { exact: true }).fill('Тест Б');
  await dialog.getByLabel('Первая команда · карты').fill('1');
  await dialog.getByLabel('Вторая команда · карты').fill('1');
  await dialog.getByLabel('Источник результата').fill('https://example.com/result');
  await dialog.getByRole('button', { name: 'Сохранить результат' }).click();
  await expect(dialog.getByRole('alert')).toContainText('BO3');
  const overflow = await dialog.evaluate(element => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(false);
  await dialog.getByLabel('Первая команда · карты').fill('2');
  await page.screenshot({ path: info.outputPath('manual-result-mobile.png') });
  await dialog.getByRole('button', { name: 'Сохранить результат' }).click();
  const entry = page.locator('.archive-item').filter({ hasText: 'Тест А vs Тест Б' });
  await expect(entry.locator('summary')).toContainText('2 : 1');
  await entry.locator('summary').click();
  await expect(entry.getByRole('link', { name: 'Источник результата' })).toHaveAttribute('href', 'https://example.com/result');
  await entry.getByRole('button', { name: 'Исправить результат' }).click();
  await dialog.getByLabel('Тест Б · карты').fill('0');
  await dialog.getByRole('button', { name: 'Сохранить результат' }).click();
  await page.reload();
  await tab(page, 'История');
  await expect(entry.locator('summary')).toContainText('2 : 0');
});

test('при запуске демо сразу открываются финансы без промежуточного экрана матчей', async ({ page }) => {
  await openDemo(page);
  await page.addInitScript(() => {
    const observed: string[] = [];
    Object.defineProperty(window, 'arenaStartupSections', { value: observed });
    const observer = new MutationObserver(() => {
      const current = document.querySelector('.nav button[aria-current="page"]')?.getAttribute('aria-label');
      if (current && observed.at(-1) !== current) observed.push(current);
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
  });
  await page.reload();
  await expect(heading(page, 'Финансы')).toBeVisible();
  await expect(page.locator('.main-content .page')).not.toHaveClass(/page-enter/);
  expect(await page.evaluate(() => (window as Window & { arenaStartupSections?: string[] }).arenaStartupSections)).toEqual(['Финансы']);
  await tab(page, 'Матчи');
  await expect(page.locator('.main-content .page')).toHaveClass(/page-enter/);
});

test('изолированный демо-режим, перезапуск, вкладки и фильтры', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openDemo(page);
  await expect(page.locator('.donut strong')).toHaveText('136');
  await expect(page.getByRole('heading',{name:'Динамика банкролла'})).toBeVisible();
  await expect(page.getByLabel('Все режимы графика')).toHaveCount(0);
  await page.getByRole('button',{name:'Отменить запись'}).first().click();
  await page.getByRole('button',{name:'Подтвердить отмену'}).click();
  await expect(page.locator('.donut strong')).toHaveText('135');
  await page.getByLabel('Валюта', { exact: true }).selectOption('USD');
  await expect(page.getByText('Журнал пока пуст')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Финансы')).toBeVisible();
  await tab(page, 'Матчи');
  await page.getByRole('button', { name: 'Предстоящие', exact: true }).click();
  await expect(page.locator('.match-card')).toHaveCount(4);
  await page.getByRole('searchbox', { name: 'Поиск матчей' }).fill('NAVI');
  await expect(page.locator('.match-card')).toHaveCount(1);
  await tab(page, 'Противостояние');
  await page.getByText('Подробная статистика', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Калибровка AI' })).toBeVisible();
  await tab(page, 'Статистика');
  await expect(page.getByRole('heading', { name: 'По турнирам' })).toBeVisible();
  await tab(page, 'История');
  await expect(page.locator('.archive-item').first()).toBeVisible();
  await tab(page, 'Настройки');
  await page.getByRole('button', { name: 'Данные', exact: true }).click();
  await page.getByRole('button', { name: 'Перейти в личный режим' }).click();
  await expect(heading(page,'Матчи')).toBeVisible();
  await tab(page, 'Финансы');
  await expect(page.getByText('Журнал пока пуст')).toBeVisible();
  expect(errors).toEqual([]);
});

test('счёт, карта, операция, исправление, отмена и аудит', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Начать', exact: true }).click();
  for (let i=0;i<4;i++) await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await page.getByRole('button', { name: 'Личный режим', exact: true }).click();
  await tab(page, 'Финансы');
  await page.getByRole('button', { name: 'Счета и карты' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Личный счёт');
  await dialog.getByLabel('Начальный остаток').fill('1000,25');
  await dialog.getByRole('button', { name: 'Добавить счёт' }).click();
  await expect(dialog.getByText('Личный счёт')).toBeVisible();
  await dialog.getByRole('button', { name: 'Новая карта' }).click();
  await dialog.getByLabel('Название').fill('Основная карта');
  await dialog.getByLabel('Последние 4 цифры').fill('1234');
  await dialog.getByRole('button', { name: 'Добавить карту' }).click();
  await expect(dialog.getByText('Основная карта · •••• 1234')).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.locator('.metric strong').first()).toHaveText(/1\s000,25/);
  await page.getByRole('button', { name: 'Добавить запись' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Тип операции').selectOption('deposit');
  await dialog.getByLabel('Сумма · RUB').fill('100,10');
  await dialog.getByRole('button', { name: 'Сохранить', exact:true }).click();
  await expect(page.locator('.metric strong').first()).toHaveText(/1\s100,35/);
  await page.getByRole('button', { name: 'Исправить операцию' }).click();
  await dialog.getByLabel('Сумма · RUB').fill('205,70');
  await dialog.getByRole('button', { name: 'Сохранить', exact:true }).click();
  await expect(page.locator('.metric strong').first()).toHaveText(/1\s205,95/);
  await page.getByRole('button', { name: 'Исправить операцию' }).click();
  page.once('dialog', confirmation => confirmation.accept());
  await dialog.getByRole('button', { name: 'Отменить операцию' }).click();
  await expect(page.locator('.metric strong').first()).toHaveText(/1\s000,25/);
  await tab(page, 'История');
  await page.getByRole('button', { name: 'Изменения', exact:true }).click();
  await expect(page.getByText('Операция исправлена')).toBeVisible();
  await expect(page.getByText('Операция отменена', { exact:true }).first()).toBeVisible();
});

test('запечатанный прогноз раскрывается после единственного выбора', async ({ page }) => {
  await openDemo(page);
  await tab(page, 'Матчи');
  await page.getByRole('button', { name:'Предстоящие', exact:true }).click();
  await page.getByRole('button', { name:'Раскрыть матч' }).first().click();
  await page.getByRole('button', { name:'Сформировать прогноз' }).click();
  await expect(page.getByText('Анализ сохранён и раскроется после фиксации вашего прогноза.')).toBeVisible();
  await expect(page.locator('.analysis-detail')).toHaveCount(0);
  await page.getByLabel('Предполагаемый победитель').selectOption({ index:1 });
  await page.getByRole('button', { name:'Зафиксировать прогноз' }).click();
  await expect(page.getByText('Оба прогноза зафиксированы')).toBeVisible();
  await expect(page.locator('.analysis-detail')).toBeVisible();
  await expect(page.getByRole('button', { name:'Зафиксировать прогноз' })).toHaveCount(0);
});

test('CSV и резервная копия проходят через пользовательские формы', async ({ page }) => {
  await openDemo(page);
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспорт CSV' }).click();
  const file = await event;
  await page.locator('input[accept=".csv,text/csv"]').setInputFiles(await file.path());
  await expect(page.getByText('Допустимых операций: 0. Дубликатов: 136.')).toBeVisible();
  await page.keyboard.press('Escape');
  await tab(page,'Настройки');
  await page.getByRole('button',{name:'Данные',exact:true}).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button',{name:'Резервная копия'}).click();
  await page.getByLabel('Пароль копии').fill('длинный пароль для теста');
  await page.getByRole('button',{name:'Скачать копию'}).click();
  const backup = await downloaded;
  await page.locator('input[accept=".json,application/json"]').setInputFiles(await backup.path());
  await page.getByLabel('Пароль копии').fill('неверный пароль');
  await page.getByRole('button',{name:'Открыть копию'}).click();
  await expect(page.getByRole('alert')).toContainText('Неверный пароль');
  await page.getByLabel('Пароль копии').fill('длинный пароль для теста');
  await page.getByRole('button',{name:'Открыть копию'}).click();
  await expect(page.getByRole('heading',{name:'Восстановить резервную копию?'})).toBeVisible();
  await page.getByRole('button',{name:'Восстановить копию'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

const sizes = [[320,740],[390,844],[1280,720],[1366,768],[1672,941],[1920,1080],[2560,1440],[3840,2160]];
for(const [width,height] of sizes) {
  test('раскладка финансов ' + width + '×' + height, async ({ page }, info) => {
    await page.setViewportSize({width,height});
    await openDemo(page);
    await expect(page.locator('.finance-chart svg').first()).toBeVisible();
    await expect(page.getByRole('button', { name:'Добавить запись' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width <= 390) {
      const journal = page.locator('.journal-panel .table-scroll');
      const scrolled = await journal.evaluate(node => {
        node.scrollLeft = node.scrollWidth;
        return node.scrollLeft;
      });
      expect(scrolled).toBeGreaterThan(0);
      await journal.evaluate(node => { node.scrollLeft = 0; });
      await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
    }
    if(width === 390 || width === 1672 || width === 1280) {
      await page.screenshot({path: info.outputPath('finance-' + width + '.png'), fullPage:true, animations:'disabled'});
    }
  });
}

test('ручной прогноз ChatGPT: фиксация, повторный вход и импорт', async ({ page }, info) => {
  await page.setViewportSize({width:390,height:844});
  await openDemo(page);
  await tab(page, 'Матчи');
  await page.getByRole('button', { name:'Предстоящие', exact:true }).click();
  await page.getByRole('button', { name:'Раскрыть матч' }).first().click();
  await page.getByRole('button', { name:'Через ChatGPT' }).click();
  await page.getByRole('combobox', { name:'Ваш прогноз', exact:true }).selectOption({ index:1 });
  await page.getByRole('button', { name:'Зафиксировать выбор' }).click();
  await expect(page.getByText('Ваш выбор зафиксирован.', {exact:false}).first()).toBeVisible();
  await page.reload();
  await tab(page, 'Матчи');
  await page.getByRole('button', { name:'Предстоящие', exact:true }).click();
  await page.getByRole('button', { name:'Раскрыть матч' }).first().click();
  await page.getByText('Запрос для ChatGPT', {exact:true}).click();
  const prompt = await page.getByLabel('Запрос для ChatGPT').inputValue();
  const example = JSON.parse(prompt.split('Структура ответа:\n')[1].split('\nПредматчевые данные:')[0]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path: info.outputPath('matches-chatgpt-390.png'), fullPage:true});
  const answer = { ...example, analysis: { left:58, right:42, pick:'left', reason:'Учебный прогноз', uncertainty:[], missing:['История карт'] } };
  await page.getByLabel('Ответ ChatGPT').fill(JSON.stringify({ ...answer, matchId: 'other-match' }));
  await page.getByRole('button', { name:'Сохранить прогноз ChatGPT' }).click();
  await expect(page.getByRole('alert')).toHaveText(/другому матчу/);
  await page.getByLabel('Ответ ChatGPT').fill([String.fromCharCode(96,96,96) + 'json', JSON.stringify(answer), String.fromCharCode(96,96,96)].join('\n'));
  await page.getByRole('button', { name:'Сохранить прогноз ChatGPT' }).click();
  await expect(page.getByText('Оба прогноза зафиксированы')).toBeVisible();
  await expect(page.getByText('ChatGPT · ручной импорт')).toBeVisible();
  await expect(page.locator('.match-card.game-cs2').first()).toBeVisible();
  await expect(page.locator('.match-card.game-dota').first()).toBeVisible();
});
test('Профиль команды открывается над матчем при наведении и закрепляется кликом',async({page})=>{
 const root=initial();root.onboarded=true;
 root.profiles.real=seedDemo();
 await page.addInitScript(r=>localStorage.setItem('esports-arena-preview-v1',JSON.stringify(r)),root);
 await page.setViewportSize({width:390,height:780});
 await page.goto('/');
 const team=page.getByRole('button',{name:'Профиль команды Vitality',exact:true}).first();
 const profile=page.getByRole('dialog',{name:'Профиль команды Vitality'});
 await team.hover();
 await expect(profile.getByText('Победы в сериях',{exact:false})).toBeVisible();
 const bounds=(await profile.boundingBox())!;
 expect(bounds.x).toBeGreaterThanOrEqual(0);
 expect(bounds.x+bounds.width).toBeLessThanOrEqual(390);
 expect(bounds.y+bounds.height).toBeLessThanOrEqual(780);
 await team.click();
 await page.mouse.move(0,0);
 await expect(profile).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(profile).toHaveCount(0);
 await page.getByRole('searchbox').focus();
 await team.focus();
 await expect(profile).toBeVisible();
 await team.press('Enter');
 await expect(profile).toBeFocused();
 await expect(profile.getByRole('heading',{name:'По соперникам'})).toHaveCount(1);
});
