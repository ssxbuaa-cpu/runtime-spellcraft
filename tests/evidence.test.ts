import {expect,test} from 'vitest';
import {summarizeEvidence,packedEvidence,inspectEvidence,anchoredObservation,compareEvidence} from '../server/agent/evidence.ts';
import {review} from '../server/agent/contracts.ts';
import type {Camera} from '../server/agent/contracts.ts';
import {assessRun} from '../server/agent/checks.ts';
import {Box3,Matrix4,Quaternion,Scene,Vector3} from 'three';
import type {InstancedBufferGeometry} from 'three';
import * as Q from 'three.quarks';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import {MERGED_SOURCE_EXAMPLE,visualResources} from '../src/runtime/visualExample.ts';
import {inspectSystemState,renderEvidenceSampler,systemSampler,withDiagnosticVisibility} from '../src/runtime/AgentProbe.ts';
import {reviewImages} from '../server/agent/reviewImages.ts';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';

// Handwritten measurements exercise data presentation, not model visual judgment.
const particle=(x:number,size:number,alpha:number)=>({position:[x,0,0],size:[size,size,size],color:[2,1,.2,alpha],age:x,life:4});
const report={passed:true,frames:[
  {time:1,systems:[{index:7,name:'shape',count:2,material:{blending:2},particles:[particle(0,.1,.2),particle(2,.3,.8)]}]},
  {time:2,systems:[{index:7,name:'shape',count:1,particles:[particle(1,.2,.4)]}]},
  {time:3,systems:[]},
]};
test('image labels retain frame identity and actual camera without repeating the rendering protocol',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'image-label-'));
  const camera:Camera={position:[11,9,13],target:[0,2.6,0],relativeTo:'world'},view={id:'player-view-v1/workbench',rendering:{sun:{intensity:2},background:'#090f1b'}};
  try{
    // Handwritten PNG signature fixture exercises labels, not visual quality.
    await writeFile(join(directory,'frame-1.png'),Buffer.from([137,80,78,71,13,10,26,10]));
    const [image]=await reviewImages(directory,[{file:'frame-1.png',time:1,requestedTime:1,camera,reason:'handwritten observation',role:'player',sourceHash:'current-hash',revision:2,sceneId:'original-scene',view,
      resolvedCamera:{requested:camera,referenceFound:true,position:[11,9,13],target:[0,2.6,0],view}}],'batch');
    expect(image!.label).toContain('batch/frame-1.png');expect(image!.label).toContain('player-view-v1/workbench');
    expect(image!.label).toContain('current-hash');expect(image!.label).toContain('original-scene');expect(image!.label).toContain('"position":[11,9,13]');
    expect(image!.label).not.toContain('rendering');expect(image!.label).not.toContain('"requested"');
    const diagnostic={systems:[2],hideObjects:['occluder']};
    const [isolated]=await reviewImages(directory,[{file:'frame-1.png',time:1,requestedTime:1,camera,reason:'contribution',role:'diagnostic',diagnostic}],'batch');
    expect(isolated!.label).toContain(`渲染隔离 ${JSON.stringify(diagnostic)}`);expect(isolated!.label).toContain('非玩家验收');
    await expect(reviewImages(directory,[{file:'frame-1.png',time:1,requestedTime:1,camera,reason:'invalid',role:'player',diagnostic}],'batch')).rejects.toThrow('不能作为玩家视角');
  }finally{if(!relative(root,directory).startsWith('image-label-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});
test('revision sampling retains anchors once and comparison rejects shifted cameras, early ends and missing frames',()=>{
  const camera:Camera={position:[3,2,4],target:[0,0,0],relativeTo:'caster'};
  const initial={samples:[{time:1,camera,reason:'shape'},{time:2,camera,reason:'ending'}]};
  const supplement={samples:[{time:1,camera:{...camera},reason:'duplicate'},{time:3,camera,reason:'later'}]};
  expect(anchoredObservation(initial,supplement).samples.map(s=>s.time)).toEqual([1,2,3]);
  expect(initial.samples).toHaveLength(2);expect(supplement.samples).toHaveLength(2);
  const frame=(time:number)=>({requestedTime:time,time,status:'running',camera:{requested:camera,referenceFound:true,position:[3,2,4],target:[0,0,0]}});
  const before={id:'old',version:1,hash:'a',evidence:{passed:true,frames:[frame(1),frame(2)],images:[{file:'frame-1.png'},{file:'frame-2.png'}]}};
  const after={...structuredClone(before),id:'new',version:2,hash:'b'};
  const compare=()=>compareEvidence(before,after,initial)!;
  expect(compare().frames.map(f=>f.comparable)).toEqual([true,true]);
  expect(compare().frames[0]).toMatchObject({before:{image:'old/frame-1.png'},after:{image:'new/frame-1.png'}});
  before.evidence.frames[0]!.camera.position[0]=NaN;after.evidence.frames[0]!.camera.position[0]=NaN;
  expect(compare().frames[0]!.comparable).toBe(false);
  before.evidence.frames[0]!.camera.position[0]=3;
  after.evidence.frames[0]!.camera.position[0]=4;
  after.evidence.frames[1]!.time=1.5;
  expect(compare().frames.map(f=>f.comparable)).toEqual([false,false]);
  after.evidence.frames.pop();
  expect(compare().frames[1]!.after).toBeUndefined();
  expect(compareEvidence(undefined,after,initial)).toBeUndefined();
});
test('default evidence connects complete particle distributions with each sampled frame',()=>{
  const before=structuredClone(report),summary=summarizeEvidence(report) as any;
  expect(summary.frames[0].systems[0]).toMatchObject({index:7,material:{blending:2},statistics:{sampleCount:2,complete:true,
    position:{min:[0,0,0],max:[2,0,0],mean:[1,0,0]},size:{min:[.1,.1,.1],max:[.3,.3,.3],mean:[.2,.2,.2]},
    color:{mean:[2,1,.2,.5],min:[2,1,.2,.2],max:[2,1,.2,.8]},life:{mean:4}}});
  expect(summary.frames[0].systems[0]).not.toHaveProperty('particles');
  expect(summary.frames[1].systems[0].statistics.size).toEqual({mean:[.2,.2,.2]});
  expect(report).toEqual(before);
});

test('isolation supplements cannot replace an ordinary anchor or become a revision comparison',()=>{
  const camera:Camera={position:[3,2,4],target:[0,0,0],relativeTo:'world'};
  const sample={time:1,camera,reason:'baseline'},diagnostic={systems:[1,0],hideObjects:['b','a']};
  const anchors=anchoredObservation({samples:[sample]},{samples:[{...sample,diagnostic},{...sample,diagnostic:{systems:[0,1],hideObjects:['a','b']}}]});
  expect(anchors.samples).toHaveLength(2);expect(anchors.samples[0]).not.toHaveProperty('diagnostic');
  const frame={requestedTime:1,time:1,status:'running',role:'diagnostic',camera:{requested:camera,referenceFound:true,position:camera.position,target:camera.target}};
  const before={id:'old',version:1,hash:'a',evidence:{passed:true,frames:[{...frame,diagnostic},frame],images:[{file:'frame-1.png'},{file:'frame-2.png'}]}};
  const after={...structuredClone(before),id:'new',version:2,hash:'b'};
  const comparison=compareEvidence(before,after,anchors)!;
  expect(comparison.frames).toHaveLength(1);expect(comparison.frames[0]).toMatchObject({comparable:true,before:{image:'old/frame-2.png'},after:{image:'new/frame-2.png'}});
  after.evidence.frames.pop();expect(compareEvidence(before,after,anchors)!.frames[0]!.after).toBeUndefined();
  expect((summarizeEvidence(before.evidence).frames as any[])[0].diagnostic).toEqual(diagnostic);
});
test('player revision comparison retains real old player pixels and rejects changed framing or scene',()=>{
  const camera:Camera={position:[11,9,13],target:[0,2.6,0],relativeTo:'world'};
  const anchors={samples:[{time:1,camera,reason:'handwritten anchor'}]};
  const frame={role:'player',requestedTime:1,time:1,status:'running',sceneId:'scene',view:{protocol:'handwritten-player'},
    camera:{requested:camera,referenceFound:true,position:camera.position,target:camera.target,projection:{type:'perspective',fov:42},raster:{width:960,height:540,pixelRatio:1}}};
  const before={id:'old',version:1,hash:'old',evidence:{passed:true,frames:[frame],images:[{file:'frame-1.png'}]}};
  const after={...structuredClone(before),id:'new',version:2,hash:'new'};
  const compare=()=>compareEvidence(before,after,anchors)!.frames.find(f=>f.role==='player')!;
  expect(compare()).toMatchObject({comparable:true,before:{image:'old/frame-1.png'},after:{image:'new/frame-1.png'}});
  after.evidence.frames[0]!.camera.projection.fov=20;expect(compare().comparable).toBe(false);
  after.evidence.frames[0]!.camera.projection.fov=42;after.evidence.frames[0]!.camera.raster.height=720;expect(compare().comparable).toBe(false);
  after.evidence.frames[0]!.camera.raster.height=540;after.evidence.frames[0]!.sceneId='moved-wall';expect(compare().comparable).toBe(false);
});
// Independent RFC 6902 reader checks the wire contract, not the encoder's diff.
function readPackedEvidence(value:any){
  const decoded=JSON.parse(JSON.stringify(value));
  if(decoded.frameValueEncoding){
    for(const frame of [...(decoded.frames??[]),...(decoded.final?[decoded.final]:[])])for(const entry of [frame,frame.before,frame.after].filter(Boolean)){
      for(const [key,value] of Object.entries(entry))if(value&&typeof value==='object'&&Object.hasOwn(value,'valueRef')){
        entry[key]=structuredClone(decoded.frameValues[(value as any).valueRef]);
      }
    }
    delete decoded.frameValueEncoding;delete decoded.frameValues;
  }
  if(!decoded.systemEncoding)return decoded;
  const decode=(frame:any)=>{
    if(!Array.isArray(frame.systems))return;
    frame.systems=frame.systems.map((entry:any)=>{
      if(!Object.hasOwn(entry,'patch'))return entry;
      let system=structuredClone(decoded.systemBaselines[String(entry.index)]);
      for(const patch of entry.patch){
        if(patch.path===''){system=structuredClone(patch.value);continue;}
        const parts=patch.path.slice(1).split('/').map((part:string)=>part.replaceAll('~1','/').replaceAll('~0','~'));
        const key=parts.pop()!,parent=parts.reduce((node:any,part:string)=>{
          if(!Object.hasOwn(node,part))throw Error('JSON Patch parent does not exist');return node[part];
        },system);
        if(Array.isArray(parent)){
          const index=key==='-'?parent.length:Number(key);
          if(!Number.isInteger(index)||index<0||index>parent.length||(patch.op!=='add'&&index===parent.length))throw Error('JSON Patch array target does not exist');
          if(patch.op==='remove')parent.splice(index,1);
          else if(patch.op==='add')parent.splice(index,0,structuredClone(patch.value));
          else parent[index]=structuredClone(patch.value);
        }else{
          if(patch.op!=='add'&&!Object.hasOwn(parent,key))throw Error('JSON Patch object target does not exist');
          if(patch.op==='remove')delete parent[key];
          else Object.defineProperty(parent,key,{value:structuredClone(patch.value),writable:true,enumerable:true,configurable:true});
        }
      }
      return system;
    });
  };
  decoded.frames?.forEach(decode);if(decoded.final)decode(decoded.final);
  delete decoded.systemEncoding;delete decoded.systemBaselines;return decoded;
}
test('packed model evidence round-trips appearance, disappearance, changed static fields and empty systems without chained references',()=>{
  const system=(index:number)=>({index,name:`handwritten system ${index}`,behaviors:['Position','Opacity','Rotation'],renderOrder:3,mode:2,worldSpace:false,count:2,
    material:{blending:1,transparent:true,depthWrite:false,'field/~':{before:1,retained:'literal metadata'}},
    rendering:{requestedMaterial:'materials-1',batch:'batch-1',effectiveMaterials:['materials-2'],emitterVisible:true,batchVisible:true},
    visualBounds:{min:[-2,-1,0],max:[2,3,4]},particles:[particle(0,.1,.2),particle(2,.3,.8)]});
  const original={passed:true,renderResources:{materials:[{id:'materials-1'},{id:'materials-2'}]},frames:[
    {time:0,systems:[system(7),system(8)]},
    {time:1,systems:[system(8),{...system(7),particles:[particle(1,.1,.4),particle(3,.3,.6)]}]},
    {time:2,systems:[system(99),{...system(7),count:0,particles:[]}]},
    {time:3,systems:[system(8)]},
    {time:4,systems:[{...system(7),mode:0,behaviors:['Opacity','Motion'],material:{'field/~':{retained:'literal metadata',added:2}}},system(99)]},
    {time:5,systems:[system(7),{index:8,count:0,particles:[]}]},
    {time:6,systems:[]},
  ],final:{time:6,systems:[system(7),system(100)]}};
  const summary=summarizeEvidence(original) as any,before=structuredClone(summary),packed=packedEvidence(summary) as any;
  expect(packed.systemEncoding.format).toBe('system-baseline-json-patch-v1');
  expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(summary).length);
  expect(readPackedEvidence(packed)).toEqual(JSON.parse(JSON.stringify(summary)));
  expect(summary).toEqual(before);
  expect(packed.systemBaselines['7']).toEqual(summary.frames[0].systems[0]);
  expect(packed.systemBaselines['99']).toEqual(summary.frames[2].systems[0]);
  expect(packed.systemBaselines['100']).toEqual(summary.final.systems[1]);
  expect(packed.frames[5].systems[0]).toEqual({index:7,patch:[]});
  expect(packed.frames[5].systems[1]).toEqual(summary.frames[5].systems[1]);
  expect(packed.frames[6].systems).toEqual([]);
  for(const [i,frame] of packed.frames.entries())for(const [j,entry] of frame.systems.entries())if(entry.patch){
    expect(JSON.stringify(entry).length).toBeLessThan(JSON.stringify(summary.frames[i].systems[j]).length);
  }
});
test('construction reports pack losslessly including raw particles, generated measurements and skill diagnostics',()=>{
  const original={passed:false,error:'handwritten partial sampling error',experiment:{programHash:'config-and-source',evidenceUse:'diagnostic-only'},
    diagnosis:{materialFacts:[{frame:0,system:0,effectiveMaterials:['materials-1']}]},
    renderResources:{materials:[{id:'materials-1',properties:{blending:2}}]},
    frames:Array.from({length:6},(_,i)=>({time:i/60,role:'diagnostic',pixelStatistics:{nearWhiteFraction:0},systems:[{
      index:0,name:'handwritten probe',emitter:{matrixWorld:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},
      measurement:{kind:'generated-measurement',value:{hits:i,point:[1,2,3]}},
      particles:[{...particle(1,2,.5),localPosition:[0,1,2],velocity:[3,4,5],rotation:[0,0,0,1]}],
    }]})),images:[{file:'frame-1.png',sourceHash:'actual-source'}]};
  const packed=packedEvidence(original);
  expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(original).length);
  expect(readPackedEvidence(packed)).toEqual(original);
});

test('shared frame metadata packs identical player cameras without merging observation identities',()=>{
  const view={protocol:'player-view-v1',id:'workbench',rendering:{sun:{position:[-6,12,7],intensity:2},background:'#090f1b',exposure:1}},
    camera={requested:{position:[11,9,13],target:[0,2.6,0],relativeTo:'world'},position:[11,9,13],target:[0,2.6,0],view};
  const summary={passed:true,frames:Array.from({length:6},(_,index)=>({index,time:index,requestedTime:index,role:index%2?'diagnostic':'player',sourceHash:'current',sceneId:'original',
    view,camera,resolvedCamera:camera,rendering:{pixelRatio:1,exposure:1}})),final:{time:6,camera:{...camera,position:[2,3,4]},view}};
  const before=structuredClone(summary),packed=packedEvidence(summary) as any;
  expect(packed.frameValueEncoding.format).toBe('frame-value-reference-v1');
  expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(summary).length);
  expect(packed.frames.map((frame:any)=>({time:frame.time,role:frame.role,sourceHash:frame.sourceHash,sceneId:frame.sceneId}))).toEqual(summary.frames.map(({time,role,sourceHash,sceneId})=>({time,role,sourceHash,sceneId})));
  expect(readPackedEvidence(packed)).toEqual(summary);expect(summary).toEqual(before);
  expect(packed.final.camera).toEqual(summary.final.camera);
});
test('same-time player and diagnostic snapshots share exact systems without merging or dropping distinct readings',()=>{
  const system=(offset:number)=>({index:0,name:'handwritten native system',count:2,particles:[particle(offset,.1,.2),particle(offset+1,.2,.8)],
    material:{blending:2,depthTest:true,depthWrite:false},rendering:{emitterVisible:true,batchVisible:true,effectiveMaterials:['material-1']}});
  const original={passed:true,frames:[0,1,2,3].flatMap(time=>['player','diagnostic'].map(role=>({role,time,systems:[system(time)]}))),
    final:{time:4,systems:[system(4)]}};
  // A genuinely different camera-specific reading must retain its own value.
  original.frames[5]!.systems[0]!.rendering.emitterVisible=false;
  const summary=summarizeEvidence(original) as any,packed=packedEvidence(summary) as any;
  expect(packed.frames[2].systems).toEqual(packed.frames[3].systems);
  expect(packed.frames[2].systems).toHaveProperty('valueRef');
  expect(packed.frames[4].systems).not.toEqual(packed.frames[5].systems);
  expect(readPackedEvidence(packed)).toEqual(JSON.parse(JSON.stringify(summary)));
  expect(packed.frames.map((frame:any)=>[frame.index,frame.time,frame.role])).toEqual(summary.frames.map((frame:any)=>[frame.index,frame.time,frame.role]));
  expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(summary).length);
});
test('revision comparisons reuse exact conditions while retaining every image and comparability decision',()=>{
  const camera:Camera={position:[11,9,13],target:[0,2.6,0],relativeTo:'world'};
  const view={id:'handwritten player view',rendering:{sun:{position:[-6,12,7],intensity:2},background:'#090f1b',exposure:1}};
  const anchors={samples:[1,2,3].map(time=>({time,camera,reason:'handwritten comparison'}))};
  const frames=anchors.samples.map(sample=>({role:'diagnostic',requestedTime:sample.time,time:sample.time,status:'running',sceneId:'original scene',view,
    camera:{requested:camera,referenceFound:true,position:camera.position,target:camera.target,projection:{type:'perspective',fov:42},raster:{width:960,height:540,pixelRatio:1},view}}));
  const before={id:'old',version:1,hash:'a',evidence:{passed:true,frames,images:frames.map((_,i)=>({file:`frame-${i+1}.png`}))}};
  const after={...structuredClone(before),id:'new',version:2,hash:'b'};
  after.evidence.frames[2]!.camera.projection.fov=30;
  const packed=compareEvidence(before,after,anchors)!,decoded=readPackedEvidence(packed);
  expect(packed).toHaveProperty('frameValueEncoding.format','frame-value-reference-v1');
  expect(decoded.frames.map((frame:any)=>frame.comparable)).toEqual([true,true,false]);
  for(const [i,frame] of decoded.frames.entries()){
    expect(frame.before).toMatchObject({image:`old/frame-${i+1}.png`,camera:before.evidence.frames[i]!.camera,view,sceneId:'original scene'});
    expect(frame.after).toMatchObject({image:`new/frame-${i+1}.png`,camera:after.evidence.frames[i]!.camera,view,sceneId:'original scene'});
  }
  expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(decoded).length);
  expect(before.evidence.frames[0]!.camera).not.toHaveProperty('valueRef');
});
test('packing leaves smaller complete summaries and reports without sampled systems intact',()=>{
  for(const summary of [{passed:false,error:'construction failed'},summarizeEvidence({passed:true,frames:[{time:0,systems:[{index:0,count:0,particles:[]}]}]})]){
    expect(packedEvidence(summary)).toEqual(summary);
  }
});
test('packed JSON retains own keys that also name Object.prototype properties',()=>{
  const full={index:4,name:'handwritten metadata '.repeat(80),material:JSON.parse('{"constructor":1,"toString":2,"__proto__":{"sentinel":3},"retained":4}')};
  const changed={...full,material:JSON.parse('{"constructor":5,"toString":6,"__proto__":{"sentinel":7},"retained":4}')};
  const summary={passed:true,frames:[full,{...full,material:{retained:4}},full,changed].map((system,time)=>({time,systems:[system]}))};
  const packed=packedEvidence(summary) as any;
  expect(packed.systemEncoding).toBeDefined();
  expect(readPackedEvidence(packed)).toEqual(summary);
});
test('system evidence spans sampled times without inventing particles after disposal',()=>{
  const request={batch:'b',system:7};
  expect(()=>review({verdict:'read',summary:'size and fade over time',read:{evidence:[request]}},'return {};',[])).not.toThrow();
  const result=inspectEvidence([{id:'b',evidence:report}],[request])[0] as any;
  expect(result.details.series.map((f:any)=>f.system?.count??null)).toEqual([2,1,null]);
  expect(result.details.series[1]).toMatchObject({frame:1,time:2,image:'b/frame-2.png'});
  expect(inspectEvidence([{id:'b',evidence:report}],[{batch:'b',frame:0,system:7}])[0]!.details.particles).toEqual(report.frames[0]!.systems[0]!.particles);
  expect(()=>inspectEvidence([{id:'b',evidence:report}],[{batch:'b',system:99}])).toThrow('系统不存在');
});
test('incomplete or nonfinite measurements stay explicit and small values retain relative precision',()=>{
  const summary=summarizeEvidence({passed:false,frames:[{systems:[{index:0,count:3,particles:[particle(0,.0000000123456789,NaN)]}]}]}) as any;
  expect(summary.frames[0].systems[0].statistics).toMatchObject({complete:false,sampleCount:1,color:{invalid:true},size:{mean:[.0000000123457,.0000000123457,.0000000123457]}});
});
test('invalid native transforms reject the run and retain exact diagnostics after JSON transport',()=>{
  const firstInvalid={time:0,system:0,name:'handwritten emitter',field:'emitter.matrixWorld',value:[1,0,'NaN','Infinity']};
  const measurement={status:'running',elapsed:0,invalid:2,firstInvalid,peakParticles:0,initialStats:{bodies:4,colliders:5},cleanup:{visuals:0,batches:0,stats:{bodies:4,colliders:5}}};
  const observation={samples:[{time:0,camera:{position:[3,2,4],target:[0,0,0],relativeTo:'world'} as Camera,reason:'handwritten zero-step fixture'}]};
  const assessment=assessRun(measurement,observation,[]);
  expect(assessment.passed).toBe(false);
  expect(assessment.failedChecks).toEqual([{id:'finite',passed:false,actual:2,expected:0,firstInvalid}]);
  const archived=JSON.parse(JSON.stringify({...measurement,...assessment}));
  expect(summarizeEvidence(archived)).toMatchObject({passed:false,firstInvalid,failedChecks:[{id:'finite',firstInvalid}]});
  expect(inspectEvidence([{id:'b',evidence:archived}],[{batch:'b'}])[0]!.details).toMatchObject({invalid:2,firstInvalid});
  // No particles can be a legitimate response to missing inputs; finite checks
  // must not replace semantic review with a minimum visible-particle quota.
  expect(assessRun({...measurement,invalid:0,firstInvalid:undefined},observation,[]).passed).toBe(true);
});
test('scene finite assessment checks initial, intermediate and final snapshots without inventing continuous coverage',()=>{
  const object={id:'any-object',position:{x:0,y:1,z:2},forward:{x:1,y:0,z:0},bounds:{min:{x:-1,y:0,z:1},max:{x:1,y:2,z:3}},health:100};
  const measurement={status:'running',elapsed:2,invalid:0,peakParticles:0,initialStats:{bodies:4,colliders:5},cleanup:{visuals:0,batches:0,stats:{bodies:4,colliders:5}},initial:[object],frames:[{time:1,objects:[object]}],final:{time:2,objects:[object]}};
  const observation={samples:[{time:2,camera:{position:[3,2,4],target:[0,0,0],relativeTo:'world'} as Camera,reason:'handwritten snapshot fixture'}]};
  for(const source of ['initial','frame','final'] as const)for(const field of ['position','forward','bounds.min','bounds.max','health']){
    const input=JSON.parse(JSON.stringify(measurement)),sample=source==='initial'?input.initial:source==='frame'?input.frames[0]!.objects:input.final.objects;
    const changed=sample[0] as any;
    if(field==='health')changed.health=Infinity;
    else{const vector=field.split('.').reduce((value,key)=>value[key],changed);vector.x=NaN;}
    const result=assessRun(input,observation,[]),check=result.failedChecks.find(check=>check.id==='sceneFinite') as any;
    expect(result.passed).toBe(false);expect(check).toMatchObject({actual:1,firstInvalid:{source,objectId:'any-object',field}});
    expect(check.firstInvalid.value).toContain(field==='health'?'Infinity':'NaN');
    // All other snapshots remain valid; JSON-null corruption must also fail.
    expect(assessRun(JSON.parse(JSON.stringify(input)),observation,[]).passed).toBe(false);
  }
  expect(assessRun(measurement,observation,[]).passed).toBe(true);
  const caster={...object,health:undefined};
  expect(assessRun({...measurement,initial:[caster],frames:[],final:{time:0,objects:[caster]}},observation,[]).passed).toBe(true);
});
test('sampled consequences expose return motion, joint motion and tiny changes without moving a fixed layout root',()=>{
  const object=(id:string,x:number,center=x,health=100)=>({id,position:{x,y:0,z:0},bounds:{min:{x:center-1,y:-1,z:-1},max:{x:center+1,y:1,z:1}},health});
  const initial=[object('returning',0),object('joint',0),object('still',0),object('tiny',0)];
  const sample=(time:number,returning:number,joint:number,tiny:number)=>({time,objects:[object('returning',returning),object('joint',0,joint,time===1?90:100),object('still',0),object('tiny',tiny)]});
  const summary=summarizeEvidence({passed:true,initial,frames:[sample(1,3,2,1e-20),sample(2,0,0,0)]}) as any;
  const returning=summary.sceneMotion.objects.find((item:any)=>item.id==='returning');
  expect(returning.rootPosition).toMatchObject({netDisplacement:0,sampledPathLength:6,maxDisplacement:3});
  const joint=summary.sceneMotion.objects.find((item:any)=>item.id==='joint');
  expect(joint).not.toHaveProperty('rootPosition');
  expect(joint.boundsCenter).toMatchObject({netDisplacement:0,sampledPathLength:4,maxDisplacement:2});
  expect(joint.health).toMatchObject({initial:100,final:100,change:0,samples:[{time:0,value:100},{time:1,value:90},{time:2,value:100}]});
  expect(summary.sceneMotion.unchangedObjects).toEqual(['still']);
  expect(summary.sceneMotion.objects.find((item:any)=>item.id==='tiny').rootPosition.maxDisplacement).toBe(1e-20);
  expect(summarizeEvidence(report)).not.toHaveProperty('sceneMotion');
  expect(summarizeEvidence({passed:true,initial,frames:[{time:1,objects:initial.slice(1)}]})).not.toHaveProperty('sceneMotion');
});

