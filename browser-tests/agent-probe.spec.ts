import {test,expect} from '@playwright/test';
import {sourceHash} from '../server/agent/patch.ts';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {verify,verifyEnvironment} from '../server/agent/verify.ts';
import type {Program} from '../src/runtime/program.ts';
import {visualResources} from '../src/runtime/visualExample.ts';
import {spatialProgram} from '../tests/fixtures/spatialProgram.ts';
import {interactionExample} from '../tests/fixtures/interactionExample.ts';
import {SCENE} from '../src/world/scene.ts';
import type {Camera} from '../server/agent/contracts.ts';
import {runAgent} from '../server/agent/agent.ts';
import {AgentSession} from '../server/agent/session.ts';
import {BUILD_PROMPT,DESIGN_PROMPT} from '../server/agent/prompts.ts';
import {compose,modelPreview,modelObservation} from '../server/agent/compose.ts';
import {modelTask,modelAsset} from '../tests/fixtures/modelAsset.ts';
import type {JsonModel} from '../server/provider.ts';
import {reviewImages,type ReviewFrame} from '../server/agent/reviewImages.ts';
import {summarizeEvidence} from '../server/agent/evidence.ts';
import {compileUserRequirements} from '../server/agent/requirements.ts';
import {runExperiment} from '../server/agent/experiments.ts';
import {runSkill} from '../server/agent/skills.ts';
import {withKnownFixtureContracts} from '../tests/fixtures/knowledge.ts';

// Handwritten runtime fixtures, not model responses or demonstrations of model quality.
const program=(looping:boolean,duration:number):Program=>({version:4,name:'Lifecycle fixture',source:visualResources+`
const c=n=>new Q.ConstantValue(n);
const system=new Q.ParticleSystem({material,instancingGeometry:geometry,
  duration:${duration},looping:${looping},autoDestroy:true,worldSpace:true,
  shape:new Q.SphereEmitter({radius:0}),startLife:c(.5),startSpeed:c(0),
  startSize:c(.1),emissionOverTime:c(4)});
system.emitter.position.y=2;return system;`});

const camera:Camera={position:[7,5,9],target:[0,0,0],relativeTo:'effect'};
const observe=(...times:number[])=>({samples:times.map(time=>({time,camera,reason:'handwritten observation request'}))});
const diagnosticFrames=(frames:unknown)=>(frames as any[]).filter(frame=>frame.role==='diagnostic');

test('draft references execute composed assets with exact program identity and diagnostic-only evidence',async({},info)=>{
  const source=`
const part=assets.blade.create().parts[0],c=n=>new Q.ConstantValue(n);
return new Q.ParticleSystem({material:part.material,instancingGeometry:part.geometry,
  renderMode:Q.RenderMode.Mesh,worldSpace:true,duration:.1,looping:false,autoDestroy:true,
  startColor:new Q.ConstantColor(new Q.Vector4(...part.color)),
  shape:new Q.SphereEmitter({radius:0}),startLife:c(.5),startSpeed:c(0),startSize:c(1),
  startRotation:new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),c(0)),
  emissionOverTime:c(0),emissionBursts:[{time:0,count:c(1),cycle:1,interval:0,probability:1}]});`;
  const program=compose({reason:'Handwritten composed reference regression',models:[modelTask]},new Map([[modelTask.id,modelAsset]]),{source},'Handwritten asset draft');
  const draftHash=sourceHash(source),signal=new AbortController().signal,observation=observe(.1,.7);
  const probe=await runExperiment({purpose:'Check actual composed asset execution without retransmitting source',program:{draftHash},observation},info.outputPath('referenced'),signal,{draft:{hash:draftHash,program}});
  const ordinary=await verify(program,observation,info.outputPath('ordinary'),signal);
  expect(probe.result).toMatchObject({passed:true,status:'finished',experiment:{draftHash,sourceHash:sourceHash(program.source),programHash:sourceHash(JSON.stringify(program)),evidenceUse:'diagnostic-only'}});
  expect(sourceHash(program.source)).not.toBe(draftHash);
  expect((probe.result.images as ReviewFrame[]).filter(frame=>frame.role==='player')).toHaveLength(2);
  expect((ordinary.images as ReviewFrame[]).some(frame=>frame.role==='player')).toBe(true);
  const actual=diagnosticFrames(probe.result.frames)[0].systems[0];
  expect(actual.count).toBe(1);expect(actual.visualBounds).toEqual(diagnosticFrames(ordinary.frames)[0].systems[0].visualBounds);
  expect(probe.result.stepFacts).toEqual(ordinary.stepFacts);
  expect(probe.images).toHaveLength(4);
  const stored=JSON.parse(await readFile(info.outputPath('referenced/experiment.json'),'utf8'));
  expect(stored.program).toEqual(program);
});

