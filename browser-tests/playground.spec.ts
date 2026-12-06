import {interactionExample,rigidExample} from '../tests/fixtures/interactionExample.ts';
import {test,expect,type Page} from './fixtures.ts';
import {PerspectiveCamera,Vector3} from 'three';
import {spatialProgram} from '../tests/fixtures/spatialProgram.ts';

// Isolate editor tests from the user's saved production history and its loading time.
test.beforeEach(async({page})=>{await page.route('**/api/model/spells',r=>r.fulfill({json:{spells:[]}}));});

async function screenPoint(page:Page,point:Vector3){
  const bounds=(await page.locator('#viewport canvas').boundingBox())!;
  const camera=new PerspectiveCamera(42,bounds.width/bounds.height,.1,150);
  camera.position.set(11,9,13);camera.lookAt(0,2.6,0);camera.updateMatrixWorld();
  const projected=point.clone().project(camera);
  return {x:bounds.x+(projected.x+1)*bounds.width/2,y:bounds.y+(1-projected.y)*bounds.height/2};
}

test('playground selects objects, runs collision policies and resets evidence without calling the model',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let calls=0;page.on('request',r=>{if(r.url().endsWith('/generate'))calls++;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#world-objects button')).toHaveCount(5);
  await page.locator('[data-object=target]').click();await expect(page.locator('#object-info')).toContainText('生命 100');
  for(const mode of ['block','phase','ghost']){
    const fixture=structuredClone(interactionExample);fixture.config!.collision=mode;
    await page.route('**/api/model/last-generation',r=>r.fulfill({json:{candidate:JSON.stringify(fixture),prompt:'handwritten fixture'}}));
    await page.reload();await expect(page.locator('#program')).toHaveText(JSON.stringify(fixture));
    await page.locator('[data-object=target]').click();await page.locator('#run').click();await expect(page.locator('#code-title')).toHaveText('生成代码');
    await expect(page.locator('#source-code')).toContainText('world.sweepSphere');
    await page.waitForFunction(()=>Number(document.querySelector<HTMLElement>('#run-status')!.dataset.elapsed)>.5);
    await page.locator('#pause').click();const frozen=await page.locator('#run-status').innerText();await page.waitForTimeout(120);expect(await page.locator('#run-status').innerText()).toBe(frozen);
    if(mode==='block')await page.screenshot({path:'.local/playground-flight.png'});
    await page.locator('#pause').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished',{timeout:15000});
    await expect(page.locator('#hit-count')).toHaveText(mode==='ghost'?'0':'1');
    await expect(page.locator('#object-info')).toContainText(mode==='phase'?'生命 75':'生命 100');
    if(mode!=='ghost')await expect(page.locator('#hit-events')).toContainText(mode==='phase'?'target':'wall');
    if(mode==='phase'){await page.locator('.hit-history summary').click();await page.screenshot({path:'.local/playground-impact.png'});}
  }
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{candidate:JSON.stringify(rigidExample),prompt:'handwritten rigid fixture'}}));
  await page.reload();await expect(page.locator('#program')).toHaveText(JSON.stringify(rigidExample));await page.locator('[data-object=target]').click();await page.locator('#run').click();await expect(page.locator('#world-stats')).toContainText('刚体 6');
  await page.locator('#stop').click();await expect(page.locator('#world-stats')).toContainText('刚体 5');
  await page.locator('#reset-world').click();await expect(page.locator('#hit-count')).toHaveText('0');await expect(page.locator('#object-info')).toContainText('生命 100');
  expect(calls).toBe(0);expect(errors).toEqual([]);
});

