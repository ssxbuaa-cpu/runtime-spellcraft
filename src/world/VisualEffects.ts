import {QuarksRenderer} from './QuarksMaterials.ts';
import * as THREE from 'three';
import * as Q from 'three.quarks';
import {compileEmitter,type EffectSpec} from '../runtime/program.ts';
import type {Playground} from './Playground.ts';
export interface VisualSnapshot {id:string;name:string;particleCount:number;systemCount:number}
type Resource = { dispose(): void };
interface Emitter {
  spec:EffectSpec; prefabs:Q.QuarksPrefab[];root:THREE.Group;systems:Q.ParticleSystem[];resources:Set<Resource>;

}

/** One native batch renderer, one fixed clock. No per-particle Runtime or rigid body. */
export class VisualEffects {
  readonly cleanupErrors:string[]=[];
  private cleanup(action:()=>void){try{action();}catch(error){this.cleanupErrors.push(String(error));if(this.cleanupErrors.length>100)this.cleanupErrors.shift();}}
  readonly renderer = new QuarksRenderer();
  private readonly emitters = new Map<string, Emitter>();
  private readonly sharedResources = new Map<string, Resource>();
  private readonly refs = new Map<Resource, number>();
  private readonly compiled = new WeakMap<EffectSpec, Function>();
  constructor(private readonly scene: THREE.Scene,readonly world?:Playground) { scene.add(this.renderer); }

