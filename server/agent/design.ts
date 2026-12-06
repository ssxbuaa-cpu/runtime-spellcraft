import {CAPABILITIES} from '../prompt.ts';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {AgentSession,ContractError} from './session.ts';
import {DESIGN_PROMPT} from './prompts.ts';
import {ActionError,design,designAction,type Decision,type Design} from './contracts.ts';
import {chapterLibrary,referenceLibrary,referenceView,readChapters,type Chapter} from './references.ts';
import {playerView,type PlayerViewSelection} from '../../src/rendering/playerView.ts';

/** Reviews carry only acceptance context. Resume with the actual validated
 * design archived in this run, never an invented implementation or a plan
 * followed through an external origin path. Older complete wire inputs remain
 * authoritative and are validated directly. */
export async function restoreDesign(directory:string,reviewDesign:unknown):Promise<Design>{
  if(!reviewDesign||typeof reviewDesign!=='object'||Array.isArray(reviewDesign))throw Error('评审设计需要 JSON 对象');
  if(Object.hasOwn(reviewDesign,'implementation'))return design(reviewDesign);
  const summary=reviewDesign as Record<string,unknown>,keys=['name','lifecycle','acceptance'];
  if(keys.some(key=>!Object.hasOwn(summary,key))||Object.keys(summary).some(key=>!keys.includes(key)&&key!=='authority'))throw Error('评审设计摘要字段不完整或包含未知字段');
  const labelsOnly=Array.isArray(summary.acceptance)&&summary.acceptance.every(item=>item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).length===1&&Object.hasOwn(item,'id'));
  const projection=(value:Record<string,unknown>)=>Object.fromEntries(keys.map(key=>[key,key==='acceptance'&&labelsOnly?(value[key] as {id:unknown}[]).map(({id})=>({id})):value[key]]));
  const match=(value:Design,origin:string)=>{
    if(!isDeepStrictEqual(projection(value as unknown as Record<string,unknown>),projection(summary)))throw Error(`评审设计摘要与 ${origin} 不一致，无法恢复完整设计`);
    return value;
  };
  const read=async(name:string)=>JSON.parse(await readFile(join(directory,name),'utf8')) as unknown;
  let start:unknown;
  try{start=await read('review-start.json');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  if(start!==undefined)return match(design((start as {design?:unknown})?.design),'review-start.json');
  const files=(await readdir(directory)).filter(file=>/^\d+-design-validated\.json$/.test(file))
    .sort((a,b)=>Number(b.split('-')[0])-Number(a.split('-')[0]));
  for(const file of files){
    const value=designAction(await read(file));
    if(!('verdict' in value))return match(value,file);
  }
  // A resumed maker has already validated its inherited full design before
  // writing these requests. Verify its exact projection, never invent a plan.
  const makers=(await readdir(directory)).filter(file=>/^\d+-build-code-request\.json$/.test(file)).sort();
  for(const file of makers){
    const input=(await read(file) as {input?:{input?:{design?:unknown}}}).input?.input?.design;
    if(input&&Object.hasOwn(input,'implementation'))return match(design(input),file);
  }
  throw Error('缺少已验证的完整设计记录，无法从评审摘要恢复');
}

/** Serializable input boundary shared by production and isolated design trials. */
export interface DesignTask {
  system:string;
  chapters:Chapter[];
  input:{prompt:string;capabilities:string;details:Chapter[];verification:{evidence:string};viewing?:unknown};
}
export function prepareDesign(prompt:string,references:{host:string;craft?:string},selection?:PlayerViewSelection):DesignTask{
  const library=referenceLibrary(references,'design');
  const chapters=library.read(library.catalog.map(chapter=>chapter.id));
  const view=playerView(selection),distance=Math.hypot(...view.camera.position.map((value,index)=>value-view.camera.target[index]!));
  const verticalSpan=2*distance*Math.tan(view.projection.fov*Math.PI/360);
  return {system:DESIGN_PROMPT,chapters,input:{prompt,capabilities:CAPABILITIES,details:chapters.filter(chapter=>chapter.preload),
    viewing:{frame:view.frame,verticalFov:view.projection.fov,referenceDistance:distance,verticalSpanAtReference:verticalSpan,pixelsPerMeterAtReference:view.frame.height/verticalSpan,
      authority:'这是入口默认玩家镜头的投影尺度，不是强制视距。设计同时决定招式主体的物理尺度与玩家构图：覆盖主形、必要碎片和相关作用范围，随位移跟踪，随展开和收束调整距离；宿主按构图范围执行实际玩家镜头，制作及验收使用同一画面。无用户尺寸约束时充分展开主动作，近景也不能以过小、过平或象征性动作代替清楚的形体关系。'},
    verification:{evidence:'可在指定时刻取得真实图片、对象与粒子状态、接触和自然结束记录；评审可独立重跑、移动现有对象或改变施法输入。设计只规定需要验证的关系，不读取测试布局。'}}};
}
export async function runDesign(session:AgentSession,task:DesignTask,progress:(stage:string)=>void=()=>{}){
  const library=chapterLibrary(task.chapters),provided=new Map(task.input.details.map(chapter=>[chapter.id,chapter]));
  const choices=new Map<string,Decision>();
  let lookup:unknown;
  const reads=await session.lookup('design',{...task.input,references:referenceView(library,[...provided.values()],'/input/details')},action=>{library.read(action.references);});
  const ids=[...new Set(reads.flatMap(action=>action.references))];
  lookup={summary:reads.map(action=>action.summary).join('\n'),references:ids,referenceResults:readChapters(library,ids,provided)};
  for(;;){
    session.signal.throwIfAborted();
    progress('读取专业知识并确定定量效果设计');
    try{
      const action=await session.call('design',task.system,{input:{
        prompt:task.input.prompt,capabilities:task.input.capabilities,
        references:referenceView(library,[...provided.values()],'/input/details'),details:[...provided.values()],
        decisions:[...choices.values()],lookup,verification:task.input.verification,viewing:task.input.viewing,
      }},value=>{
        const action=designAction(value);
        if('verdict' in action)library.read(action.references);
        else{
          const cited=[...new Set(action.implementation.decisions.flatMap(decision=>decision.basis.match(/\b(?:craft|host):\d+\b/g)??[]))];
          const missing=cited.filter(id=>!provided.has(id));
          if(missing.length)throw new ActionError('design-evidence-missing',`设计依据引用了未读正文的章节：${missing.join(', ')}。目录不是正文；请 read 取得所需章节或改正不实依据，保留其他已确定选择。`,['read','submit_design']);
        }
        return action;
      });
      if(!('verdict' in action))return {design:action,references:provided};
      for(const decision of action.decisions)choices.set(decision.id,decision);
      lookup={summary:action.summary,references:action.references,referenceResults:readChapters(library,action.references,provided)};
    }catch(error){
      if(!(error instanceof ContractError))throw error;
      progress(error.interruption==='upstream-truncation'?`design 服务端截断，保留已接受工作并继续原阶段：${error.message}`:`design 本地检查未通过，返回原步骤修正：${error.message}`);
    }
  }
}
