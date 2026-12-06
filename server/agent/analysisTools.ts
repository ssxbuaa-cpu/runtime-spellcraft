import {evidenceView,evidenceAccess,sceneMotion} from './evidence.ts';
import {queryEvidence,evidenceFields,ToolContractError} from './evidenceQuery.ts';
export {selectEvidence} from './evidenceQuery.ts';
import type {Evidence} from './verify.ts';

export interface AnalysisAction {verdict:'analyze';summary:string;analysis:{operation:'geometry'|'motion'|'interaction'|'render'|'values'|'fields';evidence:string[];systems?:number[];pointer?:string;pointers?:string[];criterion?:string;question?:string}}
export interface AnalysisSource {id:string;hash:string;evidence:Evidence;conditions?:unknown}
export interface AnalysisRecord {id:string;hash:string;request:AnalysisAction['analysis'];result:ReturnType<typeof analyzeEvidence>;derivedFrom?:string}

/** Recompute deterministic queries at recovery, keeping the old receipt in its
 * journal. Callers assign a fresh id if the tool's result actually changed. */
export function refreshAnalysis(record:AnalysisRecord,sources:readonly AnalysisSource[]){
  for(const prior of record.result.results){
    const current=sources.find(source=>source.id===prior.id);
    if(prior.hash&&(!current||current.hash!==prior.hash))throw new ToolContractError(`恢复分析的证据身份不一致：${prior.id}`);
  }
  return analyzeEvidence(record.request,sources);
}
type Data=Record<string,any>;
const pick=(value:Data,keys:string[])=>Object.fromEntries(keys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
const vector=(value:any):number[]|undefined=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?value:value&&['x','y','z'].every(k=>Number.isFinite(value[k]))?[value.x,value.y,value.z]:undefined;
const difference=(before:any,after:any)=>{const a=vector(before),b=vector(after);return a&&b?b.map((v,i)=>v-a[i]!):null;};

function renderAnalysis(report:Data,frames:Data[],requested?:number[]){
  const candidates=frames.map((frame,index)=>({frame,pointer:index<(report.frames?.length??0)?`/frames/${index}`:'/final'}));
  const sameSystems=(actual:number[]|undefined)=>actual!==undefined&&requested!==undefined&&actual.length===requested.length&&actual.every(index=>requested.includes(index));
  // A system selector selects an actual captured visibility mask, not metadata
  // from other masks. Control frames are not missing requested measurements.
  const selected=candidates.filter(({frame,pointer})=>(requested===undefined||sameSystems(frame.diagnostic?.systems))&&(pointer!=='/final'||frame.foregroundPixels));
  const samples=selected.map(({frame,pointer})=>({time:frame.time,pointer,...pick(frame,['role','diagnostic','rendering']),
    pixelScope:{kind:frame.diagnostic?.systems===undefined?'composite':frame.diagnostic.systems.length?'isolated-group':'background',
      systems:frame.diagnostic?.systems??null,hideObjects:frame.diagnostic?.hideObjects??[],perParticle:false},
    ...(frame.foregroundPixels?{foregroundPixels:frame.foregroundPixels,pixelPointer:`${pointer}/foregroundPixels`}:{}),
    systems:(frame.systems??[]).map((system:Data,i:number)=>({...pick(system,['index','name','count','rendering','visualBounds']),pointer:`${pointer}/systems/${i}`})).filter((system:Data)=>requested===undefined||requested.includes(system.index))}));
  const missing=selected.filter(({frame})=>!frame.foregroundPixels).map(({frame,pointer})=>({pointer,time:frame.time,reason:'此匹配帧没有前景像素测量。'}));
  const measured=samples.length-missing.length;
  return {status:!measured?'unavailable' as const:missing.length?'partial' as const:'measured' as const,samples,
    ...(!selected.length?{availableScopes:[...new Map(candidates.map(({frame})=>{const scope={systems:frame.diagnostic?.systems??null,hideObjects:frame.diagnostic?.hideObjects??[]};return [JSON.stringify(scope),scope];})).values()],missing:[{pointer:'/frames',reason:'没有与请求 systems 完全相同的隔离帧；合成图不能归因给单个系统。'}]}:missing.length?{missing}:{}),
    ...(!measured||missing.length?{next:{action:'experiment',
      sourceSamples:candidates.filter(({pointer})=>pointer!=='/final').map(({frame,pointer})=>({pointer,time:frame.requestedTime??frame.time,cameraPointer:`${pointer}/camera`})),
      ...(requested!==undefined?{diagnostic:{systems:requested}}:{}),
      preserve:'选择待解决时刻并读取对应 camera，沿用源证据场景与隐藏物体。多个系统各自测量可同批并列单系统隔离 samples；不要补拍其他隔离范围。'}}:{}),
    ...(report.renderResources?{materialReferences:'/renderResources'}:{}),
    note:'像素跨度是该可见性范围全部受影响像素的包围范围，不是单颗粒直径或组内每个系统的独立测量。相同面积/均值不能证明图形相同或没有旋转。foregroundPixels 是同帧隐藏招式前后的显示像素差，包含混合与遮挡；linear RGB 不是显示色，隔离图和像素统计不判玩家视角或美术通过。'};
}

/** Deterministic analysis of archived execution, never generated assertions.
 * Every returned value retains source identity; cross-run identities are not inferred. */
export function analyzeEvidence(request:AnalysisAction['analysis'],sources:readonly AnalysisSource[]){
  const selected=request.evidence.map(id=>sources.find(source=>source.id===id));
  const results=selected.map((record,recordIndex)=>{
    if(!record)return {id:request.evidence[recordIndex]!,hash:'',status:'unavailable' as const,available:sources.map(({id,hash})=>({id,hash})),note:'证据不存在；使用 available 中的实际 id。'};
    const report=evidenceView(record.evidence) as Data;
    const frames:Data[]=[...(report.frames??[]),...(report.final?[report.final]:[])];
    const identity={id:record.id,hash:record.hash,conditions:record.conditions,status:'measured' as 'measured'|'partial'|'unavailable'};
    if(request.operation==='values'||request.operation==='fields'){
      const pointers=request.pointers??[request.pointer??''];
      const queries=pointers.map(pointer=>({pointer,...queryEvidence(report,pointer)}));
      const values=queries.flatMap(query=>query.values),missing=queries.flatMap(query=>query.missing);
      const numeric=values.map(item=>item.value).filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));
      const status=!values.length?'unavailable' as const:missing.length?'partial' as const:'measured' as const;
      return {...identity,status,...(request.operation==='fields'?{fields:values.map(item=>({pointer:item.pointer,available:evidenceFields(item.value,item.pointer)}))}:{values,
        statistics:{count:values.length,numericCount:numeric.length,...(numeric.length?{min:numeric.reduce((a,b)=>Math.min(a,b),Infinity),max:numeric.reduce((a,b)=>Math.max(a,b),-Infinity),mean:numeric.reduce((a,b)=>a+b,0)/numeric.length}:{})}}),
        ...(missing.length?{missing,access:evidenceAccess(record.evidence),next:{action:'analyze',analysis:{operation:'fields',evidence:[record.id],pointers:[...new Set(missing.map(item=>item.matched))]},
          capture:'字段未在实际报告中采集时，用 experiment/skill 对当前源码补采相关时刻/系统；无事件只表示未观察到触发。空值不能作为已完成诊断。'}}:{})};
    }
    if(request.operation==='render')return {...identity,...renderAnalysis(report,frames,request.systems)};
    const systems=frames.map((frame,frameIndex)=>({time:frame.time,pointer:frameIndex<(report.frames?.length??0)?`/frames/${frameIndex}`:'/final',
      systems:(frame.systems??[]).map((system:Data,i:number)=>({...pick(system,request.operation==='geometry'
        ?['index','name','mode','count','geometry','vertices','geometryFacts','visualBounds','measurement']
        :['index','name','count','worldSpace','aggregate','visualBounds','measurement']),pointer:`${frameIndex<(report.frames?.length??0)?`/frames/${frameIndex}`:'/final'}/systems/${i}`})).filter((s:Data)=>!request.systems||request.systems.includes(s.index))}));
    if(request.operation==='geometry'){
      const applicable=(s:Data)=>s.mode===undefined||s.mode===2;
      const measured=(s:Data)=>s.geometryFacts&&s.geometryFacts.available!==false;
      const missing=systems.flatMap(frame=>frame.systems.filter((s:Data)=>applicable(s)&&!measured(s)).map((s:Data)=>({pointer:s.pointer,system:s.index,reason:s.geometryFacts?.reason??'此记录没有宿主 Mesh 几何测量；不能从 geometry 名称或 vertices 数量推断形状。'})));
      const notApplicable=systems.flatMap(frame=>frame.systems.filter((s:Data)=>!applicable(s)).map((s:Data)=>({pointer:s.pointer,system:s.index,mode:s.mode,reason:'此系统不是 Mesh 渲染。geometry/vertices 只是实例载体，不能描述公告板或轨迹最终画面；查看真实 PNG 或 render 像素结果。'})));
      return {...identity,status:systems.some(frame=>frame.systems.some(measured))?(missing.length?'partial' as const:'measured' as const):'unavailable' as const,samples:systems,missing,notApplicable,
        note:'只有 Mesh 模式的已注册实际渲染缓冲提供 geometryFacts。notApplicable 是渲染类型不适用，不是需要反复补拍的缺测。几何统计不解释画面身份或动作。',
        ...(missing.length?{next:{action:'experiment',instruction:'在 Mesh 系统实际存活的时刻补采；先核对系统 mode=2 与注册批次。旧档案未记录这些字段时采集当前源码，不猜 geometryFacts。'}}:{})};
    }
    if(request.operation==='motion')return {...identity,status:sceneMotion(report)||systems.some(frame=>frame.systems.some((system:Data)=>system.aggregate||system.visualBounds))?'measured' as const:'unavailable' as const,samples:systems,sceneMotion:sceneMotion(report),
      deltas:systems.slice(1).flatMap((frame,i)=>frame.systems.map((system:Data)=>{
        const previous=systems[i]!,before=previous.systems.find((s:Data)=>s.index===system.index);
        return {from:previous.time,to:frame.time,system:system.index,centroidDelta:difference(before?.aggregate?.centroid,system.aggregate?.centroid),
          boundsMinDelta:difference(before?.visualBounds?.min,system.visualBounds?.min),boundsMaxDelta:difference(before?.visualBounds?.max,system.visualBounds?.max)};
      })),note:'同一次运行内稳定系统索引；相邻采样差值不是逐粒子轨迹。多个视角的同刻记录不算额外运动。'};
    const final=report.final??frames.at(-1),events=final?.events;
    return {...identity,status:Array.isArray(events)||sceneMotion(report)||report.initial||final?.objects?'measured' as const:'unavailable' as const,passed:report.passed,runtimeError:report.error,events:events??null,eventCount:Array.isArray(events)?events.length:null,
      actions:report.actions,sceneMotion:sceneMotion(report),initial:report.initial,finalObjects:final?.objects,
      note:'passed 只表示运行检查。没有事件不能证明接触测试通过；检查实际触发、对象变化、作用次数及方向。采样包围体不证明连续不穿透。'};
  });
  return {operation:request.operation,...(request.criterion?{target:{criterion:request.criterion,question:request.question}}:{}),results,comparison:selected.length>1?{sameConditions:selected.every(source=>source?.conditions!==undefined&&JSON.stringify(source.conditions)===JSON.stringify(selected[0]?.conditions)),
    note:'仅同条件结果可作修订对照；跨版本系统索引/拓扑对应关系须核实，独立随机运行不能当作同一粒子轨迹。'}:undefined};
}
