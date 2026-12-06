import {withKnownFixtureContracts} from './fixtures/knowledge.ts';
import {expect,test,vi} from 'vitest';
import {mkdtemp,readFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {design,plan,review,artifact,codeArtifact,observation as parseObservation,type Camera,type ModelTask,type Observation} from '../server/agent/contracts.ts';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {dialogueJournal} from '../server/agent/dialogue.ts';
import {REPAIR_PROMPT} from '../server/agent/submission.ts';
import {runAgent} from '../server/agent/agent.ts';
import {restoreConstruction,restoreReview} from '../server/agent/recovery.ts';
import {engineeringRecipe} from '../server/agent/engineeringEvidence.ts';
import {GenerationError,parseResponse,type JsonModel} from '../server/provider.ts';
import {CAPABILITIES,NATIVE_CONTRACT,SYSTEM_PROMPT} from '../server/prompt.ts';
import * as prompts from '../server/agent/prompts.ts';
import {applyEdits,resolveTextEdits,sourceHash} from '../server/agent/patch.ts';
import {modelObservation} from '../server/agent/compose.ts';
import type {Verifier} from '../server/agent/verify.ts';
import {reviewImages} from '../server/agent/reviewImages.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {modelAsset,modelTask} from './fixtures/modelAsset.ts';
import {interfaceText,loadCodeReferences,referenceLibrary} from '../server/agent/references.ts';
import {restoreRevision,resolveRevision} from '../server/agent/revisions.ts';
import {summarizeEvidence,inspectEvidence} from '../server/agent/evidence.ts';
import * as programModule from '../src/runtime/program.ts';
import {playerView} from '../src/rendering/playerView.ts';
import {Scene} from 'three';
import {VisualEffects} from '../src/world/VisualEffects.ts';
import type {ParticleSystem} from 'three.quarks';

const testRoot=resolve('.local/tests');
async function testDirectory(){await mkdir(testRoot,{recursive:true});return mkdtemp(join(testRoot,'agent-'));}
async function removeTestDirectory(directory:string){if(!resolve(directory).startsWith(testRoot+sep))throw Error('测试目录越界');await rm(directory,{recursive:true,force:true});}
// Handwritten model protocol and tiny PNG fixtures test orchestration, not visual quality.
const fixtureDecision={id:'particles',owner:'code',choice:'Create the handwritten native particle fixture with shared resources.',basis:'Handwritten fixture using the installed runtime contract.',adjustable:'Particle scale; preserve lifecycle.'};
const fixtureDesign={implementation:{reason:'particle effect',models:[] as ModelTask[],decisions:[fixtureDecision]},name:'fixture',description:'红色实体与粒子效果',lifecycle:'finite',acceptance:[{id:'appearance',target:'红色形态',failure:'颜色错误',verification:'比较固定视角'}]};
const fixtureChanges=[{criterion:'quality',cause:'handwritten observed difference',expected:'handwritten expected improvement',preserve:['lifecycle']}];
const fixturePlan={reason:fixtureDesign.implementation.reason,models:fixtureDesign.implementation.models};
const designForModels=(models:ModelTask[])=>({...fixtureDesign,implementation:{...fixtureDesign.implementation,models,decisions:[fixtureDecision,...models.map(task=>({id:task.id,owner:task.id,choice:task.prompt,basis:'Handwritten model ABI fixture.',adjustable:'Surface color; preserve contract dimensions.'}))]}});
const camera:Camera={position:[6,4,7],target:[0,0,0],relativeTo:'effect'};
const observation={samples:[{time:2,camera,reason:'handwritten inspection'}]};
const fixturePng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const fixtureVerify:Verifier=async(program,request,directory,_signal,cast,options)=>{
  await mkdir(directory,{recursive:true});
  // Synthetic host metadata and 1px images exercise orchestration only. They
  // are explicitly handwritten, never visual-quality or generated-spell data.
  const hash=sourceHash(program.source),view=playerView(options?.playerView);
  const scene={id:'handwritten-scene-'+sourceHash(JSON.stringify({cast,layout:options?.layout,scenario:request.scenario}))};
  const images=await Promise.all(request.samples.map(async(sample,index)=>{
    const file=`frame-${index+1}.png`;await writeFile(join(directory,file),fixturePng);
    return {file,time:sample.time,requestedTime:sample.time,camera:options?.modelPreview?sample.camera:view.camera,reason:sample.reason,
      role:options?.modelPreview?'diagnostic':'player',sourceHash:hash,artifactHash:hash,sceneId:scene.id,...(!options?.modelPreview?{view}:{}),revision:options?.revision?.version};
  }));
  return {passed:true,status:'finished',elapsed:Math.max(...request.samples.map(sample=>sample.time)),sourceHash:hash,artifactHash:hash,scene,images};
};
const response=(value:unknown)=>({candidate:JSON.stringify(value),rawContent:JSON.stringify(value),thinking:'handwritten private reasoning',model:'handwritten'});
test('a failed maker boundary restores the completed native dialogue without changing archived outputs',async()=>{
  const directory=await testDirectory(),resumed=await testDirectory();
  const source=quarksComposition.source;let maker=0;
  const first:JsonModel={async complete(system,_input,_signal,_images,output){
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    const operation=++maker===1?'draft':'experiment';
    if(maker===3)throw new GenerationError('handwritten context rejection',false);
    const args=operation==='draft'?{summary:'save original code',source,pending:[]}:{summary:'test saved code',experiment:{purpose:'handwritten risk',observation}};
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'original maker reasoning '+maker,tool_calls:[{id:'original-'+maker,type:'function',function:{name:'submit_build_code_'+operation,arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  try{
    const originalSession=new AgentSession(directory,withKnownFixtureContracts(first),new AbortController().signal);
    await expect(runAgent(originalSession,'handwritten semantic request','fixture',{verify:fixtureVerify,stopAfterBuild:true})).rejects.toThrow('context rejection');
    const files=await readdir(directory),failed=files.find(file=>/^\d+-build-code-failure\.json$/.test(file))!.replace('-failure.json','');
    const original=JSON.parse(await readFile(join(directory,failed+'-request.json'),'utf8'));
    const archive=await Promise.all(files.filter(file=>file.endsWith('.json')).map(async file=>[file,await readFile(join(directory,file),'utf8')] as const));
    let calls=0;
    const next:JsonModel={async complete(system,input,_signal,_images,output,messages){
      calls++;expect(system).toContain(prompts.BUILD_PROMPT);
      const {engineering:_old,...before}=original.input.input,{engineering:_new,...after}=(input as any).input;
      expect(after).toEqual(before);
      expect(messages!.slice(0,-2)).toEqual(original.conversation.messages.slice(0,-2));
      expect(JSON.stringify(messages)).toContain('original maker reasoning 1');
      return parseResponse({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'resumed',type:'function',function:{name:'submit_build_code_revise',arguments:JSON.stringify({summary:'complete current source',baseHash:sourceHash(source),patches:[{oldText:source,newText:source+'\n// resumed fixture'}],pending:[],observation})}}]}}]},'handwritten',output);
    }};
    const session=new AgentSession(resumed,withKnownFixtureContracts(next),new AbortController().signal),constructionStart=await restoreConstruction(session,directory,failed);
    const result=await runAgent(session,'handwritten semantic request','fixture',{verify:fixtureVerify,stopAfterBuild:true,constructionStart});
    expect(calls).toBe(1);expect(result.usage.calls).toBe(1);expect(originalSession.snapshot().usage.calls).toBe(6);
    const version=await restoreRevision(resumed,'code',2);expect(version.source).toBe(source+'\n// resumed fixture');
    expect((await readdir(resumed))).not.toContain('code-version-1.json');
    for(const [file,text] of archive)expect(await readFile(join(directory,file),'utf8')).toBe(text);
  }finally{await removeTestDirectory(directory);await removeTestDirectory(resumed);}
});
// Explicit current maker actions, not a compatibility path in production.
const codeResponse=(data:any,source:string)=>response(data.code.source===source
  ? {verdict:'finish',summary:'handwritten complete',baseHash:data.code.hash,observation}
  : data.code.source
    ? {verdict:'revise',summary:'handwritten change',baseHash:data.code.hash,patches:[{oldText:data.code.source,newText:source}],pending:[]}
    : {verdict:'draft',summary:'handwritten initial code',source,pending:[]});
const repair=(input:any,edits:unknown[])=>{
  expect(input.correction.submissionId).toEqual(expect.any(String));
  expect(input.correction).not.toHaveProperty('baseHash');
  return response({edits});
};
const verdict=(data:any)=>({verdict:'pass',baseHash:data.code.hash,...(data.revisionLedger?.pending.length?{outcomes:data.revisionLedger.pending.map((claim:any)=>({version:claim.version,change:claim.change,status:'improved',evidence:[data.batches[0].id],reason:'Handwritten orchestration outcome; not model-quality evidence.'}))}:{})});
const edit=(_data:any,oldText:string,newText:string)=>({oldText,newText});

test('review recovery preserves actual captures and source history at a completed tool boundary',async()=>{
  const directory=await testDirectory(),resumed=await testDirectory();let reviews=0;
  const first:JsonModel={async complete(system,input,_signal,_images,output){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    expect(data).not.toHaveProperty('visualAssessment');
    if(++reviews===4)throw new GenerationError('handwritten review interruption',false);
    const operation=reviews<3?'revise':'read',args=reviews<3
      ?{summary:'handwritten next source',baseHash:data.code.hash,...(verdict(data).outcomes?{outcomes:verdict(data).outcomes}:{}),patches:[edit(data,data.code.source,data.code.source+'\n// handwritten version '+(reviews+1))],changes:fixtureChanges}
      :{summary:'read current revision',revisions:[1]};
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'original review reasoning',tool_calls:[{id:'original-review-'+reviews,type:'function',function:{name:'submit_review_'+operation,arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  try{
    const check:Verifier=async(...args)=>{const evidence=await fixtureVerify(...args);await writeFile(join(args[2],'report.json'),JSON.stringify(evidence));return evidence;};
    await expect(runAgent(new AgentSession(directory,withKnownFixtureContracts(first),new AbortController().signal),'handwritten semantic request','fixture',{verify:check})).rejects.toThrow('review interruption');
    const files=await readdir(directory),failed=files.find(file=>/^\d+-review-failure\.json$/.test(file))!.replace('-failure.json','');
    const original=JSON.parse(await readFile(join(directory,failed+'-request.json'),'utf8'));
    const archive=await Promise.all(files.filter(file=>file.endsWith('.json')).map(async file=>[file,await readFile(join(directory,file),'utf8')] as const));
    let calls=0;
    const model:JsonModel={async complete(system,input,_signal,_images,_output,messages){
      calls++;expect(system).toContain(prompts.REVIEW_PROMPT);
      if(calls===1){
        expect(input).toEqual(original.input);
        expect(dialogueJournal(messages!.slice(0,-2))).toEqual(original.conversation.messages.slice(0,-2));
        expect(JSON.stringify(messages)).toContain('original review reasoning');
        return response({verdict:'read',summary:'inspect a historical frame not yet supplied in this source conversation',read:{images:['product-round-1-observation-1/frame-1.png']}});
      }
      const attached=messages!.at(-1)!;
      expect(JSON.stringify(attached)).toContain('product-round-1-observation-1/frame-1.png');
      // The historical fixture has identical pixels to the current image now
      // supplied to the author. The read keeps its identity without resending it.
      expect(Array.isArray(attached.content)&&attached.content.some(part=>part.type==='image_url')).toBe(false);
      expect(JSON.stringify(messages)).toContain('data:image/png;base64,');
      return response({verdict:'insufficient',baseHash:(input as any).input.code.hash,summary:'Handwritten fixture has no real quality verdict.'});
    }};
    const session=new AgentSession(resumed,withKnownFixtureContracts(model),new AbortController().signal),reviewStart=await restoreReview(session,directory,failed);
    const result=await runAgent(session,'handwritten semantic request','fixture',{reviewStart,verify:async()=>{throw Error('must not replay observations');}});
    expect(calls).toBe(2);expect(result.agent.status).toBe('needs-review');
    expect((await readdir(resumed))).not.toContain('product-version-1.json');
    expect((await restoreRevision(resumed,'product',1)).source).toBe((await restoreRevision(directory,'product',1)).source);
    for(const [file,text] of archive)expect(await readFile(join(directory,file),'utf8')).toBe(text);
  }finally{await removeTestDirectory(directory);await removeTestDirectory(resumed);}
});

test.each([false,true])('accepted revisions survive interrupted capture without another creative call (legacy checkpoint: %s)',async legacy=>{
  const directory=await testDirectory(),resumed=await testDirectory();
  const source=quarksComposition.source,next=source+'\n// handwritten accepted revision';
  const nextObservation={samples:[{time:1.1,camera,reason:'Handwritten next-version sample'}]};
  let originalReviews=0,resumedReviews=0;
  const first:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);originalReviews++;
    const data=(input as any).input;
    return response({verdict:'revise',summary:'Handwritten accepted patch',baseHash:data.code.hash,
      patches:[edit(data,source,next)],changes:fixtureChanges,observation:nextObservation});
  }};
  const saveEvidence:Verifier=async(...args)=>{const evidence=await fixtureVerify(...args);await writeFile(join(args[2],'report.json'),JSON.stringify(evidence));return evidence;};
  try{
    await expect(runAgent(new AgentSession(directory,withKnownFixtureContracts(first),new AbortController().signal),'handwritten recovery request','fixture',{
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten'},
      verify:async(...args)=>{if(args[0].source===next)throw Error('handwritten capture interruption');return saveEvidence(...args);},
    })).rejects.toThrow('capture interruption');
    if(legacy)for(const file of (await readdir(directory)).filter(file=>/^product-checkpoint-/.test(file))){
      const checkpoint=JSON.parse(await readFile(join(directory,file),'utf8'));
      if(checkpoint.phase==='capture'&&checkpoint.revision.version===2)await rm(join(directory,file));
    }
    const originals=await Promise.all((await readdir(directory)).filter(file=>file.endsWith('.json')).map(async file=>[file,await readFile(join(directory,file),'utf8')] as const));
    const model:JsonModel={async complete(system,input){
      expect(system).toContain(prompts.REVIEW_PROMPT);resumedReviews++;
      const data=(input as any).input;expect(data.code.source).toBe(next);expect(data.revisions.version).toBe(2);
      expect(data.revisionLedger.pending).toHaveLength(1);return response(verdict(data));
    }};
    const session=new AgentSession(resumed,withKnownFixtureContracts(model),new AbortController().signal),reviewStart=await restoreReview(session,directory);
    const result=await runAgent(session,'handwritten recovery request','fixture',{reviewStart,verify:async(...args)=>{
      expect(args[0].source).toBe(next);expect(args[1].samples.some(sample=>sample.time===1.1)).toBe(true);return saveEvidence(...args);
    }});
    expect(result.agent.status).toBe('verified');expect({originalReviews,resumedReviews}).toEqual({originalReviews:1,resumedReviews:1});
    expect((await restoreRevision(resumed,'product')).source).toBe(next);
    for(const [file,text] of originals)expect(await readFile(join(directory,file),'utf8')).toBe(text);
  }finally{await removeTestDirectory(directory);await removeTestDirectory(resumed);}
});

test('design and makers receive only the ability description while cast and layout remain verification inputs',async()=>{
  const directory=await testDirectory(),prompt='Handwritten forward projectile: respond to real collisions';
  const cast={casterId:'private-scene-caster',targetId:'private-scene-target'},layout={caster:[123,4,56] as [number,number,number],objects:[]};
  const stages:string[]=[];
  const model:JsonModel={async complete(system,wrapper){
    const data=(wrapper as any).input;
    expect(data.prompt).toBe(prompt);expect(data).not.toHaveProperty('game');expect(data).not.toHaveProperty('trial');
    expect(JSON.stringify(wrapper)).not.toContain('private-scene-');expect(data).not.toHaveProperty('layout');
    if(system.startsWith(prompts.DESIGN_PROMPT)){stages.push('design');return response(fixtureDesign);}
    expect(system).toContain(prompts.BUILD_PROMPT);stages.push('build');
    return response({verdict:'draft',summary:'handwritten ability',source:quarksComposition.source,pending:[],observation});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),prompt,'handwritten',{stopAfterBuild:true,cast,layout,verify:fixtureVerify});
    expect(stages).toEqual(['design','build']);expect(result.agent.status).toBe('needs-review');
  }finally{await removeTestDirectory(directory);}
});

test('maker runs independent probes and executable skills before delivery without replacing its draft or inheriting the game scene',async()=>{
  const directory=await testDirectory();let step=0;
  const executed:unknown[]=[];
  const check:Verifier=async(...args)=>{
    const [program,request,,,_cast,options]=args;
    expect(_cast).toBeUndefined();expect(options?.layout).toBeUndefined();expect(options?.experiment).toBe(true);
    executed.push(request);
    return {...await fixtureVerify(...args),probeValue:program.config?.value};
  };
  const model:JsonModel={async complete(system,wrapper,_signal,images){
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    const data=(wrapper as any).input;
    const experiment={purpose:'Handwritten engineering orchestration fixture',program:{...quarksComposition,config:{value:42}},observation};
    switch(++step){
      case 1:return response({verdict:'draft',summary:'save incomplete source',source:quarksComposition.source,pending:['test actual interaction']});
      case 2:return response({verdict:'experiment',summary:'probe independently',experiment});
      case 3:
        expect(data.code.version).toBe(1);expect(data.code.source).toBe(quarksComposition.source);
        expect(data.engineering.results[0].result.probeValue).toBe(42);expect(images?.length).toBeGreaterThan(0);
        return response({verdict:'read',summary:'read professional method',references:['skill:color-separation']});
      case 4:
        expect(data.engineering.results).toHaveLength(1);
        expect(data.details.some((chapter:any)=>chapter.id==='skill:color-separation')).toBe(true);
        return response({verdict:'skill',summary:'run isolated comparisons',skill:{id:'color-separation',operation:'diagnose',...experiment,systems:[0]}});
      default:
        expect(data.engineering.results).toHaveLength(2);expect(data.code.version).toBe(1);
        expect(data.code.hash).toBe(sourceHash(quarksComposition.source));
        return response({verdict:'finish',summary:'deliver after interpreting probe',baseHash:data.code.hash,observation});
    }
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'Handwritten probe protocol fixture','handwritten',{
      stopAfterBuild:true,verify:check,cast:{casterId:'secret-game-caster'},layout:{caster:[123,0,999],objects:[]},
    });
    expect(result.agent.status).toBe('needs-review');expect(executed).toHaveLength(2);
    expect((executed[1] as Observation).samples.map(s=>s.diagnostic?.systems)).toEqual([undefined,[],[0]]);
    const files=await readdir(directory);expect(files).toContain('construction-2-receipt.json');
    expect(files.some(file=>file.startsWith('review'))).toBe(false);
  }finally{await removeTestDirectory(directory);}
});

test('draft references wait for model assets and execute the composed native consumer without replacing accepted code',async()=>{
  const directory=await testDirectory();let builds=0,executed=0,released=false;
  let releaseModel!:()=>void,requestedProbe!:()=>void;
  const modelGate=new Promise<void>(resolve=>{releaseModel=()=>{released=true;resolve();};});
  const probeRequested=new Promise<void>(resolve=>{requestedProbe=resolve;});
  const source=quarksComposition.source.replace("const mesh=shared('quarks:tetra',()=>new THREE.TetrahedronGeometry(.12));","const mesh=assets.blade.create().parts[0].geometry;");
  let executedSource='';
  const check:Verifier=async(...args)=>{
    const [program,,,signal,cast,options]=args;
    expect(released).toBe(true);expect(cast).toBeUndefined();expect(options?.layout).toBeUndefined();expect(options?.experiment).toBe(true);
    expect(program.source).toContain(modelAsset.source);expect(program.source).toContain(source);expect(signal.aborted).toBe(false);
    const visual=new VisualEffects(new Scene());
    try{
      visual.create('handwritten-composed-probe',program);
      visual.step(1/60);
      const systems=[...visual.renderer.systemToBatchIndex.keys()];
      expect(systems.some(system=>(system as ParticleSystem).instancingGeometry.type==='BoxGeometry')).toBe(true);
      expect(visual.cleanupErrors).toEqual([]);
    }finally{visual.dispose();}
    executed++;executedSource=program.source;
    return fixtureVerify(...args);
  };
  const model:JsonModel={async complete(system,wrapper){
    const data=(wrapper as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)){await modelGate;return response(modelAsset);}
    expect(system).toContain(prompts.BUILD_PROMPT);
    if(++builds===1)return response({verdict:'draft',summary:'Handwritten consumer awaiting model',source,pending:[]});
    expect(data.code.source).toBe(source);expect(data.code.hash).toBe(sourceHash(source));
    if(builds===2){requestedProbe();return response({verdict:'experiment',summary:'Handwritten composed consumer probe',experiment:{purpose:'Exercise the real accepted consumer and model dependency',program:{draftHash:data.code.hash},observation}});}
    expect(data.engineering.results[0]).toMatchObject({draftHash:sourceHash(source),result:{experiment:{draftHash:sourceHash(source),sourceHash:sourceHash(executedSource)}}});
    return response({verdict:'finish',summary:'Handwritten unchanged consumer delivery',baseHash:data.code.hash,observation});
  }};
  const pending=runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'Handwritten asset dependency fixture','handwritten',{stopAfterBuild:true,verify:check});
  try{
    await Promise.race([probeRequested,pending.then(()=>{throw Error('Agent finished without requesting its draft');})]);
    expect(executed).toBe(0);releaseModel();
    const result=await pending;
    expect(executed).toBe(1);expect(JSON.parse(result.candidate).source).toBe(executedSource);
    expect(sourceHash(executedSource)).not.toBe(sourceHash(source));
    const archive=JSON.parse(await readFile(join(directory,'construction-1','experiment.json'),'utf8'));
    expect(archive).toMatchObject({draftHash:sourceHash(source),program:{source:executedSource}});
  }finally{releaseModel();await pending.catch(()=>{});await removeTestDirectory(directory);}
});