test('editable wall changes collisions during flight and its layout survives replay',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));let calls=0;
  page.on('request',r=>{if(r.url().endsWith('/generate'))calls++;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await page.locator('[data-object=wall]').click();await expect(page.locator('#object-position')).toBeVisible();
  await page.locator('#move-object').click();
  // Project the blue Z handle, so panel height changes do not change the intended drag.
  const handle=await screenPoint(page,new Vector3(0,2,1.5)),destination=await screenPoint(page,new Vector3(0,2,6));
  await page.mouse.move(handle.x,handle.y);await page.mouse.down();await page.mouse.move(destination.x,destination.y,{steps:12});await page.mouse.up();
  await expect.poll(async()=>Number(await page.locator('#object-z').inputValue())).toBeGreaterThan(3);
  await expect(page.locator('#object-x')).toHaveValue('0.00');await expect(page.locator('#object-y')).toHaveValue('2.00');
  const wallZ=Number(await page.locator('#object-z').inputValue());
  await page.locator('#move-object').click();await page.locator('[data-object=target]').click();
  // Pick the moved wall while physics remains paused, before its broad phase refreshes.
  const movedWall=await screenPoint(page,new Vector3(0,2,wallZ));
  await page.mouse.click(movedWall.x,movedWall.y);await expect(page.locator('[data-object=wall]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#move-object').click();
  await page.locator('#restore-layout').click();await expect(page.locator('#object-z')).toHaveValue('0.00');
  // Handwritten runtime fixture delivered through the normal generation UI.
  await page.route('**/api/model/generate',r=>r.fulfill({json:{candidate:JSON.stringify(interactionExample),model:'handwritten-stub'}}));
  await page.locator('#intent').fill('handwritten collision fixture');await page.locator('#generate').click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','running');
  const source=await page.locator('#program').textContent();
  await page.locator('#pause').click();
  const paused=await page.locator('#run-status').innerText();
  await page.locator('#object-z').fill('8');await page.locator('#object-z').press('Tab');
  await expect(page.locator('#object-info')).toContainText('0.00, 2.00, 8.00');
  await expect(page.locator('#run-status')).toHaveText(paused);
  await page.locator('#pause').click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished',{timeout:15000});
  await expect(page.locator('#hit-events')).toContainText('target');
  await expect(page.locator('#program')).toHaveText(source!);
  await page.locator('#run').click();await expect(page.locator('#object-z')).toHaveValue('8.00');
  await page.locator('#stop').click();await page.locator('#reset-world').click();
  await expect(page.locator('#object-z')).toHaveValue('8.00');
  await page.locator('#restore-layout').click();await expect(page.locator('#object-z')).toHaveValue('0.00');
  await page.locator('#run').click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished',{timeout:15000});
  await expect(page.locator('#hit-events')).toContainText('wall');
  await page.setViewportSize({width:390,height:844});await page.locator('.hit-history summary').click();
  await expect.poll(()=>page.locator('.stage').evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThanOrEqual(1);
  await page.screenshot({path:'.local/editor-mobile.png',fullPage:true});
  expect(calls).toBe(1);expect(errors).toEqual([]); // One stubbed generation; replay never regenerates.
});

test('scene selection supplies target or world point while native code owns placement',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));let calls=0;
  page.on('request',r=>{if(r.url().endsWith('/generate'))calls++;});
  const program={...spatialProgram,config:{...spatialProgram.config,report:true}};
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{candidate:JSON.stringify(program),prompt:'手写空间探针'}}));
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#run')).toBeEnabled();
  const head=await screenPoint(page,new Vector3(-6.35,1.78,0));
  await page.mouse.click(head.x,head.y);
  await expect(page.locator('[data-object=caster]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#object-z').fill('8');await page.locator('#object-z').press('Tab');
  await page.locator('#run').click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('target');
  await page.locator('#reset-world').click();await expect(page.locator('#object-z')).toHaveValue('8.00');
  await page.locator('.cast-context summary').click();
  await page.locator('[data-object=crate]').click();await page.locator('#cast-object').click();
  await expect(page.locator('#cast-selection')).toContainText('可推动方块');
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('crate');
  await expect(page.locator('#program')).toHaveText(JSON.stringify(program));
  await page.locator('#cast-x').fill('8');await page.locator('#cast-y').fill('5');await page.locator('#cast-z').fill('8');
  await page.locator('#cast-point').click();await expect(page.locator('#cast-selection')).toContainText('空间点 (8, 5, 8)');
  // Restored handwritten point-relative variant exercises the same application path.
  const pointProgram={...program,config:{...program.config,reference:'point'}};
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{candidate:JSON.stringify(pointProgram),prompt:'手写空间点探针'}}));
  await page.reload();await expect(page.locator('#loading')).toBeHidden();await expect(page.locator('#run')).toBeEnabled();
  await page.locator('.cast-context summary').click();
  await page.locator('#cast-x').fill('8');await page.locator('#cast-y').fill('5');await page.locator('#cast-z').fill('8');
  await page.locator('#cast-point').click();await page.locator('#run').click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('ground');
  await page.locator('#cast-clear').click();await expect(page.locator('#cast-selection')).toContainText('未指定');
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','error');
  await expect(page.locator('#run-status')).toContainText('需要空间点');
  expect(calls).toBe(0);expect(errors).toEqual([]);
});

test('scene additions can be edited, targeted, replayed and removed through the normal UI',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));let calls=0;
  page.on('request',request=>{if(request.url().endsWith('/generate'))calls++;});
  const program={...spatialProgram,config:{...spatialProgram.config,report:true}};
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{candidate:JSON.stringify(program),prompt:'手写新增物体探针'}}));
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('[data-object=target]')).toHaveText('训练木桩');
  await page.locator('#add-crate').click();await expect(page.locator('#world-objects button')).toHaveCount(6);
  const crate=page.locator('#world-objects button[aria-pressed=true]'),id=await crate.getAttribute('data-object');
  await expect(crate).toContainText('可推动方块');await expect(page.locator('#remove-object')).toBeEnabled();
  for(const [axis,value] of Object.entries({x:'6',y:'0.6',z:'0'})){
    await page.locator(`#object-${axis}`).fill(value);await page.locator(`#object-${axis}`).press('Tab');
  }
  await page.locator('.cast-context summary').click();await page.locator('#cast-object').click();
  await page.locator('#add-wall').click();await expect(page.locator('#world-objects button')).toHaveCount(7);
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText(id!);await expect(page.locator('#world-stats')).toContainText('刚体 7');
  await page.locator('#reset-world').click();await expect(page.locator('#world-objects button')).toHaveCount(7);
  await page.locator(`[data-object="${id}"]`).click();await expect(page.locator('#object-x')).toHaveValue('6.00');
  // Newly added meshes use the same viewport picking path as original fixtures.
  await page.locator('[data-object=target]').click();
  const point=await screenPoint(page,new Vector3(6,.6,0));await page.mouse.click(point.x,point.y);
  await expect(page.locator(`[data-object="${id}"]`)).toHaveAttribute('aria-pressed','true');
  await page.locator('#remove-object').click();await expect(page.locator('#world-objects button')).toHaveCount(6);
  await expect(page.locator('#cast-selection')).toContainText('未指定');await expect(page.locator('#object-position')).toBeHidden();
  await page.locator('#restore-layout').click();await expect(page.locator('#world-objects button')).toHaveCount(5);
  await page.locator('[data-object=target]').click();await expect(page.locator('#remove-object')).toBeDisabled();
  await page.screenshot({path:'.local/scene-objects-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.locator('#add-wall').click();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:'.local/scene-objects-mobile.png',fullPage:true});
  expect(calls).toBe(0);expect(errors).toEqual([]);
});
