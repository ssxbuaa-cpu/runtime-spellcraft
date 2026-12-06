import {applyEdits,resolveTextEdits,sourceHash,type LineEdit} from './patch.ts';
import {checkNodeScope,SourceCheckError,type SourceScope} from './sourceCheck.ts';
import {parseCastContext,type CastContext} from '../../src/world/scene.ts';
import {dependencyRequests,type DependencyRequest} from './dependencies.ts';
import {experimentRequest,type ExperimentRequest} from './experiments.ts';
import {skillRequest,type SkillRequest} from './skills.ts';
import type {EngineeringDetail} from './engineeringEvidence.ts';
import type {AnalysisAction} from './analysisTools.ts';
import type {RevisionOutcome} from './revisionLedger.ts';

/** Production records only; the executable program remains native v4 JavaScript. */
export interface Decision {id:string;owner:string;choice:string;basis:string;adjustable:string}
export interface Design {name:string;description:string;lifecycle:'finite'|'continuous';acceptance:{id:string;target:string;failure:string;verification:string}[];implementation:Plan&{decisions:Decision[]}}
export interface ModelTask {id:string;prompt:string;contract:{parts:string[];size:[number,number,number];origin:string}}
export interface Plan {reason:string;models:ModelTask[]}
export interface Artifact {source:string;summary?:string}
export interface Camera {position:[number,number,number];target:[number,number,number];relativeTo:'world'|'effect'|'caster'|'target';projection?:'orthographic';span?:number}
export interface Diagnostic {systems?:number[];hideObjects?:string[]}
export interface Sample {time:number;camera:Camera;reason:string;diagnostic?:Diagnostic}
export interface Placement {objectId:string;position:[number,number,number]}
export interface Scenario {reason:string;placements?:Placement[];moves?:(Placement&{time:number})[];cast?:CastContext}
export interface Observation {samples:Sample[];reason?:string;scenario?:Scenario;replay?:boolean}
export interface ReadRequest {references?:string[];packages?:DependencyRequest[];evidence?:{batch:string;frame?:number;system?:number}[];images?:string[];revisions?:number[];engineering?:string[];engineeringDetails?:EngineeringDetail[]}
export interface ReferenceAction {verdict:'read';summary:string;references:string[];packages:DependencyRequest[];source?:boolean;engineering?:string[];engineeringDetails?:EngineeringDetail[]}
export interface CodeArtifact extends Artifact {observation:Observation}
export type EngineeringAction =
  | {verdict:'experiment';summary:string;experiment:ExperimentRequest}
  | {verdict:'skill';summary:string;skill:SkillRequest}
  | {verdict:'retest';summary:string;baseHash:string;experiments:string[]};
export const isEngineering=(value:{verdict:string}):value is EngineeringAction=>['experiment','skill','retest'].includes(value.verdict);
export type CodeAction = EngineeringAction | AnalysisAction
  | {verdict:'draft';summary:string;source:string;pending:string[];observation?:Observation}
  | {verdict:'revise';summary:string;baseHash:string;patches:LineEdit[];pending:string[];observation?:Observation}
  | ReferenceAction
  | {verdict:'finish';summary:string;baseHash:string;observation:Observation};
export type Review = {verdict:'pass';baseHash:string;summary?:string;outcomes?:RevisionOutcome[]} | {verdict:'insufficient';baseHash:string;summary:string} | ReviewAction | EngineeringAction | AnalysisAction;
export interface ReviewAction {
  verdict:'revise'|'read';summary:string;baseHash:string;
  patches:LineEdit[];observation:Observation|null;read?:ReadRequest;
  changes?:{criterion:string;cause:string;expected:string;preserve:string[]}[];
  outcomes?:RevisionOutcome[];
}
/** A valid operation cannot advance in the current state; choose another real
 * operation instead of editing the rejected request's wire representation. */
