import {test,expect} from 'vitest';
import {evidenceView,evidenceCard,evidenceAccess,packedEvidence} from '../server/agent/evidence.ts';
import {analyzeEvidence,refreshAnalysis} from '../server/agent/analysisTools.ts';
import {queryEvidence,assertEvidenceCard,ToolContractError} from '../server/agent/evidenceQuery.ts';
import {EngineeringArchive} from '../server/agent/engineeringEvidence.ts';
import {toolBatch} from '../server/agent/toolBatch.ts';

// Handwritten arbitrary structures test the contract, not model quality.
const raw={passed:true,frames:[{time:.2,systems:[{index:17,count:2,particles:[{size:[1,2,3],color:[.2,.3,.4,1]},{size:[3,4,5],color:[.4,.5,.6,1]}],geometryFacts:{triangles:8}}]},
  {time:.7,systems:[{index:91,count:0,particles:[]}]}],final:{events:[]},'escaped/~':{value:9}};
const sources=[{id:'arbitrary-run',hash:'exact-source',evidence:packedEvidence(raw)}];
test('every displayed evidence scalar is queryable with the identical value including derived statistics',()=>{
  const original=structuredClone(sources[0]!.evidence),view=evidenceView(original);
  for(const engineering of [true,false])expect(()=>assertEvidenceCard(evidenceCard(original,engineering),view)).not.toThrow();
  const access=evidenceAccess(original);
  for(const field of access.root.fields)expect(queryEvidence(view,'/'+field.replaceAll('~','~0').replaceAll('/','~1')).missing).toEqual([]);
  const result=analyzeEvidence({operation:'values',evidence:['arbitrary-run'],pointers:['/frames/0/systems/0/statistics/size/mean/0','/escaped~1~0/value']},sources).results[0];
  expect(result).toMatchObject({status:'measured',values:[{pointer:'/frames/0/systems/0/statistics/size/mean/0',value:2},{pointer:'/escaped~1~0/value',value:9}],statistics:{count:2,mean:5.5}});
  expect(sources[0]!.evidence).toEqual(original);
});
test('wildcards retain successes and expose every missing branch with reusable fields and recapture instructions',()=>{
  const result=analyzeEvidence({operation:'values',evidence:['arbitrary-run'],pointers:['/frames/*/systems/*/geometryFacts/triangles','/systemBaselines']},sources).results[0];
  expect(result).toMatchObject({status:'partial',values:[{value:8}],missing:[{matched:'/frames/1/systems/0',missing:'geometryFacts',available:expect.arrayContaining([{pointer:'/frames/1/systems/0/count',type:'number'}])},{matched:'',missing:'systemBaselines'}],next:{capture:expect.stringContaining('补采')}});
  if(!('missing' in result!)||!result.missing)throw Error('fixture result');
  for(const problem of result.missing)for(const field of problem.available)expect(queryEvidence(evidenceView(raw),field.pointer).missing).toEqual([]);
  const unavailable=analyzeEvidence({operation:'values',evidence:['arbitrary-run'],pointer:'/nonexistent'},sources).results[0];
  expect(unavailable).toMatchObject({status:'unavailable',values:[],statistics:{count:0}});
});
test('empty observations and absent identifiers are distinct from measured success',()=>{
  const result=analyzeEvidence({operation:'values',evidence:['arbitrary-run','missing-a','missing-b'],pointer:'/final/events/*'},sources);
  expect(result.results.map(result=>[result.id,result.status])).toEqual([['arbitrary-run','unavailable'],['missing-a','unavailable'],['missing-b','unavailable']]);
  expect(analyzeEvidence({operation:'fields',evidence:['arbitrary-run'],pointer:'/frames/0/systems/0'},sources).results[0]).toMatchObject({fields:[{pointer:'/frames/0/systems/0',available:expect.arrayContaining([{pointer:'/frames/0/systems/0/statistics',type:'object'}])}]});
});
test('a host card/address disagreement is a fatal tool error, not a model repair request',()=>{
  expect(()=>assertEvidenceCard({frames:[{time:88}]},evidenceView(raw))).toThrow(ToolContractError);
});

test('render metadata filters cannot turn composite pixels into per-system measurements',()=>{
  const camera={position:[1,2,3],target:[0,0,0],relativeTo:'world'};
  const pixels={changedPixels:12,bounds:{width:4,height:3}};
  const frame={time:.5,requestedTime:.49,camera,foregroundPixels:pixels,systems:[{index:17,count:2,rendering:{batch:'batch-a'}},{index:91,count:3}]};
  const records=[{id:'measured',hash:'source',evidence:{passed:true,frames:[frame]}}];
  const targeted=analyzeEvidence({operation:'render',evidence:['measured'],systems:[17]},records).results[0] as any;
  expect(targeted).toMatchObject({status:'unavailable',samples:[],availableScopes:[{systems:null,hideObjects:[]}],next:{action:'experiment',sourceSamples:[{pointer:'/frames/0',time:.49,cameraPointer:'/frames/0/camera'}],diagnostic:{systems:[17]}}});
  const composite=analyzeEvidence({operation:'render',evidence:['measured']},records).results[0] as any;
  expect(composite).toMatchObject({status:'measured',samples:[{foregroundPixels:pixels,pixelPointer:'/frames/0/foregroundPixels'}]});
  expect(records[0]!.evidence.frames).toEqual([frame]);
});

