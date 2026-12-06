import {test,expect} from './fixtures.ts';
import {writeFile} from 'node:fs/promises';
import {quarksComposition,visualResources} from '../src/runtime/visualExample.ts';
import {QUARKS_SOURCE_EXAMPLE} from '../src/runtime/visualExample.ts';
// Handwritten native render probes exercise all six modes and PBR materials.
test('native render modes, composition and repeated cleanup retain a resource plateau',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/scripts/agent-preview.html');
  const reports=await page.evaluate(async({quarksComposition,visualResources})=>{
    const paths=['/src/rendering/Viewport.ts','/src/world/VisualEffects.ts'];
    const [{Viewport},{VisualEffects}]=await Promise.all(paths.map(path=>import(/* @vite-ignore */path)));
    const viewport=new Viewport(document.getElementById('viewport'));
    const visual=new VisualEffects(viewport.scene),shaderErrors:string[]=[],reports=[];
    viewport.renderer.debug.onShaderError=(gl:WebGLRenderingContext,p:WebGLProgram,vs:WebGLShader,fs:WebGLShader)=>{
      shaderErrors.push([gl.getProgramInfoLog(p),gl.getShaderInfoLog(vs),gl.getShaderInfoLog(fs)].join('\n'));
    };
    try{
      for(let round=0;round<2;round++){
    for(let mode=0;mode<6;mode++)visual.create('mode'+mode,{name:'mode'+mode,source:visualResources+`
      const system=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:true,renderMode:config.mode,
        duration:1,looping:true,shape:new Q.ConeEmitter({radius:.3}),startLife:new Q.ConstantValue(1.5),startSpeed:new Q.ConstantValue(.6),
        startSize:new Q.ConstantValue(.18),startColor:new Q.ConstantColor(new Q.Vector4(.1,.6,1,1)),emissionOverTime:new Q.ConstantValue(35),
        rendererEmitterSettings:{startLength:new Q.ConstantValue(12),followLocalOrigin:false,speedFactor:2,lengthFactor:1},
        uTileCount:2,vTileCount:2,blendTiles:true,softParticles:config.mode===0,
        behaviors:[new Q.FrameOverLife(new Q.PiecewiseBezier()),new Q.SizeOverLife(new Q.PiecewiseBezier())]});system.emitter.position.set((config.mode%3-1)*2,1,(Math.floor(config.mode/3)-.5)*3);return system;`,config:{mode}});
    for(const type of ['MeshStandardMaterial','MeshPhysicalMaterial'])visual.create(type,{name:type,source:visualResources+`
      const system=new Q.ParticleSystem({material:shared(config.type,()=>new THREE[config.type]({color:0xff8844})),
        instancingGeometry:shared('mesh',()=>new THREE.TetrahedronGeometry(.15)),renderMode:Q.RenderMode.Mesh,
        shape:new Q.PointEmitter(),startSpeed:new Q.ConstantValue(.5),emissionOverTime:new Q.ConstantValue(15)});system.emitter.position.set(config.type==='MeshStandardMaterial'?-2:2,3,0);return system;`,config:{type}});
    visual.create('composition',quarksComposition);

        for(let step=0;step<120;step++){visual.step(1/60);viewport.render(visual);}
        const snapshots=visual.snapshots();
        visual.reset();viewport.render(visual);
        reports.push({effects:snapshots.length,particles:snapshots.map((item:{particleCount:number})=>item.particleCount),
          remaining:visual.snapshots().length,batches:visual.renderer.batches.length,memory:{...viewport.renderer.info.memory},shaderErrors:[...shaderErrors]});
      }
      return reports;
    }finally{visual.dispose();viewport.dispose();}
  },{quarksComposition,visualResources});
  for(const report of reports){
    expect(report.effects).toBe(9);expect(report.shaderErrors).toEqual([]);
    expect(report.particles.every((count:number)=>count>0)).toBe(true);
    expect(report.remaining).toBe(0);expect(report.batches).toBe(0);expect(report.memory.geometries).toBe(2);
  }
  expect(reports[1]!.memory).toEqual(reports[0]!.memory);expect(errors).toEqual([]);
});

test('restored composition runs through the workbench without a model call',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  const candidate=JSON.stringify(quarksComposition);
  let modelCalls=0;page.on('request',r=>{if(r.url().endsWith('/generate'))modelCalls++;});
  await page.route('**/api/model/spells',route=>route.fulfill({json:{spells:[]}}));
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{candidate,prompt:'测试组合',model:'stub',recordId:'stub'}}));
  await page.goto('/?mode=lab');await expect(page.locator('#intent')).toHaveValue('测试组合');
  await expect(page.locator('#program')).toHaveText(candidate);await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('.behavior-panel textarea')).toHaveCount(1);
  await expect(page.locator('#model-key')).toHaveAttribute('type','password');
  await page.locator('#run').click();await expect(page.locator('#visual-status')).toContainText('系统 2');
  await expect(page.locator('#visual-status')).toHaveText(/粒子 [1-9]\d*/);
  await page.locator('#pause').click();await expect(page.locator('#pause')).toHaveText('继续');
  const frozen=await page.locator('#run-status').innerText();await page.waitForTimeout(150);expect(await page.locator('#run-status').innerText()).toBe(frozen);
  await page.locator('#step').click();expect(await page.locator('#run-status').innerText()).not.toBe(frozen);
  await page.screenshot({path:'.local/quarks-app.png'});
  await page.locator('#stop').click();await expect(page.locator('#visual-status')).toContainText('系统 0 · 粒子 0');
  await page.locator('#reset-world').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#program')).toHaveText(candidate);await page.locator('#run').click();
  await expect(page.locator('#visual-status')).toHaveText(/粒子 [1-9]\d*/);await page.locator('#stop').click();
  expect(errors).toEqual([]);expect(modelCalls).toBe(0);
});