test('render evidence records native material replacement and indexes changing textures without copying pixels',()=>{
  const visual=new VisualEffects(new Scene());
  try{
    visual.create('fixture',{name:'Handwritten batch material fixture',config:{groups:1,count:1},source:MERGED_SOURCE_EXAMPLE.replace('transparent:true,depthWrite:false','transparent:true,depthWrite:true,color:0x0000ff,opacity:.2')});
    visual.step(1/60);
    const systems=[...visual.renderer.systemToBatchIndex.keys()] as Q.ParticleSystem[],rendering=renderEvidenceSampler(visual.renderer),sample=systemSampler(systems,rendering),environment={};
    rendering.beginFrame();const first=sample(systems),frame1=rendering.frame({exposure:1},environment);
    const refs=first[0]!.rendering!,materials=rendering.resources.materials as any[],requested=materials.find(item=>item.id===refs.requestedMaterial),effective=materials.find(item=>item.id===refs.effectiveMaterials[0]);
    expect(requested.properties).toMatchObject({type:'MeshBasicMaterial',color:{linearRGB:[0,0,1]},opacity:.2,depthWrite:true});
    expect(effective.properties).toMatchObject({type:'ShaderMaterial',opacity:1,depthWrite:false});
    expect(effective).not.toHaveProperty('properties.color');expect(effective.uniforms).not.toHaveProperty('opacity');
    expect(effective.uniforms.map.texture).toBe(requested.textures.map);
    expect(rendering.resources.textures[0]).toMatchObject({dimensions:{width:32,height:32}});
    expect(JSON.stringify(rendering.resources)).not.toContain('Uint8Array');
    rendering.beginFrame();sample(systems);const frame2=rendering.frame({exposure:1},environment);
    expect(rendering.resources.materials).toHaveLength(2);expect(rendering.resources.textures).toHaveLength(1);expect(rendering.resources.environments).toHaveLength(1);expect(frame2).toEqual(frame1);
    systems[0]!.texture!.needsUpdate=true;
    rendering.beginFrame();sample(systems);const frame3=rendering.frame({exposure:1},environment);
    expect(frame3.textureVersions[0]!.version).toBe(frame1.textureVersions[0]!.version+1);
    expect(rendering.resources.materials).toHaveLength(2);expect(rendering.resources.textures).toHaveLength(1);
    const summary=summarizeEvidence({passed:true,frames:[{systems:first,rendering:frame1}],renderResources:rendering.resources}) as any;
    expect(summary.frames[0].systems[0].rendering).toEqual(refs);expect(summary.renderResources).toEqual(rendering.resources);
  }finally{visual.dispose();}
});