test('construction experiments measure native transforms, behavior, collision and impulse before delivery',async({},info)=>{
  const source=visualResources+`
const c=n=>new Q.ConstantValue(n),root=new THREE.Group();
root.position.set(1,2,3);root.rotation.y=Math.PI/2;root.scale.setScalar(2);
const system=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:false,
  duration:2,looping:false,autoDestroy:true,shape:new Q.SphereEmitter({radius:0}),
  startLife:c(2),startSpeed:c(0),startSize:c(.2),emissionOverTime:c(0),
  emissionBursts:[{time:0,count:c(1),cycle:1,interval:0,probability:1}]});
let updates=0,hit=null;
system.addBehavior({type:'Handwritten microbench',initialize(p){p.position.set(1,0,0);},frameUpdate(){},update(p){
  updates++;p.position.set(1,0,0);p.velocity.set(0,0,0);
  if(!hit){
    const object=world.get(world.cast.targetId),point=object.position;
    hit=world.raycast({x:point.x,y:point.y+3,z:point.z},{x:point.x,y:point.y-1,z:point.z});
    if(hit)world.impact(hit,{impulse:{x:3,y:0,z:0},tag:'handwritten-probe'});
  }
  const transformed=system.emitter.localToWorld(p.position.clone());
  system.emitter.userData.probe={updates,local:p.position.toArray(),world:transformed.toArray(),hit};
}});
root.add(system.emitter);return root;`;
  const request={purpose:'Handwritten construction probe; not a model response',program:{version:4 as const,name:'Handwritten native probe',source},observation:observe(.05,.3)};
  const {result,images}=await runExperiment(request,info.outputPath('construction'),new AbortController().signal,{cast:{casterId:'caster',targetId:'crate'}});
  expect(result).toMatchObject({passed:true,status:'running',experiment:{kind:'construction-experiment',evidenceUse:'diagnostic-only',sourceHash:sourceHash(source)}});
  expect(images).toHaveLength(4);expect(images[0]!.dataUrl).toMatch(/^data:image\/png;base64,/);
  const frames=diagnosticFrames(result.frames);expect(frames).toHaveLength(2);
  const system=frames[1].systems[0];
  expect(system.measurement).toMatchObject({kind:'generated-measurement',value:{local:[1,0,0],hit:{objectId:'crate'}}});
  expect(system.measurement.value.updates).toBeGreaterThan(frames[0].systems[0].measurement.value.updates);
  for(const position of [system.measurement.value.world,system.particles[0].position]){
    expect(position[0]).toBeCloseTo(1);expect(position[1]).toBeCloseTo(2);expect(position[2]).toBeCloseTo(1);
  }
  expect(system.particles[0].localPosition).toEqual([1,0,0]);
  expect((result.stepFacts as any).objects.find((object:any)=>object.id==='crate').maxDisplacement).toBeGreaterThan(.01);
  expect(frames[1].events).toEqual(expect.arrayContaining([expect.objectContaining({tag:'handwritten-probe',objectId:'crate'})]));
  expect(frames[1].pixelStatistics.pixels).toBe(frames[1].resolvedCamera.raster.width*frames[1].resolvedCamera.raster.height);
  expect(frames[1].pixelStatistics.meanRGB.some((channel:number)=>channel>0)).toBe(true);
  expect(frames[1].foregroundPixels).toMatchObject({repeatStable:true});
  expect(frames[1].foregroundPixels.changedPixels).toBeGreaterThan(0);
  expect(frames[1].foregroundPixels.changedPixels).toBeLessThan(frames[1].pixelStatistics.pixels);
  expect(frames[1].foregroundPixels.bounds.width).toBeGreaterThan(0);
  expect(JSON.parse(await readFile(info.outputPath('construction/experiment.json'),'utf8')).programHash).toBe(sourceHash(JSON.stringify(request.program)));
});

test('construction experiments preserve malformed readouts and actual runtime exceptions separately',async({},info)=>{
  const base=program(false,2),measurement={...base,source:base.source.replace('return system;',`system.emitter.userData.probe={invalid:NaN};return system;`)};
  const {result}=await runExperiment({purpose:'Handwritten bad instrumentation fixture',program:measurement,observation:observe(.2)},info.outputPath('bad-readout'),new AbortController().signal);
  expect(result.passed).toBe(true);expect(diagnosticFrames(result.frames)[0].systems[0].measurement).toMatchObject({kind:'generated-measurement',error:expect.stringContaining('probe.invalid')});
  const failure={...base,source:base.source.replace('return system;',`throw Error('handwritten construction exception');`)};
  const actual=await runExperiment({purpose:'Handwritten exception fixture',program:failure,observation:observe(.2)},info.outputPath('construction-error'),new AbortController().signal);
  expect(actual.result).toMatchObject({passed:false,status:'error',error:'handwritten construction exception'});
});

