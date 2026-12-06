import {expect,test} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {FrameArchive,recordJson,type ChunkStore,type PackedFrame} from '../src/recording/FrameArchive.ts';
import {RecordUploads} from '../server/recordStream.ts';
const tmpdir=()=>resolve('.local/tests');
test('native summaries are detached, streamed and retained until the last reader retires',async()=>{
  const chunks=new Map<number,PackedFrame[]>();let disposed=false;
  const store:ChunkStore={async put(i,f){chunks.set(i,structuredClone(f));},async get(i){return chunks.get(i)!;},async dispose(){disposed=true;}};
  const archive=new FrameArchive(store),visuals=[{id:'effect',name:'native',particleCount:10,systemCount:2}];
  for(let n=0;n<7;n++){archive.capture(undefined,visuals);visuals[0]!.particleCount++;}
  const snapshot=archive.snapshot();archive.retire();let result='';for await(const part of recordJson({version:3},snapshot))result+=part;
  const record=JSON.parse(result);expect(record.frames.map((f:PackedFrame)=>f.visuals[0]!.particleCount)).toEqual([10,11,12,13,14,15,16]);
  await new Promise(r=>setTimeout(r,0));expect(disposed).toBe(true);
});
test('storage failure preserves complete native frames in memory',async()=>{
  const archive=new FrameArchive({put:async()=>{throw Error('quota');},get:async()=>{throw Error('missing');},dispose:async()=>{}});
  for(let i=0;i<9;i++)archive.capture(undefined,[]);
  const frames=[];for await(const f of archive.snapshot().frames())frames.push(f);
  expect(frames).toHaveLength(9);expect(archive.error).toContain('quota');archive.retire();
});
test('stream uploads preserve old files until complete, enforce ordering, and clean aborted partial uploads',async()=>{
  await mkdir(tmpdir(),{recursive:true});const directory=await mkdtemp(join(tmpdir(),'spellcraft-record-test-')),uploads=new RecordUploads(directory),id='experiment-123-test',file=join(directory,`${id}-execution.json`);
  try{
    await writeFile(file,'old record');const token=await uploads.start(id,{version:3});
    await expect(uploads.append(token,1,{step:1})).rejects.toThrow(/顺序/);await expect(uploads.append(token,0,{step:7})).rejects.toThrow(/序号/);
    await uploads.append(token,0,{step:0,world:[{x:1.2345678901234567}]});expect(await readFile(file,'utf8')).toBe('old record');
    await uploads.append(token,1,{step:1,world:[]});await uploads.finish(token);
    const record=JSON.parse(await readFile(file,'utf8'));expect(record).toEqual({version:3,frames:[{step:0,world:[{x:1.2345678901234567}]},{step:1,world:[]}]});
    const abort=await uploads.start(id,{version:3});await uploads.append(abort,0,{step:0});await uploads.abort(abort);
    expect(JSON.parse(await readFile(file,'utf8'))).toEqual(record);expect(await readdir(directory)).toEqual([`${id}-execution.json`]);
    await expect(uploads.start('../invalid',{})).rejects.toThrow(/ID/);
  }finally{await uploads.dispose();await rm(directory,{recursive:true,force:true});}
});
