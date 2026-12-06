import {loadCodeReferences,referenceLibrary} from '../server/agent/references.ts';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {AdditiveBlending,NormalBlending} from 'three';
import {expect,test,vi} from 'vitest';
import {experimentRequest} from '../server/agent/experiments.ts';
import {colorIsolationObservation,colorSeparationDiagnosis,runSkill,skillRequest,type SkillRequest} from '../server/agent/skills.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import type {Observation} from '../server/agent/contracts.ts';
import type {Verifier} from '../server/agent/verify.ts';
import {sourceHash} from '../server/agent/patch.ts';

// Handwritten protocol/resource observations, not unmodified model responses.
const observation:Observation={samples:[
  {time:.5,camera:{position:[8,6,10],target:[0,1,0],relativeTo:'world'},reason:'主形出现'},
  {time:1,camera:{position:[8,6,10],target:[0,1,0],relativeTo:'world'},reason:'主形持续'},
],scenario:{reason:'保持诊断场景',placements:[{objectId:'crate',position:[1,.5,1]}]}};
const request:SkillRequest={id:'color-separation',operation:'diagnose',systems:[0,1],purpose:'定位颜色叠加',program:quarksComposition,observation};

test('skill protocol rejects ambiguous pre-isolation, stale names and invalid indices',()=>{
  expect(skillRequest(request,experimentRequest)).toEqual(request);
  const {systems:_,...discover}=request;
  expect(skillRequest(discover,experimentRequest)).toEqual({...request,systems:[]});
  expect(()=>skillRequest({id:'color-separation',operation:'read'},experimentRequest)).toThrow('references');
  for(const systems of [[0,0],[-1],[.5],['0']])expect(()=>skillRequest({...request,systems},experimentRequest)).toThrow(/systems/);
  expect(()=>skillRequest({...request,id:'guess'},experimentRequest)).toThrow(/未知/);
  expect(()=>skillRequest({...request,observation:{samples:[{...observation.samples[0],diagnostic:{systems:[0]}}]}},experimentRequest)).toThrow(/普通视图/);
  expect(()=>skillRequest({id:'color-separation',operation:'read',systems:[]},experimentRequest)).toThrow('references');
});

test('color diagnosis creates each intervention at the same instant without replacing scene or source state',()=>{
  const before=structuredClone(observation),matrix=colorIsolationObservation(observation,[2,0]);
  expect(observation).toEqual(before);
  expect(matrix.scenario).toEqual(observation.scenario);
  expect(matrix.samples.map(sample=>sample.time)).toEqual([.5,.5,.5,.5,1,1,1,1]);
  expect(matrix.samples.slice(0,4).map(sample=>sample.diagnostic)).toEqual([undefined,{systems:[]},{systems:[2]},{systems:[0]}]);
  expect(matrix.samples.slice(0,4).every(sample=>sample.camera===observation.samples[0]!.camera)).toBe(true);
  expect(colorIsolationObservation(observation,[]).samples).toHaveLength(4);
});

test('diagnosis resolves effective batch materials and retains pixel evidence without deciding aesthetics',()=>{
  const requested={id:'materials-1',properties:{blending:NormalBlending,color:{linearRGB:[1,.4,0]}}};
  const effective={id:'materials-2',properties:{blending:AdditiveBlending,depthWrite:false}};
  const system={index:2,name:'主形',count:2,rendering:{requestedMaterial:requested.id,effectiveMaterials:[effective.id],batch:'batch-1'},particles:[{color:[1,.2,.1,.4]},{color:[2,.3,.2,.8]}]};
  const evidence={passed:true,sourceHash:'current-source',renderResources:{materials:[requested,effective]},images:[{file:'frame-1.png'},{file:'frame-2.png'},{file:'frame-3.png'}],frames:[
    {time:.5,requestedTime:.5,systems:[system],pixelStatistics:{meanRGB:[.3,.2,.1],nearWhiteFraction:.02}},
    {time:.5,requestedTime:.5,systems:[system],diagnostic:{systems:[]},pixelStatistics:{meanRGB:[.1,.1,.1],nearWhiteFraction:0}},
    {time:.5,requestedTime:.5,systems:[system],diagnostic:{systems:[2]},pixelStatistics:{meanRGB:[.2,.1,.1],nearWhiteFraction:0}},
  ]};
  const result=colorSeparationDiagnosis(evidence,[2]);
  expect(result.measurements.map(frame=>frame.condition)).toEqual(['composite','background','isolated']);
  expect(result.measurements[0]).toMatchObject({image:'frame-1.png',pixelStatistics:evidence.frames[0]!.pixelStatistics});
  expect(result.materialFacts).toHaveLength(1);
  expect(result.materialFacts[0]).toMatchObject({system:2,requestedMaterial:requested.id,effectiveMaterials:[effective.id],particleColor:{alpha:{min:.4,max:.8},linearRGBChannelRange:{min:.1,max:2}}});
  const material=result.materialFacts[0]!;
  expect(evidence.renderResources.materials.find(item=>item.id===material.requestedMaterial)).toEqual(requested);
  expect(material.effectiveMaterials.map((id:string)=>evidence.renderResources.materials.find(item=>item.id===id))).toEqual([effective]);
  expect(result.materialFacts[0]!.facts.join(' ')).toMatch(/实际批次使用 AdditiveBlending/);
  expect(result).not.toHaveProperty('passed');
  expect(result.interpretation).toContain('不是色彩/可读性验收');
});

