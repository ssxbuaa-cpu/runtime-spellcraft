import type {Program} from '../runtime/program.ts';

/** Handwritten playable demonstrations. Never model responses, agent templates or
 * evidence of generation quality; these programs only read ordinary world input. */
const common=`
const c=n=>new Q.ConstantValue(n),root=new THREE.Group();
const cast=world.cast,caster=world.get(cast.casterId);
if(!caster)throw Error('施法主体不存在');
const target=cast.targetId?world.get(cast.targetId):null;
const aim=cast.point??target?.position;
const origin=new THREE.Vector3().copy(caster.position);
const forward=new THREE.Vector3().copy(caster.forward);forward.y=0;
if(forward.lengthSq()<.001)forward.set(1,0,0);forward.normalize();
const direction=aim?new THREE.Vector3().copy(aim).sub(origin):forward.clone();direction.y=0;
if(direction.lengthSq()<.001)direction.copy(forward);direction.normalize();
const material=own(new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending}));
function particles(name,geometry,count,life,paint,frame){
  let index=0;
  const behavior={type:name,initialize(p){p.demoIndex=index++;},frameUpdate(dt){if(frame)frame(dt);},
    update(p,dt){paint(p,p.age+dt,p.demoIndex);p.velocity.set(0,0,0);},reset(){index=0;},toJSON(){return {type:name};},clone(){return this;}};
  const system=new Q.ParticleSystem({material,instancingGeometry:geometry,renderMode:Q.RenderMode.Mesh,
    shape:new Q.SphereEmitter({radius:0}),duration:.04,looping:false,autoDestroy:true,worldSpace:true,
    emissionOverTime:c(0),emissionBursts:[{time:0,count:c(count),cycle:1,interval:.1,probability:1}],
    startLife:c(life),startSpeed:c(0),startSize:c(1),startColor:new Q.ConstantColor(new Q.Vector4(1,1,1,1)),
    startRotation:new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),c(0)),behaviors:[behavior]});
  system.emitter.name=name;root.add(system.emitter);return system;
}
const yaw=(p,angle)=>p.rotation.setFromAxisAngle(new Q.Vector3(0,1,0),angle);
const ring=(inner,outer,start=0,length=Math.PI*2)=>own(new THREE.RingGeometry(inner,outer,80,1,start,length).rotateX(-Math.PI/2));
`;

export const pulseSpell:Program={version:4,name:'逐风脉冲',config:{speed:10,impulse:8.5},source:common+`
const center=origin.clone().addScaledVector(direction,.55);center.y+=.85;
const angle=Math.atan2(-direction.z,direction.x),heading=direction.clone();
let elapsed=0,impactAt=-1;
function advance(dt){
  elapsed+=dt;if(impactAt>=0||elapsed>.9)return;
  const next=center.clone().addScaledVector(heading,config.speed*dt);
  const hit=world.sweepSphere(center,next,.45,{exclude:[cast.casterId]});
  if(hit){
    center.copy(hit.center);impactAt=elapsed;
    const body=world.physics.getCollider(hit.colliderHandle)?.parent();
    const impulse=body?.isDynamic()?{x:heading.x*body.mass()*config.impulse,y:body.mass()*.25,z:heading.z*body.mass()*config.impulse}:undefined;
    world.impact(hit,{tag:'逐风脉冲',...(impulse?{impulse}:{})});
  }else center.copy(next);
}
particles('推进弧面',ring(.82,1.05,-1.28,2.56),3,1.2,(p,t,i)=>{
  const hit=impactAt>=0,fade=hit?Math.max(0,1-(elapsed-impactAt)/.3):Math.max(0,1-(t-.75)/.4);
  const scale=hit?1+(elapsed-impactAt)*4:1+i*.1;
  p.position.copy(center).addScaledVector(heading,-i*.26);p.position.y+=i*.025;
  p.size.set(scale,1,scale);yaw(p,angle);p.color.set(.16,1.45,1.05,fade*(1-i*.23));
},advance);
particles('风痕',own(new THREE.OctahedronGeometry(.06)),24,1.2,(p,t,i)=>{
  const back=(i%8)*.19,side=(Math.floor(i/8)-1)*.55,fade=Math.max(0,1-t/1.2);
  p.position.copy(center).addScaledVector(heading,-back);
  p.position.x+=-heading.z*side;p.position.z+=heading.x*side;p.position.y+=.1*Math.sin(i*2+t*16);
  p.size.set(1.9,1,1);yaw(p,angle);p.color.set(.35,1.1,.9,fade*.7);
});
return root;`};

