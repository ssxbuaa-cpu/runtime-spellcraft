import {test,expect} from '@playwright/test';
import {runExperiment} from '../server/agent/experiments.ts';
import type {Program} from '../src/runtime/program.ts';

// Handwritten native probes exercise actual Quarks batches, not model quality.
function geometryProbe(helper:boolean,replace=false):Program{return {version:4,name:'Handwritten dynamic geometry probe',config:{helper,replace},source:`
const geometry=own(new THREE.PlaneGeometry(2,2));geometry.deleteAttribute('normal');
const updater=config.helper?world.engineering.dynamicGeometry(geometry):null;
const material=own(new THREE.MeshStandardMaterial({color:0x3399aa,roughness:.6,side:THREE.DoubleSide}));
let system,changed=false;
const behavior={type:'geometry-probe',initialize(p){p.position.set(0,2,0);},update(){},frameUpdate(){
  if(changed)return;changed=true;
  if(config.replace)geometry.setAttribute('position',geometry.getAttribute('position').clone());
  const position=geometry.getAttribute('position');for(let i=0;i<position.count;i++)position.setZ(i,position.getX(i));
  if(updater)updater.commit();else{position.needsUpdate=true;geometry.computeVertexNormals();}
  const renderer=system._renderer,batch=renderer.batches[renderer.systemToBatchIndex.get(system)];
  const batchPosition=batch.geometry.getAttribute('position'),batchNormal=batch.geometry.getAttribute('normal');
  system.emitter.userData.probe={samePosition:position===batchPosition,sameNormal:geometry.getAttribute('normal')===batchNormal,
    sourceNormal:!!geometry.getAttribute('normal'),batchNormal:!!batchNormal,
    normal:batchNormal?[batchNormal.getX(0),batchNormal.getY(0),batchNormal.getZ(0)]:null,
    renderedZ:batchPosition.getZ(0),sourceZ:position.getZ(0)};
},reset(){},clone(){return this;},toJSON(){return {type:this.type};}};
system=new Q.ParticleSystem({material,instancingGeometry:geometry,renderMode:Q.RenderMode.Mesh,shape:new Q.PointEmitter(),
  duration:1,looping:false,autoDestroy:true,worldSpace:true,startLife:new Q.ConstantValue(1),startSpeed:new Q.ConstantValue(0),startSize:new Q.ConstantValue(1),
  startColor:new Q.ConstantColor(new Q.Vector4(1,1,1,1)),startRotation:new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),new Q.ConstantValue(0)),
  emissionOverTime:new Q.ConstantValue(0),emissionBursts:[{time:0,count:new Q.ConstantValue(1),cycle:1,interval:1,probability:1}],behaviors:[behavior]});return system;`};}

test('construction experiment retains dynamic Quarks geometry bindings and reports replacements',async({},info)=>{
  const observation={samples:[{time:.1,camera:{position:[4,4,7] as [number,number,number],target:[0,2,0] as [number,number,number],relativeTo:'world' as const},reason:'handwritten actual batch attribute check'}]};
  const measured=async(helper:boolean,replace:boolean)=>runExperiment({purpose:'Handwritten geometry binding experiment',program:geometryProbe(helper,replace),observation},info.outputPath(`${helper}-${replace}`),new AbortController().signal);
  const original=await measured(false,false),replaced=await measured(false,true),prepared=await measured(true,false),rejected=await measured(true,true);
  const value=(result:typeof original)=>(result.result.frames as any[])[0].systems[0].measurement.value;
  expect(value(original)).toMatchObject({sourceNormal:true,batchNormal:false,samePosition:true,sameNormal:false});
  expect(value(replaced)).toMatchObject({samePosition:false,sourceZ:-1,renderedZ:0});
  expect(value(prepared)).toMatchObject({samePosition:true,sameNormal:true,sourceZ:-1,renderedZ:-1});
  expect(value(prepared).normal[0]).toBeCloseTo(-Math.SQRT1_2,6);expect(value(prepared).normal[2]).toBeCloseTo(Math.SQRT1_2,6);
  expect(prepared.result.passed).toBe(true);expect(prepared.images).toHaveLength(2);
  const facts=(result:typeof original)=>(result.result.frames as any[])[0].systems[0].geometryFacts;
  expect(facts(prepared)).toMatchObject({bufferSource:'registered-render-batch',triangles:2,indexedComponents:1,bindings:{position:true,normal:true},degenerateTriangles:0});
  expect(facts(prepared).area).toBeCloseTo(4*Math.SQRT2,6);
  expect(facts(replaced)).toMatchObject({bindings:{position:false},bounds:{min:[-1,-1,0],max:[1,1,0]}});
  expect(rejected.result).toMatchObject({passed:false,status:'error'});expect(rejected.result.error).toContain('position binding');
});
