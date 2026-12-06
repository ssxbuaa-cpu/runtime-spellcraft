import {withKnownFixtureContracts} from './fixtures/knowledge.ts';
import {expect,test} from 'vitest';
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {runAgent} from '../server/agent/agent.ts';
import {GenerationError,UpstreamTruncationError,parseResponse,type JsonModel,type ModelMessage,type StructuredOutput} from '../server/provider.ts';
import {BUILD_PROMPT} from '../server/agent/prompts.ts';
import {REPAIR_PROMPT} from '../server/agent/submission.ts';
import {sourceHash,applyEdits,resolveTextEdits} from '../server/agent/patch.ts';

// Handwritten provider envelopes and byte fixtures test continuation and cost
// accounting only. They are not model responses or visual-quality evidence.
const root=resolve('.local/tests');
async function withDirectory(run:(directory:string)=>Promise<void>){
  await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'truncation-'));
  try{await run(directory);}finally{if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');await rm(directory,{recursive:true,force:true});}
}
const source='const root = new THREE.Group(); return root;';
const design={name:'handwritten frozen design',implementation:{decisions:[{choice:'Preserve the accepted design.'}]}};
const usage={prompt_tokens:100,completion_tokens:30,total_tokens:130,prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:20,completion_tokens_details:{reasoning_tokens:20}};
const raw=(name:string,args:unknown,thought='handwritten complete reasoning',finish='tool_calls')=>({choices:[{finish_reason:finish,message:{content:null,reasoning_content:thought,tool_calls:[{id:'call-'+name,type:'function',function:{name,arguments:typeof args==='string'?args:JSON.stringify(args)}}]}}]});
const completed=(name:string,args:unknown,output:StructuredOutput|undefined,thought?:string)=>parseResponse(raw(name,args,thought),'handwritten',output);
const partial=(reported=true)=>({...raw('submit_build_code_draft',{summary:'never execute',source:'discarded truncated source',pending:[]},'discarded truncated reasoning','length'),
  ...(reported?{usage,chunks:[{usage},{usage}]}:{})});

test('repeated native truncation returns to the same stage, preserves raw failures, and counts each reported request once',async()=>withDirectory(async directory=>{
  let calls=0,validated=0;
  const input={input:{prompt:'handwritten semantic request',design,code:{source:'',hash:sourceHash('')},pending:['implement accepted design']}};
  const failures:unknown[]=[];
  const model:JsonModel={async complete(system,current,_signal,_images,output,messages){
    calls++;expect(system).toContain(BUILD_PROMPT);expect((current as any).input).toEqual(input.input);
    expect(output?.name).toBe('submit_build_code');
    expect(JSON.stringify(messages)).not.toMatch(/discarded truncated/);
    expect(messages!.filter(message=>message.role==='assistant')).toHaveLength(0);
    if(calls>1){
      expect((current as any).feedback).toMatchObject({code:'upstream-truncation',interruption:{requestId:`00${calls-1}-build-code`,finishReason:'length',operationApplied:false}});
      expect((current as any).feedback.instruction).toContain('draft');
    }
    if(calls<=4){const value=partial(calls!==2);failures.push(value);return parseResponse(value,'handwritten',output);}
    return parseResponse({...raw('submit_build_code_draft',{summary:'saved responsibility',source,pending:['remaining behavior']}),usage:{...usage,completion_tokens:10,total_tokens:110,completion_tokens_details:{reasoning_tokens:5}}},'handwritten',output);
  }};
  const session=new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal);
  for(let index=0;index<4;index++){
    await expect(session.call('build-code',BUILD_PROMPT,input,value=>{validated++;return value;})).rejects.toMatchObject({interruption:'upstream-truncation'});
    expect(validated).toBe(0);expect(session.continues('build-code')).toBe(false);
  }
  expect(await session.call('build-code',BUILD_PROMPT,input,value=>{validated++;return value;})).toMatchObject({verdict:'draft',source,pending:['remaining behavior']});
  expect(validated).toBe(1);expect(calls).toBe(5);
  expect(session.snapshot().usage).toEqual({calls:5,reportedCalls:4,promptTokens:400,completionTokens:100,totalTokens:500,cachedPromptTokens:320,uncachedPromptTokens:80,cacheReportedCalls:4,reasoningCompletionTokens:65});
  for(let index=0;index<4;index++)expect(JSON.parse(await readFile(join(directory,`00${index+1}-build-code-failure.json`),'utf8'))).toMatchObject({rawResponse:failures[index],retryable:false});
  expect((await readdir(directory)).filter(file=>file.endsWith('-validated.json'))).toEqual(['005-build-code-validated.json']);
  const saved=JSON.parse(await readFile(join(directory,'005-build-code-request.json'),'utf8'));
  expect(saved.input.feedback.interruption.requestId).toBe('004-build-code');
}));

