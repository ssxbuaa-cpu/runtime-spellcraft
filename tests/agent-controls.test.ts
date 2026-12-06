import {test,expect} from 'vitest';
import {BufferGeometry,Float32BufferAttribute} from 'three';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {geometryFacts} from '../src/runtime/geometryFacts.ts';
import {foregroundPixelStatistics} from '../src/runtime/AgentProbe.ts';
import {analyzeEvidence,selectEvidence} from '../server/agent/analysisTools.ts';
import {RevisionLedger} from '../server/agent/revisionLedger.ts';
import {revised} from '../server/agent/revisions.ts';
import {AgentSession} from '../server/agent/session.ts';
import {runAgent} from '../server/agent/agent.ts';
import {restoreReview} from '../server/agent/recovery.ts';
import {parseResponse,ContextCapacityError,type JsonModel} from '../server/provider.ts';
import {sourceHash,resolveTextEdits} from '../server/agent/patch.ts';
import * as prompts from '../server/agent/prompts.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {playerView} from '../src/rendering/playerView.ts';
import type {Verifier} from '../server/agent/verify.ts';

// Handwritten geometry, protocol and 1px fixtures. Never model-quality evidence.
const root=resolve('.local/tests');
async function withDirectory(run:(directory:string)=>Promise<void>){
  await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'controls-'));
  try{await run(directory);}finally{if(!resolve(directory).startsWith(root+sep))throw Error('test path escaped');await rm(directory,{recursive:true,force:true});}
}
const response=(value:unknown)=>({candidate:JSON.stringify(value),rawContent:JSON.stringify(value),thinking:'handwritten',model:'handwritten'});

test('host topology measures actual updated buffers and exposes invalid connectivity without aesthetic verdicts',()=>{
  const geometry=new BufferGeometry();geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));geometry.setIndex([0,1,2,1,3,2]);
  expect(geometryFacts(geometry)).toMatchObject({triangles:2,indexedComponents:1,area:1,boundaryEdges:4,inconsistentWindingEdges:0});
  geometry.setIndex([0,1,2,1,2,3]);expect(geometryFacts(geometry).inconsistentWindingEdges).toBe(1);
  geometry.setIndex([0,0,0,0,1,20]);expect(geometryFacts(geometry)).toMatchObject({degenerateTriangles:1,invalidIndices:1});
  geometry.dispose();
});

test('analysis computes archived measurements with provenance; running successfully is not contact success',()=>{
  const report={passed:true,frames:[{time:0,systems:[{index:3,aggregate:{centroid:[1,2,3]},geometryFacts:{triangles:2}}]},{time:1,systems:[{index:3,aggregate:{centroid:[3,2,3]},geometryFacts:{triangles:4}}]}],final:{time:1,events:[],objects:[]}};
  const sources=[{id:'run',hash:'actual',evidence:report,conditions:{samples:[0,1]}}];
  const values=analyzeEvidence({operation:'values',evidence:['run'],pointer:'/frames/*/systems/0/geometryFacts/triangles'},sources);
  expect(values.results[0]).toMatchObject({id:'run',hash:'actual',statistics:{count:2,min:2,max:4,mean:3}});
  expect(analyzeEvidence({operation:'motion',evidence:['run']},sources).results[0]).toMatchObject({deltas:[{from:0,to:1,system:3,centroidDelta:[2,0,0]}]});
  expect(analyzeEvidence({operation:'interaction',evidence:['run']},sources).results[0]).toMatchObject({eventCount:0,passed:true,note:expect.stringContaining('不能证明')});
  expect(()=>selectEvidence(report,'/__proto__')).toThrow('available');
  expect(analyzeEvidence({operation:'geometry',evidence:['invented']},sources).results[0]).toMatchObject({id:'invented',status:'unavailable',available:[{id:'run',hash:'actual'}]});
  expect(report.frames[0]!.systems[0]!.aggregate.centroid).toEqual([1,2,3]);
});

