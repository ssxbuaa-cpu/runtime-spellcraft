import type {Evidence} from './verify.ts';
import type {ReadRequest,Observation,Camera,Diagnostic} from './contracts.ts';
import {stateChanges} from './dialogue.ts';
import {assertEvidenceCard} from './evidenceQuery.ts';

type Data=Record<string,any>;
/** Reuse exact frame values without merging frame identities or chaining refs. */
function frameValuePool(frames:Data[],keys:string[]){
  const counts=new Map<string,number>();
  for(const frame of frames)for(const key of keys){
    if(!frame[key]||typeof frame[key]!=='object')continue;
    const text=JSON.stringify(frame[key]);counts.set(text,(counts.get(text)??0)+1);
  }
  const frameValues:Record<string,unknown>={},references=new Map<string,string>();
  for(const [text,count] of counts){
    const id=`v${references.size}`,reference=JSON.stringify({valueRef:id});
    if(count<2||text.length*count<=text.length+JSON.stringify(id).length+1+reference.length*count)continue;
    frameValues[id]=JSON.parse(text);references.set(text,id);
  }
  if(!references.size)return undefined;
  return {frameValues,
    frameValueEncoding:{format:'frame-value-reference-v1',
      note:'frames/final 及 comparison.frames 的 before/after 中，字段值若为 {valueRef:id}，先以 frameValues[id] 的完整值替换；再按 systemEncoding 解码 systems。仅复用完全相同的值，不合并帧、不改变任何事实。表内无 valueRef 链；原始报告及 read 结果不编码。'},
    compact:<T extends Data>(frame:T):T=>({...frame,...Object.fromEntries(keys.flatMap(key=>{
      const id=references.get(JSON.stringify(frame[key]));return id?[[key,{valueRef:id}]]:[];
    }))}),
  };
}
const sampleKey=(time:number,camera:Camera,diagnostic?:Diagnostic)=>JSON.stringify([time,camera.relativeTo,camera.position,camera.target,camera.projection??'perspective',camera.span,diagnostic?[diagnostic.systems?[...diagnostic.systems].sort((a,b)=>a-b):null,diagnostic.hideObjects?[...diagnostic.hideObjects].sort():null]:null]);
/** Preserve the initial observation conditions across revisions; supplements do
 * not replace them. Equal time/camera/intervention needs one actual capture. */
export function anchoredObservation(initial:Observation,requested:Observation):Observation{
  const seen=new Set<string>();
  return {...requested,samples:[...initial.samples,...requested.samples].filter(sample=>{
    const key=sampleKey(sample.time,sample.camera,sample.diagnostic);if(seen.has(key))return false;seen.add(key);return true;
  })};
}
interface EvidenceBatch {id:string;version:number;hash:string;evidence:Evidence}
/** Index actual frames, not inferred visual verdicts. Matching requested views
 * alone is insufficient when a relative camera moved or execution ended early. */
