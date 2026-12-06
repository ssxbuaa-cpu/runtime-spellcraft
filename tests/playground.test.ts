import {afterEach,expect,test} from 'vitest';
import {Scene,Mesh,MeshStandardMaterial,Box3,Vector3} from 'three';
import type {ParticleSystem} from 'three.quarks';
import {Playground} from '../src/world/Playground.ts';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {Runtime} from '../src/runtime/Runtime.ts';
import {interactionExample,rigidExample} from '../tests/fixtures/interactionExample.ts';
import {spatialProgram} from './fixtures/spatialProgram.ts';
import {parseCastContext,parseSceneLayout,SCENE,type SceneObject} from '../src/world/scene.ts';
const cleanups:(()=>void)[]=[];
afterEach(()=>cleanups.splice(0).reverse().forEach(f=>f()));
async function setup(objects?:readonly SceneObject[]){const scene=new Scene(),world=await Playground.create(scene,objects),visuals=new VisualEffects(scene,world),runtime=new Runtime(visuals);cleanups.push(()=>world.dispose(),()=>visuals.dispose());return {world,visuals,runtime};}
const from={x:-6,y:1,z:0},to={x:6,y:1,z:0};
test('spell camera state snapshots updates and is reclaimed on stop, completion and failure',async()=>{
  const {world,runtime}=await setup();
  const source=`world.camera.frame({center:{x:1,y:2,z:3},radius:2});\n${spatialProgram.source}`;
  runtime.start({...spatialProgram,source});expect(world.cameraFrame).toEqual({center:{x:1,y:2,z:3},radius:2});
  const frame=world.cameraFrame!;frame.center.x=99;expect(world.cameraFrame!.center.x).toBe(1);
  const request={center:{x:4,y:2,z:3},radius:3};world.api.camera.frame(request);request.center.x=98;expect(world.cameraFrame!.center.x).toBe(4);
  runtime.stopAll();expect(world.cameraFrame).toBeUndefined();
  const id=runtime.start({...spatialProgram,source});
  for(let n=0;n<120&&runtime.instances.get(id)!.status==='running';n++)runtime.step();
  expect(runtime.instances.get(id)!.status).toBe('finished');expect(world.cameraFrame).toBeUndefined();
  const failed=runtime.start({...spatialProgram,source:`world.camera.frame({center:{x:0,y:2,z:0},radius:1});throw Error('handwritten fixture failure');`});
  expect(runtime.instances.get(failed)!.status).toBe('error');expect(world.cameraFrame).toBeUndefined();
});

test('real Rapier sweep catches a thin wall across a large step with world-space point, center and normal',async()=>{
  const {world}=await setup(),hit=world.sweepSphere(from,to,.3)!;
  expect(hit.objectId).toBe('wall');expect(hit.point.x).toBeCloseTo(-.175,3);expect(hit.center.x).toBeCloseTo(-.475,3);expect(hit.normal.x).toBeCloseTo(-1,4);
  expect(hit.fraction).toBeGreaterThan(0);expect(hit.fraction).toBeLessThan(1);expect(world.api.events()).toEqual([]);
  expect(world.raycast(from,to)!.point.x).toBeCloseTo(-.175,3);
});
test('filters allow phasing through environment; overlap and query results never cause automatic damage',async()=>{
  const {world}=await setup();const hit=world.sweepSphere(from,to,.3,{kinds:['target']})!;
  expect(hit.objectId).toBe('target');expect(world.sweepSphere(from,to,.3,{ids:['target'],exclude:['target']})).toBeNull();
  expect(world.overlapSphere({x:4,y:1,z:0},1,{kinds:['target']})).toEqual(['target']);expect(world.api.get('target')!.health).toBe(100);
  world.impact(hit,{damage:25,tag:'phase'});expect(world.api.get('target')!.health).toBe(75);expect(world.stats().hits).toBe(1);
  const snapshot=world.api.get('target')!;snapshot.position.x=900;expect(world.api.get('target')!.position.x).toBe(4);
});

