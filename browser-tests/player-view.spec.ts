import {test,expect} from '@playwright/test';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {playerView,type PlayerViewSelection} from '../src/rendering/playerView.ts';
import {verify} from '../server/agent/verify.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {ReviewFrame} from '../server/agent/reviewImages.ts';
import {spatialProgram} from '../tests/fixtures/spatialProgram.ts';
import {SCENE} from '../src/world/scene.ts';
import {demoSpells} from '../src/examples/demoSpells.ts';
import {hasCurrentPlayerEvidence} from '../server/agent/acceptance.ts';

// Handwritten protocol regressions: matching views is evidence integrity, not a
// pixel-based claim that a generated spell meets its visual requirements.
test('workbench and game evidence use their real entry camera, framing and environment after diagnostic views',async({page})=>{
  await page.goto('/scripts/agent-preview.html');
  const selections:PlayerViewSelection[]=[{entry:'workbench'},{entry:'game'}];
  for(const selection of selections){
    const result=await page.evaluate(async({program,selection})=>{
      const viewportPath='/src/rendering/Viewport.ts',probePath='/src/runtime/AgentProbe.ts';
      const [{Viewport},{createProbe}]=await Promise.all([import(/* @vite-ignore */ viewportPath),import(/* @vite-ignore */ probePath)]);
      const live=new Viewport(document.getElementById('viewport'));
      const view=live.applyPlayerView(selection);
      const expected={position:live.camera.position.toArray(),target:live.controls.target.toArray(),environment:live.renderEvidence()};
      live.dispose();
      const probe=await createProbe(program,undefined,{playerView:selection});
      probe.advance(.3);
      const diagnostic=probe.render({position:[0,2,1],target:[0,0,0],relativeTo:'effect',projection:'orthographic',span:2});
      const player=probe.renderPlayerView();
      const after=probe.render({position:[7,5,9],target:[0,0,0],relativeTo:'effect'});
      const final=probe.finish();
      const environment=final.renderResources.environments.find((entry:{id:string})=>entry.id===player.frame.rendering.environment);
      const {id,identity,...actualEnvironment}=environment;
      return {view,expected,diagnostic,player,after,final,actualEnvironment};
    },{program:quarksComposition,selection});
    const view=playerView(selection);
    expect(result.player.view).toEqual(view);
    for(let axis=0;axis<3;axis++){
      expect(result.player.position[axis]).toBeCloseTo(result.expected.position[axis],10);
      expect(result.player.target[axis]).toBeCloseTo(result.expected.target[axis],10);
    }
    expect(result.player.projection).toEqual({...view.projection,aspect:view.frame.aspect});
    expect(result.player.raster).toEqual({width:view.frame.width,height:view.frame.height,pixelRatio:1});
    expect(result.actualEnvironment).toEqual(result.expected.environment);
    expect(result.player.frame.time).toBeCloseTo(.3,8);
    expect(result.diagnostic.projection.type).toBe('orthographic');
    expect(result.after.raster).toEqual({width:960,height:540,pixelRatio:1});
    expect(result.final.playerView).toEqual(view);
  }
});

test('empty model previews cannot be labelled as player-view evidence',async({page})=>{
  await page.goto('/scripts/agent-preview.html');
  const error=await page.evaluate(async program=>{
    const path='/src/runtime/AgentProbe.ts';
    const {createProbe}=await import(/* @vite-ignore */ path),probe=await createProbe(program,undefined,{modelPreview:true});
    try{probe.renderPlayerView();return null;}catch(error){return (error as Error).message;}finally{probe.finish();}
  },quarksComposition);
  expect(error).toContain('不是玩家视角证据');
});

test('diagnostic projection and fog do not depend on a preceding authored player shot',async({page})=>{
  const source=`world.camera.frame({center:{x:0,y:2,z:0},radius:80});\n${quarksComposition.source}`;
  await page.goto('/scripts/agent-preview.html');
  const result=await page.evaluate(async program=>{
    const path='/src/runtime/AgentProbe.ts', {createProbe}=await import(/* @vite-ignore */ path);
    const probe=await createProbe(program);probe.advance(.3);
    const camera={position:[4,3,5],target:[0,2,0],relativeTo:'world'};
    const before=probe.render(camera),player=probe.renderPlayerView(),after=probe.render(camera),final=probe.finish();
    const environment=(frame:any)=>final.renderResources.environments.find((item:any)=>item.id===frame.frame.rendering.environment);
    return {before,player,after,beforeEnvironment:environment(before),afterEnvironment:environment(after)};
  },{...quarksComposition,source});
  expect(result.player.projection.far).toBeGreaterThan(150);
  expect(result.after.projection).toEqual(result.before.projection);
  expect(result.after.position).toEqual(result.before.position);
  expect(result.afterEnvironment).toEqual(result.beforeEnvironment);
  expect(result.afterEnvironment.fog).toMatchObject({near:24,far:65});
});

