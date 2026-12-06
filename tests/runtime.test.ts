import {afterEach,expect,test} from 'vitest';
import {Scene} from 'three';
import * as Q from 'three.quarks';
import {Runtime,FIXED_STEP} from '../src/runtime/Runtime.ts';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {compileProgram} from '../src/runtime/program.ts';
import {MERGED_SOURCE_EXAMPLE} from '../src/runtime/visualExample.ts';
import {systemSampler} from '../src/runtime/AgentProbe.ts';
const cleanup:VisualEffects[]=[];
afterEach(()=>cleanup.splice(0).forEach(v=>v.dispose()));
function setup(count=16,groups=2){const v=new VisualEffects(new Scene());cleanup.push(v);const rt=new Runtime(v);const id=rt.start({version:4,name:'merged',config:{count,groups},source:MERGED_SOURCE_EXAMPLE});return {rt,v,run:rt.instances.get(id)!};}
test('only native v4 source is accepted; validation never runs the source',()=>{
  for(const input of [{version:3},{version:4,name:'old',source:'return null',segments:[]},{version:4,name:'old',source:'return null',bindings:{}},{version:4,name:'a',source:'return null',config:{x:Infinity}}])expect(()=>compileProgram(input)).toThrow();
  expect(compileProgram({version:4,name:'lazy',source:'throw Error("only at run")'}).program.name).toBe('lazy');
});
test.each([8,128])('one definition controls %i particles per system: position, size, color, alpha, burst, events and lifetime',count=>{
  const {rt,v,run}=setup(count,3);for(let i=0;i<60;i++)rt.step();
  expect(run.error).toBeUndefined();const systems=[...v.renderer.systemToBatchIndex.keys()] as Q.ParticleSystem[];
  expect(systems).toHaveLength(3);expect(v.renderer.batches).toHaveLength(1);
  for(let group=0;group<systems.length;group++){
    const s=systems[group]!;expect(s.particleNum).toBe(count);expect(s.behaviors).toHaveLength(1);
    for(const particle of s.particles.slice(0,s.particleNum)){
      const p=particle as Q.Particle&{index:number},a=2*Math.PI*p.index/count,t=p.age,u=t/p.life;
      expect(p.position.x).toBeCloseTo(2*Math.cos(a+t),10);
      expect(p.position.y).toBeCloseTo(3+group*.5+.3*Math.sin(3*a-2*t),10);
      expect(p.position.z).toBeCloseTo(2*Math.sin(a+t),10);
      expect(p.color.y).toBeCloseTo(.5+.5*Math.sin(a+t)**2,10);
      expect(p.color.w).toBeCloseTo(1-u,10);expect(p.size.x).toBeCloseTo(.12*(1-u),10);
    }
  }
  rt.step();rt.step();expect(systems.every(s=>s.emitter.userData.ended)).toBe(true);
  for(let i=0;i<250;i++)rt.step();expect(run.status).toBe('finished');expect(v.snapshots()).toEqual([]);expect(v.renderer.batches).toEqual([]);
});
test('fixed clock pause, single step, resume, replay, stop and reset use only native systems',()=>{
  const {rt,v,run}=setup();rt.advance(1);expect(run.elapsed).toBe(0);
  rt.step();expect(run.elapsed).toBe(FIXED_STEP);rt.paused=false;expect(rt.advance(1)).toBe(5);
  rt.paused=true;rt.advance(1);expect(run.elapsed).toBe(6*FIXED_STEP);
  const source=run.program;rt.stopAll();expect(run.status).toBe('cancelled');expect(v.snapshots()).toEqual([]);
  const next=rt.start(source);rt.step();expect(rt.instances.get(next)!.elapsed).toBe(FIXED_STEP);rt.reset();expect(rt.instances.size).toBe(0);expect(rt.paused).toBe(true);
});

test('probe evidence keeps system identity through renderer reordering and includes all live particles',()=>{
  const {rt,v}=setup(128,3);
  const systems=[...v.renderer.systemToBatchIndex.keys()] as Q.ParticleSystem[];
  systems.forEach((s,index)=>s.emitter.name=`part-${index}`);
  const sample=systemSampler(systems);rt.step();
  const before=sample(systems),after=sample([...systems].reverse());
  expect(after.map(s=>s.index)).toEqual([2,1,0]);
  for(const system of after){
    expect(system.name).toBe(`part-${system.index}`);
    expect(system.particles).toHaveLength(system.count);expect(system.count).toBe(128);
    expect(system).toEqual(before[system.index]);
  }
  expect(sample([systems[2]!])[0]!.index).toBe(2);
});
test('factory and later callback errors are surfaced and clean every system',()=>{
  const {rt,v}=setup();const base={version:4,name:'bad'};
  let id=rt.start({...base,source:'own(new THREE.PlaneGeometry());throw Error("factory fault")'});
  expect(rt.instances.get(id)!.error).toContain('factory fault');expect(v.snapshots()).toEqual([]);
  id=rt.start({...base,source:MERGED_SOURCE_EXAMPLE.replace('const t=p.age+dt','throw Error("update fault");const t=p.age+dt')});rt.step();
  expect(rt.instances.get(id)!.error).toContain('update fault');expect(v.renderer.batches).toEqual([]);
});
test('native formula state resets on restart and configuration is detached',()=>{
  const {rt,v,run}=setup(8,1);rt.step();const s=[...v.renderer.systemToBatchIndex.keys()][0] as Q.ParticleSystem;
  const indices=()=>s.particles.slice(0,s.particleNum).map(p=>(p as Q.Particle&{index:number}).index);
  expect(indices()).toEqual([0,1,2,3,4,5,6,7]);s.restart();rt.step();expect(indices()).toEqual([0,1,2,3,4,5,6,7]);
  expect(run.program.source).toBe(MERGED_SOURCE_EXAMPLE);
});

test('all missing playback callbacks are diagnosed before simulation; inherited callbacks remain valid',()=>{
  const {rt,v}=setup();
  // Handwritten malformed variants exercise the native interface, not an effect name.
  const incomplete=MERGED_SOURCE_EXAMPLE.replace('return root;',`for(const emitter of root.children){
    const behavior=emitter.system.behaviors[0];
    delete behavior.initialize;delete behavior.frameUpdate;
  }return root;`);
  const id=rt.start({version:4,name:'Incomplete callbacks',config:{count:8,groups:2},source:incomplete});
  const run=rt.instances.get(id)!;
  expect(run.status).toBe('error');expect(run.elapsed).toBe(0);
  expect(run.error).toContain('systems[0].behaviors[0]');expect(run.error).toContain('systems[1].behaviors[0]');
  expect(run.error).toContain('initialize, frameUpdate');
  expect(v.snapshots()).toEqual([]);expect(v.renderer.batches).toEqual([]);
  expect(run.program.source).toBe(incomplete);
  const inherited=MERGED_SOURCE_EXAMPLE.replace('return root;',`for(const emitter of root.children){
    emitter.system.behaviors=emitter.system.behaviors.map(behavior=>Object.create(behavior));
  }return root;`);
  const next=rt.start({version:4,name:'Inherited callbacks',source:inherited});rt.step();
  expect(rt.instances.get(next)!.status).toBe('running');
});

test('a plain Three mesh cannot bypass the Quarks-only entity contract',()=>{
  const {rt,v}=setup();const id=rt.start({version:4,name:'foreign',source:MERGED_SOURCE_EXAMPLE.replace('return root;',"root.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()));return root;")});
  expect(rt.instances.get(id)!.error).toContain('实体只支持 Quarks');expect(v.renderer.batches).toHaveLength(0);expect(v.snapshots()).toEqual([]);
});