test('different requested PBR materials disclose their actual shared native batch material',()=>{
  const visual=new VisualEffects(new Scene());
  try{
    const source=MERGED_SOURCE_EXAMPLE.replace('material,instancingGeometry:geometry,worldSpace:false','material:own(new THREE.MeshStandardMaterial({roughness:i?0.9:0.1,metalness:i?1:0})),instancingGeometry:geometry,worldSpace:false,renderMode:Q.RenderMode.Mesh');
    visual.create('fixture',{name:'Handwritten native material sharing fixture',config:{groups:2,count:1},source});
    const systems=[...visual.renderer.systemToBatchIndex.keys()] as Q.ParticleSystem[],rendering=renderEvidenceSampler(visual.renderer),sample=systemSampler(systems,rendering)(systems);
    expect(visual.renderer.batches).toHaveLength(1);
    expect(sample[0]!.rendering!.requestedMaterial).not.toBe(sample[1]!.rendering!.requestedMaterial);
    expect(sample[0]!.rendering!.effectiveMaterials).toEqual(sample[1]!.rendering!.effectiveMaterials);
    expect(sample[0]!.rendering!.batch).toBe(sample[1]!.rendering!.batch);
    const effective=rendering.resources.materials.find(item=>item.id===sample[1]!.rendering!.effectiveMaterials[0]) as any;
    expect(effective.properties).toMatchObject({roughness:.1,metalness:0});
  }finally{visual.dispose();}
});