test('skill executes the shared experiment once, preserves failures and archives the diagnosis',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'skills-'));
  try{
    const verify=vi.fn<Verifier>().mockResolvedValue({passed:false,kind:'program',status:'error',error:'fixture behavior failed',frames:[],images:[],rawFact:{force:3}});
    const signal=new AbortController().signal;
    const response=await runSkill(request,directory,signal,{verify});
    expect(verify).toHaveBeenCalledTimes(1);
    const [program,matrix,path,passedSignal,cast,options]=verify.mock.calls[0]!;
    expect(program).toEqual(quarksComposition);
    expect(matrix.samples).toHaveLength(8);
    expect(matrix.scenario).toEqual(observation.scenario);
    expect(path).toBe(directory);expect(passedSignal).toBe(signal);expect(cast).toBeUndefined();
    expect(options).toMatchObject({experiment:true});
    expect(response.result).toMatchObject({passed:false,kind:'program',error:'fixture behavior failed',rawFact:{force:3},experiment:{evidenceUse:'diagnostic-only'},diagnosis:{skill:'color-separation'}});
    expect(JSON.parse(await readFile(join(directory,'skill-diagnosis.json'),'utf8'))).toMatchObject({skill:'color-separation',measurements:[]});
    expect(response.images).toEqual([]);
    await expect(runSkill(request,directory,AbortSignal.abort())).rejects.toThrow();
  }finally{
    if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');
    await rm(directory,{recursive:true,force:true});
  }
});

test('skill instructions are read on demand and describe repair plus real retesting',async()=>{
  const result=referenceLibrary(await loadCodeReferences()).read(['skill:color-separation'])[0]!;
  expect(result.text).toContain('effectiveMaterials');
  expect(result.text).toContain('回退');
  expect(result.text).toContain('玩家视角');
});

test('direct diagnosis resolves a current draft once without requiring a separate skill read',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'skills-draft-'));
  try{
    const hash=sourceHash(quarksComposition.source),program={...quarksComposition,config:{retained:7}};
    const verify=vi.fn<Verifier>().mockResolvedValue({passed:true,status:'finished',frames:[],images:[]});
    const response=await runSkill({...request,program:{draftHash:hash}},directory,new AbortController().signal,{verify,draft:{hash,program}});
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toEqual(program);
    expect(response.result).toMatchObject({experiment:{draftHash:hash,sourceHash:hash,evidenceUse:'diagnostic-only'},diagnosis:{skill:'color-separation'},implementationUse:{transfer:expect.stringContaining('索引/拓扑')}});
    const archive=JSON.parse(await readFile(join(directory,'experiment.json'),'utf8'));
    expect(archive.program).toEqual(program);expect(archive.draftHash).toBe(hash);
    await expect(runSkill({...request,program:{draftHash:hash}},directory,new AbortController().signal,{verify,draft:{hash:sourceHash('other'),program}})).rejects.toThrow(/draftHash/);
    expect(verify).toHaveBeenCalledTimes(1);
  }finally{
    if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');
    await rm(directory,{recursive:true,force:true});
  }
});