test('engineering results cross into review while draft diagnosis stays outside formal evidence and never edits the candidate',async()=>{
  const directory=await testDirectory();let builds=0,reviews=0,formalRuns=0;
  const engineeringPrograms:string[]=[];let assembled='';
  const check:Verifier=async(...args)=>{
    const [program,request,,,cast,options]=args;
    const result=await fixtureVerify(...args);
    if(options?.experiment){
      engineeringPrograms.push(program.source);
      expect(request.samples.every(sample=>sample.time<1)).toBe(true);
      if(engineeringPrograms.length===1){expect(cast).toBeUndefined();expect(options.layout).toBeUndefined();}
      else expect(cast).toEqual({casterId:'handwritten-review-caster'});
      return {...result,engineeringOnly:'handwritten-diagnostic-marker'};
    }
    formalRuns++;assembled=program.source;return result;
  };
  const probe={samples:[{...observation.samples[0]!,time:.5,reason:'Handwritten engineering-only instant'}]};
  const model:JsonModel={async complete(system,wrapper,_signal,images){
    const data=(wrapper as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){
      if(++builds===1)return response({verdict:'draft',summary:'Handwritten accepted draft',source:quarksComposition.source,pending:[]});
      if(builds===2)return response({verdict:'experiment',summary:'Handwritten draft experiment',experiment:{purpose:'Check accepted code before delivery',program:{draftHash:data.code.hash},observation:probe}});
      expect(data.code.source).toBe(quarksComposition.source);
      return response({verdict:'finish',summary:'Handwritten delivery',baseHash:data.code.hash,observation});
    }
    expect(system).toContain(prompts.REVIEW_PROMPT);reviews++;
    expect(data.code.source).toBe(assembled);expect(data.code.hash).toBe(sourceHash(assembled));
    expect(data.batches).toHaveLength(1);expect(JSON.stringify(data.batches)).not.toContain('handwritten-diagnostic-marker');
    expect(data.engineering.results).toHaveLength(reviews===1?1:3);
    expect(data.engineering.results.every((item:any)=>item.result.engineeringOnly==='handwritten-diagnostic-marker')).toBe(true);
    expect(images?.some(image=>image.label.startsWith('construction-1 /'))).toBe(reviews===1);
    const experiment={purpose:'Diagnose current complete source without changing formal evidence',program:{draftHash:data.code.hash},observation:probe};
    if(reviews===1)return response([
      {verdict:'skill',summary:'Handwritten direct review diagnosis',skill:{id:'color-separation',operation:'diagnose',...experiment,systems:[0]}},
      {verdict:'experiment',summary:'Handwritten independent review probe',experiment:{...experiment,program:{...quarksComposition,source:assembled}}},
      {verdict:'read',summary:'Handwritten independent source lookup',read:{references:['craft:0']}},
    ]);
    expect(data.engineering.results[1].result.diagnosis.skill).toBe('color-separation');
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'Handwritten engineering handoff fixture','handwritten',{verify:check,cast:{casterId:'handwritten-review-caster'}});
    expect(result.agent.status).toBe('verified');expect(result.agent.rounds).toBe(1);
    expect(reviews).toBe(2);expect(formalRuns).toBe(1);
    expect(engineeringPrograms).toEqual([assembled,assembled,assembled]);expect(JSON.parse(result.candidate).source).toBe(assembled);
    const files=await readdir(directory);expect(files).toContain('product-engineering-1-receipt.json');expect(files).toContain('product-engineering-2-receipt.json');
  }finally{await removeTestDirectory(directory);}
});

test('maker retests changed formal code with the saved conditions and carries the exact recipe into review',async()=>{
  const directory=await testDirectory();let builds=0,reviews=0;const executed:{source:string;request:Observation;cast:unknown}[]=[];
  const revised=quarksComposition.source+'\n// handwritten revised implementation';
  const check:Verifier=async(...args)=>{if(args[5]?.experiment)executed.push({source:args[0].source,request:args[1],cast:args[4]});return fixtureVerify(...args);};
  const model:JsonModel={async complete(system,wrapper){
    const data=(wrapper as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){
      switch(++builds){
        case 1:return response({verdict:'draft',summary:'initial',source:quarksComposition.source,pending:['change']});
        case 2:return response({verdict:'experiment',summary:'current source',experiment:{purpose:'handwritten risk',observation}});
        case 3:return response({verdict:'revise',summary:'change tested code',baseHash:data.code.hash,patches:[{oldText:quarksComposition.source,newText:revised}],pending:[]});
        case 4:
          expect(data.engineering.regression).toMatchObject([{id:'construction-1',status:'source-changed'}]);
          return response({verdict:'experiment',summary:'same conditions',experiment:{repeat:['construction-1']}});
        default:
          expect(data.engineering.results[0].repeatedFrom).toBe('construction-1');
          return response({verdict:'finish',summary:'deliver',baseHash:data.code.hash,observation});
      }
    }
    if(++reviews===1)return response({verdict:'experiment',summary:'preserve construction scene across review',experiment:{repeat:['construction-2']}});
    expect(data.engineering.results.at(-1)).toMatchObject({repeatedFrom:'construction-2'});
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten replay fixture','handwritten',{verify:check,cast:{casterId:'different-review-scene'}});
    expect(result.agent.status).toBe('verified');expect(executed).toHaveLength(3);
    expect(executed[0]!.source).not.toBe(executed[1]!.source);expect(executed[1]!.source).toBe(executed[2]!.source);
    expect(executed.map(item=>item.request)).toEqual([observation,observation,observation]);expect(executed.every(item=>item.cast===undefined)).toBe(true);
  }finally{await removeTestDirectory(directory);}
});

test.each([true,false])('review automatically repeats saved formal conditions after revision and preserves their outcome (passed=%s)',async passed=>{
  const directory=await testDirectory();let reviews=0,formalRuns=0;
  const source=quarksComposition.source,nextSource=source+'\n// handwritten revision';
  const originalCast={casterId:'original-caster'},originalLayout={caster:[1,0,2] as [number,number,number],objects:[]};
  const recipe=engineeringRecipe({verdict:'experiment',summary:'register actual condition',experiment:{purpose:'handwritten original risk',program:{draftHash:sourceHash(source)},observation}},
    {cast:originalCast,layout:originalLayout,playerView:{entry:'game'}})!;
  const original={id:'original-probe',draftHash:sourceHash(source),recipe,result:{passed:true,experiment:{sourceHash:sourceHash(source)}}};
  const unrelated={id:'independent-substitute',draftHash:'different-source',result:{passed:true}};
  const executed:string[]=[];
  const check:Verifier=async(...args)=>{
    const evidence=await fixtureVerify(...args);
    if(!args[5]?.experiment){formalRuns++;return evidence;}
    expect(args[0].source).toBe(nextSource);expect(args[1]).toEqual(observation);
    expect(args[4]).toEqual(originalCast);expect(args[5]?.layout).toEqual(originalLayout);expect(args[5]?.playerView).toEqual({entry:'game'});
    executed.push(args[0].source);return {...evidence,passed,...(!passed?{kind:'program',error:'handwritten actual regression exception'}:{})};
  };
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;
    if(++reviews===1){expect(executed).toHaveLength(0);return response({verdict:'revise',baseHash:data.code.hash,summary:'handwritten revision',patches:[edit(data,source,nextSource)],changes:fixtureChanges});}
    expect(executed).toEqual([nextSource]);
    expect(data.engineering.regression).toMatchObject([{status:'current-source',passed}]);
    expect(data.engineering.currentFailures).toHaveLength(passed?0:1);
    expect(data.engineering.results[0]).toMatchObject({repeatedFrom:'original-probe',draftHash:sourceHash(nextSource),routing:{kind:'automatic-regression'}});
    if(passed&&reviews===2)return response({verdict:'read',summary:'read after regression without rerunning',read:{revisions:[1]}});
    return response({verdict:'insufficient',baseHash:data.code.hash,summary:'Handwritten orchestration fixture, no real acceptance claim.'});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten regression fixture','handwritten',{
      reviewStart:{source,design:design(fixtureDesign),observation,origin:directory,packages:[],references:[],engineering:[{receipt:original,images:[]},{receipt:unrelated,images:[]}]},
      cast:{casterId:'different-current-caster'},verify:check,
    });
    expect(formalRuns).toBe(2);expect(executed).toHaveLength(1);expect(original.draftHash).toBe(sourceHash(source));
    expect(result.agent.status).toBe(passed?'needs-review':'failed');
    if(!passed)expect(result.agent.factualFailures.join(' ')).toContain('handwritten actual regression exception');
  }finally{await removeTestDirectory(directory);}
});

