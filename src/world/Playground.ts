import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {SCENE,parseCastContext,parseSceneLayout,postDimensions,type SceneObject,type CastContext,type SceneLayout} from './scene.ts';
import {Caster} from './Caster.ts';
import {FixtureVisual} from './FixtureVisual.ts';
import {engineering} from '../runtime/engineering.ts';
import {parseSpellFraming,type SpellFraming} from '../rendering/playerView.ts';

type Vec = {x:number;y:number;z:number};
export interface QueryFilter {ids?:string[];kinds?:string[];exclude?:string[]}
export interface WorldHit {objectId:string;colliderHandle:number;fraction:number;point:Vec;normal:Vec;center:Vec}
export interface Impact {sequence:number;time:number;objectId:string;point:Vec;normal:Vec;tag:string;damage:number}
type Fixture = {definition:SceneObject;body:RAPIER.RigidBody;anchor?:RAPIER.RigidBody;colliders:RAPIER.Collider[];visual:FixtureVisual;mesh:THREE.Group;health:number;flash:number};
const rotation={x:0,y:0,z:0,w:1};
const vector=(v:Vec)=>({x:v.x,y:v.y,z:v.z});
function checkVector(v:Vec){if(!v||![v.x,v.y,v.z].every(Number.isFinite))throw Error('世界查询需要有限三维向量');}
function checkRadius(radius:number){if(!Number.isFinite(radius)||radius<=0)throw Error('查询半径必须为正有限数');}