test('invalid skill isolation retains prior real captures and marks the unfinished comparison as failed',async({},info)=>{
  const {result,images}=await runSkill({id:'color-separation',operation:'diagnose',systems:[0,1],
    purpose:'Handwritten partial-capture fixture; one real system and one invalid index',program:program(false,2),observation:observe(.4),
  },info.outputPath('partial-skill'),new AbortController().signal);
  expect(result).toMatchObject({passed:false,status:'running',runtimeError:null,error:expect.stringContaining('未知诊断系统索引 1'),
    capture:{complete:false,completedSamples:3,requestedSamples:4,completedFrames:4,failure:{stage:'render',role:'diagnostic',request:{diagnostic:{systems:[1]}}}},
    cleanup:{visuals:0,batches:0}});
  expect(result.failedChecks).toEqual(expect.arrayContaining([expect.objectContaining({id:'capture',passed:false})]));
  expect(images).toHaveLength(4);expect(images.every(image=>image.dataUrl.startsWith('data:image/png;base64,'))).toBe(true);
  const frames=diagnosticFrames(result.frames);expect(frames).toHaveLength(3);
  expect(frames[0].systems.map((system:any)=>system.index)).toEqual([0]);
  expect(frames[0].systems[0].count).toBeGreaterThan(0);
  expect(frames.map(frame=>frame.time)).toEqual([.4,.4,.4]);
  expect((result.diagnosis as any).measurements.map((frame:any)=>frame.condition)).toEqual(['composite','background','isolated']);
  expect(result.naturalCompletion).toMatchObject({observed:false,status:'running'});
});

test('isolated verification restores editor additions and renders the post hit response',async({},info)=>{
  const layout={objects:[...structuredClone(SCENE),{...SCENE[3],id:'crate-added',name:'新增方块',position:[7,.6,-3] as [number,number,number]}],caster:[-8,0,2] as [number,number,number]};
  const candidate={...spatialProgram,config:{...spatialProgram.config,report:true},source:spatialProgram.source.replace('ConstantValue(.4)','ConstantValue(3)')};
  const report=await verify(candidate,observe(.2,3.2),info.outputPath('editor-layout'),new AbortController().signal,{casterId:'caster',targetId:'crate-added'},{layout});
  expect(report).toMatchObject({passed:true,status:'finished'});
  expect(report.initial).toEqual(expect.arrayContaining([expect.objectContaining({id:'crate-added',position:{x:7,y:expect.closeTo(.6,6),z:-3}}),expect.objectContaining({id:'caster',position:{x:-8,y:0,z:2}})]));
  expect(report.final).toMatchObject({events:[expect.objectContaining({objectId:'crate-added'})]});
  // Handwritten dynamic-only/native-impulse path, matching the API usage that used to skip the post.
  const postCandidate={...candidate,source:candidate.source.replace("if(hit)world.impact(hit,{tag:'spatial-probe'});",`if(hit&&world.get(hit.objectId).dynamic){
    const body=world.physics.getCollider(hit.colliderHandle).parent();
    if(body.isDynamic())body.applyImpulseAtPoint({x:body.mass()*3,y:0,z:0},hit.point,true);
    world.impact(hit,{tag:'spatial-probe'});
  }`)};
  const post=await verify(postCandidate,{samples:[0,.15,.5,2.5].map(time=>({time,reason:'handwritten post hit observation',camera:{position:[-4,2.7,4] as [number,number,number],target:[0,0,0] as [number,number,number],relativeTo:'target' as const}}))},info.outputPath('training-post'),new AbortController().signal);
  expect(post.passed).toBe(true);
  const frames=diagnosticFrames(post.frames) as {objects:{id:string;bounds:{max:{x:number}}}[]}[];
  const xmax=frames.map(frame=>frame.objects.find(object=>object.id==='target')!.bounds.max.x);
  const upright=(post.initial as typeof frames[number]['objects']).find(object=>object.id==='target')!.bounds.max.x;
  expect(xmax[1]!).toBeGreaterThan(xmax[0]!+.05);expect(Math.abs(xmax[3]!-upright)).toBeLessThan(.01);
});

test('preflight boots the actual isolated browser and runtime without a model request',async({},info)=>{
  const result=await verifyEnvironment(info.outputPath('preflight'),new AbortController().signal);
  expect(result).toMatchObject({passed:true,status:'ready'});
});