test.each(['experiment','skill'] as const)('a %s reference to an invalid accepted draft returns ordinary source repair before any execution',async operation=>{
  const directory=await testDirectory();let builds=0,executed=0;
  const broken='const unresolved = missingScale;\n'+quarksComposition.source,fixed=broken.replace('missingScale','1');
  const model:JsonModel={async complete(system,wrapper){
    const data=(wrapper as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    expect(system).toContain(prompts.BUILD_PROMPT);builds++;
    if(builds===1)return response({verdict:'draft',summary:'Handwritten invalid accepted source',source:broken,pending:[]});
    if(builds===3){
      expect((wrapper as any).feedback).toMatchObject({code:'draft-not-executable',nextActions:['revise','read']});
      expect((wrapper as any).correction).toBeUndefined();expect(data.code.source).toBe(broken);expect(executed).toBe(0);
      return response({verdict:'revise',summary:'Repair the saved source instead of experiment arguments',baseHash:data.code.hash,patches:[{oldText:'const unresolved = missingScale;',newText:'const unresolved = 1;'}],pending:[]});
    }
    if(builds===2||builds===4){
      const experiment={purpose:'Handwritten current-source probe',program:{draftHash:data.code.hash},observation};
      return response(operation==='experiment'?{verdict:operation,summary:'Run current source',experiment}:{verdict:operation,summary:'Diagnose current source',skill:{id:'color-separation',operation:'diagnose',...experiment,systems:[]}});
    }
    expect(executed).toBe(1);expect(data.code.source).toBe(fixed);expect(data.code.version).toBe(2);
    return response({verdict:'finish',summary:'Handwritten repaired delivery',baseHash:data.code.hash,observation});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'Handwritten invalid-draft recovery fixture','handwritten',{stopAfterBuild:true,verify:async(...args)=>{
      executed++;expect(args[0].source).toContain(fixed);return fixtureVerify(...args);
    }});
    expect(result.agent.status).toBe('needs-review');expect(builds).toBe(5);expect(executed).toBe(1);
    expect((await readdir(directory)).filter(file=>file.endsWith('-repair-request.json'))).toEqual([]);
  }finally{await removeTestDirectory(directory);}
});

test('maker boundary retains static repair and assembly without claiming product acceptance',async()=>{
  const directory=await testDirectory();
  let builds=0,models=0;
  const verify=vi.fn<Verifier>();
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as any).input;expect(images??[]).toEqual([]);
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)){models++;return response(modelAsset);}
    expect(system).toContain(prompts.BUILD_PROMPT);
    if(++builds===1)return response({verdict:'draft',summary:'handwritten unresolved name',source:'missingFixtureValue();\n'+quarksComposition.source,pending:[],observation});
    expect(data.check.passed).toBe(false);expect(data.check.diagnostics.length).toBeGreaterThan(0);
    return response({verdict:'revise',summary:'repair handwritten unresolved name',baseHash:data.code.hash,patches:[{oldText:'missingFixtureValue();',newText:''}],pending:[],observation});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten build boundary','handwritten',{stopAfterBuild:true,verify});
    expect(result.agent).toMatchObject({status:'needs-review',rounds:0});expect(result.agent).not.toHaveProperty('review');
    expect(builds).toBe(2);expect(models).toBe(1);expect(verify).not.toHaveBeenCalled();
    const program=programModule.compileProgram(result.candidate).program;
    expect(program.source).toContain('assets["'+modelTask.id+'"]');expect(program.source).not.toContain('missingFixtureValue');
    expect(result.design.implementation.models).toEqual([modelTask]);expect(result.observation).toEqual(observation);
    expect(result.phaseTiming.designMs).toBeGreaterThan(0);expect(result.phaseTiming.buildMs).toBeGreaterThan(0);
    const files=await readdir(directory);expect(files).toContain('design-result.json');expect(files.some(f=>f.includes('review'))).toBe(false);
  }finally{await removeTestDirectory(directory);}
});

test('editor layout reaches product verification without entering design or maker prompts',async()=>{
  const directory=await testDirectory(),layout={objects:[],caster:[123,456,789] as [number,number,number]};let checks=0;
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT)||system.startsWith(prompts.BUILD_PROMPT)){
      expect(JSON.stringify(input)).not.toContain('123,456,789');expect(data).not.toHaveProperty('layout');
    }
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','handwritten',{
      layout,verify:async(...args)=>{checks++;expect(args[5]?.layout).toEqual(layout);return fixtureVerify(...args);},
    });
    expect(result.agent.status).toBe('verified');expect(checks).toBe(1);
  }finally{await removeTestDirectory(directory);}
});

test('review resume skips makers and retains inherited and newly queried evidence across reads',async()=>{
  const directory=await testDirectory();let calls=0,checks=0;
  const chapter=referenceLibrary(await loadCodeReferences()).catalog[0]!.id;
  const query={package:'quarks.core',action:'read' as const,path:'dist/types/shape/PointEmitter.d.ts',query:''};
  const foundational={package:'quarks.core',action:'read' as const,path:'dist/types/behaviors/Behavior.d.ts',query:''};
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;calls++;
    expect(data).not.toHaveProperty('plan');expect(data.design).not.toHaveProperty('implementation');
    expect(data.design.acceptance).toEqual(fixtureDesign.acceptance.map(({id})=>({id})));expect(data.design.authority).toContain('不是用户硬要求');
    expect(data.dependencies.foundation.results.length).toBeGreaterThan(0);
    expect(data.dependencies.foundationCatalog.status).toBe('available');
    expect(data.dependencies.foundationCatalog.sources.some((r:any)=>r.path.endsWith('Behavior.d.ts'))).toBe(true);
    expect(data.dependencies.foundationCatalog.sources.every((r:any)=>!('text' in r))).toBe(true);
    expect(data.dependencies.results.some((r:any)=>r.path===query.path&&r.text.includes('constructor();'))).toBe(true);
    expect(data.dependencies.foundation.results.some((r:any)=>r.path===foundational.path&&r.text.includes('interface Behavior'))).toBe(true);
    expect(data.details.references).toHaveLength(1);
    expect(data.code).toEqual({source:quarksComposition.source,hash:sourceHash(quarksComposition.source)});
    expect(data).not.toHaveProperty('sourceRead');
    if(calls===1)return response({verdict:'read',summary:'first question',read:{revisions:[1]}});
    expect(data.currentTask).toMatchObject({kind:'resolve-evidence'});
    expect(data).not.toHaveProperty('assessments');
    expect(data.details.revisions[0].source).toBe(quarksComposition.source);
    if(calls===2)return response({verdict:'read',summary:'second question',read:{references:[chapter],packages:[query]}});
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','handwritten',{
      verify:async(...args)=>{checks++;return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[query,foundational],
        references:[chapter],origin:'handwritten fixture'},
    });
    expect(result.agent.status).toBe('verified');expect(calls).toBe(3);expect(checks).toBe(1);
    expect(result.agent.review).toEqual({verdict:'pass',baseHash:sourceHash(quarksComposition.source)});
    expect(JSON.parse(result.candidate).source).toBe(quarksComposition.source);
    expect((await readdir(directory)).filter(f=>f.endsWith('-request.json')).every(f=>f.includes('-review-'))).toBe(true);
  }finally{await removeTestDirectory(directory);}
});

test('historical engineering reads survive source changes without retransmission, reruns or acceptance contamination',async()=>{
  const directory=await testDirectory();let calls=0,checks=0;
  const source=quarksComposition.source,updated='// Handwritten revision\n'+source;
  const receipt={id:'history/probe',draftHash:sourceHash('older consumer'),result:{passed:false,error:'handwritten historical diagnostic failure',
    experiment:{sourceHash:sourceHash('older assembled'),purpose:'handwritten source risk'},rawValues:[1,2,3]}};
  const image={label:'history/probe / exact-original.png',dataUrl:'data:image/png;base64,'+fixturePng.toString('base64')};
  const model:JsonModel={async complete(system,wrapper,_signal,images){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(wrapper as any).input;calls++;
    expect(JSON.stringify(data.batches)).not.toContain('historical diagnostic failure');
    expect(data.engineering.catalog).toMatchObject([{id:receipt.id,relation:'historical',error:receipt.result.error,evidenceUse:'diagnostic-only'}]);
    if(calls===1||calls===3){
      expect(data.engineering.results).toEqual([]);expect(images?.some(item=>item.label===image.label)).toBe(false);
      return response({verdict:'read',summary:'Read the preserved diagnostic without rerunning',read:{engineering:[receipt.id]}});
    }
    expect(data.engineering.results).toMatchObject([receipt]);expect(images).toContainEqual(image);
    if(calls===2)return response({verdict:'revise',summary:'Handwritten causal source change',baseHash:data.code.hash,patches:[{oldText:source,newText:updated}],changes:fixtureChanges});
    expect(data.code.source).toBe(updated);return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten archive fixture','handwritten',{
      verify:async(...args)=>{checks++;expect(args[5]?.experiment).not.toBe(true);return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten fixture',engineering:[{receipt,images:[image]}]},
    });
    expect(result.agent.status).toBe('verified');expect(calls).toBe(4);expect(checks).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('direct review receives fresh captures after sampling and revisions while reads reuse the same run',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0;
  const source='const handwrittenRevision=1;\n'+quarksComposition.source;
  const model:JsonModel={async complete(system,input,_signal,images,output,messages){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;reviews++;
    const send=(value:any)=>{const {verdict,...args}=value,parameters=verdict==='read'?{summary:args.summary,...args.read}:args;
      return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'direct-'+reviews,type:'function',function:{name:'submit_review_'+verdict,arguments:JSON.stringify(parameters)}}]}}]},'handwritten',output);};
    expect(data.prompt).toBe('handwritten player requirement');expect(messages!.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='image_url'))).toBe(true);
    if(reviews===1||reviews===5)expect(images!.length).toBeGreaterThan(0);
    expect(images!.every(image=>image.dataUrl.startsWith('data:image/png;base64,'))).toBe(true);
    if(reviews===4)expect(data.batches).toHaveLength(2);
    if(reviews===5){expect(data.code.source).toContain('handwrittenRevision=2');expect(data.batches).toHaveLength(1);expect(images!.some(image=>image.label.startsWith('product-round-2-'))).toBe(true);}
    if(reviews===1){return send({verdict:'read',summary:'read existing frame evidence',read:{evidence:[{batch:data.batches[0].id,frame:0}]}});}
    if(reviews===2){return send({verdict:'experiment',summary:'same handwritten observation',experiment:{purpose:'same handwritten observation',observation:observation}});}
    if(reviews===3){return send({verdict:'experiment',summary:'new handwritten time',experiment:{purpose:'new handwritten time',observation:{samples:[{...observation.samples[0]!,time:3}]}}});}
    if(reviews===4){expect(data).not.toHaveProperty('visualAssessment');return send({verdict:'revise',baseHash:data.code.hash,summary:'handwritten source handoff',changes:fixtureChanges,patches:[{oldText:'handwrittenRevision=1',newText:'handwrittenRevision=2'}]});}
    expect(data).not.toHaveProperty('visualAssessment');return send(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten player requirement','handwritten',{
      verify:async(...args)=>{checks++;return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten fixture'},
    });
    expect(result.agent.status).toBe('verified');expect(reviews).toBe(5);expect(checks).toBe(3);
    expect((await readdir(directory)).filter(file=>/-(?:observe|assess)-player-/.test(file))).toEqual([]);
  }finally{await removeTestDirectory(directory);}
});

test('explicit observation replay reruns unchanged code and preserves independent runs even with identical pixels',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;reviews++;
    if(reviews===1)return response({verdict:'experiment',summary:'repeat the same conditions to inspect a stochastic outcome',experiment:{purpose:'repeat the same conditions to inspect a stochastic outcome',observation:{...observation,replay:true}}});
    expect(data.observationReceipts).toEqual([{batch:'product-round-1-observation-2',status:'captured'}]);
    expect(data.batches).toHaveLength(2);return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten repeatability requirement','handwritten',{
      verify:async(...args)=>{checks++;return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[],references:[],origin:'handwritten fixture'},
    });
    expect(result.agent.status).toBe('verified');expect(result.agent.rounds).toBe(1);expect(checks).toBe(2);expect(reviews).toBe(2);
    expect(parseObservation({...observation,replay:false}).replay).toBe(false);
    expect(()=>parseObservation({...observation,replay:'true'})).toThrow('replay');
  }finally{await removeTestDirectory(directory);}
});

test('diagnostic supplements preserve the ordinary player baseline, cache masks and return unknown selections as action feedback',async()=>{
  const directory=await testDirectory();let reviews=0;
  const executed:{source:string;request:Observation}[]=[],source='const handwrittenIsolation=1;\n'+quarksComposition.source;
  const diagnostic=(systems:number[],hideObjects=['wall','caster']):Observation=>({samples:[{...observation.samples[0]!,diagnostic:{systems,hideObjects}}]});
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;reviews++;
    if(reviews===1){return response({verdict:'experiment',summary:'isolate shared contributions',experiment:{purpose:'isolate shared contributions',observation:diagnostic([1,0])}});}
    if(reviews<7){
      expect(data.batches.map((batch:any)=>batch.baseline)).toEqual(reviews<4?[true,false]:[true,false,false]);
      expect(data).not.toHaveProperty('visualAssessment');
    }
    if(reviews===2){
      expect(executed).toHaveLength(2);expect(data.observationReceipts).toEqual([{batch:'product-round-1-observation-2',status:'captured'}]);
      return response({verdict:'experiment',summary:'same selection with reordered ids',experiment:{purpose:'same selection with reordered ids',observation:diagnostic([0,1],['caster','wall'])}});
    }
    if(reviews===3){
      expect(executed).toHaveLength(2);expect(data.observationReceipts).toEqual([{batch:'product-round-1-observation-2',status:'already-observed'}]);
      return response({verdict:'experiment',summary:'a different contribution',experiment:{purpose:'a different contribution',observation:diagnostic([0])}});
    }
    if(reviews===4){expect(executed).toHaveLength(3);return response({verdict:'experiment',summary:'unknown system fixture',experiment:{purpose:'unknown system fixture',observation:diagnostic([99])}});}
    if(reviews===5||reviews===6){
      expect(executed).toHaveLength(3);expect((input as any).correction).toBeUndefined();
      expect((input as any).feedback).toMatchObject({code:'diagnostic-selection',error:expect.stringContaining(reviews===5?'99':'missing-object'),nextActions:['experiment','read']});
      if(reviews===5)return response({verdict:'experiment',summary:'unknown object fixture',experiment:{purpose:'unknown object fixture',observation:diagnostic([0],['missing-object'])}});
      return response({verdict:'revise',baseHash:data.code.hash,summary:'repair after locating the cause',changes:fixtureChanges,patches:[{oldText:'handwrittenIsolation=1',newText:'handwrittenIsolation=2'}]});
    }
    expect(data.batches.map((batch:any)=>batch.baseline)).toEqual([true]);
    expect(executed).toHaveLength(4);expect(executed[3]!.request.samples.every(sample=>!sample.diagnostic)).toBe(true);
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten isolation requirement','handwritten',{
      verify:async(...args)=>{
        const request=args[1];executed.push({source:args[0].source,request:structuredClone(request)});
        const evidence=await fixtureVerify(...args);
        return {...evidence,initial:[{id:'caster'},{id:'wall'}],frames:request.samples.map(sample=>({time:sample.time,systems:[{index:0},{index:1}]})),
          images:(evidence.images as any[]).map((image,index)=>({...image,...(request.samples[index]!.diagnostic?{role:'diagnostic',diagnostic:request.samples[index]!.diagnostic}:{})}))};
      },
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten diagnostic orchestration fixture'},
    });
    expect(result.agent).toMatchObject({status:'verified',rounds:2});expect(reviews).toBe(7);
    expect(executed.slice(0,3).every(run=>run.source===source)).toBe(true);expect(executed[3]!.source).toContain('handwrittenIsolation=2');
  }finally{await removeTestDirectory(directory);}
});