export function compareEvidence(before:EvidenceBatch|undefined,after:EvidenceBatch|undefined,anchors:Observation){
  if(!before||!after)return undefined;
  const locate=(batch:EvidenceBatch,sample:Observation['samples'][number],role:'player'|'diagnostic')=>{
    const frames=batch.evidence.frames as Data[]|undefined;
    const index=frames?.findIndex(frame=>!frame.diagnostic&&(role==='player'?frame.role==='player'&&frame.requestedTime===sample.time:
      frame.role!=='player'&&frame.camera?.requested&&sampleKey(frame.requestedTime,frame.camera.requested)===sampleKey(sample.time,sample.camera)))??-1;
    const frame=frames?.[index],image=(batch.evidence.images as Data[]|undefined)?.[index];
    if(!frame||!image?.file)return undefined;
    return {image:`${batch.id}/${image.file}`,time:frame.time,status:frame.status,camera:frame.camera,view:frame.view,sceneId:frame.sceneId};
  };
  // Isolation answers a within-run rendering question. System indices can mean
  // different things after a source edit; it is never an ordinary revision pair.
  const samples=anchors.samples.flatMap((sample,index)=>sample.diagnostic?[]:[{sample,index,role:'diagnostic' as 'diagnostic'|'player'}]);
  const hasPlayer=[before,after].some(batch=>(batch.evidence.frames as Data[]|undefined)?.some(frame=>frame.role==='player'));
  if(hasPlayer)for(const time of new Set(anchors.samples.filter(sample=>!sample.diagnostic).map(sample=>sample.time))){
    const index=anchors.samples.findIndex(sample=>!sample.diagnostic&&sample.time===time);samples.push({sample:anchors.samples[index]!,index,role:'player'});
  }
  const comparison={before:{version:before.version,hash:before.hash},after:{version:after.version,hash:after.hash},
    frames:samples.map(({sample,index,role})=>{
      const a=locate(before,sample,role),b=locate(after,sample,role);
      const sameTime=!!a&&!!b&&a.time===b.time;
      const finiteCamera=(camera:Data)=>camera.referenceFound&&[camera.position,camera.target].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite));
      const sameCamera=!!a&&!!b&&finiteCamera(a.camera)&&finiteCamera(b.camera)&&JSON.stringify([a.camera.position,a.camera.target,a.camera.projection,a.camera.raster,a.view])===JSON.stringify([b.camera.position,b.camera.target,b.camera.projection,b.camera.raster,b.view]);
      const sameScene=!!a&&!!b&&a.sceneId===b.sceneId;
      return {anchor:index,role,requestedTime:sample.time,before:a,after:b,comparable:!!sameTime&&!!sameCamera&&sameScene&&a?.status!=='error'&&b?.status!=='error',sameTime,sameCamera:!!sameCamera,sameScene};
    }),note:'修改前后的固定观察索引，不代表改善结论。按 revisionChanges 的 cause/expected/preserve 对照实际像素；缺帧、错误或时间/相机不同不能作同条件画面对照。各批独立运行，不保证随机轨迹一致，不将逐像素差异全部归因于修改。'};
  const pool=frameValuePool(comparison.frames.flatMap(frame=>[frame.before,frame.after].filter((entry):entry is NonNullable<typeof entry>=>!!entry)),['camera','view']);
  if(!pool)return comparison;
  const {compact,...encoding}=pool;
  const packed={...comparison,...encoding,frames:comparison.frames.map(frame=>({...frame,
    before:frame.before?compact(frame.before):undefined,after:frame.after?compact(frame.after):undefined}))};
  return JSON.stringify(packed).length<JSON.stringify(comparison).length?packed:comparison;
}
const fields=(value:Data,keys:string[])=>Object.fromEntries(keys.filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));
// Presentation precision only. Full measurements remain unchanged in report.json
// and frame/system reads. Scale-relative precision also preserves tiny effects.
const measured=(value:number)=>Number.isFinite(value)?Number(value.toPrecision(6)):value;
function distribution(values:(number|number[])[]){
  if(!values.length)return undefined;
  const vectors=values.map(v=>Array.isArray(v)?v:[v]),dimensions=vectors[0]!.length;
  if(vectors.some(v=>v.length!==dimensions||v.some(n=>!Number.isFinite(n))))return {invalid:true};
  const min=Array(dimensions).fill(Infinity),max=Array(dimensions).fill(-Infinity),sum=Array(dimensions).fill(0);
  for(const vector of vectors)vector.forEach((n,i)=>{min[i]=Math.min(min[i],n);max[i]=Math.max(max[i],n);sum[i]+=n;});
  const shape=(v:number[])=>Array.isArray(values[0])?v.map(measured):measured(v[0]!);
  const mean=shape(sum.map(n=>n/values.length));
  return min.every((n,i)=>n===max[i])?{mean}:{mean,min:shape(min),max:shape(max)};
}
function systemSummary(s:Data){
  const particles=s.particles as Data[]|undefined;
  return {...fields(s,['index','name','behaviors','renderOrder','mode','count','worldSpace','material','rendering','visualBounds','aggregate','geometryFacts','measurement']),
    ...(particles?{statistics:{sampleCount:particles.length,complete:particles.length===s.count,
      ...Object.fromEntries(['position','size','color','age','life'].flatMap(key=>{
        const values=particles.map(p=>p[key]);return values.every(v=>v!==undefined)&&values.length?[[key,distribution(values)]]:[];
      }))}}:{}),
  };
}
/** Queryable view: raw facts plus the exact derived measurements shown in cards.
 * No encoded patch/systemBaselines namespace is exposed to the model. */