test('terminal execution errors retain one actual time in player and diagnostic views and leave sampling incomplete',async({},info)=>{
  const candidate=program(false,2);
  candidate.source=candidate.source.replace('return system;',`system.addBehavior({type:'Handwritten fault',initialize(){},frameUpdate(){},update(){throw Error('fixture callback failure');}});return system;`);
  const request=observe(.5,1,2,3);
  const result=await verify(candidate,request,info.outputPath('terminal-error'),new AbortController().signal);
  expect(result).toMatchObject({passed:false,status:'error',error:'fixture callback failure'});
  expect(result.images).toHaveLength(2);expect(diagnosticFrames(result.frames)).toHaveLength(1);
  expect(new Set((result.images as ReviewFrame[]).map(frame=>frame.time)).size).toBe(1);
  expect(result.observation).toEqual(request);
  expect(result.naturalCompletion).toMatchObject({observed:false});
  expect(result.cleanup).toMatchObject({visuals:0,batches:0});
});

test('nonfinite emitter world transforms fail even at zero steps while valid empty effects remain observable',async({},info)=>{
  const base=program(false,2),local={...base,source:base.source.replace('worldSpace:true','worldSpace:false')};
  const invalid={...local,name:'Handwritten nonfinite parent fixture',source:local.source.replace('return system;',`const root=new THREE.Group();root.position.x=NaN;root.add(system.emitter);return root;`)};
  for(const time of [0,.4]){
    const result=await verify(invalid,observe(time),info.outputPath(`nonfinite-${time}`),new AbortController().signal);
    expect(result.passed).toBe(false);expect(result.invalid).toBeGreaterThan(0);
    expect(result.firstInvalid).toMatchObject({time:0,system:0,field:'emitter.matrixWorld',value:expect.arrayContaining(['NaN'])});
    expect(result.failedChecks).toEqual(expect.arrayContaining([expect.objectContaining({id:'finite',passed:false})]));
    const frame=diagnosticFrames(result.frames)[0];
    expect(frame.camera.referenceFound).toBe(false);
    expect([...frame.camera.position,...frame.camera.target].every(Number.isFinite)).toBe(true);
    if(time===0)expect(result.steps).toBe(0);
    else expect(frame.systems[0].count).toBeGreaterThan(0);
  }
  const empty={...base,name:'Handwritten valid empty fixture',source:base.source.replace('emissionOverTime:c(4)','emissionOverTime:c(0)')};
  const result=await verify(empty,observe(0,.4),info.outputPath('valid-empty'),new AbortController().signal);
  expect(result).toMatchObject({passed:true,invalid:0,peakParticles:0});
  expect(result).not.toHaveProperty('firstInvalid');expect(diagnosticFrames(result.images)).toHaveLength(2);
});

test('scene summaries expose an actual moved-and-returned collider with identical initial and final placement',async({},info)=>{
  const candidate=program(false,2),request={...observe(.15,.3),scenario:{reason:'handwritten causal movement fixture',moves:[
    {objectId:'wall',position:[2,2,0] as [number,number,number],time:.1},
    {objectId:'wall',position:[0,2,0] as [number,number,number],time:.2},
  ]}};
  const result=await verify(candidate,request,info.outputPath('returning-collider'),new AbortController().signal);
  expect(result.passed).toBe(true);expect(result.sourceHash).toBe(sourceHash(candidate.source));
  const summary=summarizeEvidence(result) as any,wall=summary.sceneMotion.objects.find((object:any)=>object.id==='wall');
  expect(wall.rootPosition).toMatchObject({initial:[0,2,0],final:[0,2,0],netDisplacement:0,sampledPathLength:4,maxDisplacement:2});
  expect(wall.rootPosition.samples).toEqual([{time:0,position:[0,2,0]},{time:.15,position:[2,2,0]},{time:.3,position:[0,2,0]}]);
  expect(summary.sceneMotion.unchangedObjects).toContain('ground');
});

test('nonfinite native world coordinates fail scene assessment while finite particles alone remain valid',async({},info)=>{
  const base=program(false,2),candidate={...base,source:base.source.replace('return system;',`
world.physics.forEachRigidBody(body=>{if(body.isDynamic())body.setTranslation({x:NaN,y:1,z:0},true);});
return system;`)};
  const result=await verify(candidate,observe(.4),info.outputPath('nonfinite-scene'),new AbortController().signal);
  expect(result.passed).toBe(false);expect(result.invalid).toBe(0);
  expect(result.failedChecks).toEqual(expect.arrayContaining([expect.objectContaining({id:'sceneFinite',passed:false,firstInvalid:expect.objectContaining({source:'frame',frame:0,value:expect.arrayContaining(['NaN'])})})]));
  expect((result.frames as any[])[0].systems.some((system:any)=>system.count>0)).toBe(true);
});