test('host hit glow is opt-in and suppressed during production without changing collision or damage',async()=>{
  const {world}=await setup(),hit=world.sweepSphere(from,to,.3,{kinds:['target']})!;
  const mesh=world.objectMesh('target')!.getObjectByName('wood') as Mesh<any,MeshStandardMaterial>;
  world.impact(hit,{damage:25});world.sync();expect(mesh.material.emissive.getHex()).toBe(0);
  expect(world.api.get('target')!.health).toBe(75);expect(world.api.events()).toHaveLength(1);
  world.setFeedback(true);expect(mesh.material.emissive.getHex()).not.toBe(0);
  world.setProductionMode(true);expect(mesh.material.emissive.getHex()).toBe(0);
  world.setFeedback(true);world.impact(hit,{damage:25});world.sync();expect(mesh.material.emissive.getHex()).toBe(0);
  expect(world.api.get('target')!.health).toBe(50);expect(world.api.events()).toHaveLength(2);
  expect(world.api).not.toHaveProperty('setFeedback');expect(world.api).not.toHaveProperty('setProductionMode');
  world.setProductionMode(false);expect(mesh.material.emissive.getHex()).not.toBe(0);
  world.setFeedback(false);expect(mesh.material.emissive.getHex()).toBe(0);
});

test('host layout edits move the real collider and survive replay/reset without rewriting the spell',async()=>{
  const {world,runtime}=await setup(),originalSource=interactionExample.source;
  expect(world.api).not.toHaveProperty('moveObject');
  world.moveObject('wall',{x:0,y:2,z:8});expect(world.time).toBe(0);
  expect(world.objectMesh('wall')!.position.z).toBe(8);
  const id=runtime.start(interactionExample);
  expect(world.api.get('wall')!.position.z).toBe(8);
  for(let n=0;n<300&&runtime.instances.get(id)!.status==='running';n++)runtime.step();
  expect(world.api.events().map(e=>e.objectId)).toEqual(['target']);
  expect(runtime.instances.get(id)!.program.source).toBe(originalSource);
  runtime.reset();expect(world.api.get('wall')!.position.z).toBe(8);expect(world.stats().hits).toBe(0);
  runtime.reset(true);expect(world.api.get('wall')!.position.z).toBe(0);
  const second=runtime.start(interactionExample);
  for(let n=0;n<300&&runtime.instances.get(second)!.status==='running';n++)runtime.step();
  expect(world.api.events().map(e=>e.objectId)).toEqual(['wall']);
  expect(()=>world.moveObject('wall',{x:NaN,y:2,z:0})).toThrow();
  expect(()=>world.moveObject('missing',{x:0,y:2,z:0})).toThrow();
});

test('editing during flight changes the next collision query without resetting time or run state',async()=>{
  const {world,runtime}=await setup(),id=runtime.start(interactionExample);
  for(let n=0;n<30;n++)runtime.step();const time=world.time;
  world.moveObject('wall',{x:0,y:2,z:8});
  expect(world.time).toBe(time);expect(runtime.instances.get(id)!.elapsed).toBe(.5);
  for(let n=0;n<300&&runtime.instances.get(id)!.status==='running';n++)runtime.step();
  expect(world.api.events().map(e=>e.objectId)).toEqual(['target']);
  world.moveObject('crate',{x:3,y:4,z:3.5});world.step(1/60);
  expect(world.api.get('crate')!.position.y).toBeLessThan(4);
  runtime.reset();expect(world.api.get('crate')!.position.y).toBe(4);
});
test('cast context contains only ordinary player input and rejects game objectives',()=>{
  for(const invalid of [null,[],{}, {casterId:'caster',origin:{x:0,y:0,z:0}},
    {casterId:'caster',point:{x:0,y:Infinity,z:0}}, {casterId:'caster',destination:{x:0,y:0,z:0}},
    {casterId:'caster',objective:{objectId:'stone',protectedObjectIds:[]}},
    {casterId:'caster',targetId:'target',point:{x:0,y:0,z:0}}])expect(()=>parseCastContext(invalid)).toThrow();
  const context={casterId:'caster',point:{x:2,y:5,z:3}},snapshot=parseCastContext(context);
  context.point.x=99;expect(snapshot.point!.x).toBe(2);
  expect(parseCastContext({casterId:'caster',targetId:'aimed'})).toEqual({casterId:'caster',targetId:'aimed'});
});

