import type {ArchiveRequest} from './WorkerChunks.ts';
const name=`spellcraft-frames-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const database=new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('chunks');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
void database.catch(()=>{});
addEventListener('message',async({data:m}:MessageEvent<ArchiveRequest>)=>{
  try{
    const db=await database;
    if(m.kind==='put'){
      await new Promise<void>((resolve,reject)=>{const tx=db.transaction('chunks','readwrite');tx.objectStore('chunks').put(m.frames,m.index);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});postMessage({id:m.id});
    }else if(m.kind==='get'){
      const frames=await new Promise((resolve,reject)=>{const r=db.transaction('chunks').objectStore('chunks').get(m.index);r.onsuccess=()=>r.result?resolve(r.result):reject(Error('记录块缺失'));r.onerror=()=>reject(r.error);});postMessage({id:m.id,frames});
    }else{db.close();await new Promise<void>((resolve,reject)=>{const r=indexedDB.deleteDatabase(name);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);});postMessage({id:m.id});}
  }catch(e){postMessage({id:m.id,error:String(e)});}
});