test('revision isolation intent is deferred without rejecting the patch or inheriting old system identities',async()=>{
  const directory=await testDirectory(),source='const handwrittenRevision=1;\n'+quarksComposition.source;
  const isolated:Observation={samples:[{...observation.samples[0]!,reason:'inspect the changed contribution',diagnostic:{systems:[0],hideObjects:['wall']}}]};
  const requests:Observation[]=[];let reviews=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;reviews++;
    expect((input as any).correction).toBeUndefined();
    if(reviews===1)return response({verdict:'revise',baseHash:data.code.hash,summary:'fix the observed contribution',changes:fixtureChanges,
      patches:[{oldText:'handwrittenRevision=1',newText:'handwrittenRevision=2'}],observation:isolated});
    expect(data.code.source).toContain('handwrittenRevision=2');
    expect(data.reviewNotes).toEqual(expect.arrayContaining([expect.objectContaining({version:2,hash:data.code.hash,summary:expect.stringContaining('诊断隔离尚未执行')})]));
    const receipt=data.reviewNotes.find((note:any)=>note.summary.includes('诊断隔离尚未执行'));
    expect(receipt.summary).toContain(JSON.stringify(isolated));expect(receipt.summary).toContain(sourceHash(source));
    if(reviews===2){
      expect(requests).toHaveLength(2);expect(requests[1]!.samples.every(sample=>!sample.diagnostic)).toBe(true);
      expect(requests[1]!.reason).toContain('本次仅普通采样');
      expect(data.observationReceipts).toEqual([expect.objectContaining({status:'captured',note:expect.stringContaining('本次仅普通采样')})]);
      expect(data.batches.every((batch:any)=>batch.baseline)).toBe(true);
      return response({verdict:'experiment',summary:'use the newly observed system identity',experiment:{purpose:'use the newly observed system identity',observation:{samples:[{...isolated.samples[0]!,diagnostic:{systems:[4],hideObjects:['wall']}}]}}});
    }
    expect(requests[2]!.samples[0]!.diagnostic?.systems).toEqual([4]);return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten revision diagnostic','handwritten',{
      verify:async(...args)=>{
        requests.push(structuredClone(args[1]));const evidence=await fixtureVerify(...args),index=args[0].source===source?0:4;
        return {...evidence,initial:[{id:'caster'},{id:'wall'}],frames:args[1].samples.map(sample=>({time:sample.time,systems:[{index}]})),
          images:(evidence.images as any[]).map((image,i)=>({...image,...(args[1].samples[i]!.diagnostic?{role:'diagnostic',diagnostic:args[1].samples[i]!.diagnostic}:{})}))};
      },reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten deferred isolation fixture'},
    });
    expect(result.agent).toMatchObject({status:'verified',rounds:2});expect(reviews).toBe(3);expect(requests).toHaveLength(3);
    const files=await readdir(directory);expect(files.some(file=>file.endsWith('-failure.json'))).toBe(false);
  }finally{await removeTestDirectory(directory);}
});

test('resuming an isolation-only observation first captures the original ordinary baseline',async()=>{
  const directory=await testDirectory(),requests:Observation[]=[];
  const isolated:Observation={samples:[{...observation.samples[0]!,diagnostic:{systems:[0],hideObjects:['wall']}}]};
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;
    expect(data.batches.map((batch:any)=>batch.baseline)).toEqual([true,false]);
    expect(data).not.toHaveProperty('visualAssessment');
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten restored isolation','handwritten',{
      verify:async(...args)=>{
        requests.push(structuredClone(args[1]));const evidence=await fixtureVerify(...args);
        return {...evidence,images:(evidence.images as any[]).map((image,index)=>({...image,...(args[1].samples[index]!.diagnostic?{role:'diagnostic',diagnostic:args[1].samples[index]!.diagnostic}:{})}))};
      },
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation:isolated,packages:[],references:[],origin:'handwritten restored observation'},
    });
    expect(result.agent.status).toBe('verified');expect(requests).toEqual([observation,isolated]);
  }finally{await removeTestDirectory(directory);}
});

test('model replay preserves the explicit rerun and samples each mandatory view once',async()=>{
  const directory=await testDirectory();let modelReviews=0,previews=0;
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT))return response(modelAsset);
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT)&&++modelReviews===1)return response({verdict:'experiment',summary:'handwritten explicit same-view replay',experiment:{purpose:'handwritten explicit same-view replay',observation:{...modelObservation(modelTask),replay:true}}});
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten model replay','handwritten',{
      verify:async(...args)=>{
        if(args[5]?.modelPreview){previews++;expect(args[1].samples).toHaveLength(4);if(previews===2)expect(args[1].replay).toBe(true);}
        return fixtureVerify(...args);
      },
    });
    expect(result.agent.status).toBe('verified');expect(previews).toBe(2);expect(modelReviews).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('review shares foundation bodies without maker receipts and retains their identity across source handoffs',async()=>{
  const directory=await testDirectory();let builds=0,reviews=0,checks=0;
  const basic={package:'quarks.core',action:'read' as const,path:'dist/types/behaviors/Behavior.d.ts',query:''};
  const specialized={package:'quarks.core',action:'read' as const,path:'dist/types/shape/PointEmitter.d.ts',query:''};
  let loadedBody:unknown;
  const model:JsonModel={async complete(system,input,_signal,_images,_output,messages){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){
      builds++;
      expect(data.dependencies.foundation.results.some((r:any)=>r.path===basic.path&&r.text.includes('frameUpdate'))).toBe(true);
      if(builds===1)return response({verdict:'read',summary:'handwritten maker API lookup',packages:[basic,specialized]});
      expect(data.dependencies.lastRead.map((r:any)=>r.status)).toEqual(['already-provided','loaded']);
      expect(data.dependencies.lastRead[0].at).toContain('/foundation/results/');
      return response({verdict:'draft',summary:'handwritten complete',source:quarksComposition.source,pending:[],observation});
    }
    expect(system).toContain(prompts.REVIEW_PROMPT);reviews++;
    expect(data.dependencies.foundation.results.length).toBeGreaterThan(0);
    expect(data.dependencies.foundationCatalog).toMatchObject({status:'available'});
    const indexed=data.dependencies.foundationCatalog.sources.find((r:any)=>r.package===basic.package&&r.path===basic.path);
    expect(indexed).toMatchObject({startLine:1,sha256:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(indexed).not.toHaveProperty('text');
    expect(data.dependencies.results.some((r:any)=>r.path===specialized.path&&r.text.includes('constructor();'))).toBe(true);
    if(reviews===1){
      expect(data.dependencies.lastRead).toEqual([]);
      expect(data.dependencies.results.some((r:any)=>r.path===basic.path)).toBe(false);
      return response({verdict:'read',summary:'inspect an available foundation source for a current question',read:{packages:[basic]}});
    }
    const body=data.dependencies.foundation.results.find((r:any)=>r.path===basic.path);
    expect(body).toMatchObject({sha256:indexed.sha256,text:expect.stringContaining('frameUpdate')});
    const receipt=data.dependencies.lastRead[0];
    expect(receipt.at).toMatch(/^\/input\/dependencies\/foundation\/results\/\d+$/);
    expect(data.dependencies.foundation.results[Number(receipt.at.split('/').at(-1))]).toEqual(body);
    if(reviews===2){
      expect(receipt.status).toBe('already-provided');loadedBody=body;
      return response({verdict:'read',summary:'repeat the same source range',read:{packages:[basic]}});
    }
    expect(body).toEqual(loadedBody);expect(receipt.status).toBe('already-provided');
    if(reviews===3)return response({verdict:'revise',summary:'handwritten source version change',baseHash:data.code.hash,
      patches:[{oldText:data.code.source,newText:'// handwritten changed source version\n'+data.code.source}],changes:fixtureChanges});
    expect(reviews).toBe(4);expect(data.revisions.version).toBe(2);expect(messages).toHaveLength(2);
    expect(data.code.source).toContain('// handwritten changed source version');
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten dependency handoff','handwritten',{
      verify:async(...args)=>{checks++;return fixtureVerify(...args);},
    });
    expect(result.agent.status).toBe('verified');expect(builds).toBe(2);expect(reviews).toBe(4);expect(checks).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('one review response executes current-source captures and independent probes concurrently',async()=>{
  const directory=await testDirectory();let calls=0,checks=0;
  let release!:()=>void;
  const together=new Promise<void>(resolve=>{release=resolve;});
  const model:JsonModel={async complete(_system,input){
    const data=(input as any).input;
    if(++calls===1)return response([
      {verdict:'read',summary:'inspect original',read:{revisions:[1]}},
      {verdict:'experiment',summary:'first view',experiment:{purpose:'first view',observation:observation}},
      {verdict:'experiment',summary:'second view',experiment:{purpose:'second view',observation:{samples:[{...observation.samples[0],time:3}]}}},
      {verdict:'experiment',summary:'independent handwritten probe',experiment:{purpose:'isolate',program:quarksComposition,observation}},
    ]);
    expect(checks).toBe(3);expect(data.batches).toHaveLength(2);
    expect(data.engineering.catalog).toHaveLength(1);
    expect(data.engineering.catalog[0]).toMatchObject({evidenceUse:'diagnostic-only',repeatable:false});
    expect(data.details.revisions[0].source).toBe(quarksComposition.source);
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','handwritten',{
      verify:async(...args)=>{checks++;if(checks===3)release();if(checks>1)await together;return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[],references:[],origin:'handwritten fixture'},
    });
    expect(result.agent.status).toBe('verified');expect(calls).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('host references exclude native API summaries, audits and historical results',async()=>{
  const references=await loadCodeReferences();
  expect(references.host).toContain('world.sweepSphere(from, to, radius, filter?)');
  expect(references.host).toContain('own(resource): resource');
  expect(references.host).toContain('## 模型部件交付接口');
  for(const text of Object.values(references)){
    expect(text).not.toMatch(/agent-reference|## 可复现验证与性能|## 本次验证|## 验证|experiment-\d+|Intel Core|系统提示从14932/);
  }
});

test('design reference boundaries keep professional bodies stable and reject implementation chapters',async()=>{
  const references=await loadCodeReferences(),all=referenceLibrary(references),design=referenceLibrary(references,'design');
  const implementation=all.catalog.find(c=>c.title.startsWith('原生实现核对'))!;
  expect(implementation).toBeDefined();
  expect(design.catalog).toEqual(all.catalog.filter(c=>c.id.startsWith('craft:')&&c.id!==implementation.id));
  for(const chapter of design.catalog)expect(design.read([chapter.id])).toEqual(all.read([chapter.id]));
  for(const id of ['host:0',implementation.id])expect(()=>design.read([id])).toThrow('章节不存在');
  expect(all.read([implementation.id])[0]!.text).not.toContain('agent-scope');
});

test('missing, unbalanced, nested or empty documentation boundaries fail instead of silently omitting interfaces',()=>{
  const start='<!-- agent-reference:start -->',end='<!-- agent-reference:end -->';
  for(const text of ['plain',start+'API',end,start+end,start+start+'API'+end+end,start+'API'+end+end])
    expect(()=>interfaceText(text,'fixture.md')).toThrow('fixture.md');
  expect(interfaceText(`history\n${start}\nfirst\n${end}\naudit\n${start}\nsecond\n${end}\nbenchmarks`,'fixture.md')).toBe('first\n\nsecond');
});

test('maker reads references, persists partial code and patches diagnostics before finishing without images or execution',async()=>{
  const directory=await testDirectory();let builds=0,checks=0,chapter='';
  const source='const scale = missingScale;\n'+quarksComposition.source;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as any).input;
    if(system.startsWith(REPAIR_PROMPT)){builds++;expect(builds).toBe(5);expect(data.code.source).toBe(source);expect((input as any).correction.error).toContain('baseHash');return repair(input,[{op:'replace',path:'/baseHash',value:data.code.hash}]);}
    if(system.startsWith(prompts.DESIGN_PROMPT)){
      expect(data.capabilities).toBe(CAPABILITIES);
      expect(data).not.toHaveProperty('runtime');
      expect(data.verification.evidence).toContain('真实图片');
      expect(data.verification).not.toHaveProperty('observation');
      expect(data.references.provided.some((r:any)=>r.id.startsWith('craft:'))).toBe(true);
      expect(data).not.toHaveProperty('dependencies');
      return response(fixtureDesign);
    }
    if(!system.startsWith(prompts.BUILD_PROMPT)){expect(builds).toBe(6);return response(verdict(data));}
    expect(data.runtime).toBe(NATIVE_CONTRACT);
    builds++;expect(checks).toBe(0);expect(images).toEqual([]);expect(data.check.executed).toBe(false);
    expect(data.references).not.toHaveProperty('quarks');
    if(builds===1){
      chapter=data.references.catalog[0].id;expect(data.code.version).toBe(0);
      expect(data.currentTask).toMatchObject({kind:'implement',deliverable:'draft',lookup:{references:[],packages:[]}});
      return response({verdict:'read',summary:'read needed API',references:[chapter],packages:[]});
    }
    if(builds===2){
      expect(data.currentTask).toMatchObject({kind:'implement',deliverable:'draft',lookup:{summary:'read needed API',references:[chapter],packages:[]}});
      expect(data.details.filter((r:any)=>r.id===chapter)).toHaveLength(1);expect(data.details.find((r:any)=>r.id===chapter)).toMatchObject({text:expect.any(String)});
      return response({verdict:'draft',summary:'partial implementation',source,pending:['define scale']});
    }
    expect(data.details.filter((r:any)=>r.id===chapter)).toHaveLength(1);
    if(builds===3){
      expect(data.code).toMatchObject({source,version:1});expect(data.pending).toEqual(['define scale']);expect(data.check.diagnostics[0].message).toContain('missingScale');
      expect(data.currentTask).toMatchObject({kind:'repair',deliverable:'revise'});expect(data.currentTask).not.toHaveProperty('lookup');
      return response({verdict:'finish',summary:'premature completion',baseHash:data.code.hash,observation});
    }
    if(builds===4){expect((input as any).feedback).toMatchObject({code:'draft-invalid',nextActions:['revise','read']});expect((input as any).correction).toBeUndefined();return response({verdict:'revise',summary:'repair accepted draft',baseHash:'stale',patches:[{oldText:'const scale = missingScale;',newText:'const scale = 1;'}],pending:[]});}
    expect(data.code.version).toBe(2);expect(data.check).toEqual({passed:true,diagnostics:[],executed:false});
    expect(data.currentTask).toMatchObject({kind:'complete',deliverable:'finish'});
    expect(data.changes.map((c:any)=>c.version)).toEqual([1,2]);expect(data.pending).toEqual([]);
    return response({verdict:'finish',summary:'handwritten complete',baseHash:data.code.hash,observation});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{checks++;expect(args[0].source).toContain('const scale = 1;');return fixtureVerify(...args);}});
    expect(result.agent.status).toBe('verified');expect(checks).toBe(1);
    const initial=JSON.parse(await readFile(join(directory,'code-version-1.json'),'utf8'));
    const patch=JSON.parse(await readFile(join(directory,'code-version-2.json'),'utf8'));
    expect(initial.source).toBe(source);expect(patch).not.toHaveProperty('source');
    expect(applyEdits(initial.source,patch.baseHash,patch.patches)).toBe(source.replace('missingScale','1'));
    expect(JSON.parse(await readFile(join(directory,'code-check-1.json'),'utf8'))).toMatchObject({passed:false,executed:false});
    expect(JSON.parse(await readFile(join(directory,'code-check-2.json'),'utf8'))).toMatchObject({passed:true,executed:false});
    expect(await readdir(directory)).not.toContain('code-version-3.json');
  }finally{await removeTestDirectory(directory);}
});

test('manual cancellation during staged code preserves the draft without assembling or executing it',async()=>{
  const directory=await testDirectory(),controller=new AbortController();let builds=0,checks=0;
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(!system.startsWith(prompts.BUILD_PROMPT))throw Error('must not review a draft');
    if(++builds===1)return response({verdict:'draft',summary:'partial source',source:'const root = new THREE.Group();',pending:['create systems']});
    expect(data.pending).toEqual(['create systems']);
    expect(data.currentTask).toMatchObject({kind:'implement',deliverable:'revise'});
    if(builds===2)return response({verdict:'read',summary:'confirm registration before adding emitters',references:[data.references.catalog[0].id],packages:[]});
    const chapter=data.references.provided.find((r:any)=>r.id.startsWith('host:')).id;
    expect(data.currentTask.lookup).toMatchObject({summary:'confirm registration before adding emitters',references:[chapter],packages:[],referenceResults:[{id:chapter,status:'loaded'}]});
    expect(data.code.version).toBe(1);
    controller.abort(new Error('manual maker cancellation'));throw controller.signal.reason;
  }};
  try{
    await expect(runAgent(new AgentSession(directory,withKnownFixtureContracts(model),controller.signal),'x','stub',{verify:async(...args)=>{checks++;return fixtureVerify(...args);}})).rejects.toThrow('manual maker cancellation');
    expect(checks).toBe(0);const files=await readdir(directory);expect(files).toContain('code-version-1.json');expect(files).not.toContain('product-version-1.json');
  }finally{await removeTestDirectory(directory);}
});