test('inherited particle transforms determine actual camera evidence and reject a nonfinite native parent matrix',async({},info)=>{
  const base=program(false,2),source=base.source.replace('worldSpace:true','worldSpace:false').replace('return system;',`system.emitter.position.set(100,0,0);
system.addBehavior({type:'Handwritten inherited transform',initialize(p){p.parentMatrix=new Q.Matrix4().makeTranslation(5,3,0);},update(){},frameUpdate(){}});return system;`);
  const valid=await verify({...base,source},observe(.4),info.outputPath('inherited-valid'),new AbortController().signal);
  expect(valid.passed).toBe(true);
  const frame=diagnosticFrames(valid.frames)[0];
  expect(frame.systems[0].aggregate.centroid).toEqual([5,3,0]);expect(frame.camera.target).toEqual([5,3,0]);
  const invalid=await verify({...base,source:source.replace('makeTranslation(5,3,0)','makeTranslation(NaN,3,0)')},observe(.4),info.outputPath('inherited-invalid'),new AbortController().signal);
  expect(invalid.passed).toBe(false);expect(invalid.firstInvalid).toMatchObject({field:'particle.parentMatrix',particle:0,value:expect.arrayContaining(['NaN'])});
});

test('effective material evidence follows camera uniforms updated by the actual render',async({},info)=>{
  const base=program(false,2),candidate={...base,source:base.source.replace('shape:new Q.SphereEmitter','softParticles:true,softNearFade:0,softFarFade:1,shape:new Q.SphereEmitter')},request=observe(.4,.4);
  request.samples[1]!.camera={...camera,projection:'orthographic',span:4};
  const result=await verify(candidate,request,info.outputPath('render-uniforms'),new AbortController().signal);
  expect(result.passed).toBe(true);
  const resources=result.renderResources as any,frames=diagnosticFrames(result.frames);
  const materials=frames.map(frame=>resources.materials.find((material:any)=>material.id===frame.systems[0].rendering.effectiveMaterials[0]));
  expect(materials[0].uniforms.projParams.slice(0,2)).toEqual([.1,150]);
  expect(materials[1].uniforms.projParams.slice(0,2)).toEqual([.001,150]);
  expect(materials[0].identity).toBe(materials[1].identity);expect(materials[0].id).not.toBe(materials[1].id);
});

test('keeps requested diagnostics and adds one authoritative player image at each distinct time',async({},info)=>{
  const directory=info.outputPath('requested-images'),request=observe(1.1,.2,.2,2.5);
  request.samples[2]!.camera={position:[-4,3,5],target:[0,0,0],relativeTo:'caster'};
  const result=await verify(interactionExample,request,directory,new AbortController().signal);
  expect(result.passed).toBe(true);
  const frames=diagnosticFrames(result.images) as ReviewFrame[];expect(frames).toHaveLength(4);
  expect(frames.map(f=>f.requestedTime)).toEqual([.2,.2,1.1,2.5]);
  expect(frames[0]!.camera).toEqual(camera);expect(frames[1]!.camera.relativeTo).toBe('caster');
  const player=(result.images as ReviewFrame[]).filter(frame=>frame.role==='player');
  expect(player.map(frame=>frame.requestedTime)).toEqual([.2,1.1,2.5]);
  const attachments=await reviewImages(directory,result.images,'handwritten-batch');
  expect(attachments).toHaveLength(7);expect(attachments.every(i=>i.dataUrl.startsWith('data:image/png;base64,iVBOR'))).toBe(true);
  expect(attachments.filter(image=>image.label.includes(' · player · '))).toHaveLength(3);
  const observations=diagnosticFrames(result.frames) as {camera:{requested:Camera;referenceFound:boolean;position:number[];target:number[]}}[];
  expect(observations.every(f=>f.camera.referenceFound)).toBe(true);
  expect(observations[1]!.camera.requested).toEqual(request.samples[2]!.camera);
});

