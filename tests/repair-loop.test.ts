import {test,expect} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {runAgent} from '../server/agent/agent.ts';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {REVIEW_PROMPT} from '../server/agent/prompts.ts';
import {resolveRevision} from '../server/agent/revisions.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {playerView} from '../src/rendering/playerView.ts';
import {parseResponse,type JsonModel} from '../server/provider.ts';
import {REPAIR_PROMPT} from '../server/agent/submission.ts';
import type {Verifier} from '../server/agent/verify.ts';

// Handwritten protocol fixtures and 1px PNGs verify orchestration, not visual quality.
const root=resolve('.local/tests');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const program={version:4 as const,name:'handwritten repair fixture',config:{duration:2,appearance:{color:'#ffa020'}},source:'const result = new THREE.Group(); result.userData.duration = config.duration; return result;'};
const response=(value:unknown)=>({candidate:JSON.stringify(value),rawContent:JSON.stringify(value),thinking:'handwritten',model:'handwritten'});
async function withDirectory(run:(directory:string)=>Promise<void>){
  await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'repair-'));
  try{await run(directory);}finally{if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');await rm(directory,{recursive:true,force:true});}
}
function verifier(status:(version:number)=>string,check:(options:any)=>void=()=>{}):Verifier{
  return async(candidate,observation,directory,_signal,cast,options)=>{
    check(options);
    expect(candidate.config).toEqual(program.config);
    expect((await resolveRevision(options!.revision!)).config).toEqual(program.config);
    const hash=sourceHash(candidate.source),view=playerView(options?.playerView),state=status(options!.revision!.version);
    await mkdir(directory,{recursive:true});await writeFile(join(directory,'frame-1.png'),png);
    return {passed:state!=='error',status:state==='error'?'error':'finished',elapsed:2,sourceHash:hash,artifactHash:hash,
      ...(state==='error'?{error:'handwritten runtime failure'}:{}),
      scene:{id:'handwritten scene',cast:cast??{casterId:'caster',targetId:'crate'},initial:[{id:'crate',name:'handwritten aimed object',kind:'target',position:{x:1,y:.6,z:2}}]},
      images:[{file:'frame-1.png',role:'player',time:2,requestedTime:observation.samples.at(-1)!.time,camera:view.camera,reason:'handwritten',sourceHash:hash,artifactHash:hash,sceneId:'handwritten scene',view}],
      // An external game can fail while this ability correctly implements its rules.
      trial:{status:state,reason:'handwritten external game outcome'}};
  };
}

test.each(['修复运行错误','Fix the runtime error'])('repair keeps the original ability and config and follows feedback language: %s',async feedback=>withDirectory(async directory=>{
  const layout={caster:[-3.35,0,-2] as [number,number,number],objects:[{id:'extra-crate',name:'handwritten extra',kind:'target',size:[1,1,1] as [number,number,number],color:0x123456,dynamic:true,position:[40,.6,40] as [number,number,number]}]};
  const cast={casterId:'caster',targetId:'crate'};let reviews=0,runs=0;
  const model:JsonModel={async complete(system,wrapper,_signal,images){
    const data=(wrapper as any).input;


    expect(system).toContain(REVIEW_PROMPT);reviews++;
    expect(data.prompt).toBe('原始可见能力');expect(data.program.config).toEqual(program.config);
    expect(data.repair.feedback).toBe(feedback);expect(system).toContain(feedback==='修复运行错误'?'Output language: 简体中文':'Output language: English');expect(data.repair).not.toHaveProperty('previousAttempt');expect(data).not.toHaveProperty('game');
    expect(JSON.stringify(data)).not.toContain('handwritten external game outcome');
    if(reviews===1){

      expect(data).not.toHaveProperty('visualAssessment');expect(images!.length).toBeGreaterThan(0);
      return response({verdict:'pass',baseHash:data.code.hash});
    }
    if(reviews===2){
      expect((wrapper as any).feedback.code).toBe('runtime-failure');
      return response({verdict:'revise',baseHash:data.code.hash,summary:'handwritten repair',patches:[{oldText:'config.duration;',newText:'config.duration + 0.1;'}],
        changes:[{criterion:'contracts',cause:'handwritten runtime error',expected:'handwritten runnable ability',preserve:['original appearance']} ]});
    }
    expect(data).not.toHaveProperty('visualAssessment');return response({verdict:'pass',baseHash:data.code.hash,outcomes:data.revisionLedger.pending.map((claim:any)=>({version:claim.version,change:claim.change,status:'improved',evidence:[data.batches[0].id],reason:'Handwritten runtime repair outcome.'}))});
  }};
  const result=await runAgent(new AgentSession(directory,model,new AbortController().signal),'原始可见能力','handwritten',{
    repair:{candidate:JSON.stringify(program),originalPrompt:'原始可见能力',feedback},layout,cast,
    verify:verifier(version=>version===1?'error':'failed',options=>{runs++;expect(options).not.toHaveProperty('trialRoom');expect(options.layout).toEqual(layout);}),
  });
  expect(result.agent.status).toBe('verified');expect(result.agent.rounds).toBe(2);
  expect({reviews,runs}).toEqual({reviews:3,runs:2});
  expect(JSON.parse(result.candidate)).toMatchObject({name:program.name,config:program.config});
  expect(JSON.parse(result.candidate).source).toContain('config.duration + 0.1');
}));