test.each([false,true])('complete code and sampling enter verification together after static checks (repair=%s)',async(needsRepair)=>{
  const directory=await testDirectory();let builds=0,checks=0;
  const broken='const scale = missingScale;\n'+quarksComposition.source;
  const fixed=broken.replace('missingScale','1');
  const model:JsonModel={async complete(system,input,_signal,_images,output){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.REVIEW_PROMPT)){expect(checks).toBe(1);return response(verdict(data));}
    expect(system).toContain(prompts.BUILD_PROMPT);expect(checks).toBe(0);builds++;
    const args=builds===1?{summary:'handwritten complete source',source:needsRepair?broken:fixed,pending:[],observation}
      :{summary:'repair static diagnostic and submit sampling',baseHash:data.code.hash,patches:[{oldText:'const scale = missingScale;',newText:'const scale = 1;'}],pending:[],observation};
    if(builds>1){expect(needsRepair).toBe(true);expect(builds).toBe(2);expect(data.check.passed).toBe(false);expect(data.check.diagnostics[0].message).toContain('missingScale');}
    const name=builds===1?'submit_build_code_draft':'submit_build_code_revise';
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{
      checks++;expect(args[0].source).toContain('const scale = 1;');expect(args[1]).toEqual(observation);return fixtureVerify(...args);
    }});
    expect(result.agent.status).toBe('verified');expect(builds).toBe(needsRepair?2:1);expect(checks).toBe(1);
    const files=await readdir(directory);expect(files.filter(f=>f.endsWith('-build-code-request.json')&&!f.includes('-lookup-'))).toHaveLength(builds);
    expect(JSON.parse(await readFile(join(directory,`code-check-${builds}.json`),'utf8'))).toMatchObject({passed:true,executed:false,pending:[]});
  }finally{await removeTestDirectory(directory);}
});

test('design receives common guidance and rejects an unavailable citation before handoff',async()=>{
  const directory=await testDirectory();let designs=0;
  const library=referenceLibrary(await loadCodeReferences());
  const chapter=library.read(library.catalog.map(c=>c.id)).find(c=>c.preload)!;
  const final={...fixtureDesign,implementation:{...fixtureDesign.implementation,decisions:[{...fixtureDecision,basis:'Use the method in '+chapter.id}]}};
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;expect(system).not.toContain(REPAIR_PROMPT);
    if(system.startsWith(prompts.DESIGN_PROMPT)){
      designs++;
      expect(data.details).toContainEqual(chapter);
      if(designs===1)return response({...final,implementation:{...final.implementation,decisions:[{...fixtureDecision,basis:'Unavailable chapter craft:9999'}]}});
      expect((input as any).feedback.code).toBe('design-evidence-missing');
      return response(final);
    }
    expect(designs).toBe(2);
    if(system.startsWith(prompts.BUILD_PROMPT)){expect(data.design).toEqual(final);expect(data.details).toContainEqual(chapter);return response({verdict:'draft',summary:'implement verified design',source:quarksComposition.source,pending:[],observation});}
    expect(data.design.acceptance).toEqual(final.acceptance.map(({id})=>({id})));expect(data.design).not.toHaveProperty('implementation');
    expect(data.details.references).toContainEqual(chapter);return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:fixtureVerify});
    expect(result.agent.status).toBe('verified');expect(designs).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('implementation guidance is loaded on demand and retained with professional and host references across edits and review',async()=>{
  const directory=await testDirectory();let builds=0;
  const library=referenceLibrary(await loadCodeReferences());
  const craft=library.catalog.find(section=>section.title.includes('原生实现核对'))!;
  const craftText=library.read([craft.id])[0]!.text;
  let first='',second='';
  const chapters=new Map<string,string>();
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(!system.startsWith(prompts.BUILD_PROMPT)){
      expect(data.details.references.filter((s:any)=>s.id===first||s.id===second).map((s:any)=>s.id)).toEqual([first,second]);
      expect(data.details.references.find((s:any)=>s.id===second).text).toBe(craftText);
      return response(verdict(data));
    }
    builds++;
    if(builds===1){
      expect(data.details.every((s:any)=>s.id.startsWith('craft:')&&s.id!==craft.id)).toBe(true);first=data.references.catalog[0].id;second=craft.id;
      expect(data.references.catalog).toContainEqual(craft);
      expect(JSON.stringify(input)).not.toContain(craftText);
      return response({verdict:'read',summary:'read first chapter',references:[first],packages:[]});
    }
    if(builds===2){
      expect(data.details.filter((s:any)=>s.id===first||s.id===second).map((s:any)=>s.id)).toEqual([first]);chapters.set(first,data.details.find((s:any)=>s.id===first).text);
      return response({verdict:'read',summary:'read another chapter and request first again',references:[second,first],packages:[]});
    }
    const selected=data.details.filter((s:any)=>s.id===first||s.id===second);
    expect(selected.map((s:any)=>s.id)).toEqual([first,second]);
    expect(selected[0].text).toBe(chapters.get(first));
    if(builds===3){expect(selected[1].text).toBe(craftText);chapters.set(second,selected[1].text);return response({verdict:'read',summary:'repeat existing chapter',references:[first],packages:[]});}
    expect(selected[1].text).toBe(chapters.get(second));
    if(builds===4)return codeResponse(data,'const scale=1;\n'+quarksComposition.source);
    if(builds===5||builds===6)return codeResponse(data,'const scale=2;\n'+quarksComposition.source);
    throw Error('unexpected maker action');
  }};
  try{
    expect((await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:fixtureVerify})).agent.status).toBe('verified');
    expect(builds).toBe(6);
  }finally{await removeTestDirectory(directory);}
});

test('one design and route precede parallel code/model work; all four model views pass before assembly',async()=>{
  const directory=await testDirectory(),started=new Set<string>();let release!:()=>void,modelReviews=0,productReviews=0;
  const references=await loadCodeReferences();
  const gate=new Promise<void>(r=>{release=r;});
  let signalAllStarted!:()=>void,failBeforeStart!:(error:unknown)=>void;
  const allStarted=new Promise<void>((resolve,reject)=>{signalAllStarted=resolve;failBeforeStart=reject;});
  const startedTask=(id:string)=>{started.add(id);if(started.size===3)signalAllStarted();};
  const second={...modelTask,id:'hilt'};
  const model:JsonModel={async complete(system,input,_signal,images){
    try{
    const data=(input as {input:any}).input;expect(data.prompt).toBe('original user request');expect(JSON.stringify(input)).not.toContain('handwritten private reasoning');
    const designLibrary=referenceLibrary(references,'design');
    const professional=designLibrary.read(designLibrary.catalog.map(c=>c.id)).filter(c=>c.preload);
    const currentLibrary=system.startsWith(prompts.DESIGN_PROMPT)?designLibrary:referenceLibrary(references);
    expect(data.references.catalog).toEqual(currentLibrary.catalog.filter(c=>!professional.some(p=>p.id===c.id)));
    expect(data.references.provided.map((r:any)=>r.id)).toEqual(professional.map(r=>r.id));
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)||system.startsWith(prompts.MODEL_REVIEW_PROMPT)){
      expect(data).not.toHaveProperty('runtime');expect(system).toContain('return {create}');
      expect(system).not.toContain('instancingGeometry:part.geometry');expect(system).not.toContain('宿主回调');
    }
    if(system.startsWith(prompts.BUILD_PROMPT)||system.startsWith(prompts.REVIEW_PROMPT)){
      expect(system).not.toContain('最外层 return {create}');
      expect(system).not.toContain('不创建粒子系统');
      expect(system).toContain('直接返回独立 Q.ParticleSystem');
    }
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask,second]));
    if(system.startsWith(prompts.BUILD_PROMPT)){startedTask('code');await gate;expect(data.models).toHaveLength(2);expect(data).not.toHaveProperty('codePrompt');return codeResponse(data,quarksComposition.source);}
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)){startedTask(data.task.id);await gate;expect(data.task.prompt).toBe(modelTask.prompt);return response(modelAsset);}
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT)){modelReviews++;expect(images).toHaveLength(4);expect(data.code.source).toBe(modelAsset.source);return response(verdict(data));}
    expect(modelReviews).toBe(2);productReviews++;expect(images).toHaveLength(1);expect(data).not.toHaveProperty('visualAssessment');expect(data.code.source.includes('assets["hilt"]')).toBe(true);return response(verdict(data));
    }catch(error){failBeforeStart(error);throw error;}
  }};
  const pending=runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original user request','stub',{verify:fixtureVerify});
  try{
    await Promise.race([allStarted,pending.then(()=>{throw Error('Agent finished before all three makers started');})]);
    expect([...started].sort()).toEqual(['blade','code','hilt']);release();expect((await pending).agent.status).toBe('verified');expect(productReviews).toBe(1);
    const requests=await Promise.all((await readdir(directory)).filter(name=>name.endsWith('-request.json')).map(async name=>JSON.parse(await readFile(join(directory,name),'utf8'))));
    expect(requests.filter(r=>r.input.input.references?.quarks)).toEqual([]);
    expect(requests.filter(r=>r.input.input.references?.catalog&&!r.stage.startsWith('lookup-'))).toHaveLength(8);expect(requests.filter(r=>r.stage.startsWith('lookup-'))).toHaveLength(4);
  }
  finally{release();await pending.catch(()=>{});await removeTestDirectory(directory);}
});

test('review patches assembled code directly; rerun receives new source and only new pixels',async()=>{
  const directory=await testDirectory();let builds=0,reviews=0,checks=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){builds++;return codeResponse(data,'const height=2;\n'+quarksComposition.source);}
    reviews++;expect(images).toHaveLength(1);expect(data).not.toHaveProperty('visualAssessment');expect(data.batches).toHaveLength(1);expect(data.prompt).toBe('original');
    const v=verdict(data);
    if(reviews===1)return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[edit(data,'const height=2;','const height=3;')]});
    expect(images![0]!.label).toContain('round-2');expect(data.code.source.includes('const height=3;')).toBe(true);
    expect(data.revisions).toMatchObject({version:2,changes:[{version:2,reason:'handwritten revision',hash:data.code.hash}]});
    expect(data.revisions.changes[0]).not.toHaveProperty('patches');expect(data.revisions.changes[0].changes).toEqual(fixtureChanges);expect(data.revisionChanges).toEqual(fixtureChanges);expect(data).not.toHaveProperty('assessments');return response(v);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','stub',{verify:async(...args)=>{checks++;expect(args[0].source).toContain(`const height=${checks===1?2:3};`);return fixtureVerify(...args);}});
    expect(result.agent.rounds).toBe(2);expect(builds).toBe(2);expect(checks).toBe(2);
    const restored=await restoreRevision(directory,'product');expect(restored.program).toEqual(JSON.parse(result.candidate));
    expect((await restoreRevision(directory,'product',1)).source).toContain('const height=2;');
    await expect(resolveRevision({directory,prefix:'product',version:2,hash:'stale'})).rejects.toThrow('不一致');
    const files=await readdir(directory);expect(files.some(f=>f.endsWith('-candidate.json'))).toBe(false);
    expect(JSON.parse(await readFile(join(directory,'product-version-2.json'),'utf8'))).not.toHaveProperty('source');
  }
  finally{await removeTestDirectory(directory);}
});

test('on-demand history survives revisions and requested old images accompany new sampling without unrelated images',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0,oldBatch='',initialSource='',initialReferences=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,'const height=2;\n'+quarksComposition.source);
    reviews++;const v=verdict(data);
    if(reviews===1){
      oldBatch=data.batches[0].id;initialSource=data.code.source;initialReferences=data.details.references.length;
      return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[edit(data,'const height=2;','const height=3;')]});
    }
    if(reviews===2){
      expect(checks).toBe(2);expect(images).toHaveLength(1);expect(images![0]!.label).not.toContain(oldBatch);expect(data).not.toHaveProperty('visualAssessment');
      expect(data.revisions.changes[0]).not.toHaveProperty('patches');
      return response({verdict:'read',summary:'handwritten query',read:{revisions:[1,2],evidence:[{batch:oldBatch}],images:[`${oldBatch}/frame-1.png`]}});
    }
    expect(checks).toBe(reviews===5?3:2);expect(data.revisions.version).toBe(2);
    if(reviews===3){
      expect(data.details.revisions[0].source).toBe(initialSource);
      expect(data.details.revisions[1].patches[0]).toMatchObject({oldText:'const height=2;',newText:'const height=3;'});
      expect(data.details.evidence[0].request.batch).toBe(oldBatch);
      expect(data.batches.every((b:any)=>b.version===2)).toBe(true);
      expect(images).toHaveLength(1);expect(images!.some(i=>i.label.includes(oldBatch))).toBe(true);
      return response({verdict:'read',summary:'handwritten query',read:{references:[data.references.catalog[0].id],images:[oldBatch]}});
    }
    expect(images).toHaveLength(reviews===5?2:1);expect(data.details.references).toHaveLength(initialReferences+1);expect(data.details.evidence).toHaveLength(1);
    if(reviews===4)return response({verdict:'experiment',summary:'check another time without discarding the queried images',experiment:{purpose:'check another time without discarding the queried images',observation:{samples:[{...observation.samples[0]!,time:3}]}}});
    expect(images!.some(i=>i.label.includes(oldBatch))).toBe(true);
    expect(images!.some(image=>image.label.includes('round-2-observation-2'))).toBe(true);expect(data).not.toHaveProperty('visualAssessment');
    expect(data.reviewNotes.map((n:any)=>n.summary)).toEqual(['handwritten query','handwritten query','check another time without discarding the queried images']);
    return response(v);
  }};
  try{const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{checks++;return fixtureVerify(...args);}});expect(result.agent.rounds).toBe(2);expect(reviews).toBe(5);}
  finally{await removeTestDirectory(directory);}
});

test('syntax and scope faults return to the maker; only runtime interface faults reach review',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0,builds=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){
      builds++;expect(checks).toBe(0);expect(reviews).toBe(0);expect(images).toEqual([]);
      expect(data.check.executed).toBe(false);
      if(builds===2||builds===3){
        expect(data.code.source).toBe((builds===2?'const broken=;':'const broken=missingValue;')+'\n'+quarksComposition.source);
        expect(data.check.passed).toBe(false);expect(data.check.diagnostics[0]).toMatchObject({line:1});expect(data.check.diagnostics[0].column).toBeGreaterThan(0);
      }else expect(data.check.diagnostics).toEqual([]);
      return codeResponse(data,(builds===1?'const broken=;':builds===2?'const broken=missingValue;':'const broken=1;')+'\n'+quarksComposition.source);
    }
    reviews++;const v=verdict(data);
    if(reviews===1){expect(images).toHaveLength(0);expect(data.batches[0].evidence.error).toBeTruthy();return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[edit(data,'const broken=1;','const broken=2;')]});}
    return response(v);
  }};
  try{const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>++checks===1?{passed:false,kind:'program',error:'handwritten constructor interface error'}:fixtureVerify(...args)});expect(result.agent.rounds).toBe(2);expect(checks).toBe(2);expect(builds).toBe(4);expect(reviews).toBe(2);}
  finally{await removeTestDirectory(directory);}
});

