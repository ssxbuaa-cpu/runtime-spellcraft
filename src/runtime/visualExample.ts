import type {Program} from './program.ts';
export const visualResources = `
const geometry=shared('quarks:plane',()=>new THREE.PlaneGeometry(1,1));
const texture=shared('quarks:sprite',()=>{
  const size=32,data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*4,r=Math.hypot((x+.5)/size*2-1,(y+.5)/size*2-1);
    data[i]=data[i+1]=data[i+2]=255;data[i+3]=Math.round(Math.max(0,1-r)**2*255);
  }
  const t=new THREE.DataTexture(data,size,size);t.needsUpdate=true;return t;
});
const material=shared('quarks:basic',()=>new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false}));
`;


// Handwritten native test composition; not a model response.
export const quarksComposition:Program={version:4,name:'Quarks 原生组合',config:{rate:35},source:visualResources+`
const group=new THREE.Group();
const curve=()=>new Q.PiecewiseBezier([[new Q.Bezier(1,1,.5,0),0]]);
const trail=new Q.ParticleSystem({material,instancingGeometry:geometry,duration:.2,looping:false,autoDestroy:true,worldSpace:true,
  onlyUsedByOther:true,renderMode:Q.RenderMode.Trail,
  rendererEmitterSettings:{startLength:new Q.ConstantValue(14),followLocalOrigin:false},
  startLife:new Q.ConstantValue(.7),startSize:new Q.ConstantValue(.1),startSpeed:new Q.ConstantValue(.3),
  startColor:new Q.ConstantColor(new Q.Vector4(.1,.6,1,1)),emissionOverTime:new Q.ConstantValue(30),
  behaviors:[new Q.WidthOverLength(curve()),new Q.ApplyForce(new Q.Vector3(0,-1,0),new Q.ConstantValue(.4))]});
const mesh=shared('quarks:tetra',()=>new THREE.TetrahedronGeometry(.12));
const main=new Q.ParticleSystem({material,instancingGeometry:mesh,duration:3,looping:false,autoDestroy:true,worldSpace:true,
  shape:new Q.ConeEmitter({radius:.3,angle:.5}),renderMode:Q.RenderMode.Mesh,
  startLife:new Q.IntervalValue(1,2),startSpeed:new Q.IntervalValue(1,2),startSize:new Q.ConstantValue(1),
  startRotation:new Q.RandomQuatGenerator(),emissionOverTime:new Q.ConstantValue(config.rate??35),
  startColor:new Q.ColorRange(new Q.Vector4(1,.2,.05,1),new Q.Vector4(.2,.5,1,1)),
  behaviors:[new Q.SizeOverLife(curve()),new Q.Rotation3DOverLife(new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),new Q.ConstantValue(2)))]});
main.emitter.rotation.x=-Math.PI/2;
main.addBehavior(new Q.EmitSubParticleSystem(main,true,trail.emitter,Q.SubParticleEmitMode.Birth,1));
main.addEventListener('emitEnd',()=>{group.userData.ended=true;trail.endEmit();});
group.position.y=2;group.add(main.emitter,trail.emitter);return group;`};

// Handwritten native fixtures for tests; not injected into the model prompt.
export const QUARKS_SOURCE_EXAMPLE = visualResources + `
const c=n=>new Q.ConstantValue(n);
const system=new Q.ParticleSystem({duration:3,looping:false,autoDestroy:true,worldSpace:true,
  material,instancingGeometry:geometry,shape:new Q.ConeEmitter({radius:.12,angle:.2}),
  startLife:new Q.IntervalValue(1.2,1.8),startSpeed:new Q.IntervalValue(3.5,5),
  startSize:new Q.IntervalValue(.12,.18),emissionOverTime:c(config.rate??120),
  behaviors:[new Q.ApplyForce(new Q.Vector3(0,-1,0),c(4)),
    new Q.SizeOverLife(new Q.PiecewiseBezier([[new Q.Bezier(1,.8,.3,0),0]])),
    new Q.ColorOverLife(new Q.Gradient([[new Q.Vector3(.1,1,1),0],[new Q.Vector3(0,.3,.6),1]],[[1,0],[0,1]]))]});
system.emitter.position.y=3;
system.emitter.rotation.x=-Math.PI/2;
return system;`;

// One shared factory and Behavior definition cover motion, color, size, emission,
// lifecycle and events for any count. This is a handwritten test fixture.
export const MERGED_SOURCE_EXAMPLE=visualResources+`
const c=n=>new Q.ConstantValue(n),count=config.count??64;
function makeBehavior(offset){
  let next=0;
  return {type:'Wave',initialize(p){p.index=next++;},frameUpdate(){},reset(){next=0;},
    update(p,dt){
      const t=p.age+dt,u=Math.min(1,t/p.life),a=2*Math.PI*p.index/count;
      p.position.set(2*Math.cos(a+t),3+offset+.3*Math.sin(3*a-2*t),2*Math.sin(a+t));
      p.velocity.set(0,0,0);
      p.color.set(.1,.5+.5*Math.sin(a+t)**2,1,1-u);
      p.size.setScalar(.12*(1-u));
    },clone(){return makeBehavior(offset);},toJSON(){return {type:'Wave',offset};}};
}
function onEnd(e){e.particleSystem.emitter.userData.ended=true;}
function makeSystem(i){
  const s=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:false,
    duration:1,looping:false,autoDestroy:true,emissionOverTime:c(0),
    emissionBursts:[{time:0,count:c(count),cycle:1,interval:.1,probability:1}],
    startLife:c(4),startSpeed:c(0),startSize:c(.12),behaviors:[makeBehavior(i*.5)]});
  s.addEventListener('emitEnd',onEnd);return s;
}
const root=new THREE.Group();
for(let i=0;i<(config.groups??2);i++)root.add(makeSystem(i).emitter);
return root;`;
