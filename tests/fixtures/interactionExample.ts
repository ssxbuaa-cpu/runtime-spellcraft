import type {Program} from '../../src/runtime/program.ts';
import {visualResources} from '../../src/runtime/visualExample.ts';

// Handwritten interface experiment, never presented as an unmodified model response.
// The same source implements all three policies; they are data, not host dispatch.
export const interactionExample:Program={version:4,name:'场景交互 · 手写接口实验',config:{collision:'block',count:160,speed:4,origin:{x:-6,y:2,z:0},direction:{x:1,y:0,z:0}},source:visualResources+`
const c=n=>new Q.ConstantValue(n),root=new THREE.Group();
const center=new Q.Vector3().copy(config.origin),direction=new Q.Vector3().copy(config.direction).normalize(),next=new Q.Vector3();
let stopped=false,clock=0,index=0;
function fragments(){return {type:'FragmentContacts',initialize(p){p.drift=p.velocity.clone();p.velocity.set(0,0,0);},reset(){},clone(){return fragments();},toJSON(){return {type:'FragmentContacts'};},frameUpdate(){},
  update(p,dt){
    p.drift.y-=4*dt;
    const end=p.position.clone().addScaledVector(p.drift,dt);
    const hit=world.sweepSphere(p.position,end,.1,config.collision==='phase'?{kinds:['target']}:undefined);
    if(hit){
      const normal=new Q.Vector3(hit.normal.x,hit.normal.y,hit.normal.z);
      p.position.copy(hit.center).addScaledVector(normal,.002);
      const incoming=p.drift.dot(normal);if(incoming<0)p.drift.addScaledVector(normal,-1.45*incoming);
      p.drift.multiplyScalar(.8);
    }else p.position.copy(end);
    p.velocity.set(0,0,0);
  }};}
const burst=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:true,
  duration:.05,looping:false,autoDestroy:true,emissionOverTime:c(0),
  emissionBursts:[{time:0,count:c(110),cycle:1,interval:.1,probability:1}],
  shape:new Q.SphereEmitter({radius:.1}),startLife:new Q.IntervalValue(.6,1.2),
  startSpeed:new Q.IntervalValue(1,4),startSize:c(.2),startColor:new Q.ConstantColor(new Q.Vector4(1,.45,.05,1)),
  behaviors:[fragments(),
    new Q.ColorOverLife(new Q.Gradient([[new Q.Vector3(1,.5,.04),0],[new Q.Vector3(1,.1,.01),1]],[[1,0],[0,1]]))]});
burst.pause();
function motion(){return {type:'SharedFlight',initialize(p){p.sample=index++;},reset(){index=0;},clone(){return motion();},toJSON(){return {type:'SharedFlight'};},
  frameUpdate(dt){
    clock+=dt;if(stopped)return;
    next.copy(center).addScaledVector(direction,config.speed*dt);
    const filter=config.collision==='phase'?{kinds:['target']}:undefined;
    const hit=config.collision==='ghost'?null:world.sweepSphere(center,next,.3,filter);
    if(hit){
      world.impact(hit,{tag:config.collision==='phase'?'穿墙命中':'碰撞爆炸',damage:25});
      center.copy(hit.center);stopped=true;burst.emitter.position.copy(hit.point).addScaledVector(new Q.Vector3(hit.normal.x,hit.normal.y,hit.normal.z),.22);burst.restart();burst.emitter.updateWorldMatrix(true,false);
    }else center.copy(next);
    if(clock>=3.4&&!stopped){stopped=true;burst.play();burst.endEmit();}
  },
  update(p){
    if(stopped){p.age=p.life;return;}
    const a=p.sample*2.399963,r=.08+.22*Math.sqrt((p.sample+.5)/config.count),u=p.sample/config.count;
    p.position.set(center.x+r*Math.cos(a+clock*4),center.y+r*Math.sin(a+clock*4),center.z+(u-.5)*.5);
    p.velocity.set(0,0,0);p.color.set(1,.25+.6*u,.04,.9);p.size.setScalar(.13);
  }};}
const fire=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:true,duration:.05,looping:false,autoDestroy:true,
  emissionOverTime:c(0),emissionBursts:[{time:0,count:c(config.count),cycle:1,interval:.1,probability:1}],
  startLife:c(3.5),startSpeed:c(0),startSize:c(.13),behaviors:[motion()]});
root.add(fire.emitter,burst.emitter);return root;
`};

export const rigidExample:Program={version:4,name:'可选刚体 · 手写接口实验',source:`
const c=n=>new Q.ConstantValue(n);
const geometry=shared('rigid:box',()=>new THREE.BoxGeometry(.7,.7,.7));
const material=shared('rigid:material',()=>new THREE.MeshStandardMaterial({color:0x72c8ff,roughness:.3}));
const body=world.physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(-3,5,3).setLinvel(2,0,0).setCcdEnabled(true));
world.physics.createCollider(RAPIER.ColliderDesc.cuboid(.35,.35,.35).setRestitution(.75),body);
function follow(){return {type:'FollowBody',initialize(){},frameUpdate(){},reset(){},clone(){return follow();},toJSON(){return {type:'FollowBody'};},
  update(p){p.position.copy(body.translation());p.rotation.copy(body.rotation());p.velocity.set(0,0,0);}};}
return new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:true,renderMode:Q.RenderMode.Mesh,
  startRotation:new Q.RandomQuatGenerator(),duration:.05,looping:false,autoDestroy:true,emissionOverTime:c(0),
  emissionBursts:[{time:0,count:c(1),cycle:1,interval:.1,probability:1}],startLife:c(6),startSpeed:c(0),startSize:c(1),behaviors:[follow()]});
`};