test('a syntactically invalid review patch uses only necessary source context and preserves review state',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0,original:unknown;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,'const height=1;\n'+quarksComposition.source);
    reviews++;const v=verdict(data);
    if(reviews===1)original=structuredClone(data);
    if(system.startsWith(REPAIR_PROMPT)){expect(data.referenceIds.length).toBeGreaterThan(1);expect(data).not.toHaveProperty('references');expect(data.referenceIds.every((r:any)=>r.at===undefined&&r.text===undefined)).toBe(true);}
    else{expect(data.references.catalog.length).toBeGreaterThan(1);expect(data.references).not.toHaveProperty('quarks');}
    if(reviews===2){
      expect(checks).toBe(1);expect(data.code).toEqual((original as any).code);expect(images).toEqual([]);expect(data).not.toHaveProperty('batches');expect(data.dependencies).not.toHaveProperty('foundation');
      expect(system).toContain(REPAIR_PROMPT);expect(data.checkedSource).toContain('const height=;');
      expect((input as any).correction.diagnostics.scope).toBe('program');
      expect((input as any).correction.diagnostics.diagnostics[0].message).toContain('Parsing error');
      return repair(input,[{op:'replace',path:'/patches/0/newText',value:'const height=2;'}]);
    }
    if(reviews<=2)return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[edit(data,'const height=1;',reviews===1?'const height=;':'const height=2;')]});
    expect(checks).toBe(2);expect(data.code.source.includes('const height=2;')).toBe(true);return response(v);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{checks++;expect(args[0].source).not.toContain('const height=;');return fixtureVerify(...args);}});
    expect(result.agent.rounds).toBe(2);expect(reviews).toBe(3);expect(checks).toBe(2);
    const names=await readdir(directory);expect(names.filter(n=>/^product-version-\d+.json$/.test(n))).toHaveLength(2);
  }finally{await removeTestDirectory(directory);}
});

test('local source checks use the exact model, code and program parameter scopes without executing',()=>{
  expect(()=>artifact({source:'return {create(){ return world.objects(); }};'})).toThrow(/world.*not defined/);
  expect(()=>artifact({source:'return opts.geometry;'})).toThrow(/opts.*not defined/);
  expect(()=>codeArtifact({source:'return assets.shape.create();',observation})).not.toThrow();
  expect(()=>codeArtifact({source:'return deps.shape;',observation})).toThrow(/deps.*not defined/);
  expect(()=>artifact({source:'throw Error("must never execute during validation");'})).not.toThrow();
  const source=modelAsset.source,hash=sourceHash(source),v=verdict({code:{hash}});
  expect(()=>review({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges.map(c=>({...c,criterion:'contracts'})),patches:[{oldText:source.split('\n')[0],newText:'world.objects();\n'+source.split('\n')[0]}]},source,['contracts'],'model')).toThrow(/world.*not defined/);
});

test('uninvoked source wrappers diagnose the function-body contract before native execution',()=>{
  for(const source of ['(Q, THREE) => { return new THREE.Group(); }','(function(Q, THREE){ return new THREE.Group(); });','function main(){ return new THREE.Group(); }'])
    expect(()=>codeArtifact({source,observation})).toThrow('内部 return 不会执行');
  expect(()=>codeArtifact({source:'return (() => new THREE.Group())();',observation})).not.toThrow();
  expect(()=>artifact({source:'function create(){return {parts:[]};} return {create};'})).not.toThrow();
});

test('unreachable maker code is repaired in place before execution or review without formatting quotas',async()=>{
  const directory=await testDirectory();let builds=0,checks=0;
  const unreachable=quarksComposition.source+'\nconst obsolete=1;';
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT)){
      builds++;expect(checks).toBe(0);
      if(builds===2){expect(data.code.source).toBe(unreachable);expect(data.check.diagnostics.length).toBeGreaterThan(0);}
      return codeResponse(data,builds===1?unreachable:quarksComposition.source);
    }
    return response(verdict(data));
  }};
  try{
    await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{checks++;return fixtureVerify(...args);}});
    expect(builds).toBe(3);expect(checks).toBe(1);
    const source='const a=1; const b=2; const c=3; const d=4; const e=5; const long = '+Array.from({length:180},()=> '1').join('+')+';\nreturn {create(){}};';
    expect(artifact({source}).source).toBe(source);
  }finally{await removeTestDirectory(directory);}
});

test('review can read selected reference, particles and previous images without executing or changing versions',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0;
  const report={passed:true,status:'finished',initial:[{id:'wall'}],frames:[{time:2,systems:[{index:0,count:1,aggregate:{centroid:[1,2,3]},particles:[{color:[1,.2,0,.7]}]}]}]};
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    reviews++;expect(checks).toBe(1);expect(data.revisions.version).toBe(1);expect(data.batches[0].evidence.frames[0].systems[0]).not.toHaveProperty('particles');
    const v=verdict(data),batch=data.batches[0].id;
    if(reviews===1)return response({verdict:'read',summary:'handwritten query',read:{references:['missing'],evidence:[{batch,frame:0,system:0},{batch,frame:99}]}});
    if(reviews===2){expect(data.details.errors).toHaveLength(2);expect(data.details.errors.some((e:any)=>e.error.includes('章节不存在'))).toBe(true);expect(data.details.evidence[0].details.particles[0].color).toEqual([1,.2,0,.7]);expect(images).toHaveLength(0);return response({verdict:'read',summary:'handwritten query',read:{references:[data.references.catalog[0].id],evidence:[{batch,system:0}]}});}
    expect(data.details.references[0].text.length).toBeGreaterThan(0);
    expect(data.details.evidence[0].details.particles[0].color).toEqual([1,.2,0,.7]);expect(images).toHaveLength(0);
    return response(v);
  }};
  try{
    await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{checks++;return {...await fixtureVerify(...args),...report};}});
    expect(reviews).toBe(3);expect(checks).toBe(1);
    expect(inspectEvidence([{id:'batch',evidence:report}],[{batch:'batch',frame:0}])[0]!.details.systems[0].particles[0].color).toEqual([1,.2,0,.7]);
    expect(()=>inspectEvidence([{id:'batch',evidence:report}],[{batch:'batch',frame:0,system:8}])).toThrow('系统不存在');
    const large={...report,frames:Array.from({length:10},()=>({systems:Array.from({length:10},()=>({index:0,count:16,particles:Array.from({length:16},()=>({position:[1,2,3],color:[1,1,1,1],size:[1,1,1],age:1,life:2})),aggregate:{centroid:[1,2,3]}}))}))};
    expect(JSON.stringify(summarizeEvidence(large)).length).toBeLessThan(JSON.stringify(large).length/5);
  }finally{await removeTestDirectory(directory);}
});

test('review scene edits rerun unchanged code; revised code is tested in baseline and requested variant',async()=>{
  const directory=await testDirectory();let reviews=0;const executed:{source:string;variant:boolean}[]=[];
  const scenario={reason:'moved obstacle',placements:[{objectId:'wall',position:[0,2,8]}],moves:[{time:.5,objectId:'wall',position:[0,2,9]}]};
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,'const height=1;\n'+quarksComposition.source);
    reviews++;const v=verdict(data);
    if(reviews===1)return response({verdict:'experiment',summary:'handwritten sampling',experiment:{purpose:'handwritten sampling',observation:{...observation,scenario}}});
    if(reviews===2)return response({...v,verdict:'revise',changes:fixtureChanges,summary:'修正实际观察到的高度',patches:[edit(data,'const height=1;','const height=2;')]});
    expect(data.batches.map((b:any)=>b.baseline)).toEqual([true,false]);
    expect(data.batches.every((b:any)=>b.version===2&&b.hash===data.code.hash)).toBe(true);return response(v);
  }};
  try{
    await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{
      executed.push({source:args[0].source,variant:!!args[1].scenario});return {...await fixtureVerify(...args),initial:[{id:'wall'}]};
    }});
    expect(executed.map(e=>e.variant)).toEqual([false,true,false,true]);
    expect(executed[0]!.source).toBe(executed[1]!.source);expect(executed[2]!.source).toBe(executed[3]!.source);expect(reviews).toBe(3);
    expect(()=>codeArtifact({source:quarksComposition.source,observation:{...observation,scenario}})).toThrow('仅开放');
    const v=verdict({code:{hash:sourceHash(modelAsset.source)}});
    expect(()=>review({verdict:'experiment',summary:'handwritten sampling',experiment:{purpose:'handwritten sampling',observation:{...observation,scenario}}},modelAsset.source,['quality'],'model')).toThrow('只开放');
    expect(()=>parseObservation({...observation,scenario:{...scenario,moves:[{...scenario.moves[0],time:3}]}})).toThrow('时间范围');
    expect(()=>parseObservation({...observation,scenario:{...scenario,placements:[{objectId:'wall',position:[0,NaN,0]}]}})).toThrow('有限数');
    const summary='完整说明'.repeat(101)+'\n第二段依据';
    expect(review({...v,verdict:'revise',changes:fixtureChanges,summary,patches:[{oldText:modelAsset.source,newText:'const x=1;\n'+modelAsset.source}]},modelAsset.source,['quality'],'model')).toMatchObject({summary});
  }finally{await removeTestDirectory(directory);}
});

test.each([
  {casterId:'missing',targetId:'cargo'},
  {casterId:'caster',targetId:'missing'},
])('unknown cast identities do not execute a review scene variant: %j',async cast=>{
  const directory=await testDirectory();let reviews=0,runs=0;
  const valid={casterId:'caster',targetId:'cargo'};
  const model:JsonModel={async complete(_system,input){
    const data=(input as any).input;reviews++;
    if(reviews===2){
      expect(runs).toBe(1);expect((input as any).feedback).toMatchObject({code:'scene-selection',error:expect.stringContaining('missing')});
      expect((input as any).correction).toBeUndefined();
    }
    if(reviews<3)return response({verdict:'experiment',summary:'Handwritten cast identity check',experiment:{purpose:'Handwritten cast identity check',observation:{...observation,
      scenario:{reason:'Handwritten cast inputs',cast:reviews===1?cast:valid}}}});
    expect(runs).toBe(2);return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten requirement','handwritten',{
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[],references:[],origin:'handwritten fixture'},
      verify:async(...args)=>{runs++;if(args[1].scenario)expect(args[1].scenario.cast).toEqual(valid);
        return {...await fixtureVerify(...args),initial:[{id:'caster'},{id:'cargo'}]};},
    });
    expect(result.agent.status).toBe('verified');expect(reviews).toBe(3);expect(runs).toBe(2);
  }finally{await removeTestDirectory(directory);}
});

test('invalid model source is corrected by its original maker before any model preview',async()=>{
  const directory=await testDirectory();let builds=0,previews=0,original:unknown;
  const model:JsonModel={async complete(system,input){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)||system.startsWith(REPAIR_PROMPT)){
      builds++;expect(previews).toBe(0);
      if(builds===1){original=structuredClone(data);return response({source:'return {create(){ return world.objects(); }};'});}
      expect(data.task).toEqual((original as any).task);expect(data.checkedSource).toContain('world.objects()');expect((input as any).correction.diagnostics.scope).toBe('model');return repair(input,[{op:'replace',path:'/source',value:modelAsset.source}]);
    }
    return response(verdict(data));
  }};
  try{expect((await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>{if(args[5]?.modelPreview)previews++;return fixtureVerify(...args);}})).agent.status).toBe('verified');expect(builds).toBe(2);expect(previews).toBe(1);}
  finally{await removeTestDirectory(directory);}
});

test('revised products retain initial observations and link actual frames across adjacent versions',async()=>{
  const directory=await testDirectory();let reviews=0;
  const samples:number[][]=[];
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,'const detail=1;\n'+quarksComposition.source);
    if(++reviews===1)return response({...verdict(data),verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,
      patches:[edit(data,'const detail=1;','const detail=2;')],observation:{samples:[{time:3,camera,reason:'new detail'}]}});
    expect(data.comparison).toMatchObject({before:{version:1},after:{version:2,hash:data.code.hash},frames:[{requestedTime:2,comparable:true,
      before:{image:'product-round-1-observation-1/frame-1.png'},after:{image:'product-round-2-observation-1/frame-1.png'}}]});
    expect(images!.map(image=>image.label.split(' · ')[0])).toEqual(expect.arrayContaining(['product-round-1-observation-1/frame-1.png','product-round-2-observation-1/frame-1.png']));
    expect(data.revisions.changes[0].changes).toEqual(fixtureChanges);
    return response(verdict(data));
  }};
  try{
    await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','handwritten',{verify:async(...args)=>{
      samples.push(args[1].samples.map(s=>s.time));
      return {...await fixtureVerify(...args),frames:args[1].samples.map(s=>({requestedTime:s.time,time:s.time,status:'running',camera:{requested:s.camera,referenceFound:true,position:[6,4,7],target:[0,0,0]}}))};
    }});
    expect(samples).toEqual([[2],[2,3]]);
  }finally{await removeTestDirectory(directory);}
});

test('model line patches loop through the same four views and final assembly uses the approved model',async()=>{
  const directory=await testDirectory();let modelReviews=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT))return response({source:'const detail=1;\n'+modelAsset.source});
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT)){expect(images).toHaveLength(4);const v=verdict(data);if(++modelReviews===1)return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[edit(data,'const detail=1;','const detail=2;')]});return response(v);}
    expect(data.code.source.includes('const detail=2;')).toBe(true);return response(verdict(data));
  }};
  try{expect((await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:fixtureVerify})).agent.status).toBe('verified');expect(modelReviews).toBe(2);}
  finally{await removeTestDirectory(directory);}
});

test('finite capture completes before direct acceptance, while premature pass stays rejected without rebuilding',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0;
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    const v=verdict(data);reviews++;
    if(reviews===2){expect((input as any).feedback).toMatchObject({code:'missing-evidence',error:expect.stringContaining('自然结束'),nextActions:expect.arrayContaining(['experiment'])});expect((input as any).correction).toBeUndefined();return response({verdict:'experiment',summary:'handwritten sampling',experiment:{purpose:'handwritten sampling',observation:{samples:[{time:4,camera,reason:'completion'}]}}});}
    if(reviews===1){expect(data).not.toHaveProperty('visualAssessment');expect(images).toHaveLength(1);}
    else{expect(images).toHaveLength(2);expect(data).not.toHaveProperty('visualAssessment');}
    expect(data.batches).toHaveLength(reviews===1?1:2);return response(v);
  }};
  try{const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async(...args)=>({...await fixtureVerify(...args),status:++checks===1?'running':'finished'})});expect(result.agent.rounds).toBe(1);expect(checks).toBe(2);}
  finally{await removeTestDirectory(directory);}
});