test('authored tracking uses the same live and player-capture pose, and construction receives player frames',async({page},info)=>{
  // Handwritten tracking fixture: this checks the shared camera path, not art quality.
  const source=quarksComposition.source.replace('return group;',`main.addBehavior({type:'HandwrittenCamera',initialize(){},update(){},reset(){},toJSON(){return {};},clone(){return this;},
    frameUpdate(){world.camera.frame({center:{x:world.time,y:2,z:0},radius:2,direction:{x:1,y:.5,z:1}});}}); return group;`);
  const program={...quarksComposition,source};
  await page.goto('/scripts/agent-preview.html');
  const result=await page.evaluate(async program=>{
    const viewportPath='/src/rendering/Viewport.ts',probePath='/src/runtime/AgentProbe.ts';
    const [{Viewport},{createProbe}]=await Promise.all([import(/* @vite-ignore */ viewportPath),import(/* @vite-ignore */ probePath)]);
    const probe=await createProbe(program,undefined,{playerView:{entry:'game'}});
    probe.advance(.3);const first=probe.renderPlayerView();
    probe.render({position:[0,5,0],target:[0,0,0],relativeTo:'world',projection:'orthographic',span:2});
    const repeated=probe.renderPlayerView();
    probe.advance(.6);const next=probe.renderPlayerView();probe.finish();
    const live=new Viewport(document.getElementById('viewport'));live.applyPlayerView({entry:'game'});
    const visuals={world:{cameraFrame:next.framing},renderer:{batches:[]}};
    live.render(visuals);
    const pose={position:live.camera.position.toArray(),target:live.controls.target.toArray()};
    visuals.world.cameraFrame=undefined;live.render(visuals);
    const reset={position:live.camera.position.toArray(),target:live.controls.target.toArray()};live.dispose();
    return {first,repeated,next,pose,reset};
  },program);
  expect(result.first.position).toEqual(result.repeated.position);
  expect(result.first.target).toEqual(result.repeated.target);
  expect(result.next.target[0]-result.first.target[0]).toBeCloseTo(.3,8);
  expect(result.pose).toEqual({position:result.next.position,target:result.next.target});
  const view=playerView({entry:'game'});
  result.reset.position.forEach((value:number,index:number)=>expect(value).toBeCloseTo(view.camera.position[index]!,8));
  const report=await verify(program,{samples:[{time:.3,camera:{position:[1,2,1],target:[0,0,0],relativeTo:'effect'},reason:'handwritten construction view'}]},
    info.outputPath('construction-framing'),new AbortController().signal,undefined,{experiment:true,playerView:{entry:'game'}});
  expect(report.passed).toBe(true);
  expect((report.images as ReviewFrame[]).map(image=>image.role)).toEqual(['player','diagnostic']);
  expect(hasCurrentPlayerEvidence(report,sourceHash(source),{entry:'game'})).toBe(true);
  expect((report.images as any[])[0].resolvedCamera.framing.radius).toBe(2);
});

test('game-view verification preserves the supplied physical scene without importing game rules',async({},info)=>{
  const selection:PlayerViewSelection={entry:'game'},view=playerView(selection),directory=info.outputPath('game-view');
  const layout={objects:[...structuredClone(SCENE),{...SCENE[3],id:'crate-added',name:'新增方块',position:[7,.6,-3] as [number,number,number]}],caster:[-8,0,2] as [number,number,number]};
  const cast={casterId:'caster',point:{x:4,y:0,z:3}};
  const report=await verify(quarksComposition,{samples:[{time:.3,camera:{position:[7,5,9],target:[0,0,0],relativeTo:'effect'},reason:'handwritten protocol fixture'}]},directory,new AbortController().signal,cast,{playerView:selection,layout});
  expect(report.passed).toBe(true);
  expect(report).not.toHaveProperty('trial');expect(report.scene).not.toHaveProperty('markers');
  expect(report.cast).toEqual(cast);
  expect((report.initial as any[]).find(object=>object.id==='crate-added').position).toMatchObject({x:7,y:expect.any(Number),z:-3});
  expect((report.initial as any[]).find(object=>object.id==='caster').position).toEqual({x:-8,y:0,z:2});
  const frames=report.images as ReviewFrame[],player=frames.find(frame=>frame.role==='player')!,diagnostic=frames.find(frame=>frame.role==='diagnostic')!;
  expect(player).toMatchObject({sourceHash:sourceHash(quarksComposition.source),artifactHash:sourceHash(quarksComposition.source),requestedTime:.3,view,sceneId:expect.any(String),resolvedCamera:{projection:{type:'perspective',aspect:16/9},raster:{width:960,height:540,pixelRatio:1}}});
  expect(player.time).toBeCloseTo(.3,8);expect(player.sceneId).toBe(diagnostic.sceneId);
  const image=await readFile(join(directory,player.file));
  expect([image.readUInt32BE(16),image.readUInt32BE(20)]).toEqual([960,540]);
});

