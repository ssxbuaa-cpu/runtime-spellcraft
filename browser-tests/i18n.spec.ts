import {test,expect} from './fixtures.ts';
import {pulseSpell} from '../src/examples/demoSpells.ts';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

test.beforeEach(async({page})=>{
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{}}));
  await page.route('**/api/model/spells',route=>route.fulfill({json:{spells:[]}}));
});

test('switches the workbench in place, preserving user text, source and execution',async({page},info)=>{
  const candidate=JSON.stringify(pulseSpell),prompt='User text 原文: do not translate';
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{candidate,prompt}}));
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  let generations=0;page.on('request',request=>{if(request.url().endsWith('/generate'))generations++;});
  await page.goto('/?mode=lab&lang=en');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#generate')).toHaveText('Generate spell');await expect(page.locator('#program')).toHaveText(candidate);
  const canvas=await page.locator('#viewport canvas').elementHandle();
  await page.locator('#run').click();await page.locator('#pause').click();
  const elapsed=await page.locator('#run-status').getAttribute('data-elapsed');
  await page.locator('.app-header [data-language-switch]').selectOption('zh-CN');
  await expect(page.locator('#generate')).toHaveText('生成招式');await expect(page.locator('#intent')).toHaveValue(prompt);
  await expect(page.locator('#program')).toHaveText(candidate);await expect(page.locator('#run-status')).toHaveAttribute('data-elapsed',elapsed!);
  expect(await canvas!.evaluate(node=>node.isConnected)).toBe(true);
  await page.locator('.app-header [data-language-switch]').selectOption('en');
  await expect(page.locator('#world-objects [data-object=caster]')).toHaveText('Caster');
  await expect(page.locator('#object-x')).toHaveAttribute('aria-label','Object X coordinate');
  await expect(page.locator('#intent')).toHaveAttribute('placeholder',/For example:/);
  await page.screenshot({path:info.outputPath('workbench-english.png'),fullPage:true});
  await page.reload();await expect(page.locator('#generate')).toHaveText('Generate spell');
  expect(generations).toBe(0);expect(errors).toEqual([]);
});

test('English game supports onboarding, controls, library, status and mobile layout',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/?lang=en');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.getByRole('button',{name:'Enter the ruins',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('game-english-mobile-welcome.png')});
  await page.locator('#game-start').click();await expect(page.locator('#game-title')).toHaveText('Echo Courtyard');
  await expect(page.locator('#game-spells')).toContainText('Windward Pulse');
  await page.locator('#game-library').click();await expect(page.locator('#forge-spells')).toContainText('Handwritten');
  await expect(page.locator('#forge-spells')).toContainText('Launch a cyan wind pulse');
  await page.screenshot({path:info.outputPath('game-english-mobile-library.png')});
  await page.locator('#forge-close').click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator('.game-header [data-language-switch]').selectOption('zh-CN');
  await expect(page.locator('#game-title')).toHaveText('回声庭院');
  await expect(page.locator('#game-spells')).toContainText('逐风脉冲');
});

test('browser preferences and explicit URLs work when storage is unavailable',async({browser})=>{
  const context=await browser.newContext({locale:'en-GB'});
  await context.addInitScript(()=>{Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Disabled','SecurityError');}});});
  await context.route('**/api/model/**',route=>route.fulfill({json:{spells:[],ready:false,error:'请提交 DeepSeek 官方 API Key'}}));
  try{
    const page=await context.newPage();await page.goto('/?mode=lab');
    await expect(page.locator('html')).toHaveAttribute('lang','en');await expect(page.locator('#model-connection')).toContainText('Enter an official DeepSeek API key');
    await page.locator('.app-header [data-language-switch]').selectOption('zh-CN');await expect(page.locator('#generate')).toHaveText('生成招式');
    await page.goto('/?mode=lab&lang=zh-CN');await expect(page.locator('html')).toHaveAttribute('lang','zh-CN');
  }finally{await context.close();}
});

test('documentation switches language, keeps navigation and opens offline',async({page},info)=>{
  await page.goto('/docs/?lang=en');await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(page.getByRole('heading',{name:'Runtime Spellcraft — English',exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Documentation navigation'}).getByRole('link',{name:'Runtime interface',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Spell runtime: host and model components',exact:true})).toBeVisible();
  await page.locator('[data-doc-language]').selectOption('zh-CN');await expect(page.getByRole('heading',{name:'招式运行接口：宿主与模型部件',exact:true})).toBeVisible();
  await page.goto(pathToFileURL(resolve('dist/docs/index.html')).href+'?lang=en');
  await expect(page.getByRole('heading',{name:'Runtime Spellcraft — English',exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Documentation navigation'}).getByRole('link',{name:'Agent tools',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Agent tools and query contracts',exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:info.outputPath('documentation-english-mobile.png')});
});