test('scene context describes objects without injecting a spell origin or changing config',async()=>{
  const {world,runtime}=await setup(),original=structuredClone(interactionExample);
  const caster=world.api.get(world.api.cast.casterId)!;
  expect(caster.collidable).toBe(false);expect(caster.bounds.max.y).toBeCloseTo(1.98);
  expect(caster.forward.x).toBeCloseTo(1);expect(world.stats().bodies).toBe(5);
  expect(world.raycast({x:-7,y:1,z:0},{x:-5,y:1,z:0})).toBeNull();
  world.moveObject('caster',{x:-9,y:0,z:8});
  const id=runtime.start(original),run=runtime.instances.get(id)!;
  for(let n=0;n<360&&run.status==='running';n++)runtime.step();
  expect(world.api.events().map(e=>e.objectId)).toEqual(['wall']);
  expect(run.program).toEqual(original);expect(interactionExample).toEqual(original);
  expect(run.cast).toEqual({casterId:'caster',targetId:'target'});
  runtime.reset();expect(world.api.get('caster')!.position.z).toBe(8);
  runtime.reset(true);expect(world.api.get('caster')!.position).toEqual(caster.position);
});

test('native code chooses target-relative locking or following independently of the caster',async()=>{
  const {world,visuals,runtime}=await setup();
  const position=()=>{
    runtime.step();runtime.step();
    const system=[...visuals.renderer.systemToBatchIndex.keys()][0]! as ParticleSystem;
    return system.particles[0]!.position.toArray().map(value=>Number(value.toFixed(5)));
  };
  const id=runtime.start(spatialProgram);
  expect(position()).toEqual([4,5,0]);
  world.moveObject('caster',{x:-2,y:0,z:7});expect(position()).toEqual([4,5,0]);
  world.moveObject('target',{x:7,y:2,z:6});expect(position()).toEqual([4,5,0]);
  world.selectCastTarget('crate');
  expect(world.api.cast.targetId).toBe('target');expect(runtime.instances.get(id)!.cast!.targetId).toBe('target');
  world.selectCastTarget('target');
  runtime.start({...spatialProgram,config:{...spatialProgram.config,follow:true}});
  expect(position()).toEqual([7,6,6]);
  world.moveObject('target',{x:2,y:3,z:5});expect(position()).toEqual([2,7,5]);
  world.selectCastTarget(undefined,{x:-3,y:8,z:4});
  runtime.start({...spatialProgram,config:{...spatialProgram.config,reference:'point'}});
  expect(position()).toEqual([-3,8,4]);
  world.moveObject('target',{x:8,y:0,z:8});world.moveObject('caster',{x:5,y:0,z:5});
  expect(position()).toEqual([-3,8,4]);
  world.selectCastTarget();const missing=runtime.start(spatialProgram);
  expect(runtime.instances.get(missing)!.error).toBe('需要指向对象');
  expect(world.api.cast).toEqual({casterId:'caster'});
  expect(()=>world.selectCastTarget('missing')).toThrow();
  expect(()=>world.selectCastTarget(undefined,{x:NaN,y:0,z:0})).toThrow();
  expect(()=>world.selectCastTarget('target',{x:0,y:0,z:0})).toThrow();
});
test.each(['block','phase','ghost'])('same native source supports %s policy and cleans all effects',async mode=>{
  const {world,visuals,runtime}=await setup(),program=structuredClone(interactionExample);program.config!.collision=mode;
  const id=runtime.start(program);for(let n=0;n<360&&runtime.instances.get(id)!.status==='running';n++)runtime.step();
  expect(runtime.instances.get(id)!.error).toBeUndefined();expect(runtime.instances.get(id)!.status).toBe('finished');
  const events=world.api.events();expect(events.map(e=>e.objectId)).toEqual(mode==='block'?['wall']:mode==='phase'?['target']:[]);
  expect(world.api.get('target')!.health).toBe(mode==='phase'?75:100);expect(visuals.snapshots()).toEqual([]);expect(world.stats().bodies).toBe(5);
  if(mode==='ghost')expect(world.stats().queries).toBe(0);
});

