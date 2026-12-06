import {test,expect} from '@playwright/test';

// Handwritten radiometric fixture, not a generated spell or a visual-quality score.
test('native layers compose before tone mapping; HDR glow, resize, depth and cleanup share the viewport path',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto('/scripts/agent-preview.html');
  const result=await page.evaluate(async()=>{
    const viewportModule='/src/rendering/Viewport.ts',visualModule='/src/world/VisualEffects.ts',runtimeModule='/src/runtime/Runtime.ts';
    const [{Viewport},{VisualEffects},{Runtime}]=await Promise.all([
      import(/* @vite-ignore */ viewportModule),import(/* @vite-ignore */ visualModule),import(/* @vite-ignore */ runtimeModule),
    ]);
    const viewport=new Viewport(document.getElementById('viewport')!);
    viewport.scene.clear();viewport.scene.background.set(0);viewport.scene.fog=null;
    viewport.renderer.setPixelRatio(1);viewport.renderer.setSize(256,256);
    const camera=viewport.camera.clone();camera.fov=2*Math.atan(2/5)*180/Math.PI;camera.aspect=1;camera.position.set(0,0,5);
    camera.lookAt(0,0,0);camera.updateProjectionMatrix();camera.updateMatrixWorld();
    const visuals=new VisualEffects(viewport.scene),runtime=new Runtime(visuals);
    const sample=(x:number,y:number)=>{
      const gl=viewport.renderer.getContext(),pixel=new Uint8Array(4);
      gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return [...pixel];
    };
    const render=(count:number,gain:number,soft=false)=>{
      runtime.stopAll();
      runtime.start({version:4,name:'Handwritten HDR invariant',source:`
const system=new Q.ParticleSystem({
  duration:1,looping:false,autoDestroy:true,worldSpace:true,softParticles:${soft},softNearFade:0,softFarFade:1,
  shape:new Q.SphereEmitter({radius:0}),startLife:new Q.ConstantValue(1),startSpeed:new Q.ConstantValue(0),
  startSize:new Q.ConstantValue(2),startColor:new Q.ConstantColor(new THREE.Vector4(${.8*gain},${.3*gain},${.05*gain},1)),
  emissionOverTime:new Q.ConstantValue(0),emissionOverDistance:new Q.ConstantValue(0),
  emissionBursts:[{time:0,count:new Q.ConstantValue(${count}),cycle:1,interval:0,probability:1}],
  material:new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending})
});return system;`});
      runtime.step();runtime.step();
      const run=[...runtime.instances.values()][0];
      if(run?.status!=='running'||visuals.snapshots()[0]?.particleCount!==count)throw Error(JSON.stringify({run,visuals:visuals.snapshots()}));
      viewport.render(visuals,camera);
      return {center:sample(128,128),outside:sample(198,128)};
    };
    try{
      const combined=render(2,1),equivalent=render(1,2),bright=render(1,4);
      render(1,1,true);runtime.stopAll();viewport.render(visuals,camera);
      const first={...viewport.renderer.info.memory};
      viewport.renderer.setPixelRatio(1.5);viewport.renderer.setSize(200,120);viewport.render(visuals,camera);
      const resized=[viewport.renderer.domElement.width,viewport.renderer.domElement.height];
      viewport.renderer.setPixelRatio(1);viewport.renderer.setSize(256,256);render(1,1,true);
      runtime.stopAll();viewport.render(visuals,camera);
      const second={...viewport.renderer.info.memory};
      visuals.dispose();viewport.dispose();
      return {combined,equivalent,bright,first,second,resized,disposed:{...viewport.renderer.info.memory}};
    }catch(error){visuals.dispose();viewport.dispose();throw error;}
  });
  for(let channel=0;channel<3;channel++)expect(Math.abs(result.combined.center[channel]!-result.equivalent.center[channel]!)).toBeLessThanOrEqual(2);
  expect(result.combined.center[0]).toBeGreaterThan(result.combined.center[1]!);
  expect(result.combined.center[1]).toBeGreaterThan(result.combined.center[2]!);
  expect(result.bright.outside[0]).toBeGreaterThan(0);
  expect(result.resized).toEqual([300,180]);
  expect(result.second).toEqual(result.first);
  expect(result.disposed.textures).toBe(0);
  expect(errors).toEqual([]);
});
