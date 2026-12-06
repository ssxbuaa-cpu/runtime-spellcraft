import {afterEach,expect,test} from 'vitest';
import {Box3,Scene,Vector3,type InstancedMesh,type MeshStandardMaterial} from 'three';
import {Expedition,EXPEDITION_ROOMS} from '../src/game/Expedition.ts';
import {Playground} from '../src/world/Playground.ts';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {Runtime} from '../src/runtime/Runtime.ts';
import {pulseSpell,vortexSpell} from '../src/examples/demoSpells.ts';

const cleanups:(()=>void)[]=[];
afterEach(()=>cleanups.splice(0).reverse().forEach(cleanup=>cleanup()));
async function setup(){
  const scene=new Scene(),world=await Playground.create(scene),visuals=new VisualEffects(scene,world),runtime=new Runtime(visuals);
  const game=new Expedition(world,runtime,scene);runtime.onStep=()=>game.sample();
  cleanups.push(()=>world.dispose(),()=>visuals.dispose(),()=>game.dispose());return {scene,world,runtime,game};
}
function advance(runtime:Runtime,seconds:number){for(let i=0;i<Math.round(seconds*60);i++)runtime.step();}

test('every room renders its walkable paving on the actual physical floor without disabling depth',async()=>{
  const {scene,world,game}=await setup();game.enter();
  for(let index=0;index<EXPEDITION_ROOMS.length;index++){
    if(index)game.restart(index);
    const paving=scene.getObjectByName('courtyard-paving') as InstancedMesh;
    const visible=new Box3().setFromObject(paving),ground=world.api.get('ground')!;
    const hit=world.raycast({x:-4,y:2,z:0},{x:-4,y:-2,z:0},{ids:['ground']})!;
    expect(visible.max.y).toBeCloseTo(ground.bounds.max.y,8);
    expect(visible.max.y).toBeCloseTo(hit.point.y,8);
    const material=paving.material as MeshStandardMaterial;
    expect(material.depthTest).toBe(true);expect(material.depthWrite).toBe(true);
    expect(material.polygonOffset).toBe(true);
  }
});

test('entering, changing regions and leaving restore the laboratory layout and editable additions',async()=>{
  const {world,game}=await setup(),added=world.addObject('crate');
  world.moveObject(added,{x:8,y:1,z:3});world.moveObject('wall',{x:2,y:2,z:5});world.moveObject('caster',{x:-8,y:0,z:2});world.selectCastTarget(added);
  const layout=world.layout(),cast=world.castSelection();
  game.enter();expect(world.api.get(added)).toBeNull();expect(game.total).toBe(2);
  game.restart(2);expect(game.total).toBe(3);expect(world.api.get('caster')!.position.x).toBe(EXPEDITION_ROOMS[2]!.caster[0]);
  game.leave();expect(world.layout()).toEqual(layout);expect(world.castSelection()).toEqual(cast);expect(world.canRemoveObject(added)).toBe(true);
  expect(world.caster.root.visible).toBe(true);
});

test('walking respects the arena and real walls; aiming changes facing without adding game data',async()=>{
  const {world,game}=await setup();game.enter();game.restart(1);
  world.moveObject('caster',{x:2,y:0,z:0});
  for(let i=0;i<200;i++)game.updateMovement(1/60,{x:-1,z:0});
  expect(world.caster.root.position.x).toBeGreaterThan(.65);
  game.aim({x:8,y:0,z:0});expect(world.api.get('caster')!.forward.x).toBeGreaterThan(.99);
  expect(world.castSelection()).toEqual({casterId:'caster',point:{x:8,y:0,z:0}});
  expect(world.api).not.toHaveProperty('retireObject');expect(world.api).not.toHaveProperty('replaceLayout');
});

test('the game crystal follows the constrained dynamic body while its stone plinth remains anchored',async()=>{
  const {world,runtime,game}=await setup();game.enter();
  const root=world.objectMesh('relic')!,assembly=root.getObjectByName('supported-post')!,crystal=root.getObjectByName('relic-crystal')!,plinth=root.getObjectByName('relic-plinth')!;
  expect(root.getObjectByName('wood')!.visible).toBe(false);expect(crystal.parent).toBe(assembly);
  const initialCrystal=crystal.getWorldPosition(new Vector3()),initialPlinth=plinth.getWorldPosition(new Vector3());
  const hit=world.raycast(initialCrystal.clone().add(new Vector3(-4,0,0)),initialCrystal.clone().add(new Vector3(4,0,0)),{ids:['relic']})!;
  world.impact(hit,{impulse:{x:15,y:0,z:0}});advance(runtime,.2);
  expect(crystal.getWorldPosition(new Vector3()).distanceTo(initialCrystal)).toBeGreaterThan(.005);
  expect(plinth.getWorldPosition(new Vector3()).distanceTo(initialPlinth)).toBeLessThan(.00001);
  game.leave();expect(world.objectMesh('target')!.getObjectByName('wood')!.visible).toBe(true);
});