export function evidenceView(report:Evidence):Evidence{
  const raw=unpackedEvidence(report) as Data;
  const frame=(value:Data,index:number)=>({...value,index,...(Array.isArray(value.systems)?{systems:value.systems.map((system:Data)=>({...system,...systemSummary(system),...(Array.isArray(system.particles)?{particleDetails:{count:system.particles.length,content:'read-on-demand'}}:{})}))}:{})});
  return {...raw,...(sceneMotion(raw)?{sceneMotion:sceneMotion(raw)}:{}),
    ...(Array.isArray(raw.frames)?{frames:raw.frames.map(frame)}:{}),...(raw.final?{final:frame(raw.final,-1)}:{})} as Evidence;
}
/** Small discovery index; every address is in the same view used by values/read. */
export function evidenceAccess(report:Evidence){
  const view=evidenceView(report) as Data,frames:Data[]=view.frames??[],systems=frames.flatMap(frame=>frame.systems??[]);
  const fields=(values:Data[])=>[...new Set(values.flatMap(value=>Object.keys(value)))];
  return {view:'decoded-evidence-v1',root:{pointer:'',fields:Object.keys(view)},
    ...(frames.length?{frames:{pointer:'/frames/*',fields:fields(frames)}}:{}),
    ...(systems.length?{systems:{pointer:'/frames/*/systems/*',fields:fields(systems),identity:'pointer 中数组下标不等于系统 index；geometry/motion 用 systems 选实际 index。render 只能选下方已经拍摄的 renderScopes。'}}:{}),
    renderScopes:[...new Map(frames.filter(frame=>frame.foregroundPixels).map(frame=>{
      const scope={systems:frame.diagnostic?.systems??null,hideObjects:frame.diagnostic?.hideObjects??[],selection:frame.diagnostic?.systems===undefined?'省略 analysis.systems 读取原图':'analysis.systems 填此处完全相同的数组'};
      return [JSON.stringify([scope.systems,scope.hideObjects]),scope];
    })).values()],
    note:'所有 pointer 指向解码原始事实及同值的派生 statistics/sceneMotion。values 可一次提交 pointers；fields 列实际子地址。缺字段返回已匹配前缀、真实字段和补采指令。'};
}
export function evidenceCard(report:Evidence,engineering=false){
  const view=evidenceView(report),card=engineering?engineeringSummary(view):summarizeEvidence(view);
  assertEvidenceCard(card,view);
  return card;
}
/** Engineering working view: retain every sampled frame, host fact and generated
 * instrument reading. Per-particle detail stays in the immutable raw report and
 * is addressed explicitly, instead of eagerly serializing entire particle clouds. */
