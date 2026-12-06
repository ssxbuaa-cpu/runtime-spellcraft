import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {AdditiveBlending,NormalBlending} from 'three';
import {runSkill,type SkillRequest} from '../server/agent/skills.ts';
import {sourceHash} from '../server/agent/patch.ts';
import type {Program} from '../src/runtime/program.ts';
import {EngineeringArchive,engineeringRecipe} from '../server/agent/engineeringEvidence.ts';

// Handwritten native engineering fixture. These controlled colors are not a
// model response or a general color/readability quality threshold.
const source=`
const c=n=>new Q.ConstantValue(n),root=new THREE.Group(),started=world.time;
root.position.set(-4,2,4);
const geometry=own(new THREE.PlaneGeometry(3,3));
function layer(name,rgb,additive,depth){
  let updates=0;
  const material=own(new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,
    depthWrite:false,toneMapped:false,blending:additive?THREE.AdditiveBlending:THREE.NormalBlending}));
  const system=new Q.ParticleSystem({duration:.05,looping:false,autoDestroy:true,worldSpace:false,
    material,instancingGeometry:geometry,renderMode:Q.RenderMode.Mesh,renderOrder:additive?1:0,
    shape:new Q.SphereEmitter({radius:0}),startLife:c(1.2),startSpeed:c(0),startSize:c(1),
    startRotation:new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),c(0)),
    startColor:new Q.ConstantColor(new Q.Vector4(rgb[0],rgb[1],rgb[2],1)),emissionOverTime:c(0),
    emissionBursts:[{time:0,count:c(1),cycle:1,interval:0,probability:1}]});
  system.addBehavior({type:'Handwritten color skill motion',initialize(){},frameUpdate(){},update(p){
    const t=world.time-started;updates++;
    p.position.set(Math.sin(t)*.5,0,depth);p.velocity.set(0,0,0);
    p.color.w=Math.max(0,Math.min(1,(1.2-t)/.3));
    system.emitter.userData.probe={updates,elapsed:t,position:p.position.toArray()};
  }});
  system.emitter.name=name;root.add(system.emitter);
}
layer('colored-body',[.02,.6,.25],false,0);
layer('light-overlay',[config.energy,config.energy,config.energy],true,.02);
return root;`;
const candidate=(energy:number):Program=>({version:4,name:'Handwritten color separation fixture',source,config:{energy}});
const request=(energy:number):SkillRequest=>({id:'color-separation',operation:'diagnose',systems:[0,1],
  purpose:'Handwritten full/background/isolated rendering regression, not aesthetic acceptance',program:candidate(energy),
  observation:{samples:[.25,.75,1.5].map(time=>({time,camera:{position:[-4,3,10],target:[-4,2,4],relativeTo:'world'},reason:'Controlled layer energy change; retain native motion and natural end'}))},
});

test('saved skill conditions retest changed native code and preserve the original evidence',async({},info)=>{
  const original=candidate(1),changed={...original,source:source.replace('Math.sin(t)*.5','Math.sin(t)*1.5')};
  const hash=sourceHash(original.source),changedHash=sourceHash(changed.source),skill=request(1);
  if(skill.operation!=='diagnose')throw Error('handwritten diagnosis fixture');
  skill.program={draftHash:hash};
  const action={verdict:'skill' as const,summary:'handwritten temporal regression',skill};
  const before=await runSkill(skill,info.outputPath('original'),new AbortController().signal,{draft:{hash,program:original}});
  const archive=new EngineeringArchive([{receipt:{id:'original',draftHash:hash,recipe:engineeringRecipe(action),result:before.result},images:before.images}]);
  const repeat=archive.repeat('original',changedHash);
  if(repeat.verdict!=='skill')throw Error('expected original skill');
  const after=await runSkill(repeat.skill,info.outputPath('changed'),new AbortController().signal,{...archive.conditions('original'),draft:{hash:changedHash,program:changed}});
  expect(after.result).toMatchObject({passed:true,experiment:{sourceHash:changedHash,draftHash:changedHash,evidenceUse:'diagnostic-only'}});
  expect(before.result).toMatchObject({experiment:{sourceHash:hash}});
  const a=before.result.frames as any[],b=after.result.frames as any[];
  expect(a.map(frame=>[frame.time,frame.requestedTime,frame.diagnostic])).toEqual(b.map(frame=>[frame.time,frame.requestedTime,frame.diagnostic]));
  // Particle evidence is in world space; the fixture emitter is at x=-4.
  expect(b[0].systems[0].particles[0].position[0]+4).toBeCloseTo(3*(a[0].systems[0].particles[0].position[0]+4),5);
  expect(before.images[0]!.dataUrl).not.toBe(after.images[0]!.dataUrl);
  const records=await Promise.all(['original','changed'].map(async part=>JSON.parse(await readFile(info.outputPath(part,'experiment.json'),'utf8'))));
  expect(records.map(record=>record.program.source)).toEqual([original.source,changed.source]);
  expect(records[0].observation).toEqual(records[1].observation);
});