test('an interrupted revision preserves the accepted draft, source receipt, pending tasks and complete thinking dialogue',async()=>withDirectory(async directory=>{
  let calls=0,validations=0;
  const pending=['finish behavior'],hash=sourceHash(source),nextSource=source.replace('return root;','root.visible = false; return root;');
  const input={input:{design,code:{source:'',hash:sourceHash('')},pending}};
  const priorReasoning='handwritten reasoning of accepted draft';let failedMessages:readonly ModelMessage[]|undefined;
  const model:JsonModel={async complete(_system,current,_signal,_images,output,messages){
    calls++;
    if(calls===1)return completed('submit_build_code_draft',{summary:'accepted draft',source,pending},output,priorReasoning);
    expect((current as any).input.code).toEqual({source,hash});expect((current as any).input.pending).toEqual(pending);
    const assistants=messages!.filter(message=>message.role==='assistant');
    expect(assistants).toHaveLength(1);expect(assistants[0]!.reasoning_content).toBe(priorReasoning);
    const results=messages!.filter(message=>message.role==='tool');expect(results).toHaveLength(1);
    expect(JSON.parse(results[0]!.content as string).sourceReceipt).toMatchObject({operation:'draft',hash,from:{toolCallId:'call-submit_build_code_draft'}});
    if(calls===2){failedMessages=messages;return parseResponse({...raw('submit_build_code_revise','{"baseHash":','discarded partial revision','length'),usage},'handwritten',output);}
    expect(assistants[0]).toEqual(failedMessages!.find(message=>message.role==='assistant'));
    expect(JSON.stringify(messages)).not.toContain('discarded partial revision');
    expect((current as any).feedback.instruction).toContain('code.hash');
    return completed('submit_build_code_revise',{summary:'finish saved responsibility',baseHash:hash,patches:[{oldText:'return root;',newText:'root.visible = false; return root;'}],pending:[]},output);
  }};
  const session=new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),validate=(value:any)=>{validations++;return value;};
  const first=await session.call('build-code',BUILD_PROMPT,input,validate);
  input.input.code={source:first.source,hash};
  await expect(session.call('build-code',BUILD_PROMPT,input,validate)).rejects.toBeInstanceOf(ContractError);
  expect(input.input.code).toEqual({source,hash});expect(validations).toBe(1);
  const revision=await session.call('build-code',BUILD_PROMPT,input,validate);
  expect(applyEdits(source,hash,resolveTextEdits(source,hash,revision.patches))).toBe(nextSource);
  expect(validations).toBe(2);
}));

test('the production workflow resumes an interrupted maker without rerunning design or losing its saved source',async()=>withDirectory(async directory=>{
  let designs=0,builds=0,runs=0;const progress:string[]=[];
  const frozen={name:'handwritten lifecycle fixture',description:'handwritten test effect',lifecycle:'finite',
    acceptance:[{id:'appearance',target:'handwritten appearance',failure:'wrong appearance',verification:'ordinary views'}],
    implementation:{reason:'handwritten native program',models:[],decisions:[{id:'code:lifecycle',owner:'code',choice:'Implement the handwritten finite effect.',basis:'handwritten test requirement',adjustable:'Keep finite lifecycle.'}]}};
  const observation={samples:[{time:1,camera:{position:[3,2,4],target:[0,0,0],relativeTo:'effect'},reason:'handwritten lifecycle sample'}]};
  const model:JsonModel={async complete(_system,current,_signal,_images,output){
    if(output!.name==='submit_design'){designs++;return completed('submit_design',frozen,output);}
    expect(output!.name).toBe('submit_build_code');builds++;
    const input=(current as any).input;
    expect(input.design).toMatchObject(frozen);
    if(builds===1)return completed('submit_build_code_draft',{summary:'save responsibility',source,pending:['finish lifecycle']},output);
    expect(input.code).toMatchObject({source,hash:sourceHash(source)});expect(input.pending).toEqual(['finish lifecycle']);
    if(builds===2)return parseResponse(partial(),'handwritten',output);
    expect((current as any).feedback.code).toBe('upstream-truncation');
    return completed('submit_build_code_revise',{summary:'finish lifecycle',baseHash:input.code.hash,patches:[{oldText:'return root;',newText:'root.userData.duration = 1; return root;'}],pending:[],observation},output);
  }};
  const session=new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal);
  const result=await runAgent(session,'handwritten semantic requirement','handwritten',{stopAfterBuild:true,progress:message=>progress.push(message),verify:async()=>{runs++;throw Error('Build-only fixture must not claim runtime acceptance');}});
  expect(designs).toBe(1);expect(builds).toBe(3);expect(runs).toBe(0);
  expect(JSON.parse(result.candidate).source).toContain('root.userData.duration = 1;');
  expect(JSON.parse(result.candidate).source).not.toContain('discarded truncated source');
  expect(result.agent.status).toBe('needs-review');expect(result.usage).toMatchObject({calls:6,reportedCalls:1,totalTokens:130});
  expect(progress.some(message=>message.includes('upstream truncation; retaining accepted work and continuing the stage'))).toBe(true);
  expect(progress.some(message=>message.includes('local checks failed'))).toBe(false);
}));