export function engineeringSummary(report:Evidence):Evidence{
  const frame=(f:Data)=>({...fields(f,['time','requestedTime','status','role','diagnostic','measurements','events','foregroundPixels']),...(Array.isArray(f.systems)?{systems:f.systems.map((system:Data)=>{
    const {particles,emitter:_,...rest}=system;
    return {...rest,...(Array.isArray(particles)?{statistics:systemSummary(system).statistics,particleDetails:{count:particles.length,content:'read-on-demand'}}:{})};
  })}:{})});
  const {observation:_,images,frames,final,diagnosis,renderResources,...facts}=report;
  return {...facts,sceneMotion:sceneMotion(report),
    ...(diagnosis?{diagnosis}:{ }),
    ...(Array.isArray(images)?{images:images.map((image:Data)=>fields(image,['file','time','role','diagnostic']))}:{}),
    ...(Array.isArray(frames)?{frames:frames.map(frame)}:{}),...(final?{final:frame(final as Data)}:{})};
}
/** Decode our exact archival representation, never regenerate observations. */
export function unpackedEvidence(report:Evidence):Evidence{
  const decoded=structuredClone(report) as Data;
  const frames=[...(decoded.frames??[]),...(decoded.final?[decoded.final]:[])];
  if(decoded.frameValueEncoding){
    for(const frame of frames)for(const [key,value] of Object.entries(frame)){
      if(value&&typeof value==='object'&&Object.hasOwn(value,'valueRef'))frame[key]=structuredClone(decoded.frameValues[(value as Data).valueRef]);
    }
    delete decoded.frameValueEncoding;delete decoded.frameValues;
  }
  if(decoded.systemEncoding){
    for(const frame of frames)if(Array.isArray(frame.systems))frame.systems=frame.systems.map((entry:Data)=>{
      if(!Object.hasOwn(entry,'patch'))return entry;
      let system=structuredClone(decoded.systemBaselines[entry.index]);
      for(const patch of entry.patch){
        if(!patch.path){system=structuredClone(patch.value);continue;}
        const parts=patch.path.slice(1).split('/').map((s:string)=>s.replaceAll('~1','/').replaceAll('~0','~')),key=parts.pop()!;
        const parent=parts.reduce((node:Data,key:string)=>{if(!Object.hasOwn(node,key))throw Error('归档 JSON Patch 路径不存在');return node[key];},system);
        if(Array.isArray(parent)){
          const index=key==='-'?parent.length:Number(key);
          if(patch.op==='remove')parent.splice(index,1);else if(patch.op==='add')parent.splice(index,0,structuredClone(patch.value));else parent[index]=structuredClone(patch.value);
        }else if(patch.op==='remove')delete parent[key];
        else Object.defineProperty(parent,key,{value:structuredClone(patch.value),writable:true,enumerable:true,configurable:true});
      }
      return system;
    });
    delete decoded.systemEncoding;delete decoded.systemBaselines;
  }
  return decoded as Evidence;
}
function frameSummary(frame:Data,index:number){return {index,...fields(frame,['time','requestedTime','status','camera','reason','stats','rendering','role','diagnostic','sourceHash','artifactHash','revision','sceneId','view','resolvedCamera','foregroundPixels']),systems:frame.systems?.map(systemSummary)};}
/** Sampled scene consequences, including motion that returns to its starting
 * position and a jointed target whose layout root stays fixed. */