test('revision evidence gates missing outcomes, stale citations and repeated guesses without imposing retry limits',()=>{
  const change=revised('return 1;',2,'handwritten change',resolveTextEdits('return 1;',sourceHash('return 1;'),[{oldText:'return 1;',newText:'return 2;'}]),[{criterion:'quality',cause:'handwritten cause',expected:'handwritten prediction',preserve:['shape']}]);
  const ledger=new RevisionLedger(),evidence=[{id:'current',hash:change.hash},{id:'old',hash:change.baseHash},{id:'measured',hash:change.hash,diagnosticFor:'quality'},{id:'unrelated',hash:change.hash,diagnosticFor:'interaction'}];
  const outcome={version:2,change:0,status:'unchanged' as const,evidence:['current'],reason:'handwritten observed outcome'};
  expect(()=>ledger.validate([change],[],change.hash,evidence)).toThrow('必须用 outcomes');
  expect(()=>ledger.validate([change],[{...outcome,evidence:['old']}],change.hash,evidence)).toThrow('当前源码');
  expect(()=>ledger.validate([change],[outcome],change.hash,evidence,change.changes)).toThrow('不能继续');
  expect(()=>ledger.validate([change],[{...outcome,evidence:['unrelated']}],change.hash,evidence,change.changes)).toThrow('不能继续');
  ledger.validate([change],[{...outcome,evidence:['measured']}],change.hash,evidence,change.changes);
  ledger.record([outcome]);expect(ledger.pending([change])).toEqual([]);
});

test('revision preflight exposes every prerequisite and reports all missing targets in one rejection',()=>{
  const claims=['form','motion','ending'].map(criterion=>({criterion,cause:'Handwritten mechanism',expected:'Handwritten prediction',preserve:['other behavior']}));
  const change=revised('return 1;',2,'handwritten change',resolveTextEdits('return 1;',sourceHash('return 1;'),[{oldText:'return 1;',newText:'return 2;'}]),claims);
  const evidence=[{id:'run',hash:change.hash},{id:'form-analysis',hash:change.hash,diagnosticFor:'form'},{id:'stale-motion',hash:change.baseHash,diagnosticFor:'motion'}];
  const ledger=new RevisionLedger(),outcomes=claims.map((_,index)=>({version:2,change:index,status:'unchanged' as const,evidence:[index===0?'form-analysis':'run'],reason:'Handwritten development judgment'}));
  const snapshot=ledger.snapshot([change],change.hash,evidence);
  expect(snapshot.diagnosticRequirements.map(r=>[r.criterion,r.analyses])).toEqual([['form',['form-analysis']],['motion',[]],['ending',[]]]);
  try{ledger.validate([change],outcomes,change.hash,evidence,claims);throw Error('must reject');}
  catch(error){expect(error).toMatchObject({code:'diagnosis-required',details:{missingCriteria:['motion','ending']}});}
  const measured=[...evidence,...['motion','ending'].map(criterion=>({id:criterion+'-analysis',hash:change.hash,diagnosticFor:criterion}))];
  expect(()=>ledger.validate([change],outcomes.map((o,i)=>({...o,evidence:[claims[i]!.criterion+'-analysis']})),change.hash,measured,claims)).not.toThrow();
  expect(ledger.snapshot([change],change.hash,evidence).diagnosticRequirements.every(r=>r.when==='if-repeating-without-improvement')).toBe(true);
});

test('paired raster measures only changed display pixels, including darkening, without naming a color or quality',()=>{
  const background=new Uint8ClampedArray([0,0,0,255,20,20,20,255,255,255,255,255,0,0,0,255]);
  const composite=new Uint8ClampedArray([0,0,0,255,255,0,0,255,0,0,0,255,0,0,0,255]);
  expect(foregroundPixelStatistics(composite,background,2,2)).toMatchObject({changedPixels:2,coverage:.5,
    bounds:{left:0,top:0,right:1,bottom:1,width:2,height:2},meanRGB:[127.5,0,0],meanSaturation:.5,achromaticPixels:1,hueBins:[1,0,0,0,0,0,0,0,0,0,0,0]});
  expect(foregroundPixelStatistics(background,background,2,2)).toMatchObject({changedPixels:0,bounds:null,meanRGB:null});
});