test('insufficient review returns the latest complete candidate as needs-review without claiming pass',async()=>{
  const directory=await testDirectory(),source='const detail=1;\n'+quarksComposition.source;
  let reviews=0,checks=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;
    if(++reviews===1)return response({...verdict(data),verdict:'revise',summary:'handwritten candidate improvement',changes:fixtureChanges,patches:[edit(data,'const detail=1;','const detail=2;')]});
    expect(data.code.source).toContain('const detail=2;');
    return response({verdict:'insufficient',baseHash:data.code.hash,summary:'Handwritten: the current player images cannot establish the requested folding motion.'});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten visual requirement','handwritten',{
      verify:async(...args)=>{checks++;return fixtureVerify(...args);},
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten incomplete-evidence fixture'},
    });
    const candidate=JSON.parse(result.candidate);
    expect(candidate.source).toContain('const detail=2;');expect(candidate.source).not.toContain('const detail=1;');
    expect(result.agent).toMatchObject({status:'needs-review',rounds:2,review:{verdict:'insufficient',baseHash:sourceHash(candidate.source)}});
    expect(result.agent.reason).toContain('Insufficient evidence');expect(reviews).toBe(2);expect(checks).toBe(2);
    expect(JSON.parse(await readFile(join(directory,'result.json'),'utf8')).agent.status).toBe('needs-review');
  }finally{await removeTestDirectory(directory);}
});

test.each(['diagnostic','stale-source'])('a %s image cannot support pass, and uncertainty can be returned without forced repair',async kind=>{
  const directory=await testDirectory();let reviews=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;
    if(++reviews===1)return response(verdict(data));
    expect((input as any).feedback).toMatchObject({code:'missing-evidence',error:expect.stringContaining('玩家视角')});
    expect((input as any).correction).toBeUndefined();
    return response({verdict:'insufficient',baseHash:data.code.hash,summary:'Handwritten: no eligible current player image.'});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten visual requirement','handwritten',{
      verify:async(...args)=>{
        const evidence=await fixtureVerify(...args);
        return {...evidence,images:(evidence.images as Record<string,unknown>[]).map(image=>({...image,...(kind==='diagnostic'?{role:'diagnostic'}:{sourceHash:'old-source'})}))};
      },
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[],references:[],origin:'handwritten stale/diagnostic fixture'},
    });
    expect(result.agent.status).toBe('needs-review');expect(result.agent.rounds).toBe(1);expect(reviews).toBe(2);
    expect(JSON.parse(result.candidate).source).toBe(quarksComposition.source);
  }finally{await removeTestDirectory(directory);}
});

test('an explicit duration overrun rejects pass until revised source has passing runtime facts',async()=>{
  const directory=await testDirectory(),source='const duration=7;\n'+quarksComposition.source;
  let reviews=0,checks=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;
    const facts=data.acceptanceEvidence.runtimeFacts;
    expect(data.acceptanceEvidence.userRequirements.requirements[0]).toMatchObject({seconds:6,sources:[{origin:'user',quote:'6秒内结束'}]});
    switch(++reviews){
      case 1:
        expect(data).not.toHaveProperty('visualAssessment');
        expect(facts[0].verdict).toBe('failure');return response(verdict(data));
      case 2:
        expect((input as any).feedback).toMatchObject({code:'requirement-failure',error:expect.stringContaining('超过用户期限')});
        expect((input as any).correction).toBeUndefined();expect(facts[0].checks[0].actual.elapsed).toBe(7);
        return response({...verdict(data),verdict:'revise',summary:'handwritten lifecycle correction',changes:[{criterion:'lifecycle',cause:'measured completion at 7s exceeds explicit 6s request',expected:'complete before the user bound',preserve:['appearance']}],patches:[edit(data,'const duration=7;','const duration=5;')]});
      case 3:
        expect(data).not.toHaveProperty('visualAssessment');
        expect(facts[0].verdict).toBe('success');expect(facts[0].checks[0].actual.elapsed).toBe(5);return response(verdict(data));
      default:throw Error('Unexpected handwritten protocol transition');
    }
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'6秒内结束。','handwritten',{
      verify:async(...args)=>{
        checks++;expect(args[5]?.userRequirements?.requirements[0]?.seconds).toBe(6);
        return {...await fixtureVerify(...args),elapsed:args[0].source.includes('const duration=7;')?7:5};
      },
      reviewStart:{design:design(fixtureDesign),source,observation,packages:[],references:[],origin:'handwritten duration fixture'},
    });
    expect(result.agent).toMatchObject({status:'verified',rounds:2});expect(reviews).toBe(3);expect(checks).toBe(2);
    expect(JSON.parse(result.candidate).source).toContain('const duration=5;');
    expect(JSON.parse(await readFile(join(directory,'user-requirements.json'),'utf8')).requirements[0].sources[0].origin).toBe('user');
  }finally{await removeTestDirectory(directory);}
});

test('insufficient cannot relabel an already observed factual failure as merely unknown',async()=>{
  const directory=await testDirectory();let reviews=0;
  const model:JsonModel={async complete(system,input){
    expect(system).toContain(prompts.REVIEW_PROMPT);const data=(input as any).input;reviews++;
    expect(data.acceptanceEvidence.runtimeFacts[0].verdict).toBe('failure');
    return response({verdict:'insufficient',baseHash:data.code.hash,summary:'Handwritten: the visual evidence cannot establish folding.'});
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'6秒内结束。','handwritten',{
      verify:async(...args)=>({...await fixtureVerify(...args),elapsed:7}),
      reviewStart:{design:design(fixtureDesign),source:quarksComposition.source,observation,packages:[],references:[],origin:'handwritten failure with visual uncertainty'},
    });
    expect(result.agent).toMatchObject({status:'failed',review:{verdict:'insufficient'},factualFailures:[expect.stringContaining('超过用户期限')]});
    expect(result.agent.reason).toContain('事实检查失败');expect(reviews).toBe(1);
    expect(JSON.parse(result.candidate).source).toBe(quarksComposition.source);
    expect(JSON.parse(await readFile(join(directory,'result.json'),'utf8')).agent.status).toBe('failed');
  }finally{await removeTestDirectory(directory);}
});

test('atomic line patches validate hashes, old text, boundaries and overlap',()=>{
  const source='a\nb\nc',hash=sourceHash(source);
  const replace={op:'replace',startLine:2,endLine:2,oldText:'b',newText:'B'};
  expect(applyEdits(source,hash,[replace,{op:'insert',startLine:4,endLine:4,oldText:'',newText:'d'}])).toBe('a\nB\nc\nd');
  expect(applyEdits(source,hash,[{op:'delete',startLine:2,endLine:2,oldText:'b',newText:''}])).toBe('a\nc');
  for(const edits of [[{...replace,oldText:'wrong'}],[replace,replace],[{...replace,startLine:0}],[{...replace,newText:'b'}]])expect(()=>applyEdits(source,hash,edits)).toThrow();
  expect(()=>applyEdits(source,'stale',[replace])).toThrow('baseHash');
  expect(()=>review({...verdict({code:{hash}}),criteria:[]},source,['quality'])).toThrow('未定义');
  expect(()=>plan({...fixturePlan,models:[modelTask,modelTask]})).toThrow('重复');
  expect(()=>plan({...fixturePlan,models:[{...modelTask,id:'invalid-model'}]})).toThrow(/implementation\.models\[\]\.id.*不允许连字符.*decisions\[\]\.owner/);
  expect(()=>plan({...fixturePlan,models:[{...modelTask,id:'constructor'}]})).toThrow('保留名称');
  expect(modelObservation(modelTask).samples).toHaveLength(4);
});

test('complete-line text patches accept trailing separators without changing replacement semantics',()=>{
  for(const separator of ['\n','\r\n'])for(const trailing of ['',separator]){
    const source=['a','b','c'].join(separator)+trailing,hash=sourceHash(source);
    for(const [oldText,newText] of [['b'+separator,'B'+separator],['b'+separator,''],['a'+separator+'b'+separator,'A'+separator]] as const){
      const patches=resolveTextEdits(source,hash,[{oldText,newText}]);
      expect(applyEdits(source,hash,patches)).toBe(source.replace(oldText,newText));
    }
    const patches=resolveTextEdits(source,hash,[{oldText:'a'+separator,newText:'A'+separator},{oldText:'b'+separator,newText:'B'+separator}]);
    expect(applyEdits(source,hash,patches)).toBe(source.replace('a','A').replace('b','B'));
  }
  const source='a\nb\nc',hash=sourceHash(source);
  expect(applyEdits(source,hash,resolveTextEdits(source,hash,[{oldText:'b\n',newText:'B'}]))).toBe('a\nBc');
  expect(()=>resolveTextEdits('b\nb\nc',sourceHash('b\nb\nc'),[{oldText:'b\n',newText:'B\n'}])).toThrow('匹配多处');
  expect(()=>resolveTextEdits(source,hash,[{oldText:'a\nb\n',newText:'A\n'},{oldText:'b\n',newText:'B\n'}])).toThrow('重叠');
});

test('image transport rejects invalid paths and non-PNG data',async()=>{
  const directory=await testDirectory();
  try{await expect(reviewImages(directory,[{file:'../outside.png',time:0,requestedTime:0,camera,reason:'bad'}],'batch')).rejects.toThrow('无效');await writeFile(join(directory,'frame-1.png'),'not png');await expect(reviewImages(directory,[{file:'frame-1.png',time:0,requestedTime:0,camera,reason:'bad'}],'batch')).rejects.toThrow('不是 PNG');}
  finally{await removeTestDirectory(directory);}
});


test('generation context includes services without hardcoded workbench layout',()=>{
  for(const context of [CAPABILITIES,NATIVE_CONTRACT,SYSTEM_PROMPT,...Object.values(prompts)]){expect(context).not.toContain('初始场景');expect(context).not.toContain('"id":"target"');expect(context).not.toContain('"id":"wall"');}
});

test('a provider JSON syntax error reaches stage correction with exact candidate and usage counted once',async()=>{
  const directory=await testDirectory();let designs=0;
  const malformed=JSON.stringify(fixtureDesign)+'}';
  const model:JsonModel={async complete(system,input){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT)||system.startsWith(REPAIR_PROMPT)){
      if(++designs===1)return parseResponse({choices:[{finish_reason:'stop',message:{content:malformed,reasoning_content:'private fixture reasoning'}}],usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}},'handwritten');
      expect((input as any).correction).not.toHaveProperty('previous');expect((input as any).correction.error).toContain('SyntaxError');
      expect((input as any).correction.syntax.offset).toBe(malformed.length-1);
      expect(JSON.stringify(input)).not.toContain('private fixture reasoning');return repair(input,[{start:malformed.length-1,deleteCount:1,text:''}]);
    }
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    return response(verdict(data));
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','stub',{verify:fixtureVerify});
    expect(designs).toBe(2);expect(result.agent.status).toBe('verified');expect(result.usage).toMatchObject({calls:7,reportedCalls:1,totalTokens:30});
    expect(JSON.parse(await readFile(join(directory,'002-design-response.json'),'utf8')).rawContent).toBe(malformed);
    expect(await readdir(directory)).toContain('002-design-failure.json');
  }finally{await removeTestDirectory(directory);}
});

test('missing pending continues the maker dialogue and records corrected edits and usage only once',async()=>{
  const directory=await testDirectory();let builds=0,original:unknown,wire='';
  const source='const scale=1;\n'+quarksComposition.source;
  const model:JsonModel={async complete(system,input,_signal,images,output){
    const data=(input as any).input??original;
    if(system.startsWith(REPAIR_PROMPT)){
      builds++;expect(builds).toBe(3);expect(data.code).toEqual({hash:(original as any).code.hash});expect(images).toEqual([]);
      expect((input as any).correction).toMatchObject({document:JSON.parse(wire),format:'json',representation:{format:'tool-arguments',toolName:'submit_build_code_revise'},error:expect.stringContaining('pending')});
      expect(JSON.stringify(input)).not.toContain('private fixture reasoning');return repair(input,[{op:'add',path:'/pending',value:[]}]);
    }
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(!system.startsWith(prompts.BUILD_PROMPT))return response(verdict(data));
    builds++;expect(images).toEqual([]);
    if(builds===1)return codeResponse(data,source);
    if(builds===2){
      const revision={summary:'handwritten repair',baseHash:data.code.hash,patches:[{oldText:'const scale=1;',newText:'const scale=2;'}]};
      original=structuredClone(data);wire=JSON.stringify(revision);
      return parseResponse({choices:[{finish_reason:'tool_calls',message:{reasoning_content:'private fixture reasoning',tool_calls:[{id:'call_1',type:'function',function:{name:'submit_build_code_revise',arguments:builds===2?wire:JSON.stringify({...revision,pending:[]})}}]}}],...(builds===2?{usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}}:{})},'handwritten',output);
    }
    expect(data.code).toMatchObject({version:2,source:source.replace('scale=1','scale=2')});
    return codeResponse(data,data.code.source);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','stub',{verify:fixtureVerify});
    expect(result.agent.status).toBe('verified');expect(builds).toBe(4);expect(result.usage).toMatchObject({calls:8,reportedCalls:1,totalTokens:30});
    const saved=JSON.parse(await readFile(join(directory,'005-build-code-response.json'),'utf8'));expect(saved.rawContent).toBe(wire);expect(saved.candidate).toBe(wire);
    const files=await readdir(directory);expect(files).toContain('005-build-code-failure.json');expect(files.filter(f=>/^code-version-/.test(f))).toEqual(['code-version-1.json','code-version-2.json']);
  }finally{await removeTestDirectory(directory);}
});

test('a completed non-tool review returns to native review tools without executing its prose or rerunning evidence',async()=>{
  const directory=await testDirectory();let reviews=0,checks=0,original:unknown;
  const model:JsonModel={async complete(system,input,_signal,_images,output){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    if(++reviews===1){
      original=structuredClone(data);
      return parseResponse({choices:[{finish_reason:'stop',message:{content:'handwritten invalid prose',reasoning_content:'private fixture reasoning'}}]},'handwritten',output);
    }
    expect(data).toEqual(original);expect(checks).toBe(1);expect(system).toContain(prompts.REVIEW_PROMPT);
    expect((input as any).correction).toBeUndefined();expect((input as any).feedback.code).toBe('native-tool-required');
    expect(output!.name).toBe('submit_review');
    expect(JSON.stringify(input)).not.toContain('private fixture reasoning');
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'retry',type:'function',function:{name:'submit_review_pass',arguments:JSON.stringify({baseHash:data.code.hash})}}]}}]},'handwritten',output);
  }};
  try{
    expect((await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','stub',{verify:async(...args)=>{checks++;return fixtureVerify(...args);}})).agent.status).toBe('verified');
    expect(reviews).toBe(2);expect(checks).toBe(1);
  }finally{await removeTestDirectory(directory);}
});

test.each([false,true])('assembled compile errors enter repair without executing the invalid program (model=%s)',async isModel=>{
  const directory=await testDirectory();let repairs=0,checks=0;
  // Fault injection covers a runtime parser rejection after producer scope checks pass.
  const compiler=vi.spyOn(programModule,'compileProgram').mockImplementationOnce(()=>{throw new SyntaxError('handwritten runtime parser rejection');});
  const model:JsonModel={async complete(system,input,_signal,images){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels(isModel?[modelTask]:[]));
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT))return response(modelAsset);
    const v=verdict(data);
    if(!repairs){
      expect(checks).toBe(0);expect(images).toEqual([]);
      expect(data.batches[0].evidence).toMatchObject({passed:false,kind:'program',error:expect.stringContaining('runtime parser rejection')});
      repairs++;return response({...v,verdict:'revise',summary:'handwritten revision',changes:fixtureChanges,patches:[{oldText:data.code.source,newText:'// handwritten parser repair\n'+data.code.source}]});
    }
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT))expect(images!.length).toBeGreaterThan(0);
    else{expect(images!.length).toBeGreaterThan(0);expect(data).not.toHaveProperty('visualAssessment');}
    return response(v);
  }};
  try{
    expect((await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'original','stub',{verify:async(...args)=>{checks++;return fixtureVerify(...args);}})).agent.status).toBe('verified');
    expect(repairs).toBe(1);expect(checks).toBe(isModel?2:1);
    const prefix=isModel?`model-${modelTask.id}`:'product';
    expect(JSON.parse(await readFile(join(directory,`${prefix}-round-1-observation-1.json`),'utf8')).evidence.kind).toBe('program');
  }finally{compiler.mockRestore();await removeTestDirectory(directory);}
});