export function sceneMotion(report:Data){
  const initial=report.initial as Data[]|undefined,frames=report.frames as Data[]|undefined;
  if(!Array.isArray(initial)||!initial.length||!Array.isArray(frames)||!frames.length)return undefined;
  const ids=initial.map(object=>object.id);
  if(ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length)return undefined;
  const vector=(value:Data|undefined)=>value&&[value.x,value.y,value.z].every(Number.isFinite)?[value.x,value.y,value.z] as number[]:undefined;
  const valid=(object:Data)=>vector(object.position)&&vector(object.bounds?.min)&&vector(object.bounds?.max)&&(object.health===undefined||Number.isFinite(object.health));
  if(initial.some(object=>!valid(object))||frames.some(frame=>!Number.isFinite(frame.time)||!Array.isArray(frame.objects)||frame.objects.length!==ids.length||new Set(frame.objects.map((object:Data)=>object.id)).size!==ids.length||frame.objects.some((object:Data)=>!ids.includes(object.id)||!valid(object))))return undefined;
  const times=[0,...frames.map(frame=>frame.time as number)],unchangedObjects:string[]=[];
  const motion=(positions:number[][])=>{
    if(positions.every(position=>position.every((n,i)=>n===positions[0]![i])))return undefined;
    const distance=(a:number[],b:number[])=>Math.hypot(...a.map((n,i)=>n-b[i]!));
    let sampledPathLength=0,maxDisplacement=0;
    for(let i=1;i<positions.length;i++){sampledPathLength+=distance(positions[i]!,positions[i-1]!);maxDisplacement=Math.max(maxDisplacement,distance(positions[i]!,positions[0]!));}
    return {initial:positions[0],final:positions.at(-1),netDisplacement:measured(distance(positions.at(-1)!,positions[0]!)),sampledPathLength:measured(sampledPathLength),maxDisplacement:measured(maxDisplacement),
      samples:positions.flatMap((position,i)=>i===0||position.some((n,j)=>n!==positions[i-1]![j])?[{time:times[i],position}]:[])};
  };
  const objects=initial.flatMap(object=>{
    const states=[object,...frames.map(frame=>frame.objects.find((item:Data)=>item.id===object.id) as Data)];
    const rootPosition=motion(states.map(state=>vector(state.position)!));
    const boundsCenter=motion(states.map(state=>vector(state.bounds.min)!.map((n,i)=>(n+vector(state.bounds.max)![i]!)/2)));
    const healthValues=states.map(state=>state.health),health=healthValues.every(Number.isFinite)&&healthValues.some(value=>value!==healthValues[0])
      ? {initial:healthValues[0],final:healthValues.at(-1),change:healthValues.at(-1)-healthValues[0],samples:healthValues.flatMap((value,i)=>i===0||value!==healthValues[i-1]?[{time:times[i],value}]:[])}:undefined;
    if(!rootPosition&&!boundsCenter&&!health){unchangedObjects.push(object.id);return [];}
    return [{id:object.id,...(object.name?{name:object.name}:{}),...(rootPosition?{rootPosition}:{}),...(boundsCenter?{boundsCenter}:{}),...(health?{health}:{})}];
  });
  return {sampledFrames:frames.length,throughTime:times.at(-1),objects,unchangedObjects,
    note:'仅比较初态和实际采样帧；省略连续重复状态，不遗漏微小变化。sampledPathLength 是采样点间直线距离之和，不是连续轨迹或真实总路程；净位移为零不代表中途静止。boundsCenter 是包围盒中心，不能当作布局根位置移动；未变化仅指已观察时刻。'};
}
/** Match visual evidence with distributions of every live particle, without making visual verdicts. */
export function summarizeEvidence(report:Evidence):Evidence{
  const r=report as Data,motion=sceneMotion(r);
  return {passed:report.passed,...fields(r,['status','kind','error','errors','elapsed','cast','invalid','firstInvalid','peakParticles','meanStepMs','maxStepMs','initial','initialStats','cleanup','naturalCompletion','particleActivity','failedChecks','scenario','actions','pendingMoves','feedback','sourceHash','artifactHash','note','renderResources','playerView','scene','userRequirements','userRequirementAssessment']),
    ...(motion?{sceneMotion:motion}:{}),...(r.stepFacts?{stepFacts:r.stepFacts}:{}),
    checks:r.checks?.map((check:Data)=>check.passed?{id:check.id,passed:true}:check),
    frames:r.frames?.map(frameSummary),
    final:r.final?{...frameSummary(r.final,-1),events:r.final.events,objects:r.final.objects}:undefined,
  };
}
/** Losslessly encode an already summarized model input. Raw reports and explicit
 * evidence reads keep their independent, uncompressed representation. */
