import {afterEach,expect,test} from 'vitest';
import {Scene} from 'three';
import * as Q from 'three.quarks';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {visualResources,quarksComposition} from '../src/runtime/visualExample.ts';
import {QUARKS_SOURCE_EXAMPLE} from '../src/runtime/visualExample.ts';
import {modelAsset,modelTask} from './fixtures/modelAsset.ts';
import {modelPreview} from '../server/agent/compose.ts';
import {checkNodeScope} from '../server/agent/sourceCheck.ts';
const systems:VisualEffects[]=[];
test('model ABI composes into a mesh entity with particle RGBA and releases resources',()=>{
  const program=modelPreview(modelTask,modelAsset);
  checkNodeScope(program.source);
  const visual=new VisualEffects(new Scene());systems.push(visual);visual.create('example',program);
  const system=[...visual.renderer.systemToBatchIndex.keys()][0]! as Q.ParticleSystem;
  for(let i=0;i<6;i++)visual.step(1/60);
  expect(system.renderMode).toBe(Q.RenderMode.Mesh);expect(system.instancingGeometry.type).toBe('BoxGeometry');
  expect(system.particleNum).toBe(1);expect(system.particles[0]!.color.toArray()).toEqual([1,.05,.02,.8]);
  expect(system.particles[0]!.rotation).toHaveProperty('w');
  for(let i=0;i<180;i++)visual.step(1/60);
  expect(visual.finished('example')).toBe(true);expect(visual.renderer.batches).toHaveLength(0);
  expect(visual.cleanupErrors).toEqual([]);
});

test.each([
  ['factory',modelAsset.source.replace('return {create};','return {};'),'return {create}'],
  ['part name',modelAsset.source.replace("name:'blade'","name:'unknown'"),'部件名'],
  ['dimensions',modelAsset.source.replace('BoxGeometry(.4,.2,2)','BoxGeometry(.4,.2,3)'),'尺寸'],
  ['RGBA',modelAsset.source.replace('color:[1,.05,.02,.8]','color:[1,1,1]'),'RGBA'],
  ['geometry',modelAsset.source.replace('own(new THREE.BoxGeometry(.4,.2,2))','new THREE.Group()'),'BufferGeometry'],
])('model ABI rejects mismatched %s before returning a misleading preview',(_name,source,error)=>{
  const visual=new VisualEffects(new Scene());systems.push(visual);
  expect(()=>visual.create('invalid',modelPreview(modelTask,{source}))).toThrow(error);
  expect(visual.snapshots()).toEqual([]);expect(visual.renderer.batches).toHaveLength(0);expect(visual.cleanupErrors).toEqual([]);
});
afterEach(()=>systems.splice(0).forEach(v=>v.dispose()));
const prefix=visualResources+`
const c=(n)=>new Q.ConstantValue(n),v=(x=1,y=1,z=1)=>new Q.Vector3(x,y,z);
const curve=()=>new Q.PiecewiseBezier([[new Q.Bezier(1,.8,.5,.2),0]]);
const gradient=()=>new Q.Gradient([[v(1,0,0),0],[v(0,0,1),1]],[[1,0],[.1,1]]);
`;
function effect(body:string){
  const scene=new Scene(),visual=new VisualEffects(scene);systems.push(visual);
  visual.create('test',{name:'native',source:prefix+body});
  const step=(n=30)=>{for(let i=0;i<n;i++){visual.step(1/60);}};
  return {visual,step,scene,get particles(){return [...visual.renderer.systemToBatchIndex.keys()].flatMap(s=>s.particles.slice(0,s.particleNum));}};
}
function source(options:string,after=''){
  return `const s=new Q.ParticleSystem({material,instancingGeometry:geometry,shape:new Q.PointEmitter(),worldSpace:true,
  emissionOverTime:c(60),startLife:c(2),startSpeed:c(1),startSize:c(.2),${options}});${after}return s;`;
}