  create(id:string,spec:EffectSpec) {
    if(this.emitters.has(id))throw Error('效果 ID 重复');
    const resources=new Set<Resource>();
    const own=<T extends Resource>(r:T):T=>{
      if(!r || typeof r.dispose!=='function')throw Error('own/shared 需要可 dispose 的资源');
      if(!resources.has(r)){resources.add(r);this.refs.set(r,(this.refs.get(r)??0)+1);}return r;
    };
    const shared=<T extends Resource>(key:string, make:()=>T):T=>{
      if(typeof key!=='string'||!key)throw Error('shared 需要非空资源键');
      let r=this.sharedResources.get(key);if(!r){r=make();own(r);this.sharedResources.set(key,r);}return own(r) as T;
    };
    const root=new THREE.Group(),systems:Q.ParticleSystem[]=[],prefabs:Q.QuarksPrefab[]=[],foreign:THREE.Object3D[]=[];
    try {
      let factory=this.compiled.get(spec);if(!factory){factory=compileEmitter(spec.source);this.compiled.set(spec,factory);}
      const result=factory(Q,THREE,shared,own,structuredClone(spec.config??{}),this.world?.api,this.world?.rapier);
      const object=result instanceof Q.ParticleSystem?result.emitter:result;
      if(!(object instanceof THREE.Object3D)||object.parent)throw Error('emitter.source 必须返回独立 ParticleSystem 或 Object3D 树');
      root.add(object);
      root.traverse(o=>{
        if(!(o instanceof Q.ParticleEmitter)&&!(o instanceof THREE.Group)&&o.type!=='Object3D')foreign.push(o);
        if(o instanceof Q.ParticleEmitter)systems.push(o.system as Q.ParticleSystem);
        if(o instanceof Q.QuarksPrefab)prefabs.push(o);
        if(o instanceof THREE.Mesh){own(o.geometry);for(const m of [o.material].flat()){own(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)own(v);}}
      });
      if(!systems.length)throw Error('视觉树必须包含 ParticleEmitter');
      // Register every returned resource before validation so a malformed sibling
      // cannot leak the resources of otherwise valid systems in the same tree.
      for(const s of systems){
        own(s.instancingGeometry);own(s.material);
        for(const value of Object.values(s.material))if(value instanceof THREE.Texture)own(value);
      }
      if(foreign.length)throw Error('实体只支持 Quarks ParticleEmitter；其他节点只能是 Group/Object3D/Prefab 容器');
      // Validate actual constructed objects, including inherited methods and factory
      // results. These are the callbacks Quarks invokes during playback, not a
      // source-pattern guess or an automatic implementation of missing methods.
      const behaviorErrors:string[]=[];
      systems.forEach((system,systemIndex)=>system.behaviors.forEach((behavior,behaviorIndex)=>{
        const missing=(['initialize','update','frameUpdate'] as const).filter(method=>typeof behavior?.[method]!=='function');
        if(missing.length)behaviorErrors.push(`systems[${systemIndex}].behaviors[${behaviorIndex}]${behavior?.type?` (${behavior.type})`:''}: ${missing.join(', ')} 必须为函数`);
      }));
      if(behaviorErrors.length)throw Error('Quarks Behavior 播放接口检查失败（尚未推进模拟）：\n'+behaviorErrors.join('\n'));
      for(const s of systems) {
        if(!(s.duration>0&&Number.isFinite(s.duration)))throw Error('Quarks duration 必须为正有限数');
        if(!Number.isInteger(s.renderMode)||s.renderMode<0||s.renderMode>5)throw Error('未知 Quarks renderMode');
        s.addEventListener('destroy',()=>{s.particles.length=0;s.particleNum=0;});
      }
      root.name=spec.name;
      this.emitters.set(id,{spec,root,systems,prefabs,resources});
      this.scene.add(root);root.updateWorldMatrix(true,true);
      for(const system of systems)this.renderer.addSystem(system);
    } catch(error) {
      for(const s of systems){this.cleanup(()=>s.dispose());this.renderer.deleteSystem(s);for(const event of ['destroy','emitEnd','particleDied'] as const)s.removeAllEventListeners(event);}
      root.removeFromParent();this.emitters.delete(id);this.pruneBatches();this.releaseResources(resources);throw error;
    }
  }
  view(id:string):VisualSnapshot|undefined {
    const e=this.emitters.get(id);if(!e)return;
    return {id,name:e.spec.name,particleCount:e.systems.reduce((n,s)=>n+s.particleNum,0),systemCount:e.systems.length};
  }
  snapshots(){return [...this.emitters.keys()].map(id=>this.view(id)!);}
  has(id:string){return this.emitters.has(id);}
  finished(id:string){return !this.emitters.has(id);}
  step(dt:number){
    for(const e of this.emitters.values()){
      for(const p of e.prefabs)p.update(dt);
      e.root.updateWorldMatrix(true,true);
    }
    this.renderer.update(dt);
    for(const [id,e] of this.emitters)if(!e.prefabs.some(p=>p.isPlaying)&&e.systems.every(s=>!s.emitter.parent))this.remove(id);
    if(this.renderer.batches.some(b=>b.systems.size===0))this.pruneBatches();
  }
  private pruneBatches(){
    for(let i=this.renderer.batches.length-1;i>=0;i--){
      const b=this.renderer.batches[i]!;if(b.systems.size){b.update();continue;}
      b.dispose();for(const m of new Set([...([b.material].flat()),b.settings.material]))m.dispose();
      this.renderer.remove(b);this.renderer.batches.splice(i,1);
    }
    this.renderer.systemToBatchIndex.clear();this.renderer.batches.forEach((b,i)=>b.systems.forEach(s=>this.renderer.systemToBatchIndex.set(s,i)));
  }
  private releaseResources(resources:Set<Resource>){
    for(const r of resources){const n=this.refs.get(r)!-1;if(n){this.refs.set(r,n);continue;}
      this.refs.delete(r);for(const [key,value] of this.sharedResources)if(value===r)this.sharedResources.delete(key);this.cleanup(()=>r.dispose());}
  }
  remove(id:string){
    const e=this.emitters.get(id);if(!e)return;
    this.emitters.delete(id);
    for(const s of e.systems){if(s.emitter.parent)this.cleanup(()=>s.dispose());this.renderer.deleteSystem(s);s.emitter.removeFromParent();s.particles.length=0;s.particleNum=0;
      for(const event of ['destroy','emitEnd','particleDied'] as const)s.removeAllEventListeners(event);}
    for(const p of e.prefabs){this.cleanup(()=>p.stop());for(const a of p.animationData){a.mixer?.stopAllAction();if(a.target)a.mixer?.uncacheRoot(a.target);}}
    e.root.removeFromParent();this.pruneBatches();this.releaseResources(e.resources);
  }
  reset(){for(const id of this.emitters.keys())this.remove(id);}
  dispose(){this.reset();this.renderer.removeFromParent();}
}