test('unchanged spell reacts to near/far, absent and moving obstacles, with independent cast inputs',async()=>{
  const obstacle=(position:SceneObject['position']):SceneObject=>({id:'arbitrary-obstacle',name:'fixture',kind:'environment',position,size:[.4,4,.4],color:0x555555,dynamic:false});
  const scenarios=[
    {name:'near',objects:[obstacle([-2,2,0])]},
    {name:'far',objects:[obstacle([2,2,0])]},
    {name:'empty',objects:[]},
    {name:'moves-away',objects:[obstacle([2,2,0])],move:{x:2,y:2,z:5}},
    {name:'moves-in',objects:[obstacle([0,2,5])],move:{x:0,y:2,z:0}},
    {name:'rotated-cast',objects:[obstacle([3,2,3])],cast:{origin:{x:3,y:2,z:8},direction:{x:0,y:0,z:-1}}}
  ];
  const results=new Map<string,{time?:number;burst:boolean}>();
  for(const scenario of scenarios){
    const {world,visuals,runtime}=await setup(scenario.objects),program=structuredClone(interactionExample);
    program.config={...program.config,count:8,...scenario.cast};
    expect(program.source).toBe(interactionExample.source);
    const id=runtime.start(program);let burst=false;
    for(let n=0;n<360&&runtime.instances.get(id)!.status==='running';n++){
      if(n===30&&scenario.move)world.physics.bodies.forEach(b=>b.setTranslation(scenario.move!,true));
      runtime.step();
      for(const s of visuals.renderer.systemToBatchIndex.keys())if((s as ParticleSystem).behaviors.some(b=>b.type==='FragmentContacts')&&s.particleNum>0)burst=true;
    }
    expect(runtime.instances.get(id)!.status).toBe('finished');
    const events=world.api.events(),miss=['empty','moves-away'].includes(scenario.name);
    expect(events).toHaveLength(miss?0:1);expect(burst).toBe(!miss);
    if(!miss)expect(events[0]!.objectId).toBe('arbitrary-obstacle');
    if(scenario.name==='near')expect(events[0]!.point.x).toBeCloseTo(-2.2,3);
    if(scenario.name==='far')expect(events[0]!.point.x).toBeCloseTo(1.8,3);
    if(scenario.name==='rotated-cast')expect(events[0]!.point.z).toBeCloseTo(3.2,3);
    expect(world.stats().bodies).toBe(scenario.objects.length);expect(visuals.snapshots()).toEqual([]);
    results.set(scenario.name,{time:events[0]?.time,burst});
    runtime.reset();expect(world.objects().filter(o=>o.collidable).map(o=>o.position)).toEqual(scenario.objects.map(o=>({x:o.position[0],y:o.position[1],z:o.position[2]})));
  }
  expect(results.get('near')!.time!).toBeLessThan(results.get('far')!.time!);
  expect(results.get('moves-in')!.time!).toBeGreaterThan(.5);
});
test('physics is opt-in, uses native body state, pauses with the fixed clock and reclaims native resources',async()=>{
  const {world,visuals,runtime}=await setup();runtime.start(rigidExample);expect(world.stats().bodies).toBe(6);
  runtime.step();const system=[...visuals.renderer.systemToBatchIndex.keys()][0]!;const initial=system.particles[0]!.position.y;
  runtime.advance(1);expect(system.particles[0]!.position.y).toBe(initial);
  for(let n=0;n<30;n++)runtime.step();expect(system.particles[0]!.position.y).toBeLessThan(initial-.5);
  for(let n=0;n<340;n++)runtime.step();expect(world.stats().bodies).toBe(5);expect(world.stats().colliders).toBe(6);
});
test('native sensors report contacts without blocking and gravity can be disabled',async()=>{
  const {world}=await setup(),R=world.rapier;
  const body=world.physics.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(-2,2,0).setLinvel(4,0,0).setGravityScale(0).setCcdEnabled(true));
  world.physics.createCollider(R.ColliderDesc.ball(.2).setSensor(true).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS),body);
  let starts=0;for(let n=0;n<60;n++){world.step(1/60);starts+=world.api.contacts().filter(e=>e.started).length;}
  expect(body.translation().x).toBeGreaterThan(1);expect(body.translation().y).toBeCloseTo(2,4);expect(starts).toBeGreaterThan(0);
});
test('a spell can prescribe a trajectory through an obstacle, then switch to gravity using native body types',async()=>{
  const {world}=await setup(),R=world.rapier;
  const body=world.physics.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(-2,2,0));
  world.physics.createCollider(R.ColliderDesc.ball(.2),body);
  body.setNextKinematicTranslation({x:2,y:2,z:0});world.step(1/60);
  expect(body.translation().x).toBeCloseTo(2,5);expect(body.translation().y).toBeCloseTo(2,5);
  body.setBodyType(R.RigidBodyType.Dynamic,true);body.setLinvel({x:0,y:0,z:0},true);
  for(let n=0;n<15;n++)world.step(1/60);expect(body.translation().y).toBeLessThan(1.9);
});
test('decorative particle count changes neither query cost nor the authoritative hit',async()=>{
  const {world,runtime}=await setup();const results=[];
  for(const count of [8,800]){
    const program=structuredClone(interactionExample);program.config={...program.config,count,collision:'phase'};const id=runtime.start(program);
    for(let n=0;n<300&&runtime.instances.get(id)!.status==='running'&&!world.api.events().length;n++)runtime.step();
    results.push({events:world.api.events(),queries:world.stats().queries,health:world.api.get('target')!.health});
  }
  expect(results[1]).toEqual(results[0]);expect(results[0]!.events).toHaveLength(1);
});

