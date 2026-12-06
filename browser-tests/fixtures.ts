import {test as base} from '@playwright/test';
export {expect,type Page} from '@playwright/test';
// Handwritten readiness response keeps UI tests independent of paid services and saved keys.
export const test=base.extend({page:async({page},use)=>{
  await page.route('**/api/model/status',route=>route.fulfill({json:{service:'deepseek-cloud',model:'handwritten-stub',connected:true,environmentReady:true,ready:true}}));
  await use(page);
}});
