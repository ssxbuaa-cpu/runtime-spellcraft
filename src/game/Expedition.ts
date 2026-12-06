import * as THREE from 'three';
import type {Playground} from '../world/Playground.ts';
import {postDimensions,type SceneObject,type SceneLayout} from '../world/scene.ts';
import type {Runtime} from '../runtime/Runtime.ts';
import type {Program} from '../runtime/program.ts';

type Point=readonly [number,number,number];
export interface ExpeditionRoom {
  name:string;subtitle:string;hint:string;goal:readonly [number,number];radius:number;
  caster:Point;cargo:readonly Point[];walls:readonly {position:Point;size:Point}[];protected:Point;
}
/** Host game content. Neither these rules nor the scoring zone enter spell creation or cast input. */
export const EXPEDITION_ROOMS:readonly ExpeditionRoom[]=[
  {name:'回声庭院',subtitle:'发现力量的方向',hint:'绕到灵石后方，将它们推入青色回收环。也可以创造自己的搬运能力。',
    goal:[5.7,0],radius:1.6,caster:[-6.3,0,0],cargo:[[-2,.45,-1.8],[-2,.45,1.8]],protected:[1.8,1,-4.8],walls:[]},
  {name:'断墙回廊',subtitle:'改变位置，改变解法',hint:'石墙挡住了直线。先让灵石绕过墙端，再选择合适的施法位置。',
    goal:[-5.5,-3.7],radius:1.6,caster:[5.5,0,3.5],cargo:[[3,.45,1.8],[3,.45,-2.5]],protected:[-5.7,1,3.8],
    walls:[{position:[0,1,0],size:[.7,2,7]}]},
  {name:'星核遗址',subtitle:'把力量用在需要的地方',hint:'三块灵石散落在遗迹中。调整距离与方向，保护金色遗迹核心。',
    goal:[5.6,-3.7],radius:1.6,caster:[-6.4,0,4.4],cargo:[[-3.3,.45,3.4],[.7,.45,3.8],[-4.7,.45,-2.6]],protected:[.2,1,-.3],
    walls:[{position:[-2.4,.8,-.3],size:[2.5,1.6,.65]},{position:[3.2,.8,1.2],size:[.65,1.6,2.5]}]},
];
export type ExpeditionStatus='playing'|'success'|'failed';
const FLOOR:SceneObject={id:'ground',name:'石台',kind:'environment',position:[0,-.4,0],size:[18,.8,14],color:0x293b46,dynamic:false};
const fixture=(id:string,name:string,position:Point,size:Point,color:number,dynamic=false):SceneObject=>({id,name,kind:dynamic?'target':'environment',position,size,color,dynamic});
export function expeditionLayout(room:ExpeditionRoom):SceneLayout{
  return {caster:[...room.caster],objects:[FLOOR,
    ...room.cargo.map((position,i)=>fixture(`stone-${i+1}`,'灵石',position,[.9,.9,.9],0x65c4c1,true)),
    ...room.walls.map((wall,i)=>fixture(`masonry-${i+1}`,'残墙',wall.position,wall.size,0x3b4b54)),
    {...fixture('relic','遗迹核心',room.protected,[1.2,2,1.2],0xd9ad64,true),shape:'post'},
  ]};
}