test('model-facing native example emits upward, shrinks/fades, then drains',()=>{
  const scene=new Scene(),visual=new VisualEffects(scene);systems.push(visual);
  visual.create('prompt',{name:'handwritten native fixture',source:QUARKS_SOURCE_EXAMPLE});
  const system=[...visual.renderer.systemToBatchIndex.keys()][0]!;
  for(let i=0;i<12;i++)visual.step(1/60);
  expect(system.particleNum).toBeGreaterThan(0);
  const particle=system.particles[0]!,alpha=particle.color.w,size=particle.size.x;
  expect(particle.position.y).toBeGreaterThan(3);expect(particle.velocity.y).toBeGreaterThan(0);
  for(let i=0;i<24;i++)visual.step(1/60);
  expect(particle.color.w).toBeLessThan(alpha);expect(particle.size.x).toBeLessThan(size);
  for(let i=0;i<330;i++)visual.step(1/60);
  expect(system.particleNum).toBe(0);visual.remove('prompt');expect(visual.renderer.batches).toHaveLength(0);
});
const behaviors:Record<string,string>={
  ApplyForce:'new Q.ApplyForce(v(0,1,0),c(1))',GravityForce:'new Q.GravityForce(v(0,2,0),1)',
  ForceOverLife:'new Q.ForceOverLife(curve(),c(0),c(0))',Noise:'new Q.Noise(c(1),c(.1),c(.2),c(.1))',
  TurbulenceField:'new Q.TurbulenceField(v(),2,v(.1,.1,.1),v())',
  ColorOverLife:'new Q.ColorOverLife(gradient())',ColorBySpeed:'new Q.ColorBySpeed(gradient(),new Q.IntervalValue(0,2))',
  SizeOverLife:'new Q.SizeOverLife(curve())',SizeBySpeed:'new Q.SizeBySpeed(curve(),new Q.IntervalValue(0,2))',
  SpeedOverLife:'new Q.SpeedOverLife(curve())',LimitSpeedOverLife:'new Q.LimitSpeedOverLife(curve(),.2)',
  RotationOverLife:'new Q.RotationOverLife(c(1))',RotationBySpeed:'new Q.RotationBySpeed(c(1),new Q.IntervalValue(0,2))',
  Rotation3DOverLife:'new Q.Rotation3DOverLife(new Q.AxisAngleGenerator(v(0,1,0),c(1)))',
  FrameOverLife:'new Q.FrameOverLife(curve())',OrbitOverLife:'new Q.OrbitOverLife(c(1),v(0,1,0))',
  WidthOverLength:'new Q.WidthOverLength(curve())',ChangeEmitDirection:'new Q.ChangeEmitDirection(c(.5))',
  ApplyCollision:'new Q.ApplyCollision({resolve:(p,n)=>{n.set(0,0,1);return p.z>0;}},.5)',
  ApplySequences:`(()=>{const b=new Q.ApplySequences(.001),seq=new Q.TextureSequencer(1,1,v(0,0,0));seq.locations=[new Q.Vector2(1,1),new Q.Vector2(-1,0)];b.appendSequencer(new Q.IntervalValue(0,1),seq);return b;})()`,
};
test('capability inventory covers all shipped behaviors including non-registered ones',()=>{
  expect([...Object.keys(behaviors),'EmitSubParticleSystem'].sort()).toEqual([...Object.keys(Q.BehaviorTypes),'ApplyCollision','ApplySequences'].sort());
});
test.each(Object.entries(behaviors))('%s executes native update and composes with size/color curves',(name,expression)=>{
  const mode=name==='WidthOverLength'?3:name==='Rotation3DOverLife'?2:0;
  const e=effect(source(`renderMode:${mode},rendererEmitterSettings:{startLength:c(8),followLocalOrigin:false},
    startRotation:${mode===2?'new Q.RandomQuatGenerator()':'c(0)'},
    behaviors:[${expression},new Q.SizeOverLife(curve())]`));
  e.step();expect(e.particles.length).toBeGreaterThan(10);
  for(const p of e.particles)for(const n of [p.position.x,p.position.y,p.position.z,p.color.x,p.size.x,p.velocity.z])expect(Number.isFinite(n)).toBe(true);
  if(name==='ApplyCollision')expect(e.particles.some(p=>p.velocity.z<0)).toBe(true);
  if(name==='ApplySequences')expect(e.particles.some(p=>Math.abs(p.position.x)>0)).toBe(true);
  if(name==='WidthOverLength')expect((e.particles[0] as Q.TrailParticle).previous.length).toBeGreaterThan(1);
});
test.each(['Point','Circle','Cone','Donut','Sphere','Hemisphere','Grid','Rectangle','MeshSurface'])('%s shape with distance/burst emission',name=>{
  const shape=name==='MeshSurface'?"new Q.MeshSurfaceEmitter(own(new THREE.BoxGeometry(1,1,1)))":`new Q.${name}Emitter({radius:.3,mode:Q.EmitterMode.Loop,speed:c(1),row:3,column:3})`;
  const e=effect(source(`shape:${shape},emissionOverDistance:c(3),emissionBursts:[{time:0,count:c(4),cycle:2,interval:.1,probability:1}]`));
  e.step(2);([...e.visual.renderer.systemToBatchIndex.keys()][0]!.emitter as Q.ParticleEmitter).position.set(1,0,0);e.step(10);expect(e.particles.length).toBeGreaterThan(8);
  expect(e.particles.every(p=>Number.isFinite(p.position.x))).toBe(true);
});
test.each([0,1,2,3,4,5])('renderMode %s creates native batch buffers',mode=>{
  const e=effect(source(`renderMode:${mode},rendererEmitterSettings:{startLength:c(8),followLocalOrigin:false,speedFactor:2,lengthFactor:1},uTileCount:2,vTileCount:2,blendTiles:true,startTileIndex:c(1)`));
  e.step();expect(e.visual.renderer.batches[0]!.geometry.getAttribute('position')).toBeDefined();expect(e.particles.length).toBeGreaterThan(0);
});
const generators:Record<string,string>={
  ConstantValue:'startLife:c(1)',IntervalValue:'startLife:new Q.IntervalValue(1,2)',PiecewiseBezier:'startSize:curve()',
  ConstantColor:'startColor:new Q.ConstantColor(new Q.Vector4(1,0,0,1))',
  ColorRange:'startColor:new Q.ColorRange(new Q.Vector4(1,0,0,1),new Q.Vector4(0,1,0,1))',
  RandomColor:'startColor:new Q.RandomColor(new Q.Vector4(1,0,0,1),new Q.Vector4(0,1,0,1))',
  Gradient:'startColor:gradient()',RandomColorBetweenGradient:'startColor:new Q.RandomColorBetweenGradient(gradient(),gradient())',
  AxisAngleGenerator:'renderMode:2,startRotation:new Q.AxisAngleGenerator(v(0,1,0),c(1))',
  EulerGenerator:'renderMode:2,startRotation:new Q.EulerGenerator(c(.1),c(.2),c(.3))',
  RandomQuatGenerator:'renderMode:2,startRotation:new Q.RandomQuatGenerator()',
  Vector3Function:'startSize:new Q.Vector3Function(c(.1),c(.2),c(.3))',
};
test.each(Object.entries(generators))('%s native generator used in a live system',(_name,options)=>{
  const e=effect(source(options));e.step();expect(e.particles.length).toBeGreaterThan(0);
  for(const p of e.particles)for(const n of [p.size.x,p.size.y,p.color.x,p.color.w,p.life])expect(Number.isFinite(n)).toBe(true);
});
test.each([0,1,2])('subsystem emit mode %s produces children',mode=>{
  const e=effect(`const child=new Q.ParticleSystem({material,instancingGeometry:geometry,duration:.15,onlyUsedByOther:true,emissionOverTime:c(120),startLife:c(2)});
    const s=new Q.ParticleSystem({material,instancingGeometry:geometry,startLife:c(.1),emissionOverTime:c(20)});
    s.addBehavior(new Q.EmitSubParticleSystem(s,true,child.emitter,${mode},1));const g=new THREE.Group();g.add(s.emitter,child.emitter);return g;`);
  e.step(45);const child=[...e.visual.renderer.systemToBatchIndex.keys()][1]!;expect(child.particleNum).toBeGreaterThan(0);
});
test('native graph clone and QuarksLoader round trip',()=>{
  const e=effect('{'+quarksComposition.source.replace(visualResources,'').replace('config.rate??35','35')+'}');e.step();
  expect(e.particles.length).toBeGreaterThan(0);
  const native=[...e.visual.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;
  expect(native.clone().behaviors.length).toBe(native.behaviors.length);
  // Texture-free native JSON round trip is synchronous; images use normal Three loading semantics.
  const plain=effect(source('behaviors:[new Q.ColorOverLife(gradient())]'));
  const s=[...plain.visual.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;s.material=new (s.material.constructor as new()=>typeof s.material)();
  const json=s.emitter.toJSON();const loaded=new Q.QuarksLoader().parse(json) as Q.ParticleEmitter;
  expect((loaded.system as Q.ParticleSystem).behaviors[0]!.type).toBe('ColorOverLife');(loaded.system as Q.ParticleSystem).dispose();s.material.dispose();
});
test('native autoDestroy/events and construction failure release references/resources',()=>{
  const e=effect(source('duration:.05,looping:false,autoDestroy:true,startLife:c(.03)',"s.addEventListener('emitEnd',()=>s.emitter.userData.ended=true);"));
  const s=[...e.visual.renderer.systemToBatchIndex.keys()][0]!;e.step(30);expect((s.emitter as Q.ParticleEmitter).userData.ended).toBe(true);
  expect(e.visual.has('test')).toBe(false);expect(e.visual.renderer.batches).toHaveLength(0);
  expect(()=>e.visual.create('bad',{name:'bad',source:"own(new THREE.PlaneGeometry());throw Error('factory failure')"})).toThrow('factory failure');
  expect(e.visual.snapshots()).toHaveLength(0);
});

test('native lifecycle actions freeze, restart, drain and clear without touching global fixed time',()=>{
  const e=effect(source(''));const system=[...e.visual.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;e.step(10);const count=e.particles.length,age=e.particles[0]!.age;
  system.pause();e.step(10);expect(e.particles.length).toBe(count);expect(e.particles[0]!.age).toBe(age);
  system.play();e.step(1);expect(e.particles[0]!.age).toBeGreaterThan(age);
  system.stop();expect(e.particles.length).toBe(0);e.step(3);expect(e.particles.length).toBe(0);
  system.restart();e.step(10);expect(e.particles.length).toBeGreaterThan(0);
  system.endEmit();e.step(150);expect(e.particles.length).toBe(0);
});
test('shared resources survive one owner; empty incompatible batches are reclaimed immediately',()=>{
  const e=effect(source(''));const material=[...e.visual.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;
  let disposed=0;material.material.addEventListener('dispose',()=>disposed++);
  e.visual.create('second',{name:'second',source:prefix+source('renderMode:3,rendererEmitterSettings:{startLength:c(8),followLocalOrigin:false}')});
  expect(e.visual.renderer.batches.length).toBe(2);e.visual.remove('test');expect(e.visual.renderer.batches.length).toBe(1);expect(disposed).toBe(0);
  e.step();expect(e.visual.view('second')!.particleCount).toBeGreaterThan(0);e.visual.remove('second');expect(disposed).toBe(1);
});
test('QuarksPrefab animation uses fixed delta and moves local-space emitters before simulation',()=>{
  const e=effect(`const s=new Q.ParticleSystem({material,instancingGeometry:geometry,emissionOverTime:c(60),startLife:c(2),startSpeed:c(0),worldSpace:false});
  const p=new Q.QuarksPrefab();p.add(s.emitter);p.addThreeAnimation(s.emitter,new THREE.AnimationClip('move',1,[new THREE.VectorKeyframeTrack('.position',[0,1],[0,0,0,2,0,0])]),0,1);p.play();return p;`);
  const s=[...e.visual.renderer.systemToBatchIndex.keys()][0]!;e.step(30);expect(s.emitter.matrixWorld.elements[12]).toBeCloseTo(1,1);
  (e.scene.getObjectsByProperty('type','QuarksPrefab')[0] as Q.QuarksPrefab).pause();e.step(10);expect(s.emitter.matrixWorld.elements[12]).toBeCloseTo(1,1);
});
test('custom native generator, Behavior, shape, and listener callbacks share the native lifecycle',()=>{
  const e=effect(source(`startSpeed:{type:'value',startGen:()=>{},genValue:()=>2,clone(){return this;},toJSON:()=>({type:'custom'})},
    shape:{type:'custom',initialize(p){p.position.set(1,0,0);p.velocity.set(0,1,0);},update(){},clone(){return this;},toJSON(){return {type:this.type};}},
    behaviors:[{type:'custom',initialize(p){p.memory.push(123);},frameUpdate(){},update(p,dt){p.velocity.x+=dt;},reset(){},clone(){return this;},toJSON(){return {type:this.type};}}]`));
  e.step();expect(e.particles[0]!.position.x).toBeGreaterThan(1);expect(e.particles[0]!.memory).toContain(123);
});

test.each([0,1,2,3])('emitter mode %s with spread and speed is finite',mode=>{
  const e=effect(source(`shape:new Q.CircleEmitter({radius:1,mode:${mode},spread:.1,speed:c(2)}),emissionBursts:[{time:0,count:c(8),cycle:1,interval:.1,probability:1}]`));
  e.step();expect(e.particles.length).toBeGreaterThan(0);expect(e.particles.every(p=>Number.isFinite(p.position.x))).toBe(true);
});
test('prewarm, local transforms, layers and native death events preserve native timing',()=>{
  const e=effect(source('duration:.5,prewarm:true,worldSpace:false,startLife:c(.1),renderOrder:4',"s.layers.set(2);s.emitter.rotation.y=.4;s.emitter.scale.set(2,1,1);s.addEventListener('particleDied',()=>s.emitter.userData.deaths=(s.emitter.userData.deaths??0)+1);"));
  e.step(1);const s=[...e.visual.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;
  expect(s.emitter.userData.deaths).toBeGreaterThan(0);expect(s.layers.mask).toBe(4);expect(s.renderOrder).toBe(4);
  expect(s.emitter.matrixWorld.elements[0]).toBeCloseTo(2*Math.cos(.4));
});
test('Quarks JSON object graph resolves child emitter UUIDs and emits after reloading',()=>{
  const e=effect(`const child=new Q.ParticleSystem({material:own(new THREE.MeshBasicMaterial()),instancingGeometry:geometry,onlyUsedByOther:true,duration:.1,emissionOverTime:c(120)});
    const parent=new Q.ParticleSystem({material:child.material,instancingGeometry:geometry,emissionOverTime:c(60)});
    parent.addBehavior(new Q.EmitSubParticleSystem(parent,false,child.emitter,Q.SubParticleEmitMode.Birth,1));
    const group=new THREE.Group();group.add(parent.emitter,child.emitter);
    const loaded=new Q.QuarksLoader().parse(group.toJSON());return loaded;`);
  e.step(30);const list=[...e.visual.renderer.systemToBatchIndex.keys()];expect(list).toHaveLength(2);expect(list[1]!.particleNum).toBeGreaterThan(0);
});

test('throwing extension cleanup cannot strand systems or other resources',()=>{
  const e=effect(source('',"s.addEventListener('destroy',()=>{throw Error('listener failure');});own({dispose(){throw Error('resource failure');}});"));
  e.step(3);e.visual.remove('test');expect(e.visual.snapshots()).toEqual([]);expect(e.visual.renderer.batches).toEqual([]);
  expect(e.visual.cleanupErrors).toEqual(['Error: listener failure','Error: resource failure']);
});