test('same-time isolation reveals system contributions and host occlusion then restores original pixels and simulation',async({},info)=>{
  // Handwritten two-system fixture shares one native batch; one particle is
  // deliberately inside a real collider to distinguish occlusion from color.
  const candidate:Program={version:4,name:'Handwritten render isolation',source:`
const c=n=>new Q.ConstantValue(n),root=new THREE.Group();
const geometry=own(new THREE.SphereGeometry(.25,12,8));
const material=own(new THREE.MeshBasicMaterial());
for(const [i,position] of [[-2,2,4],[3,.6,3.5]].entries()){
  const system=new Q.ParticleSystem({material,instancingGeometry:geometry,renderMode:Q.RenderMode.Mesh,
    duration:2,looping:false,autoDestroy:true,worldSpace:false,shape:new Q.SphereEmitter({radius:0}),
    startLife:c(2),startSpeed:c(0),startSize:c(1),startColor:new Q.ConstantColor(new Q.Vector4(i?1:0,i?0:1,1,1)),
    emissionOverTime:c(0),emissionBursts:[{time:0,count:c(1),cycle:1,interval:0,probability:1}]});
  system.emitter.position.fromArray(position);root.add(system.emitter);
}
return root;`};
  const camera:Camera={position:[7,5,9],target:[1,1,3.5],relativeTo:'world'},sample={time:.1,camera,reason:'handwritten same-time isolation'};
  const directory=info.outputPath('render-isolation');
  const result=await verify(candidate,{samples:[
    {...sample,diagnostic:{systems:[0]}},sample,
    {...sample,diagnostic:{systems:[1]}},
    {...sample,diagnostic:{systems:[1],hideObjects:['crate']}},
    {...sample,diagnostic:{systems:[],hideObjects:['crate']}},sample,{...sample,diagnostic:{systems:[]}},
  ]},directory,new AbortController().signal);
  expect(result.passed).toBe(true);expect(result.cleanup).toMatchObject({visuals:0,batches:0});
  const frames=result.frames as any[],images=result.images as ReviewFrame[];
  expect(frames.map(frame=>frame.role)).toEqual(['diagnostic','player','diagnostic','diagnostic','diagnostic','diagnostic','diagnostic','diagnostic']);
  expect(frames[0].diagnostic).toEqual({systems:[0]});expect(frames[1].diagnostic).toBeUndefined();
  expect(frames[2].systems[0].rendering.batch).toBe(frames[2].systems[1].rendering.batch);
  const png=async(index:number)=>readFile(join(directory,images[index]!.file));
  expect(await png(6)).toEqual(await png(2));
  expect(await png(0)).not.toEqual(await png(3));
  expect(await png(3)).not.toEqual(await png(4));
  expect(await png(4)).not.toEqual(await png(5));
  expect(await png(3)).toEqual(await png(7));
  const facts=(frame:any)=>({time:frame.time,objects:frame.objects,events:frame.events,stats:frame.stats,systems:frame.systems.map((system:any)=>({index:system.index,count:system.count,particles:system.particles}))});
  for(const frame of frames)expect(facts(frame)).toEqual(facts(frames[2]));
  expect(frames[0].systems.map((system:any)=>system.rendering.emitterVisible)).toEqual([true,false]);
  expect(frames[6].systems.map((system:any)=>system.rendering.emitterVisible)).toEqual([true,true]);
  const labels=await reviewImages(directory,images,'handwritten-isolation');
  expect(labels[0]!.label).toContain('非玩家验收');expect(labels[1]!.label).not.toContain('渲染隔离');
  const only=await verify(candidate,{samples:[{...sample,diagnostic:{systems:[1],hideObjects:['crate']}}]},info.outputPath('diagnostic-only'),new AbortController().signal,undefined,{userRequirements:compileUserRequirements('整个效果在 3 秒内结束')});
  expect(only.passed).toBe(true);expect(only.images).toHaveLength(1);expect((only.images as ReviewFrame[])[0]).toMatchObject({role:'diagnostic',diagnostic:{systems:[1],hideObjects:['crate']}});
  expect(only.elapsed).toBeCloseTo(.1,8);
});

test('review scene controls move real colliders before and during playback with unchanged spell code',async({},info)=>{
  const signal=new AbortController().signal,samples=observe(.5,1.5,4).samples;
  const baseline=await verify(interactionExample,{samples},info.outputPath('scene-baseline'),signal);
  const placed=await verify(interactionExample,{samples,scenario:{reason:'wall moved before cast',placements:[{objectId:'wall',position:[0,2,8]}]}},info.outputPath('scene-placement'),signal);
  const moved=await verify(interactionExample,{samples,scenario:{reason:'wall moved during flight',moves:[{time:.5,objectId:'wall',position:[0,2,8]}]}},info.outputPath('scene-motion'),signal);
  for(const result of [baseline,placed,moved]){expect(result.passed).toBe(true);expect(result.feedback).toEqual({hitFlash:false});expect(result.sourceHash).toBe(baseline.sourceHash);}
  expect((baseline.final as any).events.map((e:any)=>e.objectId)).toEqual(['wall']);
  expect((placed.final as any).events.map((e:any)=>e.objectId)).toEqual(['target']);
  expect((moved.final as any).events.map((e:any)=>e.objectId)).toEqual(['target']);
  expect(placed.actions).toEqual([{kind:'placement',objectId:'wall',position:[0,2,8],requestedTime:0,actualTime:0}]);
  expect(moved.actions).toEqual([{kind:'move',objectId:'wall',position:[0,2,8],requestedTime:.5,actualTime:.5}]);
  expect(moved.pendingMoves).toEqual([]);
  expect((baseline.initial as any[]).find(o=>o.id==='wall').position.z).toBe(0);
  expect((placed.initial as any[]).find(o=>o.id==='wall').position.z).toBe(8);
});