test('render selects exact isolated groups without treating other controls as missing samples',()=>{
  const frames=[undefined,[17],[17,91],[]].map(systems=>({time:1,foregroundPixels:{changedPixels:systems?.length??10},systems:[{index:17},{index:91}],...(systems?{diagnostic:{systems,hideObjects:['arbitrary-occluder']}}:{})}));
  const records=[{id:'isolations',hash:'source',evidence:{passed:true,frames}}];
  for(const [requested,matched] of [[[17],1],[[91,17],2],[[],3]] as const){
    const result=analyzeEvidence({operation:'render',evidence:['isolations'],systems:[...requested]},records).results[0] as any;
    expect(result.status).toBe('measured');expect(result.samples).toHaveLength(1);
    expect(result.samples[0]).toMatchObject({pointer:`/frames/${matched}`,pixelScope:{systems:frames[matched]!.diagnostic!.systems,hideObjects:['arbitrary-occluder'],perParticle:false}});
    expect(result.samples[0].foregroundPixels).toEqual(frames[matched]!.foregroundPixels);
    expect(result).not.toHaveProperty('next');
  }
});

test('matching legacy frames without pixels remain partial and recovery recomputes exact queries without changing their source',()=>{
  const evidence={passed:true,frames:[{time:1,diagnostic:{systems:[17]},foregroundPixels:{changedPixels:8}},{time:2,diagnostic:{systems:[17]}}]};
  const sources=[{id:'r',hash:'same-source',evidence}],request={operation:'render' as const,evidence:['r'],systems:[17]};
  const result=analyzeEvidence(request,sources);
  expect(result.results[0]).toMatchObject({status:'partial',samples:[{pointer:'/frames/0'},{pointer:'/frames/1'}],missing:[{pointer:'/frames/1'}]});
  const prior={id:'analysis-1',hash:'same-source',request,result:structuredClone(result)};
  (prior.result.results[0] as any).obsoleteField='handwritten previous tool output';
  expect(refreshAnalysis(prior,sources)).toEqual(result);
  expect(prior.result.results[0]).toHaveProperty('obsoleteField');
  expect(()=>refreshAnalysis(prior,[{...sources[0]!,hash:'changed'}])).toThrow(ToolContractError);
});
test('automatic image visibility survives archive reconstruction and explicit selection',()=>{
  const image={label:'arbitrary/frame-1.png',dataUrl:'data:image/png;base64,fixture'};
  const archive=new EngineeringArchive([{receipt:{id:'automatic',draftHash:'h',result:raw,routing:{kind:'automatic-regression'}},images:[image]}]);
  expect(archive.images('h')).toEqual([]);
  archive.select('automatic');const state=archive.snapshot('h');expect(state.selected).toEqual(['automatic']);expect(archive.images('h')).toEqual([image]);
  const restored=new EngineeringArchive(archive.records);restored.snapshot('h');for(const id of state.selected)restored.select(id);
  expect(restored.images('h')).toEqual([image]);expect(new EngineeringArchive(archive.records).images('h')).toEqual([]);
});
test('independent tool operations start together, preserve order, and drain failures',async()=>{
  const started:number[]=[],finished:number[]=[];let releases:(()=>void)[]=[];
  const pending=toolBatch([0,1,2].map(index=>async()=>{started.push(index);await new Promise<void>(resolve=>{releases[index]=resolve;});finished.push(index);return index;}));
  await Promise.resolve();expect(started).toEqual([0,1,2]);releases[2]!();releases[0]!();releases[1]!();expect(await pending).toEqual([0,1,2]);expect(finished).toEqual([2,0,1]);
  let drained=false;const failure=toolBatch([async()=>{throw Error('real failure');},async()=>{await Promise.resolve();drained=true;return 1;}]);
  await expect(failure).rejects.toThrow('real failure');expect(drained).toBe(true);
});


test('geometry distinguishes non-mesh carriers from missing rendered mesh measurements',()=>{
  // Handwritten fixtures: this reproduces an observed billboard-report ambiguity.
  const evidence={passed:true,frames:[{time:.1,systems:[{index:0,mode:0,geometry:'PlaneGeometry',vertices:4}]}]};
  const result=analyzeEvidence({operation:'geometry',evidence:['billboard']},[{id:'billboard',hash:'h',evidence}]).results[0];
  expect(result).toMatchObject({status:'unavailable',missing:[],notApplicable:[{system:0,mode:0,pointer:'/frames/0/systems/0'}]});
  const absent=analyzeEvidence({operation:'geometry',evidence:['mesh']},[{id:'mesh',hash:'h',evidence:{passed:true,frames:[{time:.1,systems:[{index:1,mode:2,geometry:'BoxGeometry',vertices:24,geometryFacts:{available:false,reason:'No registered rendering batch at this time'}}]}]}}]).results[0];
  expect(absent).toMatchObject({status:'unavailable',notApplicable:[],missing:[{system:1,reason:'No registered rendering batch at this time'}]});
});