test('blocking explosion fragments sweep the wall and floor without reporting additional hits',async()=>{
  const {world,visuals,runtime}=await setup();const id=runtime.start(interactionExample);
  for(let n=0;n<180&&!world.api.events().length;n++)runtime.step();
  const burst=([...visuals.renderer.systemToBatchIndex.keys()] as ParticleSystem[]).find(s=>s.behaviors.some(b=>b.type==='FragmentContacts'))!;
  runtime.step();expect(burst.particleNum).toBeGreaterThan(0);
  for(const p of burst.particles.slice(0,burst.particleNum)){
    expect(p.position.x).toBeLessThanOrEqual(-.274);
    expect(p.position.y).toBeGreaterThanOrEqual(.099);
  }
  // Force both wall-directed and floor-directed fragments, independent of emitter randomness.
  burst.particles.slice(0,burst.particleNum).forEach((p,i)=>{
    p.life=2;p.position.set(-.4,1,0);
    (p as typeof p&{drift:{set(x:number,y:number,z:number):void}}).drift.set(i%2?20:0,i%2?0:-20,0);
  });
  let wallBounce=false,floorBounce=false;
  for(let n=0;n<150&&runtime.instances.get(id)!.status==='running';n++){
    runtime.step();
    for(const p of burst.particles.slice(0,burst.particleNum)){
      expect(p.position.x).toBeLessThanOrEqual(-.274);
      expect(p.position.y).toBeGreaterThanOrEqual(.099);
      const v=(p as typeof p&{drift:{x:number;y:number}}).drift;
      wallBounce ||= v.x<0;floorBounce ||= v.y>0;
    }
  }
  expect(wallBounce).toBe(true);expect(floorBounce).toBe(true);
  expect(world.api.events().map(e=>e.objectId)).toEqual(['wall']);
  expect(runtime.instances.get(id)!.status).toBe('finished');
});
test('impulses affect only dynamic targets; stop retains evidence and reset restores world',async()=>{
  const {world,runtime}=await setup();const hit=world.raycast({x:0,y:.6,z:3.5},{x:5,y:.6,z:3.5})!;
  world.impact(hit,{damage:20,impulse:{x:5,y:4,z:0}});world.step(1/60);
  expect(world.api.get('crate')!.position.x).toBeGreaterThan(3);runtime.stopAll();expect(world.stats().hits).toBe(1);
  world.physics.getCollider(hit.colliderHandle).parent()!.setTranslation({x:8,y:3,z:2},true);
  expect(world.api.get('crate')!.position).toEqual({x:8,y:3,z:2});
  runtime.reset();expect(world.stats().hits).toBe(0);expect(world.api.get('crate')!.health).toBe(100);expect(world.api.get('crate')!.position.x).toBe(3);
});
test('factory failure and callback failure release native bodies and unattached colliders',async()=>{
  const {world,runtime}=await setup();
  const preamble='world.physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic());world.physics.createCollider(RAPIER.ColliderDesc.ball(.2));';
  let id=runtime.start({version:4,name:'failure',source:preamble+'throw Error("factory");'});
  expect(runtime.instances.get(id)!.error).toBe('factory');expect(world.stats().bodies).toBe(5);expect(world.stats().colliders).toBe(6);
  id=runtime.start({...rigidExample,source:rigidExample.source.replace('p.position.copy(body.translation());','throw Error("tick");p.position.copy(body.translation());')});runtime.step();
  expect(runtime.instances.get(id)!.error).toBe('tick');expect(world.stats().bodies).toBe(5);
});
test('invalid geometry arguments cannot feed NaNs to native physics',async()=>{
  const {world}=await setup();expect(()=>world.sweepSphere(from,to,0)).toThrow();expect(()=>world.raycast({...from,x:NaN},to)).toThrow();
});