test('isolated verification uses the requested spatial context and resolves an effect-relative camera',async({},info)=>{
  const point={x:8,y:7,z:6},cast={casterId:'caster',point};
  const result=await verify({...spatialProgram,config:{...spatialProgram.config,reference:'point'}},observe(.1,.4),info.outputPath('spatial-point'),new AbortController().signal,cast);
  expect(result.passed).toBe(true);expect(result.cast).toEqual(cast);
  const frames=diagnosticFrames(result.frames) as {camera:{position:number[];target:number[]};systems:{count:number;aggregate:{centroid:number[]}|null}[]}[];
  const sampled=frames.flatMap(frame=>frame.systems).filter(system=>system.count>0);expect(sampled.length).toBeGreaterThan(0);
  for(const system of sampled)expect(system.aggregate!.centroid).toEqual([8,7,6]);
  const first=frames[0]!;[8,7,6].forEach((value,i)=>expect(first.camera.target[i]).toBeCloseTo(value,6));
  camera.position.forEach((offset,i)=>expect(first.camera.position[i]).toBeCloseTo([8,7,6][i]!+offset,6));
});

test('finite long effects return control at the requested time; later observation can establish natural completion',async({},info)=>{
  const early=await verify(program(false,35),observe(20),info.outputPath('early'),new AbortController().signal);
  expect(early.passed).toBe(true);expect(early.status).toBe('running');expect(early.elapsed).toBeCloseTo(20,8);expect(diagnosticFrames(early.images)).toHaveLength(1);
  const later=await verify(program(false,35),observe(36),info.outputPath('later'),new AbortController().signal);
  expect(later.passed).toBe(true);expect(later.status).toBe('finished');expect(later.elapsed).toBeGreaterThan(35);
});

test('endlessly replenished particles sample requested times and release resources without waiting for completion',async({},info)=>{
  const looping={...program(true,1),source:program(true,1).source.replace('autoDestroy:true','autoDestroy:false')};
  const result=await verify(looping,observe(.1,8),info.outputPath('looping'),new AbortController().signal);
  expect(result.passed).toBe(true);expect(result.status).toBe('running');expect(result.elapsed).toBeCloseTo(8,8);expect(diagnosticFrames(result.images)).toHaveLength(2);
  expect(result.cleanup).toMatchObject({visuals:0,batches:0});
  const ended=await verify(program(false,.2),observe(1,2),info.outputPath('ended'),new AbortController().signal);
  expect(ended.passed).toBe(true);expect(ended.status).toBe('finished');
  expect(diagnosticFrames(ended.images)[1]!.time).toBeLessThan(2);expect(diagnosticFrames(ended.images)[1]!.requestedTime).toBe(2);
});

test('review line patch reruns actual code and sends fresh screenshots without rebuilding',async({},info)=>{
  // Handwritten responses validate orchestration, not model quality.
  let reviews=0,builds=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;let value:unknown;
    if(system.startsWith(DESIGN_PROMPT))value={name:'height fixture',description:'particles at height 3',lifecycle:'continuous',acceptance:[{id:'height',target:'centroid y=3',failure:'centroid differs',verification:'sample at .25s'}],implementation:{reason:'no stable surface required',models:[],decisions:[{id:'emitter',owner:'code',choice:'Use the handwritten continuous native emitter at y=3.',basis:'Runtime fixture.',adjustable:'Keep the stated height.'}]}};
    else if(system.startsWith(BUILD_PROMPT)){builds++;value=data.code.source
      ? {verdict:'finish',summary:'handwritten complete',baseHash:data.code.hash,observation:observe(.25)}
      : {verdict:'draft',summary:'handwritten draft',source:program(true,1).source,pending:[]};}
    else{
      reviews++;expect(images).toHaveLength(reviews===1?2:4);expect(images![0]!.dataUrl).toMatch(/^data:image\/png;base64,iVBOR/);
      expect(data).not.toHaveProperty('visualAssessment');
      if(reviews===2){
        expect(images!.some(image=>image.label.startsWith('product-round-2-observation-1/frame-1.png'))).toBe(true);
        expect(images!.some(image=>image.label.startsWith('product-round-1-observation-1/frame-1.png'))).toBe(true);
        expect(data.comparison.frames.find((frame:{role:string})=>frame.role==='player').before.image).toBe('product-round-1-observation-1/frame-1.png');
        expect(data.comparison.frames.find((frame:{role:string})=>frame.role==='diagnostic').before.image).toBe('product-round-1-observation-1/frame-2.png');
      }
      const evidence=data.batches[0].evidence;expect(evidence.status).toBe('running');
      // Test the full saved evidence independently; default model input omits particle aggregates.
      const report=JSON.parse(await readFile(info.outputPath(`product-review/${data.batches[0].id}/report.json`),'utf8'));
      expect(report.frames[0].systems[0].aggregate.centroid[1]).toBeCloseTo(reviews===1?2:3,6);
      const line=data.code.source.split('\n').find((text:string)=>text.includes('position.y=2'));
      value=reviews===1?{verdict:'revise',summary:'handwritten centroid assertion',baseHash:data.code.hash,

        patches:[{oldText:line,newText:line.replace('position.y=2','position.y=3')}],changes:[{criterion:'height',cause:'wrong initial position',expected:'centroid y=3',preserve:['lifecycle']}]}
        : {verdict:'pass',baseHash:data.code.hash,outcomes:data.revisionLedger.pending.map((claim:any)=>({version:claim.version,change:claim.change,status:'improved',evidence:[data.batches[0].id],reason:'Handwritten real centroid measurement and lifecycle assertion.'}))};
    }
    return {candidate:JSON.stringify(value),rawContent:JSON.stringify(value),thinking:'',model:'handwritten'};
  }};
  const result=await runAgent(new AgentSession(info.outputPath('product-review'),withKnownFixtureContracts(model),new AbortController().signal),'height 3','handwritten');
  expect(result.agent.status).toBe('verified');expect(result.agent.rounds).toBe(2);expect(builds).toBe(2);expect(reviews).toBe(2);
  expect(result.agent.review).toMatchObject({verdict:'pass',baseHash:sourceHash(JSON.parse(result.candidate).source)});
  const input=JSON.parse(await readFile(info.outputPath('product-review/product-round-2-observation-1/input.json'),'utf8'));
  expect(input).not.toHaveProperty('program');expect(input.revision).toMatchObject({prefix:'product',version:2});
});

