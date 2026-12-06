import type {ChunkStore,PackedFrame} from './FrameArchive.ts';
export type ArchiveRequest={id:number;kind:'put';index:number;frames:PackedFrame[]}|{id:number;kind:'get';index:number}|{id:number;kind:'dispose'};
/** The archive retains each chunk until the worker acknowledges durable storage. */
export class WorkerChunks implements ChunkStore {
  private worker=new Worker(new URL('./archive.worker.ts',import.meta.url),{type:'module'});
  private sequence=0;
  private pending=new Map<number,{resolve:(value:PackedFrame[])=>void;reject:(error:Error)=>void}>();
  private failure?:Error;
  private crashed=false;
  constructor(){
    this.worker.onmessage=({data}:{data:{id:number;error?:string;frames?:PackedFrame[]}})=>{
      const call=this.pending.get(data.id);if(!call)return;this.pending.delete(data.id);
      if(data.error){this.failure=Error(data.error);call.reject(this.failure);}else call.resolve(data.frames??[]);
    };
    this.worker.onerror=event=>{this.crashed=true;this.failure=Error(event.message||'记录 Worker 已停止');for(const call of this.pending.values())call.reject(this.failure);this.pending.clear();};
  }
  private request(message:ArchiveRequest,transfer:Transferable[]=[]){
    if(this.crashed)return Promise.reject(this.failure);
    return new Promise<PackedFrame[]>((resolve,reject)=>{this.pending.set(message.id,{resolve,reject});try{this.worker.postMessage(message,transfer);}catch(e){this.pending.delete(message.id);reject(e);}});
  }
  async put(index:number,frames:PackedFrame[]){
    if(this.failure)throw this.failure;
    try{await this.request({id:this.sequence++,kind:'put',index,frames});}catch(e){this.failure=e instanceof Error?e:Error(String(e));throw this.failure;}
  }
  async get(index:number){return this.request({id:this.sequence++,kind:'get',index});}
  async dispose(){try{if(!this.crashed)await this.request({id:this.sequence++,kind:'dispose'});}finally{this.worker.terminate();}}
}
