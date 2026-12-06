import {mkdir,open,rename,rm} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';

/** One complete JSON frame per request, acknowledged before the next is sent.
 * The existing execution JSON is atomically replaced only after finalization. */
export class RecordUploads {
  private sessions=new Map<string,{file:FileHandle;temp:string;target:string;sequence:number;pending:Promise<void>;closing:boolean}>();
  constructor(private readonly directory:string){}
  async start(recordId:string,metadata:Record<string,unknown>){
    if(!/^experiment-[0-9]+-[a-z0-9]+$/.test(recordId))throw Error('无效记录 ID');
    if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||Object.hasOwn(metadata,'frames'))throw Error('无效记录元数据');
    await mkdir(this.directory,{recursive:true});const token=randomUUID(),target=join(this.directory,`${recordId}-execution.json`),temp=join(this.directory,`${recordId}-${token}.partial`),file=await open(temp,'wx');
    try{await file.writeFile(JSON.stringify(metadata).slice(0,-1)+',"frames":[');}catch(e){await file.close();await rm(temp,{force:true});throw e;}
    this.sessions.set(token,{file,temp,target,sequence:0,pending:Promise.resolve(),closing:false});return token;
  }
  async append(token:string,sequence:number,frame:unknown){
    const s=this.sessions.get(token);if(!s||s.closing)throw Error('记录上传不存在或已经结束');
    if(!Number.isSafeInteger(sequence)||sequence!==s.sequence)throw Error('记录块顺序错误');
    if(!frame||typeof frame!=='object'||(frame as {step:unknown}).step!==sequence)throw Error('记录帧序号错误');
    const json=(s.sequence++?',':'')+JSON.stringify(frame);
    s.pending=s.pending.then(()=>s.file.writeFile(json));await s.pending;
  }
  async finish(token:string){
    const s=this.sessions.get(token);if(!s||s.closing)throw Error('记录上传不存在或已经结束');s.closing=true;
    await s.pending;await s.file.writeFile(']}');await s.file.close();await rename(s.temp,s.target);this.sessions.delete(token);
  }
  async abort(token:string){const s=this.sessions.get(token);if(!s)return;s.closing=true;this.sessions.delete(token);await s.pending.catch(()=>{});await s.file.close().catch(()=>{});await rm(s.temp,{force:true});}
  async dispose(){await Promise.all([...this.sessions.keys()].map(token=>this.abort(token)));}
}