test('invalid repair responses retain one business draft and return precise feedback to the same native repair tool',async()=>withDirectory(async directory=>{
  let calls=0,validated=0,identity:unknown;const originals:unknown[]=[];
  const model:JsonModel={async complete(system,input,_signal,_images,output,messages){
    calls++;
    expect(system).toContain('Output language: English'); // Includes native submission repair calls.
    const correction=(input as any).correction;
    if(calls===1)expect(system).toContain(REVIEW_PROMPT);
    else{
      expect(system).toContain(REPAIR_PROMPT);expect(output!.name).toBe('repair_submission');
      const current={document:correction.document,allowedPaths:correction.allowedPaths};
      if(calls===2)identity=current;else expect(current).toEqual(identity);
      expect(current).toEqual({document:{references:['craft:0']},allowedPaths:['/summary']});
      expect(correction).not.toHaveProperty('baseHash');expect(Object.keys(output!.schema.properties!)).toEqual(['edits']);
      expect(correction.representation).toEqual({format:'tool-arguments',toolName:'submit_review_read'});
      expect(correction.error).toContain('$.summary');expect(correction.diagnostics).toEqual([{path:'$.summary',pointer:'/summary',code:'required',message:'缺少必填字段'}]);
      if(calls>2)expect(correction.errorTarget).toBe('repair');
      if(calls===3)expect(correction.lastRepairError.error).toContain('收到 stop');
      if(calls===4){expect(correction.lastRepairError.error).toContain('$.arguments');expect(correction.instruction).toContain('不是新的业务修改路径');}
      // The failed non-native repair is retained on disk, not reintroduced as
      // an assistant envelope that the next repair must edit.
      expect(JSON.stringify(messages)).not.toContain('non-native repair prose');
    }
    const args=calls===1?{references:['craft:0']}:calls===3?{arguments:'incorrect wrapper'}:
      {edits:[{op:'add',path:'/summary',value:'lookup'}]};
    const raw={choices:[{finish_reason:calls===2?'stop':'tool_calls',message:calls===2?{content:'non-native repair prose'}:
      {tool_calls:[{id:`call-${calls}`,type:'function',function:{name:calls===1?'submit_review_read':'repair_submission',arguments:JSON.stringify(args)}}]}}],
      usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}};
    originals.push(raw);return parseResponse(raw,'handwritten',output);
  }};
  const session=new AgentSession(directory,model,new AbortController().signal),input={input:{prompt:'handwritten',code:{hash:'current'}}};
  const validate=(value:unknown)=>{validated++;return value;};
  for(let i=0;i<3;i++){await expect(session.call('review',REVIEW_PROMPT,input,validate)).rejects.toBeInstanceOf(ContractError);expect(validated).toBe(0);}
  expect(await session.call('review',REVIEW_PROMPT,input,validate)).toEqual({verdict:'read',summary:'lookup',read:{references:['craft:0']}});
  expect(validated).toBe(1);expect(session.snapshot().usage).toEqual({calls:4,reportedCalls:4,promptTokens:40,completionTokens:80,totalTokens:120});
  for(let i=1;i<=4;i++)expect(JSON.parse(await readFile(join(directory,`${String(i).padStart(3,'0')}-review-response.json`),'utf8')).rawResponse).toEqual(originals[i-1]);
  const requests=await Promise.all([2,3,4].map(async i=>JSON.parse(await readFile(join(directory,`00${i}-review-request.json`),'utf8'))));
  const binding={submissionId:'001-review',baseHash:sourceHash(JSON.stringify({references:['craft:0']}))};
  for(const request of requests)expect(request.repairBinding).toEqual(binding);
  const accepted=JSON.parse(await readFile(join(directory,'004-review-repaired-submission.json'),'utf8'));
  expect(accepted).toMatchObject({submissionId:binding.submissionId,text:JSON.stringify({references:['craft:0'],summary:'lookup'})});
}));