test('stage prompts and every readable host chapter exclude named experiment recipes',async()=>{
  // A regression guard for known leaks; absence of these names is not a proof of generality.
  const references=await loadCodeReferences();
  for(const context of [CAPABILITIES,NATIVE_CONTRACT,SYSTEM_PROMPT,...Object.values(prompts),...Object.values(references)].map(value=>typeof value==='string'?value:JSON.stringify(value)))
    expect(context).not.toMatch(/火球|火焰|火星|爆炸|蓄力|尾焰|闪电|光环|飞剑|光剑|剑刃|烟雾|机械构件|实体盾牌|experiment-\d+/);
  expect(prompts.DESIGN_PROMPT).toContain('不依据对象名称或类别');
});

test('a branch failure drains other in-flight work and never reaches product review',async()=>{
  const directory=await testDirectory(),controller=new AbortController();let release!:()=>void,signalStarted!:()=>void,settled=false,productReviews=0;
  const gate=new Promise<void>(r=>{release=r;});
  const modelStarted=new Promise<void>(resolve=>{signalStarted=resolve;});
  const model:JsonModel={async complete(system,input){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.BUILD_PROMPT))throw Error('handwritten fatal transport failure');
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)){signalStarted();await gate;return response(modelAsset);}
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT))return response(verdict(data));
    productReviews++;throw Error('must not review an incomplete product');
  }};
  const pending=runAgent(new AgentSession(directory,withKnownFixtureContracts(model),controller.signal),'x','stub',{verify:fixtureVerify}).then(()=>{settled=true;return '';},e=>{settled=true;return String(e);});
  try{
    await Promise.race([modelStarted,pending.then(result=>{throw Error(result||'Agent finished before the model maker started');})]);
    expect(settled).toBe(false);release();expect(await pending).toContain('fatal transport');expect(productReviews).toBe(0);
  }
  finally{release();controller.abort();await pending;await removeTestDirectory(directory);}
});

test('successful verification without images fails instead of claiming review success',async()=>{
  const directory=await testDirectory();let reviews=0;
  const model:JsonModel={async complete(system,input){
    const data=(input as {input:any}).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(fixtureDesign);
    if(system.startsWith(prompts.BUILD_PROMPT))return codeResponse(data,quarksComposition.source);
    reviews++;throw Error('must not review missing images');
  }};
  try{await expect(runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'x','stub',{verify:async()=>({passed:true,status:'finished'})})).rejects.toThrow('缺少实际运行截图');expect(reviews).toBe(0);}
  finally{await removeTestDirectory(directory);}
});

test('engineering uses low effort while lookup and repairs disable thinking and design retains configured effort',async()=>{
  const directory=await testDirectory();const outputs:any[]=[];
  const session=new AgentSession(directory,{async complete(_system,_input,_signal,_images,output){outputs.push(output);throw Error('Handwritten mode inspection');}},new AbortController().signal);
  const lookup=['lookup-design','lookup-build-code'];
  const engineering=['build-code','build-model-fixture','review','review-model-fixture'];
  const creative=['design'];
  try{
    for(const stage of [...lookup,...engineering,...creative]){
      await expect(session.call(stage,'Handwritten mode fixture',{input:{prompt:'Handwritten requirement'}},value=>value)).rejects.toThrow('Handwritten mode inspection');
      expect(outputs.at(-1)).toMatchObject({stage});
      expect(outputs.at(-1).thinking).toBe(lookup.includes(stage)?'disabled':undefined);
      expect(outputs.at(-1).reasoningEffort).toBe(engineering.includes(stage)?'low':undefined);
    }
    let calls=0;
    const repairSession=new AgentSession(join(directory,'repair'),{async complete(_system,_input,_signal,_images,output){
      expect(output?.stage).toBe('build-code');
      if(++calls===1){expect(output?.thinking).toBeUndefined();expect(output?.reasoningEffort).toBe('low');return response({});}
      expect(output?.thinking).toBe('disabled');
      expect(output?.name).toBe('repair_submission');throw Error('Handwritten repair inspection');
    }},new AbortController().signal);
    await expect(repairSession.call('build-code','fixture',{},value=>value)).rejects.toBeInstanceOf(ContractError);
    await expect(repairSession.call('build-code','fixture',{},value=>value)).rejects.toThrow('Handwritten repair inspection');
  }finally{await removeTestDirectory(directory);}
});

test('session stores raw response before rejecting schema and never edits or silently retries output',async()=>{
  const directory=await testDirectory();
  const raw='{"notDesign":true}';let calls=0;
  const session=new AgentSession(directory,withKnownFixtureContracts({async complete(){calls++;return {rawContent:raw,candidate:raw,thinking:'',model:'handwritten-stub'};}}),new AbortController().signal);
  try{
    await expect(session.call('design','contract',{prompt:'x'},design)).rejects.toThrow();
    const response=JSON.parse(await readFile(join(directory,'001-design-response.json'),'utf8'));expect(response.rawContent).toBe(raw);
    expect(await readdir(directory)).toContain('001-design-failure.json');
    expect(calls).toBe(1);
  }finally{await removeTestDirectory(directory);}
});


test('manual cancellation still ends repeated contract corrections with raw responses retained',async()=>{
  const directory=await testDirectory(),controller=new AbortController();let calls=0;
  const model:JsonModel={async complete(){if(++calls===4)controller.abort(new Error('manual cancellation'));return {candidate:'{}',rawContent:'{}',model:'handwritten-stub',thinking:''};}};
  try{
    await expect(runAgent(new AgentSession(directory,withKnownFixtureContracts(model),controller.signal),'x','stub',{verify:fixtureVerify})).rejects.toThrow('manual cancellation');
    expect(calls).toBe(4);expect((await readdir(directory)).filter(f=>f.endsWith('-response.json'))).toHaveLength(5);
  }finally{await removeTestDirectory(directory);}
});


test('statistics count schema failures and reported truncated usage once; missing usage stays explicit and elapsed time freezes',async()=>{
  const directory=await testDirectory();let calls=0;
  const clock=vi.spyOn(performance,'now').mockReturnValue(1000);
  const model:JsonModel={async complete(){
    calls++;
    if(calls===3){const usage={prompt_tokens:300,completion_tokens:40,total_tokens:340,prompt_cache_hit_tokens:250,prompt_cache_miss_tokens:50,completion_tokens_details:{reasoning_tokens:40}};throw new GenerationError('truncated',{chunks:[{usage},{usage}]});}
    if(calls===4)throw new GenerationError('connection closed',{});
    return {candidate:'{}',rawContent:'{}',thinking:'',model:'fixture',usage:{promptTokens:calls*100,completionTokens:calls===1?20:30,totalTokens:calls===1?120:230,...(calls===1?{cachedPromptTokens:0,uncachedPromptTokens:100,reasoningCompletionTokens:5}:{})}};
  }};
  try{
    const session=new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal);
    await session.call('first','contract',{},v=>v);
    await expect(session.call('schema','contract',{},design)).rejects.toThrow();
    await expect(session.call('truncated','contract',{},v=>v)).rejects.toThrow('truncated');
    await expect(session.call('missing','contract',{},v=>v)).rejects.toThrow('connection closed');
    clock.mockReturnValue(2500);const stats=session.finish();
    expect(stats.usage).toEqual({calls:4,reportedCalls:3,promptTokens:600,completionTokens:90,totalTokens:690,cacheReportedCalls:2,cachedPromptTokens:250,uncachedPromptTokens:150,reasoningCompletionTokens:45});
    expect(stats.timing.elapsedMs).toBe(1500);expect(stats.timing.finishedAt).toBeTypeOf('number');
    stats.usage.promptTokens=0;clock.mockReturnValue(5000);
    expect(session.snapshot().usage.promptTokens).toBe(600);expect(session.snapshot().timing.elapsedMs).toBe(1500);
  }finally{clock.mockRestore();await removeTestDirectory(directory);}
});


test('code, model and review inspect installed dependencies through the normal correction and journal flow',async()=>{
  const directory=await testDirectory();let builds=0,models=0,reviews=0;
  const query={package:'quarks.core',action:'read',path:'dist/types/shape/PointEmitter.d.ts',query:''};
  const model:JsonModel={async complete(system,input){
    const data=(input as any).input;
    if(system.startsWith(prompts.DESIGN_PROMPT))return response(designForModels([modelTask]));
    if(system.startsWith(prompts.MODEL_BUILD_PROMPT)){
      if(++models===1)return response({verdict:'read',summary:'read model dependency',references:[],packages:[query]});
      expect(data.dependencies.results[0].text).toContain('constructor();');return response(modelAsset);
    }
    if(system.startsWith(prompts.BUILD_PROMPT)){
      builds++;
      if(builds===1)return response({verdict:'read',summary:'invalid package path',references:[],packages:[{...query,path:'../.env.local'}]});
      if(builds===2){expect(data.dependencies.results[0].error).toContain('越界');return response({verdict:'read',summary:'locate signature',references:[],packages:[query]});}
      expect(data.dependencies.results).toHaveLength(2);expect(data.dependencies.results[1].text).toContain('constructor();');
      return codeResponse(data,quarksComposition.source);
    }
    if(system.startsWith(prompts.MODEL_REVIEW_PROMPT))return response(verdict(data));
    const result=verdict(data);
    if(++reviews===1)return response({verdict:'read',summary:'handwritten query',read:{packages:[query]}});
    expect(data.dependencies.results.some((r:any)=>r.text?.includes('constructor();'))).toBe(true);return response(result);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'dependency read fixture','stub',{verify:fixtureVerify});
    expect(result.agent.status).toBe('verified');expect(models).toBe(2);expect(reviews).toBe(2);expect(builds).toBe(4);
    const files=await readdir(directory);expect(files.some(f=>f.endsWith('build-code-failure.json'))).toBe(false);
    const requests=await Promise.all(files.filter(f=>f.endsWith('-request.json')).map(async f=>JSON.parse(await readFile(join(directory,f),'utf8'))));
    expect(requests.some(r=>r.input.input.dependencies?.results?.some((r:any)=>r.text?.includes('constructor();')))).toBe(true);
  }finally{await removeTestDirectory(directory);}
});


test('design reads topics by question and hands accepted decisions and actual evidence to later tasks',async()=>{
  const directory=await testDirectory();let designs=0,builds=0,models=0;const seen=new Set<string>();
  const chapter=referenceLibrary(await loadCodeReferences()).read(['craft:2'])[0]!;
  const query={package:'quarks.core',action:'read',path:'src/shape/SphereEmitter.ts',query:'',startLine:1,endLine:8};
  const final=designForModels([modelTask]);
  final.implementation.decisions.push({id:'physical-response',owner:'shared',choice:'Handwritten fixture: actual object response shares the visible action and ends on release.',basis:'Handwritten behavioral requirement, not an observed model result.',adjustable:'Response magnitude; preserve the stated behavior.'});
  const includes=(value:unknown,text:string):boolean=>value===text||!!value&&typeof value==='object'&&Object.values(value).some(v=>includes(v,text));
  const model:JsonModel={async complete(system,input,_signal,_images,output,messages){
    const data=(input as any).input;
    let action:any;
    if(system.startsWith(prompts.DESIGN_PROMPT)){
      expect(data).not.toHaveProperty('runtime');expect(data).not.toHaveProperty('dependencies');
      expect(data.references.catalog.every((c:any)=>c.id.startsWith('craft:')&&!c.title.includes('原生实现核对'))).toBe(true);
      expect(JSON.stringify(output)).not.toMatch(/packages|startLine|endLine/);
      expect(system).not.toContain('assets[id].create()');
      if(++designs===1){
        expect(data.references.catalog.some((c:any)=>c.id===chapter.id)).toBe(true);
        expect(data.details).not.toContainEqual(chapter);
        expect(data.details.every((c:any)=>c.preload)).toBe(true);
        expect(data.details.every((c:any)=>c.id.startsWith('craft:')&&!c.title.includes('原生实现核对'))).toBe(true);
        action={verdict:'read',summary:'choose quantities from professional guidance',decisions:[fixtureDecision],references:[chapter.id]};
      }else{
        expect(data.decisions).toEqual([fixtureDecision]);
        expect(data.references.catalog.some((c:any)=>c.id===chapter.id)).toBe(false);
        action=final;
      }
    }else{
      seen.add(output!.name);
      if(system.startsWith(prompts.BUILD_PROMPT)||system.startsWith(prompts.MODEL_BUILD_PROMPT))expect(data.design).toEqual(final);
      else{expect(data.design.acceptance).toEqual(final.acceptance.map(({id})=>({id})));expect(data.design).not.toHaveProperty('implementation');}
      expect(JSON.stringify(messages)).not.toContain('private-design-fixture');
      if(system.startsWith(prompts.BUILD_PROMPT))action=++builds===1
        ? {verdict:'read',summary:'handwritten stale chapter plus a new implementation query',references:[chapter.id],packages:[query]}
        : JSON.parse(codeResponse(data,quarksComposition.source).candidate);
      else if(system.startsWith(prompts.MODEL_BUILD_PROMPT))action=++models===1?{verdict:'read',summary:'independent implementation query',packages:[query]}:modelAsset;
      else action=verdict(data);
    }
    if(!system.startsWith(prompts.DESIGN_PROMPT)||designs>1){
      const bodies=Array.isArray(data.details)?data.details:data.details.references;
      expect(bodies.find((c:any)=>c.id===chapter.id).text).toBe(chapter.text);
      expect(data.references.provided.find((c:any)=>c.id===chapter.id).hash).toBe(chapter.hash);
      if(!system.startsWith(prompts.DESIGN_PROMPT)&&(!system.startsWith(prompts.BUILD_PROMPT)||builds>1)&&(!system.startsWith(prompts.MODEL_BUILD_PROMPT)||models>1))
        expect(data.dependencies.results.some((r:any)=>r.path===query.path&&r.text)).toBe(true);
      const wire=messages!.filter(m=>m.role!=='system').flatMap(m=>typeof m.content==='string'?[m.content]:Array.isArray(m.content)?m.content.flatMap(p=>p.type==='text'?[p.text]:[]):[]).map(text=>{try{return JSON.parse(text);}catch{return text;}});
      expect(includes(wire,chapter.text)).toBe(true);
    }
    const name=action.verdict?output!.name+'_'+action.verdict:output!.name;
    const {verdict:_action,...args}=action;
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,reasoning_content:system.startsWith(prompts.DESIGN_PROMPT)?'private-design-fixture':'handwritten local task',tool_calls:[{id:name+'-'+designs+'-'+builds,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  try{
    const result=await runAgent(new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),'handwritten requirement','stub',{verify:fixtureVerify});
    expect(result.agent.status).toBe('verified');expect(designs).toBe(2);
    expect([...seen].sort()).toEqual(['submit_build_code','submit_model','submit_model_review','submit_review']);
    const requests=await Promise.all((await readdir(directory)).filter(f=>f.endsWith('-request.json')).map(async f=>JSON.parse(await readFile(join(directory,f),'utf8'))));
    expect(requests.some(r=>r.stage==='plan'||r.purpose==='submission-repair')).toBe(false);
    expect(requests.some(r=>r.input.input.currentTask?.lookup?.referenceResults?.some((x:any)=>x.status==='already-provided'))).toBe(true);
  }finally{await removeTestDirectory(directory);}
});
