import {test,expect} from './fixtures.ts';
import {pulseSpell} from '../src/examples/demoSpells.ts';

test.beforeEach(async({page})=>{
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{}}));
  await page.route('**/api/model/spells',route=>route.fulfill({json:{spells:[]}}));
});

test('ground-level geometry stays visible above the actual game paving with depth testing',async({page})=>{
  // Handwritten render probe, not a generated spell or a visual-quality score.
  // A real raster comparison catches slope-dependent depth offsets that surface
  // bounds alone cannot detect.
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/scripts/agent-preview.html');
  const result=await page.evaluate(async()=>{
    const paths=['/src/rendering/Viewport.ts','/src/world/Playground.ts','/src/world/VisualEffects.ts','/src/runtime/Runtime.ts','/src/game/Expedition.ts','/node_modules/three/build/three.module.js'];
    const [{Viewport},{Playground},{VisualEffects},{Runtime},{Expedition},THREE]=await Promise.all(paths.map(path=>import(/* @vite-ignore */path)));
    const viewport=new Viewport(document.getElementById('viewport'));
    const world=await Playground.create(viewport.scene),visuals=new VisualEffects(viewport.scene,world),runtime=new Runtime(visuals);
    const game=new Expedition(world,runtime,viewport.scene);
    const geometry=new THREE.PlaneGeometry(2,2).rotateX(-Math.PI/2);
    const material=new THREE.MeshBasicMaterial({color:0xff00ff,transparent:true,depthTest:true,depthWrite:false});
    const probe=new THREE.Mesh(geometry,material);
    try{
      game.enter();viewport.grid.visible=false;viewport.applyPlayerView({entry:'game'});
      viewport.renderer.setPixelRatio(1);viewport.renderer.setSize(960,540);
      const ground=world.api.get('ground');probe.position.set(-4,ground.bounds.max.y+.012,0);viewport.scene.add(probe);
      const paving=viewport.scene.getObjectByName('courtyard-paving');
      const sample=()=>{
        viewport.render(visuals);
        const projected=probe.position.clone().project(viewport.camera),gl=viewport.renderer.getContext(),pixel=new Uint8Array(4);
        gl.readPixels(Math.floor((projected.x+1)*gl.drawingBufferWidth/2),Math.floor((projected.y+1)*gl.drawingBufferHeight/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        return [...pixel];
      };
      const ordinary=sample();paving.visible=false;const withoutPaving=sample();paving.visible=true;const restored=sample();
      return {ordinary,withoutPaving,restored,depthTest:material.depthTest};
    }finally{
      probe.removeFromParent();geometry.dispose();material.dispose();game.dispose();visuals.dispose();world.dispose();viewport.dispose();
    }
  });
  expect(result.depthTest).toBe(true);
  for(const pixel of [result.ordinary,result.withoutPaving,result.restored]){
    expect(pixel[0]! - pixel[1]!).toBeGreaterThan(100);
    expect(pixel[2]! - pixel[1]!).toBeGreaterThan(100);
  }
  for(let channel=0;channel<3;channel++)expect(Math.abs(result.ordinary[channel]!-result.withoutPaving[channel]!)).toBeLessThanOrEqual(3);
  expect(result.restored).toEqual(result.ordinary);expect(errors).toEqual([]);
});

test('the game starts offline, equips independent abilities and supports repeated casts',async({page},testInfo)=>{
  await page.route('**/api/model/**',route=>route.fulfill({status:503,json:{error:'离线测试，无模型服务'}}));
  let generations=0;page.on('request',request=>{if(request.url().endsWith('/generate'))generations++;});
  await page.goto('/');await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#game-welcome')).toBeVisible();await page.locator('#game-start').click();
  await expect(page.locator('#app')).toHaveAttribute('data-mode','game');
  await expect(page.locator('.world-panel')).toBeHidden();await expect(page.locator('#game-spells .spell-slot')).toHaveCount(2);
  const canvas=page.locator('#viewport canvas');const box=await canvas.boundingBox();expect(box!.height).toBe(900);
  await page.keyboard.down('KeyD');await page.waitForTimeout(250);await page.keyboard.up('KeyD');
  await page.locator('#game-cast').click();await expect(page.locator('#game-cast-count')).toHaveText('1 次施法');
  // Software WebGL can advance the fixed-step simulation slower than wall time.
  await expect(page.locator('#game-cast')).toBeEnabled({timeout:0});
  await page.keyboard.press('Digit2');await expect(page.locator('[data-equip="builtin-vortex"]').first()).toHaveAttribute('aria-pressed','true');
  await page.locator('#game-cast').click();await expect(page.locator('#game-cast-count')).toHaveText('2 次施法');
  await page.locator('#game-stop').click();await expect(page.locator('#game-cast')).toBeEnabled();
  await page.screenshot({path:testInfo.outputPath('game-desktop.png')});
  await page.locator('#game-restart').click();await expect(page.locator('#game-cast-count')).toHaveText('0 次施法');
  expect(generations).toBe(0);
});

test('creation and explicit repair use the normal agent API without level objectives',async({page},testInfo)=>{
  // A handwritten response checks application wiring, not live model quality.
  const requests:any[]=[];let result:any;
  await page.route('**/api/model/spells',route=>route.fulfill({json:{spells:result?[result]:[]}}));
  await page.route('**/api/model/generate',route=>{
    const body=route.request().postDataJSON();requests.push(body);
    result={recordId:'handwritten-agent-response',name:pulseSpell.name,prompt:body.prompt,candidate:JSON.stringify(pulseSpell),model:'手写 API 测试响应',agent:{status:'needs-review',reason:'手写响应仅验证流程'}};
    return route.fulfill({json:result});
  });
  await page.goto('/');await page.locator('#game-start').click();await page.locator('#game-forge').click();
  const intent='从施法者前方向指向发射青绿脉冲，碰到物体时施加推动，随后消散。';
  await page.locator('#intent').fill(intent);await expect(page.locator('#generate')).toBeEnabled();await page.locator('#generate').click();
  await expect(page.locator('#forge-equip')).toBeEnabled();expect(requests).toHaveLength(1);
  expect(requests[0].prompt).toBe(intent);expect(requests[0]).not.toHaveProperty('trial');expect(requests[0]).not.toHaveProperty('objective');
  expect(requests[0]).not.toHaveProperty('cast');expect(requests[0]).not.toHaveProperty('layout');
  expect(requests[0].playerView).toEqual({entry:'game'});
  await page.locator('#forge-equip').click();await expect(page.locator('#forge-sheet')).toBeHidden();
  await expect(page.locator('#game-spells [data-equip="handwritten-agent-response"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#game-cast-count')).toHaveText('0 次施法');
  await page.locator('#game-library').click();await page.locator('[data-repair="handwritten-agent-response"]').click();
  await page.locator('#spell-feedback').fill('让主形更宽一些，保留原来的作用规则。');await page.locator('#generate').click();
  await expect(page.locator('#forge-equip')).toBeEnabled();expect(requests).toHaveLength(2);
  expect(requests[1].repair).toEqual({candidate:JSON.stringify(pulseSpell),originalPrompt:intent,feedback:'让主形更宽一些，保留原来的作用规则。'});
  expect(requests[1].prompt).toBe(intent);expect(JSON.stringify(requests[1])).not.toMatch(/protectedObjectIds|enteredGoal|previousAttempt|trialRoom/);
  await page.screenshot({path:testInfo.outputPath('game-forge.png')});
});

test('laboratory editing is preserved across an expedition and mobile controls remain usable',async({page},testInfo)=>{
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await page.locator('[data-object="wall"]').click();await page.locator('#object-x').fill('3');await page.locator('#object-x').dispatchEvent('change');
  await page.locator('#add-crate').click();const id=await page.locator('[data-object^="crate-"]').getAttribute('data-object');
  await page.locator('#mode-game').click();await page.locator('#game-start').click();
  await page.locator('#game-lab').click();await expect(page.locator(`[data-object="${id}"]`)).toBeVisible();
  await page.locator('[data-object="wall"]').click();await expect(page.locator('#object-x')).toHaveValue('3.00');
  await page.setViewportSize({width:390,height:844});await page.locator('#mode-game').click();
  await expect(page.locator('#game-forge')).toBeVisible();await expect(page.locator('#game-cast')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath('game-mobile.png')});
  await page.locator('#game-forge').click();await expect(page.locator('#intent')).toBeVisible();await page.locator('#forge-close').click();
  await page.locator('#game-help').click();await expect(page.locator('#help-restart')).toBeVisible();await page.locator('#help-restart').click();
  await expect(page.locator('#game-help-panel')).toBeHidden();
});

test('a broken ability reports its execution error without turning it into a level failure',async({page})=>{
  const broken={...pulseSpell,name:'故障回归夹具',source:"throw Error('handwritten-runtime-failure')"};
  await page.route('**/api/model/spells',route=>route.fulfill({json:{spells:[{recordId:'handwritten-broken',name:broken.name,prompt:'手写运行错误测试，不是模型结果。',candidate:JSON.stringify(broken)}]}}));
  await page.goto('/');await page.locator('#game-start').click();await page.locator('#game-spells [data-equip="handwritten-broken"]').click();
  await page.locator('#game-cast').click();await expect(page.locator('#game-notice')).toContainText('handwritten-runtime-failure');
  await expect(page.locator('#game-result')).toBeHidden();await expect(page.locator('#game-cast')).toBeEnabled();
  await page.locator('#game-spells [data-equip="builtin-pulse"]').click();await page.locator('#game-cast').click();await expect(page.locator('#game-cast-count')).toHaveText('2 次施法');
});