test('truncating a repair keeps the original rejected submission and includes recovery feedback in its actual wire input',async()=>withDirectory(async directory=>{
  let calls=0,validations=0;let correction:unknown;
  const model:JsonModel={async complete(system,current,_signal,_images,output,messages){
    calls++;
    if(calls===1)return completed('submit_build_code_draft',{summary:'missing pending',source},output);
    expect(system).toContain(REPAIR_PROMPT);expect(output?.name).toBe('repair_submission');
    const value=current as any;
    expect(Object.keys(output!.schema.properties!)).toEqual(['edits']);
    expect(value.correction.allowedPaths).toEqual(['/pending']);expect(value.correction).not.toHaveProperty('baseHash');
    if(calls===2)correction=structuredClone(value.correction);
    else{
      expect(value.correction).toEqual(correction);
      expect(value.feedback).toMatchObject({code:'upstream-truncation',interruption:{requestId:'002-build-code',operationApplied:false}});
      expect(JSON.stringify(messages)).toContain('upstream-truncation');
      expect(JSON.stringify(messages)).not.toContain('discarded repair reasoning');
    }
    const repair={edits:[{op:'add',path:'/pending',value:['remaining work']}]};
    if(calls===2)return parseResponse(raw('repair_submission',repair,'discarded repair reasoning','length'),'handwritten',output);
    return completed('repair_submission',repair,output);
  }};
  const session=new AgentSession(directory,withKnownFixtureContracts(model),new AbortController().signal),input={input:{design,code:{source:'',hash:sourceHash('')},pending:['implement']}};
  const validate=(value:any)=>{validations++;return value;};
  await expect(session.call('build-code',BUILD_PROMPT,input,validate)).rejects.toBeInstanceOf(ContractError);
  await expect(session.call('build-code',BUILD_PROMPT,input,validate)).rejects.toBeInstanceOf(ContractError);
  expect(validations).toBe(0);
  expect(await session.call('build-code',BUILD_PROMPT,input,validate)).toMatchObject({source,pending:['remaining work']});
  expect(validations).toBe(1);
  const request=JSON.parse(await readFile(join(directory,'003-build-code-request.json'),'utf8'));
  expect(request.wireInput.feedback.code).toBe('upstream-truncation');
  expect(request.wireInput.correction).toEqual(correction);
  const interrupted=JSON.parse(await readFile(join(directory,'002-build-code-request.json'),'utf8'));
  expect(request.repairBinding).toEqual(interrupted.repairBinding);
  expect(request.repairBinding).toEqual({submissionId:'001-build-code',baseHash:sourceHash(JSON.stringify({summary:'missing pending',source}))});
  const accepted=JSON.parse(await readFile(join(directory,'003-build-code-repaired-submission.json'),'utf8'));
  expect(accepted.submissionId).toBe(request.repairBinding.submissionId);
  expect(JSON.parse(accepted.text)).toEqual({summary:'missing pending',source,pending:['remaining work']});
  expect((await readdir(directory)).filter(file=>file.endsWith('-repaired-submission.json'))).toEqual(['003-build-code-repaired-submission.json']);
}));

test('only explicit upstream length in native stages recovers; one-shot, unrelated failures and cancellation retain their meaning',async()=>withDirectory(async directory=>{
  let calls=0;
  const model:JsonModel={async complete(){calls++;throw new UpstreamTruncationError(partial());}};
  const once=new AgentSession(join(directory,'one-shot'),withKnownFixtureContracts(model),new AbortController().signal);
  await expect(once.call('single-shot','single shot',{},value=>value)).rejects.toBeInstanceOf(UpstreamTruncationError);
  expect(calls).toBe(1);
  const ordinary=new AgentSession(join(directory,'ordinary'),withKnownFixtureContracts({async complete(){throw new GenerationError('HTTP 402',{status:402});}}),new AbortController().signal);
  await expect(ordinary.call('build-code',BUILD_PROMPT,{input:{}},value=>value)).rejects.toBeInstanceOf(GenerationError);
  const controller=new AbortController();
  const cancelled=new AgentSession(join(directory,'cancelled'),withKnownFixtureContracts({async complete(){controller.abort(new Error('explicit cancellation'));throw new UpstreamTruncationError(partial());}}),controller.signal);
  await expect(cancelled.call('build-code',BUILD_PROMPT,{input:{}},value=>value)).rejects.toThrow('explicit cancellation');
  expect(cancelled.snapshot().usage).toMatchObject({calls:1,reportedCalls:1,totalTokens:130});
  await expect(cancelled.call('build-code',BUILD_PROMPT,{input:{}},value=>value)).rejects.toThrow('explicit cancellation');
  expect(cancelled.snapshot().usage.calls).toBe(1);
}));
