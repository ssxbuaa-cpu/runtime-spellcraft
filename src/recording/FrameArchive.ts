import type {VisualSnapshot} from '../world/VisualEffects.ts';
import type {Instance} from '../runtime/Runtime.ts';
import {WorkerChunks} from './WorkerChunks.ts';
export interface PackedFrame {step:number;visuals:VisualSnapshot[];run:Pick<Instance,'id'|'status'|'elapsed'|'error'>|null}
export interface ChunkStore {put(index:number,frames:PackedFrame[]):Promise<void>;get(index:number):Promise<PackedFrame[]>;dispose():Promise<void>}

/** Small asynchronous writes keep completed recordings out of the live JS heap.
 * Pending/failed writes remain in memory, so storage failure never drops frames. */
export class FrameArchive {
  length=0;
  error?:string;
  private nextChunk=0;
  private current:PackedFrame[]=[];
  private memory=new Map<number,PackedFrame[]>();
  private writing=Promise.resolve();
  private readers=0;
  private retired=false;
  constructor(private readonly store:ChunkStore|undefined=typeof indexedDB==='undefined'?undefined:typeof Worker==='undefined'?new IndexedChunks():new WorkerChunks()){}
  get bufferedFrames(){return this.current.length+[...this.memory.values()].reduce((n,c)=>n+c.length,0);}
  capture(run:Instance|undefined,visuals:VisualSnapshot[]){this.current.push({step:this.length++,visuals:structuredClone(visuals),run:run?{id:run.id,status:run.status,elapsed:run.elapsed,error:run.error}:null});if(this.current.length>=4)this.flush();}
  private flush(){
    if(!this.current.length)return;const frames=this.current,index=this.nextChunk++;this.current=[];this.memory.set(index,frames);
    if(!this.store||this.error)return;
    this.writing=this.writing.then(async()=>{try{await this.store!.put(index,frames);this.memory.delete(index);}catch(e){this.error=String(e);}});
  }
  snapshot(){
    this.flush();const end=this.length,chunks=this.nextChunk,ready=this.writing;this.readers++;
    let released=false;
    const release=()=>{if(released)return;released=true;this.readers--;void this.clean();};
    const read=async function*(archive:FrameArchive){
      try {await ready;for(let n=0;n<chunks;n++){const frames=archive.memory.get(n)??await archive.store!.get(n);for(const f of frames)if(f.step<end)yield f;}}
      finally{release();}
    };
    return {length:end,frames:()=>read(this),release};
  }
  retire(){this.retired=true;void this.clean();}
  private async clean(){if(!this.retired||this.readers)return;await this.writing;if(this.readers)return;await this.store?.dispose().catch(()=>{});this.memory.clear();this.current=[];}
}

class IndexedChunks implements ChunkStore {
  private name=`spellcraft-frames-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  private db:Promise<IDBDatabase>;
  constructor(){
    this.db=new Promise((resolve,reject)=>{const request=indexedDB.open(this.name,1);request.onupgradeneeded=()=>request.result.createObjectStore('chunks');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    // Defer surfacing failures until a write, when the archive can retain data.
    void this.db.catch(()=>{});
  }
  async put(index:number,frames:PackedFrame[]){
    const db=await this.db;await new Promise<void>((resolve,reject)=>{const tx=db.transaction('chunks','readwrite');tx.objectStore('chunks').put(frames,index);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});
  }
  async get(index:number){const db=await this.db;return new Promise<PackedFrame[]>((resolve,reject)=>{const request=db.transaction('chunks').objectStore('chunks').get(index);request.onsuccess=()=>request.result?resolve(request.result):reject(Error(`记录块 ${index} 缺失`));request.onerror=()=>reject(request.error);});}
  async dispose(){const db=await this.db;db.close();await new Promise<void>((resolve,reject)=>{const request=indexedDB.deleteDatabase(this.name);request.onsuccess=()=>resolve();request.onerror=()=>reject(request.error);});}
}

// Yield after each complete frame; never split or postpone a simulation step.
export async function* recordJson(metadata:unknown,snapshot:ReturnType<FrameArchive['snapshot']>) {
  try{
    yield JSON.stringify(metadata).slice(0,-1)+',"frames":[';let first=true;
    for await(const frame of snapshot.frames()){
      yield (first?'':',')+JSON.stringify(frame);first=false;
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    yield ']}';
  }finally{snapshot.release();}
}