test('a schema-invalid native query batch repairs atomically then resumes authoritative state in a fresh dialogue',async()=>withDirectory(async directory=>{
  let calls=0,validated=0;
  const first={summary:'keep successful lookup',references:['host:0']},second={references:['craft:0']};
  const firstBusiness={verdict:'read',summary:first.summary,read:{references:first.references}},secondBusiness={verdict:'read',read:second};
  const model:JsonModel={async complete(system,wrapper,_signal,_images,output,messages){
    calls++;
    if(calls===1)return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[first,second].map((args,index)=>({id:`batch-${index}`,type:'function',function:{name:'submit_review_read',arguments:JSON.stringify(args)}}))}}]},'handwritten',output);
    if(calls===2){
      expect(system).toContain(REPAIR_PROMPT);expect(validated).toBe(0);
      const correction=(wrapper as any).correction;
      expect(correction.contract.type).toBe('array');expect(correction.diagnostics[0].pointer).toBe('/1/summary');
      expect(correction.document).toEqual([firstBusiness,secondBusiness]);
      expect(correction.allowedPaths).toEqual(['/1/summary']);expect(correction).not.toHaveProperty('baseHash');
      const repair={edits:[{op:'add',path:'/1/summary',value:'repair missing summary'}]};
      return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'repair-1',type:'function',function:{name:'repair_submission',arguments:JSON.stringify(repair)}}]}}]},'handwritten',output);
    }
    expect(system).toContain(REVIEW_PROMPT);
    expect(messages?.map(message=>message.role)).toEqual(['system','user']);
    const current=JSON.parse(messages![1]!.content as string);expect(current.reviewHandoff.reason).toBe('submission-repaired');expect(current.input).toEqual((wrapper as any).input);
    expect(JSON.stringify(messages)).not.toContain('batch-0');expect(JSON.stringify(messages)).not.toContain('repair-1');
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'next-1',type:'function',function:{name:'submit_review_read',arguments:JSON.stringify(first)}}]}}]},'handwritten',output);
  }};
  const session=new AgentSession(directory,model,new AbortController().signal),input={input:{prompt:'handwritten batch',code:{hash:'current'}}};
  const validate=(value:unknown)=>{validated++;return value;};
  await expect(session.call('review',REVIEW_PROMPT,input,validate)).rejects.toBeInstanceOf(ContractError);
  expect(validated).toBe(0);
  expect(await session.call('review',REVIEW_PROMPT,input,validate)).toEqual([firstBusiness,{...secondBusiness,summary:'repair missing summary'}]);
  expect(validated).toBe(1);
  expect(await session.call('review',REVIEW_PROMPT,input,validate)).toEqual(firstBusiness);
  expect({calls,validated}).toEqual({calls:3,validated:2});
}));