test('added fixtures participate in collision, damage and impulse and remain layout across replay',async()=>{
  const {world,runtime}=await setup();
  const crate=world.addObject('crate'),wall=world.addObject('wall'),another=world.addObject('crate');
  expect(new Set([crate,wall,another]).size).toBe(3);expect(world.stats().bodies).toBe(8);
  expect(world.api).not.toHaveProperty('addObject');expect(world.api).not.toHaveProperty('removeObject');
  const box=(id:string)=>{const bounds=world.api.get(id)!.bounds;return new Box3(new Vector3().copy(bounds.min),new Vector3().copy(bounds.max));};
  expect(box(crate).intersectsBox(box(wall))).toBe(false);expect(box(crate).intersectsBox(box(another))).toBe(false);
  world.moveObject(crate,{x:7,y:.6,z:7});world.moveObject(wall,{x:9,y:2,z:7});world.selectCastTarget(crate);
  const layout=world.layout();expect(parseSceneLayout(layout)).toEqual(layout);
  layout.objects[0]!.name='detached';expect(world.layout().objects[0]!.name).toBe('地面');
  const run=runtime.start(interactionExample);expect(runtime.instances.get(run)!.cast!.targetId).toBe(crate);
  const hit=world.raycast({x:5,y:.6,z:7},{x:11,y:.6,z:7})!;expect(hit.objectId).toBe(crate);
  world.impact(hit,{damage:20,impulse:{x:4,y:0,z:0}});world.step(1/60);
  expect(world.api.get(crate)!.position.x).toBeGreaterThan(7);expect(world.api.get(crate)!.health).toBe(80);
  expect(world.layout().objects.find(object=>object.id===crate)!.position).toEqual([7,.6,7]);
  expect(world.raycast({x:8,y:1,z:7},{x:11,y:1,z:7})!.objectId).toBe(wall);
  runtime.stopAll();expect(world.stats().bodies).toBe(8);
  runtime.reset();expect(world.api.get(crate)!.position.x).toBe(7);expect(world.api.get(crate)!.health).toBe(100);
  world.removeObject(crate);expect(world.api.get(crate)).toBeNull();expect(world.castSelection().targetId).toBeUndefined();
  expect(world.stats().bodies).toBe(7);expect(()=>world.removeObject('target')).toThrow();
  world.selectCastTarget(wall);runtime.reset(true);
  expect(world.stats().bodies).toBe(5);expect(world.castSelection().targetId).toBeUndefined();
  expect(world.api.get(wall)).toBeNull();expect(world.api.get(another)).toBeNull();
  expect(world.addObject('crate')).not.toBe(crate);
});

test('scene layout snapshots reject malformed objects and duplicate identities',()=>{
  const layout={objects:structuredClone([...SCENE]),caster:[-6,0,0]};
  for(const invalid of [null,{}, {...layout,caster:[0,NaN,0]}, {...layout,objects:[...layout.objects,layout.objects[0]]},
    ...[{id:'caster'},{size:[1,0,1]},{position:[0,Infinity,0]},{shape:'arbitrary'},{dynamic:'yes'},{source:'code'}].map(change=>({...layout,objects:[{...layout.objects[0],...change}]}))]){
    expect(()=>parseSceneLayout(invalid)).toThrow();
  }
});