test('color skill isolates and retests a native two-layer rendering change while preserving motion and lifecycle',async({},info)=>{
  const signal=new AbortController().signal;
  const before=await runSkill(request(18),info.outputPath('saturated'),signal);
  const after=await runSkill(request(.05),info.outputPath('reduced-energy'),signal);
  for(const response of [before,after]){
    expect(response.result).toMatchObject({passed:true,status:'finished',naturalCompletion:{observed:true},experiment:{evidenceUse:'diagnostic-only'},cleanup:{visuals:0,batches:0}});
    expect(response.images).toHaveLength(15);
    const allFrames=response.result.frames as any[],frames=allFrames.filter(frame=>frame.role==='diagnostic'),diagnosis=response.result.diagnosis as any;
    expect(frames).toHaveLength(12);expect(allFrames.filter(frame=>frame.role==='player')).toHaveLength(3);
    expect(diagnosis.measurements.map((frame:any)=>frame.condition)).toEqual(Array(3).fill(['composite','background','isolated','isolated']).flat());
    for(let base=0;base<frames.length;base+=4){
      const captures=frames.slice(base,base+4);
      expect(new Set(captures.map(frame=>frame.time)).size).toBe(1);
      expect(new Set(captures.map(frame=>JSON.stringify([frame.camera.position,frame.camera.target,frame.camera.projection]))).size).toBe(1);
      // Camera-only isolation neither steps the behavior nor changes particles.
      expect(captures.map(frame=>frame.systems.map((system:any)=>system.measurement))).toEqual(Array(4).fill(captures[0].systems.map((system:any)=>system.measurement)));
      expect(captures[1].diagnostic.systems).toEqual([]);
      expect(captures[2].diagnostic.systems).toEqual([0]);
      expect(captures[3].diagnostic.systems).toEqual([1]);
    }
    const materials=(response.result.renderResources as any).materials;
    const first=diagnosis.materialFacts.filter((fact:any)=>fact.frame===allFrames.indexOf(frames[0]));
    expect(first.map((fact:any)=>fact.name)).toEqual(['colored-body','light-overlay']);
    expect(first.map((fact:any)=>materials.find((material:any)=>material.id===fact.effectiveMaterials[0]).properties.blending)).toEqual([NormalBlending,AdditiveBlending]);
    expect(first.every((fact:any)=>typeof fact.requestedMaterial==='string')).toBe(true);
    expect(frames[4].systems[0].measurement.value.updates).toBeGreaterThan(frames[0].systems[0].measurement.value.updates);
    expect(frames[0].pixelStatistics.pixels).toBe(frames[0].camera.raster.width*frames[0].camera.raster.height);
    expect(diagnosis).not.toHaveProperty('passed');
  }
  const a=before.result.frames as any[],b=after.result.frames as any[];
  expect(before.result.elapsed).toBe(after.result.elapsed);
  expect(before.result.stepFacts).toEqual(after.result.stepFacts);
  expect(a.map(frame=>frame.systems.map((system:any)=>({name:system.name,count:system.count,measurement:system.measurement,positions:system.particles.map((particle:any)=>particle.position)}))))
    .toEqual(b.map(frame=>frame.systems.map((system:any)=>({name:system.name,count:system.count,measurement:system.measurement,positions:system.particles.map((particle:any)=>particle.position)}))));
  expect(a[0].systems[1].particles[0].color[0]).toBe(18);
  expect(b[0].systems[1].particles[0].color[0]).toBe(.05);
  // This fixture predicts clipping from its known energy change. It does not
  // define an acceptable whiteness or saturation threshold for generated work.
  expect(a[0].pixelStatistics.nearWhiteFraction-b[0].pixelStatistics.nearWhiteFraction).toBeGreaterThan(.01);
  expect(a[0].pixelStatistics.meanRGB).not.toEqual(b[0].pixelStatistics.meanRGB);
  const diagnosticImages=(response:typeof before)=>response.images.filter((_,index)=>(response.result.images as any[])[index].role==='diagnostic');
  const beforeDiagnostic=diagnosticImages(before),afterDiagnostic=diagnosticImages(after);
  expect(beforeDiagnostic.slice(0,4).map((image,index)=>image.dataUrl===afterDiagnostic[index]!.dataUrl)).toEqual([false,true,true,false]);
  const archived=await Promise.all(['saturated','reduced-energy'].map(async directory=>JSON.parse(await readFile(info.outputPath(directory,'experiment.json'),'utf8'))));
  expect(archived.map(record=>record.sourceHash)).toEqual([sourceHash(source),sourceHash(source)]);
  expect(archived[0].programHash).not.toBe(archived[1].programHash);
});