test('render isolation repacks a shared native batch and restores visibility and buffers even when rendering throws',()=>{
  const visual=new VisualEffects(new Scene()),object=new Scene();
  try{
    visual.create('fixture',{name:'Handwritten shared isolation fixture',config:{groups:2,count:3},source:MERGED_SOURCE_EXAMPLE});
    visual.step(1/60);
    const systems=[...visual.renderer.systemToBatchIndex.keys()] as Q.ParticleSystem[],sample=systemSampler(systems);
    expect(systems).toHaveLength(2);expect(visual.renderer.batches).toHaveLength(1);
    const batch=visual.renderer.batches[0]!,count=()=>(batch.geometry as InstancedBufferGeometry).instanceCount;
    const before=sample(systems),total=systems.reduce((n,s)=>n+s.particleNum,0);
    expect(count()).toBe(total);expect(total).toBeGreaterThan(0);
    expect(()=>withDiagnosticVisibility(visual.renderer,new Set([systems[1]!]),[object],()=>{
      expect(systems.map(s=>s.emitter.visible)).toEqual([false,true]);expect(object.visible).toBe(false);
      expect(count()).toBe(systems[1]!.particleNum);expect(sample(systems)).toEqual(before);
      throw Error('handwritten render failure');
    })).toThrow('handwritten render failure');
    expect(systems.map(s=>s.emitter.visible)).toEqual([true,true]);expect(object.visible).toBe(true);expect(count()).toBe(total);expect(sample(systems)).toEqual(before);
    systems[1]!.emitter.visible=false;batch.update();
    withDiagnosticVisibility(visual.renderer,new Set([systems[1]!]),[],()=>expect(count()).toBe(0));
    expect(systems.map(s=>s.emitter.visible)).toEqual([true,false]);expect(count()).toBe(systems[0]!.particleNum);
  }finally{visual.dispose();}
});

