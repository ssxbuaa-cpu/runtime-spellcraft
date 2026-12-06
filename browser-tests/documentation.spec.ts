import {test,expect} from '@playwright/test';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

test.use({javaScriptEnabled:false});

async function expectShowcaseImages(page:import('@playwright/test').Page){
  await expect(page.locator('article img')).toHaveCount(4);
  await expect.poll(()=>page.locator('article img').evaluateAll(images=>images.every(image=>image instanceof HTMLImageElement&&image.complete&&image.naturalWidth===2560&&image.naturalHeight===1440))).toBe(true);
}

test('documentation works without JavaScript and remains readable on mobile',async({page},testInfo)=>{
  const requests:string[]=[];
  page.on('request',request=>requests.push(request.url()));
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/docs\/$/);
  await expect(page.getByRole('heading',{name:'Runtime Spellcraft',exact:true})).toBeVisible();
  await expect(page.locator('.file-label')).toHaveText('README.md');
  await expectShowcaseImages(page);
  await page.getByRole('navigation',{name:'本页目录'}).getByRole('link',{name:'Agent 工具为什么这样划分'}).click();
  await expect(page.getByRole('heading',{name:'Agent 工具为什么这样划分'})).toBeInViewport();
  await page.screenshot({path:testInfo.outputPath('documentation-tools-desktop.png')});
  await page.getByRole('navigation',{name:'文档导航'}).getByRole('link',{name:/Agent 工具/}).click();
  await expect(page.getByRole('heading',{name:'Agent 工具与查询契约'})).toBeVisible();
  await page.getByRole('link',{name:'schema.ts',exact:true}).first().click();
  await expect(page.locator('body')).toContainText('export interface Schema');
  await page.goto('/docs/');
  await page.setViewportSize({width:390,height:844});
  await expectShowcaseImages(page);
  await expect(page.getByRole('navigation',{name:'文档导航'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath('documentation-mobile.png')});
  expect(requests.some(url=>url.includes('/api/')||!url.startsWith('http://127.0.0.1:4175/'))).toBe(false);
});

test('built documentation opens from disk with working topic and source links',async({page},testInfo)=>{
  const entry=resolve('dist/docs/index.html');
  test.skip(!existsSync(entry),'Run npm run build to verify the static documentation. CI builds before browser checks.');
  await page.goto(pathToFileURL(entry).href);
  await expect(page.getByRole('heading',{name:'Runtime Spellcraft',exact:true})).toBeVisible();
  await expectShowcaseImages(page);
  await page.screenshot({path:testInfo.outputPath('documentation-built-desktop.png')});
  await page.getByRole('navigation',{name:'文档导航'}).getByRole('link',{name:'运行接口'}).click();
  await expect(page.getByRole('heading',{name:'招式运行接口：宿主与模型部件'})).toBeVisible();
  await page.getByRole('link',{name:'Markdown 原文'}).click();
  await expect(page.locator('body')).toContainText('# 招式运行接口：宿主与模型部件');
});
