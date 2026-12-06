import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {loadEnv} from 'vite';
import {runAgent} from '../server/agent/agent.ts';
import {AgentSession} from '../server/agent/session.ts';
import {restoreReview} from '../server/agent/recovery.ts';
import {OpenAICompatibleProvider,parseGenerateRequest,reportedUsage,type JsonModel} from '../server/provider.ts';
import {resolveConfig,publicConfig} from '../server/config.ts';
import {processCancellation} from '../server/agent/cancellation.ts';

/** Real production harness. No seed, fake assessor, runtime budget or repair cap.
 * cancel-request.json is an explicit operator action, never an automatic timer. */
const [file,flag,origin]=process.argv.slice(2);
if(!file||(flag!==undefined&&(flag!=='--resume'||!origin))||process.argv.length>5)throw Error('Usage: npm run experiment:agent -- <request.json> [--resume <run-directory>]');
const request=parseGenerateRequest(JSON.parse(await readFile(resolve(file),'utf8')));
if(origin){const manifest=JSON.parse(await readFile(join(resolve(origin),'manifest.json'),'utf8'));if(JSON.stringify(manifest.request)!==JSON.stringify(request))throw Error('Recovery request differs from original semantic input or verification settings');}
const directory=resolve('.local/experiments',`agent-${Date.now()}`);await mkdir(directory,{recursive:true});
const save=(name:string,value:unknown)=>writeFile(join(directory,name+'.json'),JSON.stringify(value,null,2),{flag:'wx'});
const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8',windowsHide:true}).trim();
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
async function sourceIdentity(){return Object.fromEntries(await Promise.all([...new Set(git('ls-files','--cached','--others','--exclude-standard','-z','--','server','src','scripts','docs','package.json','package-lock.json').split('\0').filter(Boolean))].sort().map(async path=>[path,hash(await readFile(path,'utf8'))])));}
const config=resolveConfig({...loadEnv('development',process.cwd(),''),...process.env}),provider=new OpenAICompatibleProvider(config);
const operator=new AbortController(),signal=AbortSignal.any([operator.signal,processCancellation()]);
const cancellation=setInterval(()=>{void readFile(join(directory,'cancel-request.json'),'utf8').then(text=>{
  const value=JSON.parse(text);if(typeof value.reason==='string'&&value.reason.trim())operator.abort(Error('Explicit operator interruption: '+value.reason));
}).catch(()=>{});},500);
let sequence=0;const calls:{id:number;stage:string;elapsedMs:number;usage?:ReturnType<typeof reportedUsage>;error?:string}[]=[];
const measured:JsonModel={contextCapacity:provider.contextCapacity,async complete(...args){
  const id=++sequence,stage=args[4]?.stage??args[4]?.name??'unstructured',thinking=args[4]?.thinking??'enabled',reasoningEffort=thinking==='disabled'?undefined:args[4]?.reasoningEffort??config.reasoningEffort,startedAt=Date.now(),start=performance.now();let generation,error:any;
  const data=(args[1] as {input?:{code?:{hash?:string};revisions?:{version?:number}}}).input;
  await save(`call-${id}-start`,{id,stage,thinking,reasoningEffort,startedAt,sourceHash:data?.code?.hash,version:data?.revisions?.version});
  console.log(JSON.stringify({event:'call-start',id,stage,version:data?.revisions?.version}));
  try{generation=await provider.complete(...args);return generation;}catch(caught){error=caught;throw caught;}
  finally{
    const raw=generation?.rawResponse??error?.generation?.rawResponse??error?.rawResponse;
    const nativeTools=(raw as {choices?:{message?:{tool_calls?:{function?:{name?:string}}[]}}[]}|undefined)?.choices?.[0]?.message?.tool_calls?.map(call=>call.function?.name)??[];
    const record={id,stage,thinking,reasoningEffort,nativeTools,startedAt,finishedAt:Date.now(),elapsedMs:performance.now()-start,usage:generation?.usage??error?.generation?.usage??reportedUsage(raw),...(error?{error:String(error)}:{})};
    calls.push(record);await save(`call-${id}-end`,record);console.log(JSON.stringify({event:'call-end',...record}));
  }
}};
const sources=await sourceIdentity();
await save('manifest',{request,entry:origin?'review-resume':request.repair?'artifact-repair':'semantic-full-flow',requestFile:resolve(file),config:publicConfig(config),commit:git('rev-parse','HEAD'),workingTree:git('status','--porcelain'),sources,
  ...(origin?{resume:resolve(origin)}:{}),method:'Production runAgent with actual provider and repository headless verification. Every attempt charged, including failures and explicit interruptions. Raw records immutable. No task limits. Recovery references the prior run; combine both ledgers for candidate cost.'});
console.log(JSON.stringify({event:'run-start',directory,config:publicConfig(config)}));
const session=new AgentSession(directory,measured,signal);let result,failure;
try{
  const reviewStart=origin?await restoreReview(session,resolve(origin)):undefined;
  result=await runAgent(session,request.prompt,config.model,{cast:request.cast,layout:request.layout,playerView:request.playerView,repair:request.repair,reviewStart,
    progress:stage=>console.log(JSON.stringify({event:'progress',stage,...session.snapshot()}))});
}catch(error){failure=String(error);await save('failure',{error:failure,cancelled:signal.aborted,...session.finish()});}
finally{clearInterval(cancellation);}
const stats=session.finish(),stages=[...new Set(calls.map(call=>call.stage))].map(stage=>{
  const items=calls.filter(call=>call.stage===stage),reported=items.filter(call=>call.usage);
  const cacheReported=items.filter(call=>call.usage?.cachedPromptTokens!==undefined&&call.usage.uncachedPromptTokens!==undefined);
  const reasoningReported=items.filter(call=>call.usage?.reasoningCompletionTokens!==undefined);
  const sum=(key:keyof NonNullable<ReturnType<typeof reportedUsage>>)=>reported.reduce((sum,item)=>sum+(item.usage?.[key]??0),0);
  const complete=reported.length===items.length,cacheComplete=cacheReported.length===items.length,reasoningComplete=reasoningReported.length===items.length;
  return {stage,calls:items.length,reportedCalls:reported.length,unknownUsageCalls:items.length-reported.length,cacheReportedCalls:cacheReported.length,reasoningReportedCalls:reasoningReported.length,elapsedMs:items.reduce((sum,item)=>sum+item.elapsedMs,0),
    promptTokens:complete?sum('promptTokens'):null,cachedPromptTokens:cacheComplete?sum('cachedPromptTokens'):null,uncachedPromptTokens:cacheComplete?sum('uncachedPromptTokens'):null,
    completionTokens:complete?sum('completionTokens'):null,reasoningCompletionTokens:reasoningComplete?sum('reasoningCompletionTokens'):null,totalTokens:complete?sum('totalTokens'):null};
});
const summary={result:result?.agent,error:failure,...stats,stages,unknownUsageCalls:calls.filter(call=>!call.usage).length,sourceChangedDuringRun:JSON.stringify(sources)!==JSON.stringify(await sourceIdentity())};
await save('summary',summary);console.log(JSON.stringify({event:'run-end',directory,...summary}));if(failure)process.exitCode=1;