/** World services only. Quarks owns all generated visuals, behaviors and clocks. */
export class Playground {
  static async create(scene:THREE.Scene,objects:readonly SceneObject[]=SCENE){await RAPIER.init();return new Playground(scene,structuredClone(objects));}
  readonly rapier=RAPIER;
  readonly caster:Caster;
  physics!:RAPIER.World;
  private queue!:RAPIER.EventQueue;
  private fixtures:Fixture[]=[];
  private additions:SceneObject[]=[];
  private objectSequence=0;
  private readonly placements=new Map<string,Vec>();
  private reports:Impact[]=[];
  private contactEvents:{a:number;b:number;started:boolean;time:number}[]=[];
  private hits=0;
  private queries=0;
  private selection:CastContext;
  private currentCast?:CastContext;
  private framing?:SpellFraming;
  get cameraFrame(){return this.framing?structuredClone(this.framing):undefined;}
  time=0;
  private hitFlash=false;
  private production=false;
  get feedback(){return {hitFlash:this.hitFlash,locked:this.production};}
  setFeedback(enabled:boolean){this.hitFlash=enabled;this.sync();}
  setProductionMode(active:boolean){this.production=active;this.sync();}
  readonly api;
  private constructor(private readonly scene:THREE.Scene,private definitions:readonly SceneObject[]){
    this.caster=new Caster(scene);
    const target=definitions.find(object=>object.kind==='target');
    this.selection={casterId:this.caster.root.name,...(target?{targetId:target.id}:{})};
    const host=this;
    this.api=Object.freeze({
      engineering,
      camera:Object.freeze({frame:(value:SpellFraming)=>{this.framing=parseSpellFraming(value);},reset:()=>{this.framing=undefined;}}),
      get physics(){return host.physics;},get time(){return host.time;},
      get cast(){return structuredClone(host.currentCast??host.selection);},
      objects:()=>this.objects(),get:(id:string)=>this.objects().find(o=>o.id===id)??null,
      sweepSphere:(from:Vec,to:Vec,radius:number,filter?:QueryFilter)=>this.sweepSphere(from,to,radius,filter),
      raycast:(from:Vec,to:Vec,filter?:QueryFilter)=>this.raycast(from,to,filter),
      overlapSphere:(center:Vec,radius:number,filter?:QueryFilter)=>this.overlapSphere(center,radius,filter),
      impact:(hit:WorldHit,options?:{tag?:string;damage?:number;impulse?:Vec})=>this.impact(hit,options),
      events:()=>structuredClone(this.reports),contacts:()=>structuredClone(this.contactEvents),stats:()=>this.stats(),
    });
    this.reset();
  }
  private clear(){
    for(const f of this.fixtures)f.visual.dispose();
    this.fixtures=[];this.queue?.free();this.physics?.free();
  }
  reset(restoreLayout=false){
    this.currentCast=undefined;
    this.framing=undefined;
    if(restoreLayout){
      if(this.additions.some(object=>object.id===this.selection.targetId))this.selectCastTarget();
      this.additions=[];this.placements.clear();this.caster.reset();
    }
    this.clear();this.physics=new RAPIER.World({x:0,y:-9.81,z:0});this.queue=new RAPIER.EventQueue(true);
    this.time=0;this.hits=0;this.queries=0;this.reports=[];this.contactEvents=[];
    for(const definition of [...this.definitions,...this.additions])this.createFixture(definition);
    // Populate Rapier's broad phase once without advancing the experiment clock.
    this.physics.timestep=1/60;this.physics.step(this.queue);this.queue.clear();
    for(const f of this.fixtures)for(const body of [f.body,...(f.anchor?[f.anchor]:[])]){
      body.setTranslation(this.placement(f.definition),true);body.setLinvel({x:0,y:0,z:0},true);body.setAngvel({x:0,y:0,z:0},true);body.setRotation(rotation,true);
    }
    this.physics.propagateModifiedBodyPositionsToColliders();this.sync();
  }
  private placement(definition:SceneObject):Vec{return this.placements.get(definition.id)??{x:definition.position[0],y:definition.position[1],z:definition.position[2]};}
  private createFixture(definition:SceneObject){
    const {x,y,z}=this.placement(definition),[sx,sy,sz]=definition.size;
    const post=definition.shape==='post';
    const desc=(post||definition.dynamic?RAPIER.RigidBodyDesc.dynamic():RAPIER.RigidBodyDesc.fixed()).setTranslation(x,y,z);
    if(post)desc.setCcdEnabled(true).setAdditionalSolverIterations(8).setAngularDamping(.4);
    const body=this.physics.createRigidBody(desc);
    let anchor:RAPIER.RigidBody|undefined;const colliders:RAPIER.Collider[]=[];
    const attach=(shape:RAPIER.ColliderDesc,parent=body)=>colliders.push(this.physics.createCollider(shape.setFriction(.7).setRestitution(.25),parent));
    if(post){
      const dimensions=postDimensions(definition.size);
      anchor=this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x,y,z));
      attach(RAPIER.ColliderDesc.cylinder(dimensions.baseHeight/2,dimensions.baseRadius).setTranslation(0,-sy/2+dimensions.baseHeight/2,0),anchor);
      attach(RAPIER.ColliderDesc.cylinder(dimensions.rodHeight/2,dimensions.rodRadius).setTranslation(0,dimensions.pivotY+dimensions.rodHeight/2,0).setDensity(8));
      attach(RAPIER.ColliderDesc.cylinder(dimensions.targetHeight/2,dimensions.targetRadius).setTranslation(0,sy/2-dimensions.targetHeight/2,0).setDensity(6));
      const pivot={x:0,y:dimensions.pivotY,z:0};
      this.physics.createImpulseJoint(RAPIER.JointData.spherical(pivot,pivot),anchor,body,true).setContactsEnabled(false);
    }else attach(RAPIER.ColliderDesc.cuboid(sx/2,sy/2,sz/2));
    const visual=new FixtureVisual(definition),mesh=visual.root;mesh.position.set(x,y,z);
    this.scene.add(mesh);this.fixtures.push({definition,body,anchor,colliders,visual,mesh,health:100,flash:0});
  }
  /** Additions are editor layout, retained by replay/reset and removed by restore-defaults. */
  addObject(type:'crate'|'wall'){
    if(type!=='crate'&&type!=='wall')throw Error('不支持的场景物体');
    const template=SCENE.find(object=>object.id===type)!;
    const bounds=this.objects().filter(object=>object.id!=='ground').map(object=>new THREE.Box3(new THREE.Vector3().copy(object.bounds.min),new THREE.Vector3().copy(object.bounds.max)));
    const ground=this.api.get('ground'),y=(ground?.bounds.max.y??0)+template.size[1]/2;
    const half=new THREE.Vector3(...template.size).multiplyScalar(.5).addScalar(.2);
    let position:Vec|undefined;
    for(let ring=0;!position;ring++)for(let x=-ring;x<=ring&&!position;x++)for(let z=-ring;z<=ring&&!position;z++){
      if(Math.max(Math.abs(x),Math.abs(z))!==ring)continue;
      const center=new THREE.Vector3(4+x*2,y,-4+z*2),box=new THREE.Box3(center.clone().sub(half),center.clone().add(half));
      if(!bounds.some(bound=>bound.intersectsBox(box)))position=vector(center);
    }
    let id:string;do{id=`${type}-${++this.objectSequence}`;}while(this.api.get(id));
    const definition:SceneObject={...template,id,name:`${template.name} ${this.objectSequence}`,position:[position.x,position.y,position.z]};
    this.additions.push(definition);this.createFixture(definition);this.sync();return id;
  }
  canRemoveObject(id:string){return this.additions.some(object=>object.id===id);}
  removeObject(id:string){
    if(!this.canRemoveObject(id))throw Error('只能删除手动添加的物体');
    const fixture=this.fixtures.find(f=>f.definition.id===id)!;
    this.physics.removeRigidBody(fixture.body);if(fixture.anchor)this.physics.removeRigidBody(fixture.anchor);fixture.visual.dispose();
    this.fixtures=this.fixtures.filter(f=>f!==fixture);this.additions=this.additions.filter(object=>object.id!==id);this.placements.delete(id);
    if(this.selection.targetId===id)this.selectCastTarget();
  }
  /** Host editor only: not exposed through the generated spell's world API. */
  layout():SceneLayout{return {
    objects:[...this.definitions,...this.additions].map(object=>{const p=this.placement(object);return {...structuredClone(object),position:[p.x,p.y,p.z]};}),
    caster:this.caster.root.position.toArray() as [number,number,number],
  };}
  /** Host-owned scene transition. The returned restore preserves editor additions and placement metadata. */
  replaceLayout(input:SceneLayout){
    const layout=parseSceneLayout(input),saved={definitions:this.definitions,additions:this.additions,
      placements:new Map(this.placements),caster:this.caster.root.position.clone(),rotation:this.caster.root.quaternion.clone(),selection:this.castSelection()};
    this.definitions=layout.objects;this.additions=[];this.placements.clear();this.selection={casterId:'caster'};
    this.caster.root.position.fromArray(layout.caster);this.reset();
    let restored=false;
    return ()=>{
      if(restored)return;restored=true;
      this.definitions=saved.definitions;this.additions=saved.additions;this.placements.clear();
      for(const [id,position] of saved.placements)this.placements.set(id,position);
      this.caster.root.position.copy(saved.caster);this.caster.root.quaternion.copy(saved.rotation);this.selection=saved.selection;this.reset();
    };
  }
  /** Collection/removal by the host game, never available to a generated spell. */
  retireObject(id:string){
    const fixture=this.fixtures.find(f=>f.definition.id===id);if(!fixture)throw Error('场景对象不存在');
    this.physics.removeRigidBody(fixture.body);if(fixture.anchor)this.physics.removeRigidBody(fixture.anchor);fixture.visual.dispose();
    this.fixtures=this.fixtures.filter(f=>f!==fixture);this.definitions=this.definitions.filter(object=>object.id!==id);
    this.additions=this.additions.filter(object=>object.id!==id);this.placements.delete(id);
    if(this.selection.targetId===id)this.selectCastTarget();
  }
  faceCaster(point:Vec){
    checkVector(point);const position=this.caster.root.position;
    if(Math.hypot(point.x-position.x,point.z-position.z)>.0001)this.caster.root.rotation.y=Math.atan2(point.x-position.x,point.z-position.z);
  }
  /** A walking actor slides along real fixture bounds; movement never pushes or teleports other objects. */
  walkCaster(dx:number,dz:number,bounds:{minX:number;maxX:number;minZ:number;maxZ:number},radius=.35){
    if(!Number.isFinite(dx)||!Number.isFinite(dz))throw Error('移动需要有限数值');
    const position=this.caster.root.position;
    const collides=(x:number,z:number)=>this.fixtures.some(f=>{
      const b=new THREE.Box3().setFromObject(f.mesh);
      if(b.max.y<position.y+.1||b.min.y>position.y+1.8)return false;
      const nearestX=Math.max(b.min.x,Math.min(b.max.x,x)),nearestZ=Math.max(b.min.z,Math.min(b.max.z,z));
      return (x-nearestX)**2+(z-nearestZ)**2<radius**2;
    });
    // Substeps keep large host frame deltas from tunnelling across thin walls.
    const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.15));
    for(let step=0;step<steps;step++){
      const x=Math.max(bounds.minX+radius,Math.min(bounds.maxX-radius,position.x+dx/steps));
      if(!collides(x,position.z))position.x=x;
      const z=Math.max(bounds.minZ+radius,Math.min(bounds.maxZ-radius,position.z+dz/steps));
      if(!collides(position.x,z))position.z=z;
    }
  }
  castSelection(){return structuredClone(this.selection);}
  selectCastTarget(targetId?:string,point?:Vec){
    if(targetId!==undefined&&!this.api.get(targetId))throw Error('施法指向对象不存在');
    if(point)checkVector(point);
    if(targetId!==undefined&&point)throw Error('请选择对象或空间点之一');
    this.selection={casterId:this.caster.root.name,...(targetId!==undefined?{targetId}:{}),...(point?{point:vector(point)}:{})};
  }
  beginCast(context:CastContext=this.selection){this.framing=undefined;this.currentCast=parseCastContext(context);return structuredClone(this.currentCast);}
  objectMesh(id:string){return id==='caster'?this.caster.root:this.fixtures.find(f=>f.definition.id===id)?.mesh;}
  /** Host-only scoring/diagnostics use the actual fixture, never nearby generated bodies. */
  objectVelocity(id:string){const fixture=this.fixtures.find(f=>f.definition.id===id);return fixture?vector(fixture.body.linvel()):undefined;}
  moveObject(id:string,position:Vec){
    checkVector(position);
    if(id==='caster'){this.caster.root.position.copy(position);return;}
    const fixture=this.fixtures.find(f=>f.definition.id===id);
    if(!fixture)throw Error(`场景对象不存在：${id}`);
    this.placements.set(id,vector(position));
    const offset=new THREE.Vector3().copy(position).sub(fixture.anchor?.translation()??fixture.body.translation());
    for(const body of [fixture.body,...(fixture.anchor?[fixture.anchor]:[])]){
      body.setTranslation(new THREE.Vector3().copy(body.translation()).add(offset),true);body.setLinvel({x:0,y:0,z:0},true);body.setAngvel({x:0,y:0,z:0},true);
    }
    this.physics.propagateModifiedBodyPositionsToColliders();this.sync();
  }
  private fixture(c:RAPIER.Collider){return this.fixtures.find(f=>f.colliders.some(collider=>collider.handle===c.handle));}
  private id(c:RAPIER.Collider){return this.fixture(c)?.definition.id??`collider:${c.handle}`;}
  private predicate(filter?:QueryFilter){return (c:RAPIER.Collider)=>{
    const id=this.id(c),kind=this.fixture(c)?.definition.kind??'generated';
    return (!filter?.ids||filter.ids.includes(id))&&(!filter?.kinds||filter.kinds.includes(kind))&&!filter?.exclude?.includes(id);
  };}
  sweepSphere(from:Vec,to:Vec,radius:number,filter?:QueryFilter):WorldHit|null{
    checkVector(from);checkVector(to);checkRadius(radius);this.queries++;
    this.physics.propagateModifiedBodyPositionsToColliders();
    const delta={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z};
    const hit=this.physics.castShape(from,rotation,delta,new RAPIER.Ball(radius),0,1,true,undefined,undefined,undefined,undefined,this.predicate(filter));
    if(!hit)return null;
    const fraction=hit.time_of_impact;
    return {objectId:this.id(hit.collider),colliderHandle:hit.collider.handle,fraction,point:vector(hit.witness1),normal:vector(hit.normal1),
      center:{x:from.x+delta.x*fraction,y:from.y+delta.y*fraction,z:from.z+delta.z*fraction}};
  }
  raycast(from:Vec,to:Vec,filter?:QueryFilter):WorldHit|null{
    checkVector(from);checkVector(to);this.queries++;this.physics.propagateModifiedBodyPositionsToColliders();
    const ray=new RAPIER.Ray(from,{x:to.x-from.x,y:to.y-from.y,z:to.z-from.z});
    const hit=this.physics.castRayAndGetNormal(ray,1,true,undefined,undefined,undefined,undefined,this.predicate(filter));
    if(!hit)return null;const point=vector(ray.pointAt(hit.timeOfImpact));
    return {objectId:this.id(hit.collider),colliderHandle:hit.collider.handle,fraction:hit.timeOfImpact,point,center:{...point},normal:vector(hit.normal)};
  }
  overlapSphere(center:Vec,radius:number,filter?:QueryFilter){
    checkVector(center);checkRadius(radius);this.queries++;this.physics.propagateModifiedBodyPositionsToColliders();const ids=new Set<string>();
    this.physics.intersectionsWithShape(center,rotation,new RAPIER.Ball(radius),c=>{ids.add(this.id(c));return true;},undefined,undefined,undefined,undefined,this.predicate(filter));
    return [...ids].sort();
  }
  impact(hit:WorldHit,{tag='命中',damage=0,impulse}: {tag?:string;damage?:number;impulse?:Vec}={}){
    checkVector(hit.point);checkVector(hit.normal);
    if(!Number.isFinite(damage)||damage<0)throw Error('damage 必须非负有限');
    if(typeof tag!=='string')throw Error('tag 必须是字符串');if(impulse)checkVector(impulse);
    const collider=this.physics.getCollider(hit.colliderHandle);
    if(!collider||this.id(collider)!==hit.objectId)throw Error('命中引用已经失效');
    const fixture=this.fixture(collider);
    if(fixture){
      if(fixture.definition.kind==='target')fixture.health=Math.max(0,fixture.health-damage);fixture.flash=.25;
      // A damage-only hit can provide a modest physical kick. A native impulse already
      // changed velocity, so a subsequent report must not apply the same force twice.
      const body=collider.parent();
      if(fixture.anchor&&body===fixture.body&&!impulse&&(body.isSleeping()||new THREE.Vector3().copy(body.linvel()).lengthSq()+new THREE.Vector3().copy(body.angvel()).lengthSq()<1e-8)){
        const kick=new THREE.Vector3().copy(hit.normal).negate().normalize().multiplyScalar(body.mass()*(1.5+Math.min(damage,100)*.02));
        body.applyImpulseAtPoint(kick,hit.point,true);
      }
    }
    if(impulse)collider.parent()?.applyImpulseAtPoint(impulse,hit.point,true);
    const event={sequence:++this.hits,time:this.time,objectId:hit.objectId,point:vector(hit.point),normal:vector(hit.normal),tag,damage};
    this.reports.push(event);if(this.reports.length>128)this.reports.shift();return structuredClone(event);
  }
  /** Host diagnostics only; deliberately absent from the generated world API. */
  objectVisual(id:string){return id===this.caster.root.name?this.caster.root:this.fixtures.find(f=>f.definition.id===id)?.mesh;}
  objects(){return [this.caster.snapshot(),...this.fixtures.map(f=>{
    const bounds=new THREE.Box3().setFromObject(f.mesh);
    const forward=new THREE.Vector3(0,0,1).applyQuaternion(f.mesh.quaternion);
    return {id:f.definition.id,name:f.definition.name,kind:f.definition.kind,position:vector(f.anchor?.translation()??f.body.translation()),
      forward:vector(forward),bounds:{min:vector(bounds.min),max:vector(bounds.max)},
      size:[...f.definition.size],dynamic:f.body.isDynamic(),collidable:true,health:f.health};
  })];}
  stats(){return {hits:this.hits,queries:this.queries,bodies:this.physics.bodies.len(),colliders:this.physics.colliders.len()};}
  step(dt:number){
    for(const f of this.fixtures){
      if(f.anchor){
        // Rotational spring about the spherical joint. Rapier resolves the actual
        // pivot, gravity, impulses and contact forces; the base stays fixed.
        const q=f.body.rotation(),v=f.body.angvel(),length=Math.hypot(q.x,q.y,q.z);
        const angle=2*Math.atan2(length,Math.abs(q.w)),scale=length>1e-8?angle/length*(q.w<0?-1:1):0;
        const stiffness=f.body.mass()*50*f.definition.size[1],damping=f.body.mass()*5*f.definition.size[1];
        f.body.applyTorqueImpulse({x:(-stiffness*q.x*scale-damping*v.x)*dt,y:(-stiffness*q.y*scale-damping*v.y)*dt,z:(-stiffness*q.z*scale-damping*v.z)*dt},false);
      }
    }
    this.physics.timestep=dt;this.physics.step(this.queue);this.time+=dt;this.contactEvents=[];
    this.queue.drainCollisionEvents((a,b,started)=>this.contactEvents.push({a,b,started,time:this.time}));
    for(const f of this.fixtures)f.flash=Math.max(0,f.flash-dt);this.sync();
  }
  sync(){for(const f of this.fixtures){f.visual.sync(f.body.translation(),f.body.rotation(),f.anchor?.translation());f.visual.glow(this.hitFlash&&!this.production&&f.flash>0);}}
  // Generated code uses native Rapier objects. Reclaim every non-fixture object,
  // including unattached colliders, without a parallel entity registry.
  endRun(){
    this.framing=undefined;
    const bodies:RAPIER.RigidBody[]=[],colliders:RAPIER.Collider[]=[];
    this.physics.bodies.forEach(b=>{if(!this.fixtures.some(f=>f.body.handle===b.handle||f.anchor?.handle===b.handle))bodies.push(b);});
    for(const b of bodies)this.physics.removeRigidBody(b);
    this.physics.colliders.forEach(c=>{if(!this.fixture(c))colliders.push(c);});
    for(const c of colliders)this.physics.removeCollider(c,true);
    this.contactEvents=[];this.sync();
  }
  dispose(){this.clear();this.caster.dispose();}
}
