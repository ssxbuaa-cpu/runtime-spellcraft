import {afterEach,expect,test} from 'vitest';
import {Scene} from 'three';
import {Playground} from '../src/world/Playground.ts';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {Runtime} from '../src/runtime/Runtime.ts';
import type {SceneObject} from '../src/world/scene.ts';
import {pulseSpell,vortexSpell} from '../src/examples/demoSpells.ts';

const disposals:(()=>void)[]=[];
afterEach(()=>{for(const dispose of disposals.splice(0).reverse())dispose();});
async function run(kind:'pulse'|'vortex',wall:boolean){
  // Deliberately unrelated identities: demonstrations must work through ordinary
  // physical queries, without knowing a game's objectives or object names.
  const objects:SceneObject[]=[
    {id:'floor-x',name:'floor',kind:'environment',position:[0,-.25,0],size:[30,.5,20],color:0x223344,dynamic:false},
    {id:'load-72',name:'cargo',kind:'target',position:[0,.6,0],size:[1.2,1.2,1.2],color:0x55aabb,dynamic:true},
  ];
  if(wall)objects.push({id:'barrier-91',name:'barrier',kind:'environment',position:[kind==='pulse'?-2:1,1.2,0],size:[.3,2.4,5],color:0x667788,dynamic:false});
  const scene=new Scene(),world=await Playground.create(scene,objects),visuals=new VisualEffects(scene,world),runtime=new Runtime(visuals);
  disposals.push(()=>world.dispose(),()=>visuals.dispose());world.moveObject('caster',{x:-4,y:0,z:0});
  const spell=kind==='pulse'?pulseSpell:vortexSpell,id=runtime.start(spell,{casterId:'caster',point:{x:2,y:0,z:0}});
  let peak=0;
  for(let i=0;i<180;i++){runtime.step();peak=Math.max(peak,...visuals.snapshots().map(s=>s.particleCount));}
  return {x:world.api.get('load-72')!.position.x,run:runtime.instances.get(id)!,peak};
}

test('the unchanged handwritten pulse pushes arbitrary dynamic objects and is stopped by a real wall',async()=>{
  const open=await run('pulse',false),blocked=await run('pulse',true);
  expect(open.run.status).toBe('finished');expect(blocked.run.status).toBe('finished');
  expect(open.peak).toBeGreaterThan(20);expect(open.x).toBeGreaterThan(1);
  expect(Math.abs(blocked.x)).toBeLessThan(.01);
});

test('the unchanged handwritten vortex pulls toward the player aim and does not pull through a wall',async()=>{
  const open=await run('vortex',false),blocked=await run('vortex',true);
  expect(open.run.status).toBe('finished');expect(blocked.run.status).toBe('finished');
  expect(open.peak).toBeGreaterThan(30);expect(open.x).toBeGreaterThan(1);
  expect(Math.abs(blocked.x)).toBeLessThan(.01);
});