test('repeated casts preserve physical outcomes, health and the world clock, with physics between casts',async()=>{
  const {world,runtime,game}=await setup();game.enter();
  world.moveObject('caster',{x:-6,y:0,z:-1.8});game.aim({x:6,y:0,z:-1.8});
  const id=game.cast(pulseSpell)!;expect(id).toBeTruthy();expect(game.cast(pulseSpell)).toBeUndefined();
  advance(runtime,1.3);
  const position=world.api.get('stone-1')!.position.x,time=world.time;
  expect(position).toBeGreaterThan(-1.5);expect(game.running).toBe(false);
  advance(runtime,.5);expect(world.time).toBeGreaterThan(time);expect(world.api.get('stone-1')!.position.x).toBeGreaterThanOrEqual(position-.02);
  const before=world.api.get('stone-1')!.position.x,clock=world.time;
  game.aim({x:-8,y:0,z:5});game.cast(pulseSpell);
  expect(world.time).toBe(clock);expect(world.api.get('stone-1')!.position.x).toBe(before);expect(game.casts).toBe(2);
  expect(runtime.instances.values().next().value!.program.source).toBe(pulseSpell.source);
});

test('scoring requires a grounded settled stone; no cast or expired visual is itself a victory',async()=>{
  const {world,runtime,game}=await setup();game.enter();advance(runtime,.8);expect(game.status).toBe('playing');expect(game.collected).toBe(0);
  const [x,z]=game.room.goal;
  world.moveObject('stone-1',{x,y:4,z});advance(runtime,.1);expect(game.collected).toBe(0);
  world.moveObject('stone-1',{x,y:.45,z});advance(runtime,.65);expect(game.collected).toBe(1);
  expect(world.api.get('stone-1')).toBeNull();expect(game.status).toBe('playing');
  world.moveObject('stone-2',{x,y:.45,z});advance(runtime,.65);expect(game.status).toBe('success');expect(game.completed.has(0)).toBe(true);
  game.next();expect(game.roomIndex).toBe(1);expect(game.collected).toBe(0);expect(game.status).toBe('playing');
});

test('destruction fails the host game but does not modify any spell or create repair instructions',async()=>{
  const {world,runtime,game}=await setup();game.enter();
  const object=world.api.get('relic')!,center=new Vector3().addVectors(object.bounds.min,object.bounds.max).multiplyScalar(.5);
  const hit=world.raycast(center.clone().add(new Vector3(-5,0,0)),center.clone().add(new Vector3(5,0,0)),{ids:['relic']})!;
  world.impact(hit,{damage:100});runtime.step();expect(game.status).toBe('failed');expect(runtime.paused).toBe(true);
  expect(world.castSelection()).toEqual({casterId:'caster'});expect(game).not.toHaveProperty('repair');
  game.restart();expect(game.health).toBe(100);expect(game.status).toBe('playing');
});

test.each(['x','y','z'] as const)('non-finite cargo %s from native physics ends the attempt instead of leaving it stuck',async axis=>{
  const {world,runtime,game}=await setup();game.enter();
  const object=world.api.get('stone-1')!,position=new Vector3().copy(object.position);
  const hit=world.raycast(position.clone().add(new Vector3(0,3,0)),position,{ids:['stone-1']})!;
  const body=world.physics.getCollider(hit.colliderHandle)!.parent()!;
  // Handwritten corruption through the same native physics surface available to a spell.
  body.setTranslation({...object.position,[axis]:NaN},true);game.sample();
  expect(game.status).toBe('failed');expect(runtime.paused).toBe(true);expect(game.collected).toBe(0);
  game.restart();expect(game.status).toBe('playing');expect(world.api.get('stone-1')!.position).toEqual(object.position);
});

test.each(['stone-1','relic'])('invalid %s health cannot silently satisfy or stall the game rules',async id=>{
  const {world,runtime,game}=await setup();game.enter();
  // Handwritten invalid host-state fixture; not a claim that world.impact accepts NaN damage.
  const fixture=(world as unknown as {fixtures:{definition:{id:string};health:number}[]}).fixtures.find(item=>item.definition.id===id)!;
  fixture.health=NaN;game.sample();
  expect(game.status).toBe('failed');expect(runtime.paused).toBe(true);expect(game.collected).toBe(0);
  game.restart();expect(game.status).toBe('playing');expect(world.api.get(id)!.health).toBe(100);
});

// Handwritten player inputs, not agent output or hidden generation guidance.
const routes=[
  [[0,0],[2.1,0],[4.1,0],[5.7,0]],
  [[3,-.5],[3,-3],[2,-5],[0,-5],[-2.2,-4.8],[-4.5,-4],[-5.5,-3.7],
    [3,-2.2],[2,-4.5],[0,-4.8],[-2.2,-4.8],[-4.5,-4],[-5.5,-3.7]],
  [[-1,3.4],[1,4.3],[3.4,4.3],[5.8,3.5],[5.8,1.2],[5.8,-1.1],[5.8,-3.4],
    [-2.5,-3.5],[0,-4],[2.5,-4],[5,-4],[5.6,-3.7],
    [1,4.3],[3.4,4.3],[5.8,3.5],[5.8,1.2],[5.8,-1.1],[5.8,-3.4]],
];
test.each([0,1,2])('one unchanged attraction program completes region %i using different player inputs',async index=>{
  const {world,runtime,game}=await setup();game.enter();game.restart(index);
  const source=vortexSpell.source;
  for(const [x,z] of routes[index]!){
    if(game.status!=='playing')break;
    game.aim({x:x!,y:0,z:z!});game.cast(vortexSpell);advance(runtime,10/3);
  }
  expect(game.status).toBe('success');expect(game.collected).toBe(game.total);expect(vortexSpell.source).toBe(source);
  expect(world.api.cast).not.toHaveProperty('objective');expect(world.api.cast).not.toHaveProperty('destination');
});