test('model preview renders orthographic front side top and oblique using actual particle RGBA',async({page},info)=>{
  const directory=info.outputPath('model-views');
  // A contradictory blue BasicMaterial must not override red particle RGB.
  const artifact={source:modelAsset.source.replace('color:0xffffff','color:0x0000ff')};
  const result=await verify(modelPreview(modelTask,artifact),modelObservation(modelTask),directory,new AbortController().signal,undefined,{modelPreview:true});
  expect(result.passed).toBe(true);expect(result.images).toHaveLength(4);
  const frames=result.frames as any[];
  const resources=result.renderResources as any,refs=frames[0].systems[0].rendering;
  expect(resources.materials.find((item:any)=>item.id===refs.requestedMaterial).properties).toMatchObject({type:'MeshBasicMaterial',color:{linearRGB:[0,0,1]}});
  const actualMaterial=resources.materials.find((item:any)=>item.id===refs.effectiveMaterials[0]);
  expect(actualMaterial.properties.type).toBe('ShaderMaterial');expect(actualMaterial.properties).not.toHaveProperty('color');
  expect(resources.environments).toHaveLength(1);
  expect(resources.environments[0]).toMatchObject({renderer:{exposure:1},fog:null,environment:{present:false},postprocessing:{bloom:{enabled:true,strength:.35},output:{enabled:true}}});
  expect(resources.environments[0].lights.map((light:any)=>light.type).sort()).toEqual(['DirectionalLight','HemisphereLight']);
  for(const frame of frames){
    expect(frame.camera.requested.projection).toBe('orthographic');
    expect(frame.systems[0].particles[0].color).toEqual([1,.05,.02,.8]);
    const bounds=frame.systems[0].visualBounds;
    expect(bounds.max[2]-bounds.min[2]).toBeCloseTo(2,5);
    expect(frame.rendering.environment).toBe(resources.environments[0].id);
  }
  await page.goto('about:blank');
  for(const frame of result.images as ReviewFrame[]){
    const png=(await readFile(join(directory,frame.file))).toString('base64');
    const redPixels=await page.evaluate(async encoded=>{
      const image=new Image();image.src='data:image/png;base64,'+encoded;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      const context=canvas.getContext('2d')!;context.drawImage(image,0,0);
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;let red=0;
      for(let i=0;i<pixels.length;i+=4)if(pixels[i]!>80&&pixels[i]!>pixels[i+1]!*2&&pixels[i]!>pixels[i+2]!*2)red++;
      return red;
    },png);
    expect(redPixels).toBeGreaterThan(100);
  }
});
test('manual cancellation terminates a probe even when generated JavaScript never yields',async({},info)=>{
  const directory=info.outputPath('cancelled'),controller=new AbortController();
  const result=verify({version:4,name:'Handwritten infinite loop fixture',source:'while(true){}'}, observe(1),directory,controller.signal).then(()=>({error:''}),error=>({error:String(error)}));
  try{
    await expect.poll(async()=>{try{return JSON.parse(await readFile(join(directory,'execution.json'),'utf8')).phase;}catch{return undefined;}}).toBe('program');
    controller.abort(new Error('manual probe cancellation'));
    expect((await result).error).toContain('manual probe cancellation');
    const processResult=JSON.parse(await readFile(join(directory,'process.json'),'utf8'));
    expect(processResult.code).not.toBe(0);expect(processResult).not.toHaveProperty('timedOut');
  }finally{controller.abort();await result;}
});