test('a new ordinary scene variant reaches direct review with its conditional runtime context',async()=>withDirectory(async directory=>{
  const prompt='主体接触物体后停止',action={kind:'move',objectId:'crate',position:[2,.6,2],requestedTime:.5,actualTime:.5};
  let reviews=0,runs=0;
  const model:JsonModel={async complete(system,wrapper,_signal,images){
    const data=(wrapper as any).input;


    expect(system).toContain(REVIEW_PROMPT);reviews++;expect(images!.length).toBeGreaterThan(0);
    if(reviews===1){
      expect(data).not.toHaveProperty('visualAssessment');
      return response({verdict:'experiment',summary:'handwritten conditional sampling',experiment:{purpose:'handwritten conditional sampling',observation:{samples:[1,2].map(time=>({time,camera:{position:[6,4,7],target:[0,0,0],relativeTo:'world'},reason:'handwritten sample'})),
        scenario:{reason:'handwritten scene setup',moves:[{objectId:'crate',position:action.position,time:.5}]}}}});
    }
    expect(data).not.toHaveProperty('visualAssessment');expect(data.batches.map((batch:any)=>batch.baseline)).toEqual([true,false]);expect(data.batches[1].evidence.actions).toEqual([action]);
    return response({verdict:'pass',baseHash:data.code.hash});
  }};
  const baseVerifier=verifier(()=> 'finished');
  const result=await runAgent(new AgentSession(directory,model,new AbortController().signal),prompt,'handwritten',{
    repair:{candidate:JSON.stringify(program),originalPrompt:prompt,feedback:'检查条件性交互'},
    verify:async(...args)=>{
      runs++;const report=await baseVerifier(...args),scene=report.scene as any;
      if(!args[1].scenario)return {...report,initial:scene.initial};
      await writeFile(join(args[2],'frame-2.png'),png);
      const frame=(report.images as any[])[0];
      return {...report,initial:scene.initial,actions:[action],images:[{...frame,time:1,requestedTime:1},{...frame,file:'frame-2.png',time:2,requestedTime:2}]};
    },
  });
  expect({reviews,runs}).toEqual({reviews:2,runs:2});
  expect(result.agent.status).toBe('verified');expect(JSON.parse(result.candidate)).toEqual(program);
}));

test.each(['failed','running'])('external game %s does not change ability acceptance or cause a rewrite',async outcome=>withDirectory(async directory=>{
  let reviews=0;
  const model:JsonModel={async complete(system,wrapper){const data=(wrapper as any).input;


    expect(system).toContain(REVIEW_PROMPT);reviews++;
    expect(data.prompt).toBe('原始需求');expect(data).not.toHaveProperty('game');
    expect(JSON.stringify(data)).not.toContain('handwritten external game outcome');
    return response({verdict:'pass',baseHash:data.code.hash});
  }};
  const result=await runAgent(new AgentSession(directory,model,new AbortController().signal),'原始需求','handwritten',{
    repair:{candidate:JSON.stringify(program),originalPrompt:'原始需求',feedback:'检查主要形态是否清楚'},verify:verifier(()=>outcome),
  });
  expect(reviews).toBe(1);expect(result.agent.status).toBe('verified');expect(result.agent.factualFailures).toEqual([]);
  expect(JSON.parse(result.candidate)).toEqual(program);
}));

test('unresolved runtime failure remains failed independently of any game result',async()=>withDirectory(async directory=>{
  const model:JsonModel={async complete(system,wrapper){const data=(wrapper as any).input;
    expect(system).toContain(REVIEW_PROMPT);
    return response({verdict:'insufficient',baseHash:data.code.hash,summary:'handwritten runtime failure unresolved'});
  }};
  const result=await runAgent(new AgentSession(directory,model,new AbortController().signal),'原始需求','handwritten',{
    repair:{candidate:JSON.stringify(program),originalPrompt:'原始需求',feedback:'修复运行错误'},verify:verifier(()=> 'error'),
  });
  expect(result.agent.status).toBe('failed');expect(result.agent.factualFailures.join(' ')).toContain('运行检查失败');
}));