export const vortexSpell:Program={version:4,name:'星环引力',config:{radius:3.3,duration:2.2},source:common+`
const focus=aim?new THREE.Vector3().copy(aim):origin.clone().addScaledVector(direction,4);
focus.y=(target?target.bounds.min.y:focus.y)+.12;
let elapsed=0;
function attract(dt){
  elapsed+=dt;if(elapsed>config.duration-.25)return;
  for(const object of world.objects()){
    if(!object.dynamic||!object.collidable||object.id===cast.casterId)continue;
    const middle=new THREE.Vector3().addVectors(object.bounds.min,object.bounds.max).multiplyScalar(.5);
    const delta=new THREE.Vector3(focus.x-middle.x,0,focus.z-middle.z),distance=delta.length();
    if(distance>config.radius||distance<.06||Math.abs(middle.y-focus.y)>config.radius)continue;
    const hit=world.raycast({x:middle.x,y:object.bounds.max.y+1,z:middle.z},middle,{ids:[object.id]});
    const body=hit&&world.physics.getCollider(hit.colliderHandle)?.parent();if(!body?.isDynamic())continue;
    const blocked=world.raycast({x:focus.x,y:middle.y,z:focus.z},middle,{exclude:[cast.casterId]});
    if(blocked&&blocked.objectId!==object.id)continue;
    delta.divideScalar(distance);const v=body.linvel(),radial=v.x*delta.x+v.z*delta.z;
    const acceleration=Math.max(-8,Math.min(18,distance*11-radial*5));
    const strength=Math.min(1,elapsed/.2)*Math.min(1,(config.duration-.25-elapsed)/.2);
    body.applyImpulse({x:delta.x*acceleration*body.mass()*dt*strength,y:0,z:delta.z*acceleration*body.mass()*dt*strength},true);
  }
}
const fade=t=>Math.min(1,t/.18)*Math.max(0,Math.min(1,(config.duration-t)/.35));
particles('引力场边缘',ring(.97,1),2,config.duration,(p,t,i)=>{
  const radius=i===0?config.radius:config.radius*(.72+.06*Math.sin(t*5));
  p.position.copy(focus);p.position.y+=i*.04;p.size.set(radius,1,radius);yaw(p,t*.7);
  p.color.set(1.35,.72,.22,fade(t)*(i===0?.65:.32));
},attract);
particles('回旋流线',ring(.87,1,-.2,2.4),6,config.duration,(p,t,i)=>{
  const radius=.45+((i/6+t*.35)%1)*2.65;
  p.position.copy(focus);p.position.y+=.12+(1-radius/config.radius)*.35;p.size.set(radius,1,radius);
  yaw(p,-t*2.2+i*2.399);p.color.set(1.5,.65,.13,fade(t)*(.35+.4*(1-radius/config.radius)));
});
particles('星尘',own(new THREE.OctahedronGeometry(.055)),28,config.duration,(p,t,i)=>{
  const progress=(i/28+t*.32)%1,radius=config.radius*(1-progress),a=i*2.399+t*2.8;
  p.position.set(focus.x+Math.cos(a)*radius,focus.y+.1+progress*.65,focus.z+Math.sin(a)*radius);
  p.size.setScalar(.7+progress*.7);yaw(p,a);p.color.set(1.6,.9,.35,fade(t)*(.4+progress*.6));
});
return root;`};

export const demoSpells=[
  {id:'pulse',program:pulseSpell,prompt:'朝施法指向发射一道青绿色风力脉冲，碰到物体就停止并将动态物体向前推开，墙会挡住它；没有指向时向施法者前方释放。'},
  {id:'vortex',program:vortexSpell,prompt:'在指向的位置形成持续约两秒的金色引力旋涡，将周围可推动物体拉向中心，实体障碍会阻断吸引；没有指向时在施法者前方形成。'},
] as const;