export function packedEvidence(summary:Evidence):Evidence{
  const original=JSON.stringify(summary),input=JSON.parse(original) as Evidence;
  const systemBaselines:Record<string,Data>={};
  const changes=(before:unknown,after:unknown,path=''):ReturnType<typeof stateChanges>=>{
    let patch=stateChanges(before,after,path);
    if(!patch.length)return patch;
    if(before&&after&&typeof before==='object'&&typeof after==='object'&&!Array.isArray(before)&&!Array.isArray(after)){
      for(const key of Object.keys(after))if(Object.hasOwn(before,key)){
        const child=path+'/'+key.replaceAll('~','~0').replaceAll('/','~1');
        const first=patch.findIndex(item=>item.path===child||item.path.startsWith(child+'/'));
        if(first<0)continue;
        const nested=changes((before as Data)[key],(after as Data)[key],child);
        const count=patch.filter(item=>item.path===child||item.path.startsWith(child+'/')).length;
        patch.splice(first,count,...nested);
      }
    }
    const replacement:ReturnType<typeof stateChanges>=[{op:'replace',path,value:after}];
    return JSON.stringify(replacement).length<JSON.stringify(patch).length?replacement:patch;
  };
  const packFrame=(frame:Data)=>{
    if(!Array.isArray(frame.systems))return frame;
    return {...frame,systems:frame.systems.map((system:Data)=>{
      if(!Number.isInteger(system.index)||system.index<0)return system;
      const key=String(system.index),baseline=systemBaselines[key]??(systemBaselines[key]=system);
      const delta={index:system.index,patch:changes(baseline,system)};
      return JSON.stringify(delta).length<JSON.stringify(system).length?delta:system;
    })};
  };
  const packed:Evidence={...input,
    systemEncoding:{format:'system-baseline-json-patch-v1',
      note:'systemBaselines 按系统 index 保存首次完整摘要。frames/final 的 systems 条目含 patch 时，从该 index 的基线副本应用 RFC 6902 JSON Patch 即得本帧完整摘要；空 patch 表示等于基线，不含 patch 的条目就是完整摘要。每条 patch 直接指向固定基线，不依赖前帧；省略的系统仅表示本帧不存在。编码不改变任何摘要值、系统顺序或采样时刻。'},
    systemBaselines,
    ...(Array.isArray(input.frames)?{frames:input.frames.map(packFrame)}:{}),
    ...(input.final?{final:packFrame(input.final as Data)}:{}),
  };
  // A baseline is useful only when its repeated values repay the encoding cost.
  // This is a representation choice, never a quota or omitted observation.
  const systemPacked=JSON.stringify(packed).length<original.length?packed:input;
  // Player/diagnostic captures at the same time also share particle snapshots.
  // Keep both views and their provenance, but send identical values only once.
  const frames=[...(Array.isArray(systemPacked.frames)?systemPacked.frames:[]),...(systemPacked.final?[systemPacked.final]:[])] as Data[];
  const pool=frameValuePool(frames,['camera','resolvedCamera','view','rendering','systems']);
  if(!pool)return systemPacked;
  const {compact,...encoding}=pool;
  const valuesPacked:Evidence={...systemPacked,...encoding,
    ...(Array.isArray(systemPacked.frames)?{frames:systemPacked.frames.map(compact)}:{}),
    ...(systemPacked.final?{final:compact(systemPacked.final as Data)}:{}),
  };
  return JSON.stringify(valuesPacked).length<JSON.stringify(systemPacked).length?valuesPacked:systemPacked;
}
export function inspectEvidence(batches:{id:string;evidence:Evidence}[],requests:NonNullable<ReadRequest['evidence']>){
  return requests.map(request=>{
    const batch=batches.find(b=>b.id===request.batch);if(!batch)throw Error(`证据批次不存在：${request.batch}`);
    const report=evidenceView(batch.evidence) as Data;
    if(request.frame===undefined){
      if(request.system===undefined)return {request,details:fields(report,['initial','initialStats','final','actions','observation','checks','cleanup','naturalCompletion','invalid','firstInvalid','errors','error','renderResources'])};
      if(!report.frames?.some((f:Data)=>f.systems?.some((s:Data)=>s.index===request.system)))throw Error('证据系统不存在');
      return {request,details:{series:report.frames.map((frame:Data,index:number)=>{
        const system=frame.systems?.find((s:Data)=>s.index===request.system);
        return {frame:index,time:frame.time,requestedTime:frame.requestedTime,image:`${request.batch}/frame-${index+1}.png`,system:system?systemSummary(system):null};
      })}};
    }
    const frame=report.frames?.[request.frame];if(!frame)throw Error('证据帧不存在');
    if(request.system===undefined)return {request,details:frame};
    const system=frame.systems?.find((s:Data)=>s.index===request.system);if(!system)throw Error('证据系统不存在');
    return {request,details:system};
  });
}
