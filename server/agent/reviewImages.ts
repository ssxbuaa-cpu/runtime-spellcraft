import {readFile,realpath} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import type {ModelImage} from '../provider.ts';
import {camera as parseCamera,diagnostic as parseDiagnostic,type Camera,type Diagnostic} from './contracts.ts';

export interface ReviewFrame {file:string;time:number;requestedTime:number;camera:Camera;reason:string;role?:'player'|'diagnostic';diagnostic?:Diagnostic;sourceHash?:string;artifactHash?:string;revision?:number;sceneId?:string;view?:unknown;resolvedCamera?:unknown}
/** Send actual pixels from this run, never filenames pretending to be image inputs. */
export async function reviewImages(directory:string,frames:unknown,batch:string):Promise<ModelImage[]>{
  if(!Array.isArray(frames)||!frames.length)throw Error('评审缺少实际运行截图，不能退回纯文本评审');
  const root=await realpath(directory);
  return Promise.all(frames.map(async(frame:ReviewFrame)=>{
    if(!frame||typeof frame.file!=='string'||!/^frame-\d+\.png$/.test(frame.file)||
      !Number.isFinite(frame.time)||frame.time<0||!Number.isFinite(frame.requestedTime)||frame.requestedTime<0||typeof frame.reason!=='string')throw Error('无效评审截图清单');
    parseCamera(frame.camera);
    if(frame.diagnostic!==undefined){parseDiagnostic(frame.diagnostic);if(frame.role!=='diagnostic')throw Error('隔离截图不能作为玩家视角');}
    const path=await realpath(resolve(root,frame.file));
    if(!path.startsWith(root+sep))throw Error('评审截图路径越界');
    const bytes=await readFile(path);
    if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('评审截图不是 PNG');
    // The authoritative protocol/rendering configuration is already in the
    // evidence. Labels identify the frame, not repeat lighting and shadows for
    // every PNG (including a second copy inside resolvedCamera.view).
    const view=frame.view as {id?:string}|undefined;
    const resolved=frame.resolvedCamera&&typeof frame.resolvedCamera==='object'
      ? Object.fromEntries(Object.entries(frame.resolvedCamera).filter(([key])=>!['view','requested','diagnostic'].includes(key))):frame.camera;
    return {label:`${batch}/${frame.file} · 模拟时间 ${frame.time.toFixed(4)}s（请求 ${frame.requestedTime}s） · ${frame.role??'historical-unclassified'}${frame.diagnostic?` · 渲染隔离 ${JSON.stringify(frame.diagnostic)}（仅诊断，非玩家验收）`:''} · 源码 ${frame.sourceHash??'historical-unrecorded'} / 版本 ${frame.revision??'unversioned'} · 场景 ${frame.sceneId??'historical-unrecorded'} · 视角 ${view?.id??JSON.stringify(frame.view??frame.camera)} · 实际相机 ${JSON.stringify(resolved)} · ${frame.reason}`,dataUrl:`data:image/png;base64,${bytes.toString('base64')}`};
  }));
}
