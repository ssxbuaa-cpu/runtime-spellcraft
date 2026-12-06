import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {applyEdits,sourceHash,type LineEdit} from './patch.ts';
import {modelPreview} from './compose.ts';
import type {ModelTask,ReviewAction} from './contracts.ts';
import type {Program} from '../../src/runtime/program.ts';

export interface RevisionBase {version:1;hash:string;source:string;name:string;config?:Program['config'];task?:ModelTask}
export interface Revision {version:number;baseHash:string;hash:string;reason:string;patches:LineEdit[];changes?:ReviewAction['changes']}
export interface RevisionRef {directory:string;prefix:string;version:number;hash:string}
export const revisionFile=(prefix:string,version:number)=>`${prefix}-version-${version}`;
export async function readRevisionEntry(directory:string,prefix:string,version:number,visited=new Set<string>()):Promise<RevisionBase|Revision>{
  if(!/^(code|product|model-[a-z][a-zA-Z0-9_]*)$/.test(prefix)||!Number.isInteger(version)||version<1)throw Error('无效版本记录');
  const key=resolve(directory)+'\0'+prefix;if(visited.has(key))throw Error('版本导入循环');visited.add(key);
  try{return JSON.parse(await readFile(join(directory,revisionFile(prefix,version)+'.json'),'utf8'));}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  const imports=JSON.parse(await readFile(join(directory,'revision-imports.json'),'utf8')) as Record<string,RevisionRef>;
  const ref=imports[prefix];if(!ref||ref.prefix!==prefix||version>ref.version)throw Error('导入中不存在该版本');
  return readRevisionEntry(ref.directory,prefix,version,visited);
}
export function revised(source:string,version:number,reason:string,patches:LineEdit[],changes?:ReviewAction['changes']):Revision{
  const baseHash=sourceHash(source),next=applyEdits(source,baseHash,patches);
  return {version,baseHash,hash:sourceHash(next),reason,patches,...(changes?{changes}:{})};
}
/** One full base, followed by hash-checked line deltas; never execute source while restoring. */
export async function restoreRevision(directory:string,prefix:string,through=Infinity,visited=new Set<string>()):Promise<{source:string;version:number;hash:string;program:Program}>{
  if(!/^(code|product|model-[a-z][a-zA-Z0-9_]*)$/.test(prefix))throw Error('无效版本记录');
  const identity=resolve(directory)+'\0'+prefix;if(visited.has(identity))throw Error('版本导入循环');visited.add(identity);
  let base:RevisionBase,source:string,version:number;
  try{
    base=JSON.parse(await readFile(join(directory,revisionFile(prefix,1)+'.json'),'utf8')) as RevisionBase;
    if(base.version!==1||typeof base.source!=='string'||sourceHash(base.source)!==base.hash)throw Error('原始版本校验失败');
    source=base.source;version=1;
  }catch(error){
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    const imports=JSON.parse(await readFile(join(directory,'revision-imports.json'),'utf8')) as Record<string,RevisionRef>;
    const ref=imports[prefix];if(!ref||ref.prefix!==prefix||!Number.isInteger(ref.version)||ref.version<1)throw Error('版本导入记录无效');
    const imported=await restoreRevision(ref.directory,prefix,Math.min(through,ref.version),visited);
    if(through>=ref.version&&imported.hash!==ref.hash)throw Error('版本导入哈希不一致');
    source=imported.source;version=imported.version;
    base={version:1,hash:imported.hash,source,name:imported.program.name,config:imported.program.config};
  }
  for(let next=version+1;next<=through;next++){
    try{
      const entry=JSON.parse(await readFile(join(directory,revisionFile(prefix,next)+'.json'),'utf8')) as Revision;
      if(entry.version!==next)throw Error('版本序列不连续');
      const candidate=applyEdits(source,entry.baseHash,entry.patches);
      if(sourceHash(candidate)!==entry.hash)throw Error('修订版本校验失败');
      source=candidate;version=next;
    }catch(error){
      // Recovery may use the last complete version. A requested execution version must be exact.
      const code=(error as NodeJS.ErrnoException).code;
      if(through!==Infinity||code&&code!=='ENOENT')throw error;
      break;
    }
  }
  const program:Program=base.task?modelPreview(base.task,{source}):{version:4,name:base.name,config:base.config??{},source};
  return {source,version,hash:sourceHash(source),program};
}
export async function resolveRevision(ref:RevisionRef){
  if(!Number.isInteger(ref.version)||ref.version<1)throw Error('无效版本号');
  const result=await restoreRevision(ref.directory,ref.prefix,ref.version);
  if(result.hash!==ref.hash)throw Error('运行版本与请求不一致');
  return result.program;
}