test('native parentMatrix evidence matches rendered mesh buffers and rejects invalid inherited transforms',()=>{
  const visual=new VisualEffects(new Scene());
  try{
    visual.create('fixture',{name:'Handwritten inherited mesh fixture',source:visualResources+`
const c=n=>new Q.ConstantValue(n);
const system=new Q.ParticleSystem({material,instancingGeometry:geometry,worldSpace:false,renderMode:Q.RenderMode.Mesh,
duration:1,looping:false,autoDestroy:true,shape:new Q.SphereEmitter({radius:0}),emissionOverTime:c(0),
emissionBursts:[{time:0,count:c(1),cycle:1,interval:0,probability:1}],startLife:c(4),startSpeed:c(0),startSize:c(1)});
system.emitter.position.set(100,0,0);return system;`});
    visual.step(1/60);
    const system=[...visual.renderer.systemToBatchIndex.keys()][0]! as Q.ParticleSystem,p=system.particles[0]!;
    p.position.set(1,2,3);p.size.set(2,3,4);
    p.parentMatrix=new Q.Matrix4().compose(new Q.Vector3(10,4,-2),new Q.Quaternion().setFromAxisAngle(new Q.Vector3(0,0,1),Math.PI/2),new Q.Vector3(2,3,4));
    visual.renderer.update(0);
    const batch=visual.renderer.batches[0]!,offset=batch.geometry.getAttribute('offset'),size=batch.geometry.getAttribute('size'),rotation=batch.geometry.getAttribute('rotation');
    const actualPosition=new Vector3().fromBufferAttribute(offset,0),actualSize=new Vector3().fromBufferAttribute(size,0),actualRotation=new Quaternion(rotation.getX(0),rotation.getY(0),rotation.getZ(0),rotation.getW(0));
    const actualBounds=new Box3().setFromBufferAttribute(system.instancingGeometry.getAttribute('position') as any).applyMatrix4(new Matrix4().compose(actualPosition,actualRotation,actualSize));
    const sampled=systemSampler([system])([system])[0]!;
    sampled.particles[0]!.position.forEach((n,i)=>expect(n).toBeCloseTo(actualPosition.toArray()[i]!,5));
    expect(actualSize.toArray()).toEqual([2,3,4]);
    for(const side of ['min','max'] as const)sampled.visualBounds![side].forEach((n,i)=>expect(n).toBeCloseTo(actualBounds[side].toArray()[i]!,5));
    expect(inspectSystemState(system).invalid).toBe(0);
    p.parentMatrix.elements[12]=NaN;
    expect(inspectSystemState(system).firstInvalid).toMatchObject({field:'particle.parentMatrix',particle:0,value:expect.arrayContaining(['NaN'])});
    system.worldSpace=true;
    expect(inspectSystemState(system).invalid).toBe(0);expect(systemSampler([system])([system])[0]!.particles[0]!.position).toEqual([1,2,3]);
  }finally{visual.dispose();}
});