export class ActionError extends Error {
  constructor(readonly code:string,message:string,readonly nextActions:string[],readonly details?:unknown){super(message);}
}
export function requireReviewEvidence(state:{runtimeErrors:boolean;baselineImages:boolean;requiresCompletion:boolean;baselineComplete:boolean;playerViewImages?:boolean;requirementFailures?:string[];requirementUnknowns?:string[];engineeringFailures?:string[]}){
  if(state.runtimeErrors)throw new ActionError('runtime-failure','当前代码有运行/接口错误，不能通过；请给出行级修复',['read','revise']);
  if(state.engineeringFailures?.length)throw new ActionError('engineering-failure',`当前正式源码的回归运行失败，默认场景成功不能覆盖这些实际失败：\n${state.engineeringFailures.join('\n')}`,['read','revise','experiment','insufficient']);
  if(state.requirementFailures?.length)throw new ActionError('requirement-failure',`运行事实违反用户明确要求，不能通过：\n${state.requirementFailures.join('\n')}`,['read','revise']);
  const missing=[];
  if(!state.baselineImages)missing.push('缺少默认场景真实截图，不能通过');
  if(state.playerViewImages===false)missing.push('缺少当前源码版本、当前场景的宿主玩家视角真实图片；诊断特写与历史图片不能替代');
  if(state.requiresCompletion&&!state.baselineComplete)missing.push('有限效果尚未观察到默认场景自然结束；running 只表示采样已停止，请延后补拍，不据此缩短招式');
  missing.push(...state.requirementUnknowns??[]);
  if(missing.length)throw new ActionError('missing-evidence',missing.join('\n'),['experiment','read','revise','insufficient']);
}
function object(value:unknown,keys:string[],optional:string[]=[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('需要 JSON 对象');
  const result=value as Record<string,unknown>;
  const missing=keys.filter(k=>!(k in result)),extra=Object.keys(result).filter(k=>!keys.includes(k)&&!optional.includes(k));
  if(missing.length||extra.length)throw Error(`字段错误：缺少 [${missing.join(', ')}]；未定义 [${extra.join(', ')}]`);
  return result;
}
function string(value:unknown):asserts value is string{if(typeof value!=='string'||!value.trim())throw Error('需要非空字符串');}
function strings(value:unknown):asserts value is string[]{if(!Array.isArray(value))throw Error('需要字符串数组');value.forEach(string);}
export function design(value:unknown):Design{
  const v=object(value,['name','description','lifecycle','acceptance','implementation']);string(v.name);string(v.description);
  if(!['finite','continuous'].includes(v.lifecycle as string))throw Error('lifecycle 必须为 finite 或 continuous');
  if(!Array.isArray(v.acceptance)||!v.acceptance.length)throw Error('设计必须给出可观察的验收项');
  const ids=new Set<string>(['requirements','quality','contracts','lifecycle']);
  for(const item of v.acceptance){const a=object(item,['id','target','failure','verification']);Object.values(a).forEach(string);if(ids.has(a.id as string))throw Error('设计验收 id 重复或使用保留名称');ids.add(a.id as string);}
  const implementation=object(v.implementation,['reason','models','decisions']);
  const tasks=plan({reason:implementation.reason,models:implementation.models});
  const choices=decisions(implementation.decisions);
  const owners=new Set(['shared','code',...tasks.models.map(m=>m.id)]);
  if(!choices.length||choices.some(d=>!owners.has(d.owner)))throw Error('实现选择必须非空，owner 为 shared、code 或已有模型 id');
  for(const owner of ['code',...tasks.models.map(m=>m.id)])if(!choices.some(d=>d.owner===owner||owner==='code'&&d.owner==='shared'))throw Error(`缺少 ${owner} 的具体制作选择`);
  return v as unknown as Design;
}
export function decisions(value:unknown):Decision[]{
  if(!Array.isArray(value))throw Error('decisions 需要数组');
  const ids=new Set<string>();
  for(const item of value){const d=object(item,['id','owner','choice','basis','adjustable']);Object.values(d).forEach(string);if(ids.has(d.id as string))throw Error('制作选择 id 重复');ids.add(d.id as string);}
  return value as Decision[];
}
export interface DesignRead {verdict:'read';summary:string;references:string[];decisions:Decision[]}
export type DesignAction=Design|DesignRead;
export function designAction(value:unknown,allowEmpty=false):DesignAction{
  if(Array.isArray(value)){
    if(!value.length)throw Error('查询批次不能为空');
    const actions=value.map(item=>designAction(item,allowEmpty));
    if(actions.some(a=>!('verdict' in a)))throw Error('设计交付必须单独提交');
    const reads=actions as DesignRead[];
    const choices=reads.flatMap(read=>read.decisions);decisions(choices);
    return {verdict:'read',summary:reads.map(read=>read.summary).join('\n'),references:[...new Set(reads.flatMap(read=>read.references))],decisions:choices};
  }
  if((value as {verdict?:unknown})?.verdict!=='read')return design(value);
  const read=object(value,['verdict','summary','references'],['decisions']);
  string(read.summary);strings(read.references);
  if(!read.references.length&&!allowEmpty)throw Error('设计查询需要专业章节');
  return {verdict:'read',summary:read.summary,references:read.references,decisions:decisions(read.decisions??[])};
}
export function plan(value:unknown):Plan{
  const v=object(value,['reason','models']);string(v.reason);
  if(!Array.isArray(v.models))throw Error('models 必须为数组，无需建模时为 []');
  const ids=new Set<string>();
  for(const item of v.models){
    const m=object(item,['id','prompt','contract']);string(m.id);string(m.prompt);
    if(!/^[a-z][a-zA-Z0-9_]*$/.test(m.id))throw Error(`implementation.models[].id ${JSON.stringify(m.id)} 格式无效：必须以小写英文字母开头，后续仅英文字母、数字或下划线，不允许连字符；同步更新引用该模型的 decisions[].owner。`);
    if(ids.has(m.id)||['constructor','prototype','__proto__'].includes(m.id))throw Error(`implementation.models[].id ${JSON.stringify(m.id)} 重复或使用保留名称；使用唯一且非保留的 id，并同步更新对应 decisions[].owner。`);
    ids.add(m.id);
    const c=object(m.contract,['parts','size','origin']);strings(c.parts);string(c.origin);
    if(!c.parts.length||new Set(c.parts).size!==c.parts.length)throw Error('parts 必须列出唯一部件名');
    if(!Array.isArray(c.size)||c.size.length!==3||!c.size.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0))throw Error('size 为 XYZ 正数尺寸（米）');
  }
  return v as unknown as Plan;
}
// Local checks gate every producer output before any downstream stage or execution.
export function artifact(value:unknown):Artifact{const v=object(value,['source'],['summary']);string(v.source);if(v.summary!==undefined)string(v.summary);checkNodeScope(v.source,'model');return v as unknown as Artifact;}
export function referenceAction(value:unknown,allowEmpty=false):ReferenceAction{
  const v=object(value,['verdict','summary'],['references','packages','source','engineering','engineeringDetails']);
  v.references??=[];v.packages??=[];
  if(v.verdict!=='read')throw Error('读取操作需要 read');string(v.summary);strings(v.references);
  dependencyRequests(v.packages);
  if(v.source!==undefined&&typeof v.source!=='boolean')throw Error('source 需要布尔值');
  if(v.engineering!==undefined)strings(v.engineering);
  if(v.engineeringDetails!==undefined)engineeringDetails(v.engineeringDetails);
  if(!allowEmpty&&!v.references.length&&!(v.packages as unknown[]|undefined)?.length&&!v.source&&!(v.engineering as string[]|undefined)?.length&&!(v.engineeringDetails as unknown[]|undefined)?.length)throw Error('读取接口不能为空');
  return v as unknown as ReferenceAction;
}
/** Native parallel reads are one lookup batch; retain every query and decision. */
function referenceBatch(values:unknown[]):ReferenceAction{
  if(!values.length)throw Error('查询批次不能为空');
  const actions=values.map(value=>referenceAction(value));
  return {verdict:'read',summary:actions.map(a=>a.summary).join('\n'),
    references:[...new Set(actions.flatMap(a=>a.references))],
    packages:[...new Map(actions.flatMap(a=>a.packages).map(q=>[JSON.stringify(q),q])).values()],
    ...(actions.some(a=>a.source)?{source:true}:{}),
    ...(actions.some(a=>a.engineering)?{engineering:[...new Set(actions.flatMap(a=>a.engineering??[]))]}:{}),
    ...(actions.some(a=>a.engineeringDetails)?{engineeringDetails:[...new Map(actions.flatMap(a=>a.engineeringDetails??[]).map(item=>[JSON.stringify(item),item])).values()]}:{})};
}
export function modelAction(value:unknown):Artifact|ReferenceAction{
  const result=Array.isArray(value)?referenceBatch(value):(value as {verdict?:unknown})?.verdict==='read'?referenceAction(value):artifact(value);
  if('verdict' in result&&(result.engineering?.length||result.engineeringDetails?.length))throw Error('独立模型制作不读取完整招式工程实验');
  return result;
}
export function codeArtifact(value:unknown):CodeArtifact{const v=object(value,['source','observation']);string(v.source);if(observation(v.observation).scenario)throw Error('场景操作仅开放给完整招式评审阶段');checkNodeScope(v.source,'code');return v as unknown as CodeArtifact;}
function analysisAction(value:unknown):AnalysisAction{
  const action=object(value,['verdict','summary','analysis']);string(action.summary);
  const request=object(action.analysis,['operation','evidence'],['systems','pointer','pointers','criterion','question']);strings(request.evidence);
  if(!request.evidence.length||!['geometry','motion','interaction','render','values','fields'].includes(String(request.operation)))throw Error('analyze 需要证据 id 和有效 operation');
  if(request.criterion!==undefined||request.question!==undefined){string(request.criterion);string(request.question);}
  if(request.pointer!==undefined&&typeof request.pointer!=='string')throw Error('pointer 需要字符串');
  if(request.pointers!==undefined&&(!Array.isArray(request.pointers)||!request.pointers.length||request.pointers.some(p=>typeof p!=='string')))throw Error('pointers 需要非空字符串数组（根地址可为空字符串）');
  if(request.pointer!==undefined&&request.pointers!==undefined)throw Error('pointer 与 pointers 二选一');
  if(request.operation==='values'&&request.pointer===undefined&&request.pointers===undefined)throw Error('values 需要 pointer 或 pointers；未知字段先用 fields');
  if(request.systems!==undefined&&(!Array.isArray(request.systems)||request.systems.some(n=>!Number.isSafeInteger(n)||n<0)||new Set(request.systems).size!==request.systems.length))throw Error('systems 需要不重复的非负整数');
  if(request.systems!==undefined&&!['geometry','motion','render'].includes(String(request.operation)))throw Error('systems 只适用于 geometry/motion/render；values/fields 使用精确 pointer，interaction 返回完整运行事件');
  if((request.pointer!==undefined||request.pointers!==undefined)&&!['values','fields'].includes(String(request.operation)))throw Error('pointer/pointers 只适用于 values/fields');
  return action as unknown as AnalysisAction;
}
function engineeringAction(value:unknown,source:string,scope:SourceScope):EngineeringAction{
  if((value as {verdict?:unknown;experiment?:{repeat?:unknown}})?.verdict==='experiment'&&(value as {experiment?:{repeat?:unknown}}).experiment?.repeat!==undefined){
    const v=object(value,['verdict','summary','experiment']);string(v.summary);
    const request=object(v.experiment,['repeat']);strings(request.repeat);
    if(!request.repeat.length||new Set(request.repeat).size!==request.repeat.length)throw Error('experiment.repeat 需要不重复的工程结果 id');
    if(!source)throw new ActionError('experiment-draft-mismatch','复测需要当前已保存的源码',['read','draft']);
    try{checkNodeScope(source,scope);}catch(error){if(!(error instanceof SourceCheckError))throw error;throw new ActionError('draft-not-executable',error.message,['revise','read']);}
    return {verdict:'retest',summary:v.summary,baseHash:sourceHash(source),experiments:request.repeat};
  }
  const parse=(input:unknown)=>{
    const request=experimentRequest(input,sourceHash(source));
    if('draftHash' in request.program&&(!source||request.program.draftHash!==sourceHash(source)))throw new ActionError('experiment-draft-mismatch','实验 draftHash 必须引用当前已接受的 code.hash；先保存实质源码，不重传或猜测源码版本',[source?'revise':'draft','read','experiment','skill']);
    if('draftHash' in request.program)try{checkNodeScope(source,scope);}catch(error){
      if(!(error instanceof SourceCheckError))throw error;
      throw new ActionError('draft-not-executable',`当前已保存源码尚未可执行，实验参数和 draftHash 没有问题；先用 revise 修复 code/check 的源码诊断，再运行同一工程问题。${error.message}`,['revise','read']);
    }
    return request;
  };
  if((value as {verdict?:unknown})?.verdict==='experiment'){
    const v=object(value,['verdict','summary','experiment']);string(v.summary);
    return {verdict:'experiment',summary:v.summary,experiment:parse(v.experiment)};
  }
  const v=object(value,['verdict','summary','skill']);string(v.summary);
  return {verdict:'skill',summary:v.summary,skill:skillRequest(v.skill,parse)};
}
/** A sampling plan explicitly submits completed work; static checks still gate assembly. */
export function codeAction(value:unknown,source:string):CodeAction{
  if(Array.isArray(value))return referenceBatch(value);
  const action=(value as {verdict?:unknown}|null)?.verdict;
  if(action==='analyze')return analysisAction(value);
  if(action==='read')return referenceAction(value);
  if(action==='experiment'||action==='skill')return engineeringAction(value,source,'code');
  const fields={draft:['source','pending'],revise:['baseHash','patches','pending'],finish:['baseHash','observation']};
  if(typeof action!=='string'||!Object.hasOwn(fields,action))throw Error('无效代码制作操作');
  const v=object(value,['verdict','summary',...fields[action as keyof typeof fields]],action==='finish'?[]:['observation']);string(v.summary);
  if(action!=='finish'&&v.observation!==undefined){
    if(observation(v.observation).scenario)throw Error('场景操作仅开放给完整招式评审阶段');
    strings(v.pending);if((v.pending as string[]).length)throw Error('交付采样计划时 pending 必须为空；未完成的草稿应省略 observation');
  }
  if(action==='draft'){
    if(source)throw new ActionError('draft-exists','已有草稿，请用 revise 修改当前源码',['revise','read','finish']);
    string(v.source);strings(v.pending);
  }else{
    if(!source)throw new ActionError('draft-missing','请先用 draft 创建草稿',['draft','read']);
    string(v.baseHash);
    if(action==='revise'){
      strings(v.pending);if(!Array.isArray(v.patches)||!v.patches.length)throw Error('revise 需要非空补丁');
      return {...v,patches:resolveTextEdits(source,v.baseHash,v.patches)} as CodeAction;
    }
    // Validate the exact current draft, never a second source submitted with finish.
    resolveTextEdits(source,v.baseHash,[]);
    try{codeArtifact({source,observation:v.observation});}
    catch(error){if(!(error instanceof SourceCheckError))throw error;throw new ActionError('draft-invalid',error.message,['revise','read']);}
  }
  return v as CodeAction;
}
export function camera(value:unknown):Camera{
  const v=object(value,['position','target','relativeTo'],['projection','span']);
  for(const key of ['position','target'])if(!Array.isArray(v[key])||v[key].length!==3||!v[key].every(n=>typeof n==='number'&&Number.isFinite(n)))throw Error('相机坐标需要三个有限数');
  if(!['world','effect','caster','target'].includes(v.relativeTo as string)||JSON.stringify(v.position)===JSON.stringify(v.target))throw Error('无效相机参照或观察方向');
  if(v.projection!==undefined&&(v.projection!=='orthographic'||typeof v.span!=='number'||!Number.isFinite(v.span)||v.span<=0))throw Error('正交相机需要正数 span');
  if(v.span!==undefined&&v.projection!=='orthographic')throw Error('span 仅用于正交相机');
  return v as unknown as Camera;
}
export function diagnostic(value:unknown):Diagnostic{
  const v=object(value,[],['systems','hideObjects']);
  if(!Object.keys(v).length)throw Error('诊断隔离需要 systems 或 hideObjects');
  if(v.systems!==undefined&&(!Array.isArray(v.systems)||!v.systems.every(n=>Number.isSafeInteger(n)&&n>=0)||new Set(v.systems).size!==v.systems.length))throw Error('诊断 systems 需要不重复的非负整数系统索引');
  if(v.hideObjects!==undefined){strings(v.hideObjects);if(new Set(v.hideObjects as string[]).size!==(v.hideObjects as string[]).length)throw Error('诊断 hideObjects 不得重复');}
  return v as Diagnostic;
}
export function observation(value:unknown):Observation{
  const v=object(value,['samples'],['reason','scenario','replay']);if(!Array.isArray(v.samples)||!v.samples.length)throw Error('采样计划不能为空');
  if(v.replay!==undefined&&typeof v.replay!=='boolean')throw Error('replay 需要布尔值');
  if(v.reason!==undefined)string(v.reason);
  for(const item of v.samples){const s=object(item,['time','camera','reason'],['diagnostic']);
    if(typeof s.time!=='number'||!Number.isFinite(s.time)||s.time<0)throw Error('采样时间必须为非负有限秒数');camera(s.camera);string(s.reason);
    if(s.diagnostic!==undefined)diagnostic(s.diagnostic);
  }
  if(v.scenario!==undefined){
    const s=object(v.scenario,['reason'],['placements','moves','cast']);string(s.reason);
    if(s.cast!==undefined)parseCastContext(s.cast);
    for(const key of ['placements','moves'])if(s[key]!==undefined){
      if(!Array.isArray(s[key]))throw Error(`${key} 必须为数组`);
      for(const item of s[key]){
        const p=object(item,key==='moves'?['objectId','position','time']:['objectId','position']);string(p.objectId);
        if(!Array.isArray(p.position)||p.position.length!==3||!p.position.every(n=>typeof n==='number'&&Number.isFinite(n)))throw Error('物体位置需要三个有限数');
        if(key==='moves'&&(typeof p.time!=='number'||!Number.isFinite(p.time)||p.time<0||p.time>Math.max(...(v.samples as Sample[]).map(sample=>sample.time))))throw Error('移动时间必须在采样时间范围内');
      }
    }
  }
  return v as unknown as Observation;
}
function engineeringDetails(value:unknown){
  if(!Array.isArray(value))throw Error('engineeringDetails 需要数组');
  for(const item of value){const detail=object(item,['id','pointer']);string(detail.id);if(typeof detail.pointer!=='string'||detail.pointer!==''&&!detail.pointer.startsWith('/'))throw Error('engineeringDetails.pointer 需要 JSON Pointer');}
}
function readRequest(value:unknown):ReadRequest{
  const v=object(value,[],['references','packages','evidence','images','revisions','engineering','engineeringDetails']);
  if(v.engineeringDetails!==undefined)engineeringDetails(v.engineeringDetails);
  if(v.packages!==undefined)dependencyRequests(v.packages);
  if(v.revisions!==undefined&&(!Array.isArray(v.revisions)||!v.revisions.every(n=>Number.isInteger(n)&&n>0)))throw Error('revisions 需要正整数版本数组');
  for(const key of ['references','images','engineering'])if(v[key]!==undefined)strings(v[key]);
  if(v.evidence!==undefined){
    if(!Array.isArray(v.evidence))throw Error('evidence 必须为数组');
    for(const item of v.evidence){
      const e=object(item,['batch'],['frame','system']);string(e.batch);
      for(const key of ['frame','system'])if(e[key]!==undefined&&(!Number.isInteger(e[key])||(e[key] as number)<0))throw Error('frame/system 必须为从 0 开始的整数');
    }
  }
  if(!Object.values(v).some(items=>Array.isArray(items)&&items.length))throw Error('read 不能为空');
  return v as ReadRequest;
}
export function review(value:unknown,source:string,requiredCriteria:readonly string[],scope:SourceScope='program'):Review{
  const action=(value as {verdict?:string})?.verdict;
  if(action==='analyze')return analysisAction(value);
  if(action==='experiment'||action==='skill'){
    if(scope==='model'){
      if(action!=='experiment')throw Error('独立模型评审只开放相机和采样权限');
      const v=object(value,['verdict','summary','experiment']);string(v.summary);
      if(v.experiment&&typeof v.experiment==='object'&&('program' in v.experiment||'repeat' in v.experiment))throw Error('独立模型评审只开放当前模型的相机和采样权限');
      const request=object(v.experiment,['purpose','observation']);string(request.purpose);
      const sampling=observation(request.observation);
      if(sampling.scenario||sampling.samples.some(sample=>sample.diagnostic))throw Error('独立模型评审只开放相机和采样权限');
      return {verdict:'experiment',summary:v.summary,experiment:{purpose:request.purpose,program:{draftHash:sourceHash(source)},observation:sampling}};
    }
    return engineeringAction(value,source,scope);
  }
  if(action==='insufficient'){
    const v=object(value,['verdict','baseHash','summary']);string(v.baseHash);string(v.summary);
    resolveTextEdits(source,v.baseHash,[]);
    return {verdict:'insufficient',baseHash:v.baseHash,summary:v.summary};
  }
  if(action==='pass'){
    const v=object(value,['verdict','baseHash'],['outcomes','summary']);if(v.summary!==undefined)string(v.summary);string(v.baseHash);
    resolveTextEdits(source,v.baseHash,[]);
    return {verdict:'pass',baseHash:v.baseHash,...(typeof v.summary==='string'?{summary:v.summary}:{}),...(v.outcomes?{outcomes:v.outcomes as RevisionOutcome[]}:{})};
  }
  if(action==='read'){
    const v=object(value,['verdict','summary','read']);string(v.summary);
    const read=readRequest(v.read);
    if(scope==='model'&&(read.engineering?.length||read.engineeringDetails?.length))throw Error('独立模型评审不读取完整招式工程实验');
    return {...v,baseHash:'',patches:[],observation:null} as unknown as Review;
  }
  const v=object(value,['verdict','summary','baseHash','patches','changes'],action==='revise'?['observation','outcomes']:[]);string(v.summary);string(v.baseHash);
  v.observation??=null;
  if(v.verdict!=='revise'||!Array.isArray(v.patches))throw Error('无效评审结构');
  if(v.observation!==null)observation(v.observation);
  if(scope==='model'&&(v.observation as Observation|null)?.samples.some(sample=>sample.diagnostic))throw Error('独立模型评审只开放相机和采样权限');
  if(scope==='model'&&(v.observation as Observation|null)?.scenario)throw Error('独立模型评审只开放相机和采样权限');
  const patches=resolveTextEdits(source,v.baseHash,v.patches),patched=applyEdits(source,v.baseHash,patches);
  if(v.verdict==='revise'&&!v.patches.length)throw Error('修改必须包含行级补丁和失败依据');

  if(v.verdict==='revise'){
    if(!Array.isArray(v.changes)||!v.changes.length)throw Error('修改必须说明对应验收项、原因、预期结果和要保持的性质');
    for(const item of v.changes){const change=object(item,['criterion','cause','expected','preserve']);string(change.criterion);string(change.cause);string(change.expected);strings(change.preserve);if(!requiredCriteria.includes(change.criterion as string))throw Error('修改原因必须关联本次验收项');}
    checkNodeScope(patched,scope);
  }
  return {...v,patches} as unknown as Review;
}
