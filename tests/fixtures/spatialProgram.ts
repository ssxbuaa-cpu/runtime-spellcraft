import type {Program} from '../../src/runtime/program.ts';
import {visualResources} from '../../src/runtime/visualExample.ts';

// Handwritten interface probe, not a model response or a production spell template.
// Its chosen rule places a marker above an object or at an explicit world point.
export const spatialProgram:Program={version:4,name:'空间关系 · 手写测试探针',config:{reference:'target',height:3,follow:false,report:false},source:visualResources+`
function placement(){
  if(config.reference==='point'){
    if(!world.cast.point)throw Error('需要空间点');
    return new THREE.Vector3().copy(world.cast.point);
  }
  const id=config.reference==='caster'?world.cast.casterId:world.cast.targetId;
  const object=id?world.get(id):null;
  if(!object)throw Error('需要指向对象');
  return new THREE.Vector3((object.bounds.min.x+object.bounds.max.x)/2,
    object.bounds.max.y+config.height,(object.bounds.min.z+object.bounds.max.z)/2);
}
const locked=placement();let reported=false;
function motion(){return {type:'SpatialProbe',initialize(p){p.position.copy(locked);},
  frameUpdate(){},update(p){
    p.position.copy(config.follow?placement():locked);p.velocity.set(0,0,0);
    if(config.report&&!reported){
      reported=true;
      const hit=world.raycast(p.position,p.position.clone().add(new THREE.Vector3(0,-100,0)));
      if(hit)world.impact(hit,{tag:'spatial-probe'});
    }
  },reset(){},clone(){return motion();},toJSON(){return {type:'SpatialProbe'};}};}
return new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:true,
  duration:.02,looping:false,autoDestroy:true,shape:new Q.SphereEmitter({radius:0}),
  emissionOverTime:new Q.ConstantValue(0),emissionBursts:[{time:0,count:new Q.ConstantValue(1),cycle:1,interval:0,probability:1}],
  startLife:new Q.ConstantValue(.4),startSpeed:new Q.ConstantValue(0),startSize:new Q.ConstantValue(.2),behaviors:[motion()]});
`};