test('fixed-step facts retain constructor damage and movement between screenshot samples',async({},info)=>{
  // Handwritten probe: health changes at construction and a host wall moves out
  // and back before the only screenshot. Neither is inferred from spell prose.
  const source=`const target=world.get('target');
const center={x:(target.bounds.min.x+target.bounds.max.x)/2,y:(target.bounds.min.y+target.bounds.max.y)/2,z:(target.bounds.min.z+target.bounds.max.z)/2};
const hit=world.raycast({...center,x:center.x-5},{...center,x:center.x+5},{ids:['target']});
if(!hit)throw Error('handwritten fixture requires target collider');
world.impact(hit,{damage:7});
`+spatialProgram.source;
  const report=await verify({...spatialProgram,source},{samples:[{time:.35,camera:{position:[11,9,13],target:[0,2.6,0],relativeTo:'world'},reason:'handwritten end snapshot'}],scenario:{reason:'handwritten transient movement',moves:[{objectId:'wall',position:[4,2,0],time:.1},{objectId:'wall',position:[0,2,0],time:.2},{objectId:'caster',position:[-5.35,0,0],time:.1},{objectId:'caster',position:[-6.35,0,0],time:.2}]}},info.outputPath('step-facts'),new AbortController().signal);
  expect(report.passed).toBe(true);
  const facts=report.stepFacts as any;
  expect(facts.fixedStep).toBe(1/60);expect(facts.throughTime).toBeCloseTo(.35,8);expect(facts.samples).toBeGreaterThan(20);
  expect(facts.objects.find((object:any)=>object.id==='wall')).toMatchObject({initialPosition:[0,2,0],finalPosition:[0,2,0],netDisplacement:0,maxDisplacement:4,maxDisplacementTime:.1,finite:true,missingSamples:0});
  expect(facts.objects.find((object:any)=>object.id==='target')).toMatchObject({initialHealth:100,minHealth:93,finalHealth:93,minHealthTime:0,finite:true});
  const caster=facts.objects.find((object:any)=>object.id==='caster');
  expect(caster).toMatchObject({finite:true,netDisplacement:0,maxDisplacement:1,maxDisplacementTime:.1,missingSamples:0});
  expect(caster).not.toHaveProperty('minHealth');expect(caster).not.toHaveProperty('initialHealth');
  expect((report.frames as any[]).every(frame=>frame.objects.find((object:any)=>object.id==='wall').position.x===0)).toBe(true);
});

for(const demo of demoSpells)test(`handwritten ${demo.id} plays through the ordinary game-view renderer with real physics`,async({},info)=>{
  const selection:PlayerViewSelection={entry:'game'},view=playerView(selection);
  const layout={objects:structuredClone(SCENE).map(object=>({...object,position:(object.id==='crate'?[0,.6,0]:object.id==='wall'?[0,2,-6]:object.position) as [number,number,number]})),caster:[-4,0,0] as [number,number,number]};
  const report=await verify(demo.program,{samples:[.15,.4,.8,1.4,2.5].map(time=>({time,camera:view.camera,reason:'handwritten demonstration rendering check'}))},
    info.outputPath(`demo-${demo.id}`),new AbortController().signal,{casterId:'caster',point:{x:2,y:0,z:0}},{layout,playerView:selection});
  expect(report).toMatchObject({passed:true,status:'finished',errors:[]});
  expect(report.peakParticles).toBeGreaterThan(20);
  const object=(report.stepFacts as any).objects.find((object:any)=>object.id==='crate');
  expect(object.netDisplacement).toBeGreaterThan(1);
  for(const frame of (report.images as ReviewFrame[]).filter(frame=>frame.role==='player'))expect(frame.view).toMatchObject({id:view.id});
});