test.each(['estimated','upstream'])('context %s handoff preserves authoritative state and starts a valid new tool dialogue',async mode=>withDirectory(async directory=>{
  let calls=0;const state={input:{code:{source:'return {};',hash:sourceHash('return {};')},pending:['unfinished'],known:{id:'source-file',hash:'exact'},engineering:{catalog:[{id:'original'}]}}};
  const model:JsonModel={contextCapacity:mode==='estimated'?{contextTokens:12000,outputTokens:4000,imageTokens:1024}:undefined,async complete(_system,input,_signal,_images,output,messages){
    calls++;
    if(calls===1)return parseResponse({usage:{prompt_tokens:7000,completion_tokens:2000,total_tokens:9000},choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'original full reasoning',tool_calls:[{id:'real-call',type:'function',function:{name:'submit_build_code_draft',arguments:JSON.stringify({summary:'handwritten draft',source:'return {};',pending:['unfinished']})}}]}}]},'handwritten',output);
    if(mode==='upstream'&&calls===2)throw new ContextCapacityError('physical context rejection',{status:400});
    expect(messages).toHaveLength(2);expect(messages!.map(message=>message.role)).toEqual(['system','user']);
    const handed=JSON.parse(messages![1]!.content as string);expect(handed.reviewHandoff.reason).toBe('context-capacity');expect(handed.input).toEqual((input as any).input);
    expect(handed.input.pending).toEqual(['unfinished']);return response({verdict:'read',summary:'continue actual task',references:['actual-reference']});
  }};
  const session=new AgentSession(directory,model,new AbortController().signal);
  await session.call('build-code','system',state,value=>value);
  if(mode==='upstream')await expect(session.call('build-code','system',state,value=>value)).rejects.toThrow('换段');
  await session.call('build-code','system',state,value=>value);
  const first=JSON.parse(await readFile(join(directory,'001-build-code-response.json'),'utf8'));expect(first.rawResponse.choices[0].message.reasoning_content).toBe('original full reasoning');
  expect(session.snapshot().usage.calls).toBe(mode==='estimated'?2:3);
}));

test('direct review checkpoint resumes captured pixels without any extra judging stage or replay',async()=>withDirectory(async directory=>{
  const original=join(directory,'original'),resumed=join(directory,'resumed');let runs=0,reviews=0;
  const prompt='Handwritten visible effect',source=quarksComposition.source,view=playerView(),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const observation={samples:[{time:2,camera:view.camera,reason:'Handwritten capture'}]};
  const design={name:'fixture',description:prompt,lifecycle:'finite' as const,acceptance:[],implementation:{reason:'handwritten',models:[],decisions:[]}};
  const check:Verifier=async(program,request,path)=>{
    runs++;await mkdir(path,{recursive:true});await writeFile(join(path,'frame-1.png'),png);
    const hash=sourceHash(program.source);
    const evidence={passed:true,status:'finished',elapsed:2,sourceHash:hash,artifactHash:hash,scene:{id:'handwritten'},
      images:[{file:'frame-1.png',time:2,requestedTime:2,role:'player',reason:'Handwritten pixels',camera:request.samples[0]!.camera,view,sourceHash:hash,artifactHash:hash,sceneId:'handwritten'}]};
    await writeFile(join(path,'report.json'),JSON.stringify(evidence));return evidence;
  };
  const first:JsonModel={async complete(system,wrapper,_signal,images){
    reviews++;expect(system).toContain(prompts.REVIEW_PROMPT);expect((wrapper as any).input.prompt).toBe(prompt);expect(images).toHaveLength(1);
    throw Error('handwritten direct-review interruption');
  }};
  await expect(runAgent(new AgentSession(original,first,new AbortController().signal),prompt,'handwritten',{verify:check,reviewStart:{design,source,observation,packages:[],references:[],origin:'handwritten'}})).rejects.toThrow('direct-review interruption');
  const files=await readdir(original),raw=await Promise.all(files.filter(file=>file.endsWith('.json')).map(async file=>[file,await readFile(join(original,file),'utf8')] as const));
  const second:JsonModel={async complete(system,wrapper,_signal,images){
    reviews++;expect(system).toContain(prompts.REVIEW_PROMPT);const data=(wrapper as any).input;
    expect(data.prompt).toBe(prompt);expect(data.code.source).toBe(source);expect(images).toHaveLength(1);expect(data).not.toHaveProperty('visualAssessment');
    return response({verdict:'pass',baseHash:data.code.hash});
  }};
  const session=new AgentSession(resumed,second,new AbortController().signal),reviewStart=await restoreReview(session,original);
  const result=await runAgent(session,prompt,'handwritten',{reviewStart,verify:async()=>{throw Error('capture must not repeat');}});
  expect(result.agent.status).toBe('verified');expect({runs,reviews}).toEqual({runs:1,reviews:2});
  for(const [file,text] of raw)expect(await readFile(join(original,file),'utf8')).toBe(text);
}));