test('training post accepts dynamic-only native impulses and swings around its fixed base on the simulation clock',async()=>{
  const {world,runtime}=await setup();
  // This ray crossed the former box corner, but must miss the round post.
  expect(world.raycast({x:4.55,y:1,z:.55},{x:4.55,y:2,z:.55},{ids:['target']})).toBeNull();
  const initial=world.api.get('target')!,hit=world.raycast({x:2,y:1.3,z:0},{x:6,y:1.3,z:0},{ids:world.objects().filter(object=>object.dynamic).map(object=>object.id)})!;
  expect(hit.objectId).toBe('target');const body=world.physics.getCollider(hit.colliderHandle).parent()!;expect(body.isDynamic()).toBe(true);
  const top=()=>world.objectMesh('target')!.getObjectByName('wood')!.localToWorld(new Vector3(0,.62,0));
  const base=()=>world.objectMesh('target')!.getObjectByName('base')!.getWorldPosition(new Vector3());
  const upright=top(),basePosition=base();
  body.applyImpulseAtPoint({x:body.mass()*5,y:0,z:0},hit.point,true);
  const velocity={...body.linvel()};world.impact(hit,{damage:25});expect({...body.linvel()}).toEqual(velocity);
  world.setProductionMode(true); // Physical hit response is independent of optional glow.
  world.step(1/60);const first=top();expect(first.x).toBeGreaterThan(upright.x);
  for(let i=0;i<6;i++)world.step(1/60);
  const leaning=top();expect(leaning.x).toBeGreaterThan(4.2);
  expect(base()).toEqual(basePosition);
  const bounds=world.api.get('target')!.bounds;expect(bounds.max.x).toBeGreaterThan(initial.bounds.max.x);
  expect(world.raycast({x:3,y:1.8,z:0},{x:6,y:1.8,z:0},{ids:['target']})!.point.x).toBeGreaterThan(hit.point.x+.1);
  const time=world.time;runtime.advance(1);expect(top()).toEqual(leaning);expect(world.time).toBe(time);
  let opposite=false;for(let i=0;i<300;i++){world.step(1/60);if(top().x<upright.x-.01)opposite=true;}
  expect(opposite).toBe(true);expect(top().distanceTo(upright)).toBeLessThan(.002);
  expect(world.api.get('target')!.position).toEqual(initial.position);expect(world.api.get('target')!.health).toBe(75);
  const reverse=world.raycast(to,from,{ids:['target']})!;world.impact(reverse,{damage:10});world.step(1/60);expect(top().x).toBeLessThan(upright.x);
  world.moveObject('target',{x:8,y:2,z:5});expect(base()).toEqual(basePosition.clone().add(new Vector3(4,1,5)));
  world.moveObject('target',initial.position);
  runtime.reset();expect(top()).toEqual(upright);expect(world.api.get('target')!.health).toBe(100);
});

test('post support and base use their actual shapes; native contact moves only the supported body',async()=>{
  const {world}=await setup(),R=world.rapier;
  expect(world.raycast({x:3,y:.4,z:.3},{x:5,y:.4,z:.3},{ids:['target']})).toBeNull();
  const support=world.raycast({x:3,y:.4,z:0},{x:5,y:.4,z:0},{ids:['target']})!;
  const base=world.raycast({x:3,y:.08,z:0},{x:5,y:.08,z:0},{ids:['target']})!;
  expect(world.physics.getCollider(support.colliderHandle).parent()!.isDynamic()).toBe(true);
  expect(world.physics.getCollider(base.colliderHandle).parent()!.isFixed()).toBe(true);
  const projectile=world.physics.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(2.8,1.4,0).setLinvel(6,0,0).setGravityScale(0).setCcdEnabled(true));
  world.physics.createCollider(R.ColliderDesc.ball(.18).setDensity(100),projectile);
  let peak=0;for(let i=0;i<60;i++){world.step(1/60);peak=Math.max(peak,Math.abs(world.physics.getCollider(support.colliderHandle).parent()!.rotation().z));}
  expect(peak).toBeGreaterThan(.02);expect(world.api.events()).toEqual([]);
  world.endRun();expect(world.stats()).toMatchObject({bodies:5,colliders:6});expect(world.physics.impulseJoints.len()).toBe(1);
});