test('generation UI surfaces native factory failure without rewriting the candidate (stub, no cloud)',async({page})=>{
  const program=structuredClone(quarksComposition);
  program.source='return new Q.GradientColor();';
  const candidate=JSON.stringify(program);
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{}}));
  await page.route('**/api/model/generate',route=>route.fulfill({json:{candidate,model:'stub'}}));
  await page.goto('/?mode=lab');
  await page.locator('#intent').fill('生成喷泉');
  await page.locator('#generate').click();
  await expect(page.locator('#model-status')).toContainText('模型程序执行失败');
  await expect(page.locator('#model-status')).toContainText('GradientColor');
  await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#visual-status')).toContainText('系统 0 · 粒子 0');
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','error');
  await page.locator('#run').click();await expect(page.locator('#model-status')).toContainText('模型程序执行失败');
});

test('generated fountain has visible cyan pixels on the dark field and cleans up (stub, no cloud)',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  // Handwritten native fixture: this fixture is not a new model response.
  const candidate=JSON.stringify({version:4,name:'fountain',source:QUARKS_SOURCE_EXAMPLE});
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{}}));
  let modelCalls=0;await page.route('**/api/model/generate',route=>{modelCalls++;return route.fulfill({json:{candidate,model:'stub'}});});
  await page.goto('/?mode=lab');await page.locator('#intent').fill('青蓝喷泉');await page.locator('#generate').click();
  await page.waitForFunction(()=>Number(document.querySelector<HTMLElement>('#run-status')!.dataset.elapsed)>1.2);
  await page.locator('#pause').click();await expect(page.locator('#pause')).toHaveText('继续');
  const canvas=page.locator('#viewport canvas'),withParticles=await canvas.screenshot();
  await page.screenshot({path:'.local/workbench-fountain.png'});
  await page.locator('#stop').click();await expect(page.locator('#visual-status')).toHaveText('系统 0 · 粒子 0');
  const withoutParticles=await canvas.screenshot();
  const pixels=await page.evaluate(async([a,b])=>{
    const decode=async(data:string)=>{const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);return {data:ctx.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height};};
    const before=await decode(a!),after=await decode(b!);let visible=0;
    // Exclude DOM status overlays; compare the same paused world before/after visual cleanup.
    for(let y=Math.floor(before.h*.15);y<before.h*.8;y++)for(let x=Math.floor(before.w*.2);x<before.w*.8;x++){
      const i=(y*before.w+x)*4,p=before.data,q=after.data;
      if(p[i+1]!>q[i+1]!+30&&p[i+2]!>q[i+2]!+30&&p[i+2]!>p[i]!+10)visible++;
    }
    // Fractional CSS layout can include one surrounding border row in a locator
    // screenshot. Sample inside the canvas, above the scene and DOM overlays.
    const backgroundIndex=(8*after.w+Math.floor(after.w/2))*4;
    return {visible,background:[...after.data.slice(backgroundIndex,backgroundIndex+3)]};
  },[withParticles.toString('base64'),withoutParticles.toString('base64')]);
  expect(pixels.visible).toBeGreaterThan(50);expect(Math.max(...pixels.background)).toBeLessThan(40);
  await writeFile('.local/workbench-pixel-check.json',JSON.stringify(pixels));
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished',{timeout:15000});
  await expect(page.locator('#visual-status')).toHaveText('系统 0 · 粒子 0');expect(modelCalls).toBe(1);expect(errors).toEqual([]);
});

test('reset cancels in-flight generation and a late response cannot start a run',async({page})=>{
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{}}));
  let release!:()=>void,requested!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;}),received=new Promise<void>(resolve=>{requested=resolve;});
  await page.route('**/api/model/generate',async route=>{requested();await pending;await route.fulfill({json:{candidate:JSON.stringify(quarksComposition),model:'stub'}}).catch(()=>{});});
  await page.goto('/?mode=lab');await page.locator('#intent').fill('等待生成');await page.locator('#generate').click();await received;
  await page.locator('#reset-world').click();release();
  await expect(page.locator('#model-status')).toHaveText('已取消生成。');await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');await expect(page.locator('#program')).toHaveText('尚未生成代码');
});
