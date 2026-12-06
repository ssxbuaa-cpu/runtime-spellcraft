import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {compileProgram} from '../src/runtime/program.ts';
import type {AgentResult} from './agent/agent.ts';
import {restoreRevision} from './agent/revisions.ts';
import {responseLocale} from '../src/i18n/language.ts';

export interface SavedSpell extends Partial<Omit<AgentResult,'agent'>> {
  recordId:string;prompt:string;candidate:string;name:string;status?:'cancelled'|'failed';
  agent?:Pick<AgentResult['agent'],'status'|'reason'>&Partial<Pick<AgentResult['agent'],'review'|'rounds'>>;
}
const recoverable=(error:unknown)=>error instanceof SyntaxError||(error as NodeJS.ErrnoException).code==='ENOENT';
async function files(directory:string){try{return await readdir(directory);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}}
async function json(path:string){return JSON.parse(await readFile(path,'utf8'));}
/** Explicit request provenance only: user words and source code are not protocol markers. */
function retiredTrialRequest(request:unknown){
  return !!request&&typeof request==='object'&&Object.hasOwn(request,'trial');
}
function candidate(source:unknown){
  if(typeof source!=='string')return;
  try{return {candidate:source,name:compileProgram(source).program.name};}catch{return;}
}

/** Read only complete product programs, never partial code/model artifacts or raw responses. */
async function interruptedCandidate(directory:string,recordId:string){
  const journal=join(directory,`${recordId}-agent`),entries=await files(journal);
  if(entries.includes('product-version-1.json')){
    try{
      const restored=await restoreRevision(journal,'product');
      const complete=candidate(JSON.stringify(restored.program));
      if(complete)return {...complete,rounds:restored.version};
    }catch(error){const code=(error as NodeJS.ErrnoException).code;if(code&&code!=='ENOENT')throw error;}
  }
  const products=entries.flatMap(file=>{
    const match=/^product-round-(\d+)-observation-(\d+)-candidate\.json$/.exec(file);
    return match?[{file,round:Number(match[1]),batch:Number(match[2])}]:[];
  }).sort((a,b)=>b.round-a.round||b.batch-a.batch);
  if(entries.includes('assembled-candidate.json'))products.push({file:'assembled-candidate.json',round:0,batch:0});
  for(const product of products){
    try{
      const complete=candidate(await readFile(join(journal,product.file),'utf8'));
      if(complete)return {...complete,rounds:product.round};
    }catch(error){if(!recoverable(error))throw error;}
  }
}

/** One history reader serves restoration and the library; existing journals remain authoritative. */
async function* generations(directory:string){
  const entries=await files(directory),removed=new Set(entries.filter(f=>f.endsWith('-removed.json')));
  const records=entries.flatMap(file=>{
    const match=/^(experiment-(\d+)-[a-z0-9]+)-(response|failure)\.json$/.exec(file);
    return match?[{id:match[1]!,time:Number(match[2]),file,failure:match[3]==='failure'}]:[];
  }).sort((a,b)=>b.time-a.time||Number(a.failure)-Number(b.failure));
  const seen=new Set<string>();
  for(const record of records){
    if(seen.has(record.id))continue;
    try{
      const [result,request]=await Promise.all([json(join(directory,record.file)),json(join(directory,`${record.id}-request.json`))]);
      if(typeof request.request?.prompt!=='string')continue;
      // Keep raw journals intact, but never restore old level-bound candidates or their acceptance verdicts.
      if(retiredTrialRequest(request.request))continue;
      const meta={recordId:record.id,prompt:request.request.prompt,...(result.model?{model:result.model}:{}),
        ...(result.usage?{usage:result.usage}:{}),...(result.timing?{timing:result.timing}:{})};
      const status=record.failure?(result.status==='cancelled'?'cancelled':'failed'):result.status;
      let complete=candidate(result.candidate),agent:SavedSpell['agent']=result.agent;
      if(record.failure){
        const recovered=complete??await interruptedCandidate(directory,record.id);
        complete=recovered;
        const locale=responseLocale(request.request.repair?.feedback??request.request.prompt,responseLocale(request.request.prompt));
        agent={status:'needs-review',reason:locale==='zh-CN'?`${status==='cancelled'?'制作已取消':'制作未完成'}；保留最近完整候选，未通过验收，可手动再次释放。`:`${status==='cancelled'?'Generation cancelled':'Generation incomplete'}; the latest complete candidate is preserved for manual replay and has not passed acceptance.`,
          ...(recovered&&'rounds' in recovered&&typeof recovered.rounds==='number'?{rounds:recovered.rounds}:{})};
      }
      seen.add(record.id);
      yield {latestExperiment:{...meta,status:status??agent?.status},removed:removed.has(`${record.id}-removed.json`),
        spell:complete?{...meta,...complete,...(status?{status}:{}),...(agent?{agent}:{})} as SavedSpell:undefined};
    }catch(error){if(!recoverable(error))throw error;}
  }
}

/** Success, cancellation and failure all keep their complete candidate in the same library. */
export async function savedSpells(directory:string):Promise<SavedSpell[]> {
  const spells:SavedSpell[]=[];
  for await(const record of generations(directory))if(record.spell&&!record.removed)spells.push(record.spell);
  return spells;
}

export async function removeSavedSpell(directory:string,recordId:unknown){
  if(typeof recordId!=='string'||!/^experiment-\d+-[a-z0-9]+$/.test(recordId))throw Error('无效招式 ID');
  if(!(await savedSpells(directory)).some(spell=>spell.recordId===recordId)){
    // Removal is idempotent, including interrupted generations.
    await readFile(join(directory,`${recordId}-removed.json`),'utf8');return;
  }
  try{await writeFile(join(directory,`${recordId}-removed.json`),JSON.stringify({recordId,removedAt:Date.now()}),{flag:'wx'});}
  catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
}

/** Restore code without executing it; retain the newest attempt's telemetry even without code. */
export async function lastGeneration(directory:string) {
  let latestExperiment:Record<string,unknown>|undefined;
  for await(const record of generations(directory)){
    latestExperiment??=record.latestExperiment;
    if(record.spell&&!record.removed)return {...record.spell,latestExperiment};
  }
  return latestExperiment?{latestExperiment}:{};
}