/** Scoring observes physical outcomes. A spell is allowed to miss, fail a puzzle, or be unsuitable. */
export class Expedition {
  roomIndex=0;
  status:ExpeditionStatus='playing';
  reason='';
  casts=0;
  elapsed=0;
  readonly completed=new Set<number>();
  readonly collectedIds=new Set<string>();
  private restore?:()=>void;
  private readonly decoration=new THREE.Group();
  private readonly avatar=new THREE.Group();
  private readonly cursor=new THREE.Group();
  private readonly resources=new Set<{dispose():void}>();
  private readonly settled=new Map<string,number>();
  private previousTime=0;
  private previousCasterVisibility=true;
  private lastAim?:THREE.Vector3;
  get active(){return !!this.restore;}
  get room(){return EXPEDITION_ROOMS[this.roomIndex]!;}
  get total(){return this.room.cargo.length;}
  get collected(){return this.collectedIds.size;}
  get running(){return [...this.runtime.instances.values()].some(run=>run.status==='running');}
  get health(){return this.world.api.get('relic')?.health??0;}
  constructor(private readonly world:Playground,private readonly runtime:Runtime,scene:THREE.Scene){
    this.decoration.name='expedition-scenery';this.avatar.name='expedition-player';this.cursor.name='expedition-aim';
    this.decoration.visible=this.avatar.visible=this.cursor.visible=false;scene.add(this.decoration,this.avatar,this.cursor);
  }
  enter(){
    if(this.active)return;
    this.runtime.stopAll();this.previousCasterVisibility=this.world.caster.root.visible;
    this.restore=this.world.replaceLayout(expeditionLayout(this.room));
    this.world.caster.root.visible=false;this.runtime.continuousWorld=true;
    this.prepare();
  }
  leave(){
    if(!this.restore)return;
    this.runtime.stopAll();this.runtime.continuousWorld=false;this.runtime.paused=true;
    this.restore();this.restore=undefined;this.world.caster.root.visible=this.previousCasterVisibility;
    this.decoration.visible=this.avatar.visible=this.cursor.visible=false;
  }
  restart(index=this.roomIndex){
    if(!this.active)throw Error('请先进入遗迹');
    if(!Number.isInteger(index)||!EXPEDITION_ROOMS[index])throw Error('未知遗迹区域');
    this.runtime.stopAll();this.roomIndex=index;this.world.replaceLayout(expeditionLayout(this.room));this.prepare();
  }
  next(){if(this.status==='success'&&this.roomIndex<EXPEDITION_ROOMS.length-1)this.restart(this.roomIndex+1);}
  private prepare(){
    this.status='playing';this.reason=this.room.hint;this.casts=0;this.elapsed=0;this.previousTime=0;
    this.collectedIds.clear();this.settled.clear();this.lastAim=undefined;
    this.runtime.instances.clear();this.runtime.continuousWorld=true;this.runtime.paused=false;
    this.world.selectCastTarget();this.world.faceCaster({x:this.room.cargo[0]![0],y:0,z:this.room.cargo[0]![2]});
    this.rebuildDecoration();this.syncAvatar();
  }
  aim(point:THREE.Vector3Like,targetId?:string){
    if(!this.active||this.status!=='playing')return;
    this.lastAim=new THREE.Vector3(point.x,point.y,point.z);this.world.faceCaster(point);
    this.world.selectCastTarget(targetId,targetId?undefined:point);
    this.cursor.position.set(point.x,.035,point.z);this.cursor.visible=true;this.syncAvatar();
  }
  updateMovement(delta:number,input:{x:number;z:number}){
    if(!this.active||this.status!=='playing'||this.runtime.paused||!Number.isFinite(delta)||delta<=0)return;
    const magnitude=Math.hypot(input.x,input.z);
    if(magnitude>0){
      const scale=Math.min(delta,.1)*4.2/Math.max(1,magnitude);
      this.world.walkCaster(input.x*scale,input.z*scale,{minX:-9,maxX:9,minZ:-7,maxZ:7});
      if(this.lastAim)this.world.faceCaster(this.lastAim);
    }
    this.syncAvatar();
  }
  cast(program:Program|string){
    if(!this.active||this.status!=='playing'||this.running||this.runtime.paused)return;
    const id=this.runtime.start(program,this.world.castSelection(),{preserveWorld:true});
    this.casts++;
    const run=this.runtime.instances.get(id)!;
    if(run.status==='error')this.reason=`招式运行出错：${run.error}。可以换一招或修改它。`;
    return id;
  }
  sample(){
    if(!this.active||this.status!=='playing')return;
    const dt=Math.max(0,this.world.time-this.previousTime);this.previousTime=this.world.time;this.elapsed+=dt;
    if(!Number.isFinite(this.health)){this.fail('遗迹核心状态异常。重新进入本区，再试一种能力。');return;}
    if(this.health<=0){this.fail('遗迹核心损毁。重新进入本区，尝试改变站位或能力。');return;}
    for(let i=0;i<this.total;i++){
      const id=`stone-${i+1}`;if(this.collectedIds.has(id))continue;
      const object=this.world.api.get(id);
      if(object&&(!Number.isFinite(object.health)||!Object.values(object.position).every(Number.isFinite))){this.fail('灵石状态异常。重新进入本区，再试一种能力。');return;}
      if(!object||(object.health??100)<=0||object.position.y< -2){this.fail('一块灵石已经遗失。重新进入本区，再试一种施法方式。');return;}
      const distance=Math.hypot(object.position.x-this.room.goal[0],object.position.z-this.room.goal[1]);
      const velocity=this.world.objectVelocity(id),speed=velocity?Math.hypot(velocity.x,velocity.y,velocity.z):Infinity;
      const held=distance<this.room.radius-.15&&object.bounds.min.y<.15&&object.bounds.max.y>0&&speed<1.2;
      const duration=held?(this.settled.get(id)??0)+dt:0;this.settled.set(id,duration);
      if(duration>=.4){this.collectedIds.add(id);this.world.retireObject(id);this.reason=`已回收 ${this.collected} / ${this.total} 块灵石。`;}
    }
    if(this.collected===this.total){
      this.status='success';this.completed.add(this.roomIndex);
      this.reason=this.roomIndex===EXPEDITION_ROOMS.length-1?'全部遗迹已点亮。你创造的力量，还有更多用法。':'本区灵石已回收。带上同一组能力，前往下一区域。';
      this.runtime.stopAll();this.runtime.paused=true;
    }
    this.syncAvatar();
  }
  private fail(reason:string){this.status='failed';this.reason=reason;this.runtime.stopAll();this.runtime.paused=true;}
  private syncAvatar(){
    this.avatar.position.copy(this.world.caster.root.position);this.avatar.quaternion.copy(this.world.caster.root.quaternion);
  }
  private own<T extends {dispose():void}>(resource:T){this.resources.add(resource);return resource;}
  private rebuildDecoration(){
    this.decoration.clear();this.avatar.clear();this.cursor.clear();for(const resource of this.resources)resource.dispose();this.resources.clear();
    this.decoration.visible=this.avatar.visible=true;this.cursor.visible=false;
    const stone=this.own(new THREE.MeshStandardMaterial({color:0x3e515b,roughness:.95}));
    const dark=this.own(new THREE.MeshStandardMaterial({color:0x152b36,roughness:.75}));
    const glow=this.own(new THREE.MeshBasicMaterial({color:0x66f2ce}));
    const gold=this.own(new THREE.MeshBasicMaterial({color:0xf3c474}));
    const mesh=(geometry:THREE.BufferGeometry,material:THREE.Material,parent:THREE.Object3D,position:Point=[0,0,0])=>{
      const item=new THREE.Mesh(this.own(geometry),material);item.position.fromArray(position);item.castShadow=item.receiveShadow=true;parent.add(item);return item;
    };
    // The visible walkable surface shares the real collider height. Raised
    // decorative slabs otherwise hide valid effects just above the ground.
    // Offset only coplanar paving depth, not the physical surface or spells.
    const pavingMaterial=this.own(stone.clone());
    pavingMaterial.polygonOffset=true;pavingMaterial.polygonOffsetFactor=0;pavingMaterial.polygonOffsetUnits=-4;
    const slabHeight=.035,floorTop=this.world.api.get('ground')!.bounds.max.y;
    const paving=this.own(new THREE.InstancedMesh(this.own(new THREE.BoxGeometry(1.96,slabHeight,1.96)),pavingMaterial,63));
    paving.name='courtyard-paving';paving.castShadow=paving.receiveShadow=true;
    const slabTransform=new THREE.Matrix4();let slabIndex=0;
    for(let x=-8;x<=8;x+=2)for(let z=-6;z<=6;z+=2){
      paving.setMatrixAt(slabIndex++,slabTransform.makeTranslation(x,floorTop-slabHeight/2,z));
    }
    paving.instanceMatrix.needsUpdate=true;this.decoration.add(paving);
    for(const x of [-9,9])mesh(new THREE.BoxGeometry(.16,.12,14.1),dark,this.decoration,[x,.03,0]);
    for(const z of [-7,7])mesh(new THREE.BoxGeometry(18.1,.12,.16),dark,this.decoration,[0,.03,z]);
    // Receiver rings are scoring scenery only; no destination or objective is exposed to spells.
    const [gx,gz]=this.room.goal;
    const discMaterial=this.own(new THREE.MeshBasicMaterial({color:0x42a994,transparent:true,opacity:.22,depthWrite:false,side:THREE.DoubleSide}));
    mesh(new THREE.CircleGeometry(this.room.radius,64),discMaterial,this.decoration,[gx,.03,gz]).rotation.x=-Math.PI/2;
    for(const radius of [this.room.radius,this.room.radius+.18])mesh(new THREE.TorusGeometry(radius,.025,6,80),glow,this.decoration,[gx,.055,gz]).rotation.x=Math.PI/2;
    for(let i=0;i<8;i++){
      const angle=i*Math.PI/4,r=this.room.radius+.32;
      const glyph=mesh(new THREE.BoxGeometry(.18,.035,.35),glow,this.decoration,[gx+Math.cos(angle)*r,.045,gz+Math.sin(angle)*r]);glyph.rotation.y=-angle;
    }
    // Broken perimeter columns are outside the arena and do not pretend to be interactive obstacles.
    for(const [x,z,height] of [[-10,-6,3.5],[10,-6,4.2],[-10,6,2.7],[10,6,2.1]] as const){
      mesh(new THREE.CylinderGeometry(.45,.6,height,6),stone,this.decoration,[x,height/2-.35,z]);
      mesh(new THREE.CylinderGeometry(.63,.63,.14,6),dark,this.decoration,[x,height-.3,z]);
      mesh(new THREE.BoxGeometry(.06,height*.55,.03),glow,this.decoration,[x,height*.5,z+.46]);
    }
    for(let i=0;i<this.total;i++){
      const root=this.world.objectMesh(`stone-${i+1}`)!;
      const edges=new THREE.LineSegments(this.own(new THREE.EdgesGeometry(this.own(new THREE.BoxGeometry(.91,.91,.91)))),this.own(new THREE.LineBasicMaterial({color:0xb6ffe4})));
      root.add(edges);
      mesh(new THREE.OctahedronGeometry(.24),glow,root,[0,.455,0]);
    }
    const relic=this.world.objectMesh('relic')!;
    // Reskin only this game's post. The static plinth and articulated assembly
    // stay on the exact transforms used by the real anchor and dynamic body.
    const assembly=relic.getObjectByName('supported-post')!;
    relic.traverse(object=>{if(object instanceof THREE.Mesh)object.visible=false;});
    const dimensions=postDimensions([1.2,2,1.2]);
    const relicStone=this.own(new THREE.MeshStandardMaterial({color:0x657570,roughness:.82,metalness:.12}));
    const rim=this.own(new THREE.MeshStandardMaterial({color:0x8c7851,roughness:.52,metalness:.55}));
    mesh(new THREE.CylinderGeometry(dimensions.baseRadius,dimensions.baseRadius,dimensions.baseHeight,6),relicStone,relic,[0,-1+dimensions.baseHeight/2,0]).name='relic-plinth';
    mesh(new THREE.CylinderGeometry(dimensions.rodRadius,dimensions.rodRadius,dimensions.rodHeight,8),rim,assembly,[0,dimensions.pivotY+dimensions.rodHeight/2,0]).name='relic-support';
    const targetBottom=1-dimensions.targetHeight,targetCenter=1-dimensions.targetHeight/2;
    const crystal=mesh(new THREE.OctahedronGeometry(dimensions.targetRadius*.64),gold,assembly,[0,targetCenter,0]);
    crystal.scale.y=1.7;crystal.name='relic-crystal';
    for(const y of [targetBottom+.05,.95])mesh(new THREE.CylinderGeometry(dimensions.targetRadius,dimensions.targetRadius,.1,6),relicStone,assembly,[0,y,0]);
    for(let i=0;i<6;i++){
      const angle=i*Math.PI/3,radius=dimensions.targetRadius-.055;
      mesh(new THREE.BoxGeometry(.075,dimensions.targetHeight-.15,.075),relicStone,assembly,[Math.cos(angle)*radius,targetCenter,Math.sin(angle)*radius]);
    }
    const halo=mesh(new THREE.TorusGeometry(.7,.025,6,48),gold,relic,[0,-.95,0]);halo.rotation.x=Math.PI/2;
    // A compact cloaked explorer gives movement and facing a readable silhouette.
    const coat=this.own(new THREE.MeshStandardMaterial({color:0x153c4c,roughness:.65}));
    const hood=this.own(new THREE.MeshStandardMaterial({color:0x547780,roughness:.8}));
    mesh(new THREE.CylinderGeometry(.22,.43,1.1,8),coat,this.avatar,[0,.66,0]);
    mesh(new THREE.SphereGeometry(.28,16,12),hood,this.avatar,[0,1.47,0]);
    mesh(new THREE.BoxGeometry(.30,.075,.08),glow,this.avatar,[0,1.47,.25]);
    mesh(new THREE.CylinderGeometry(.035,.035,1.35,8),dark,this.avatar,[.45,.7,.15]);
    mesh(new THREE.OctahedronGeometry(.15),gold,this.avatar,[.45,1.46,.15]);
    const foot=mesh(new THREE.RingGeometry(.4,.45,48),glow,this.avatar,[0,.04,0]);foot.rotation.x=-Math.PI/2;
    const aimMaterial=this.own(new THREE.MeshBasicMaterial({color:0xf5e4b1,transparent:true,opacity:.85,side:THREE.DoubleSide,depthWrite:false}));
    mesh(new THREE.RingGeometry(.26,.30,32),aimMaterial,this.cursor).rotation.x=-Math.PI/2;
    for(const [x,z] of [[-.42,0],[.42,0],[0,-.42],[0,.42]])mesh(new THREE.BoxGeometry(x===0?.035:.14,.025,z===0?.035:.14),aimMaterial,this.cursor,[x!,0,z!]);
  }
  dispose(){this.leave();for(const group of [this.decoration,this.avatar,this.cursor])group.removeFromParent();for(const resource of this.resources)resource.dispose();this.resources.clear();}
}
