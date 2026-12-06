import {readFile,readdir} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import type {ModelImage} from '../provider.ts';
import type {Evidence} from './verify.ts';
import {reviewImages} from './reviewImages.ts';
import type {Observation,EngineeringAction} from './contracts.ts';
import {sourceHash} from './patch.ts';
import type {ExperimentContext} from './experiments.ts';
import {evidenceCard,evidenceView,evidenceAccess} from './evidence.ts';
import {selectEvidence} from './evidenceQuery.ts';

type Conditions=Pick<ExperimentContext,'cast'|'layout'|'playerView'>;
export interface EngineeringRecipe {purpose:string;observation:Observation;context:Conditions;skill?:'color-separation';systems?:number[]}
export interface EngineeringReceipt {id:string;draftHash:string;result:Evidence;recipe?:EngineeringRecipe;repeatedFrom?:string;routing?:{kind?:string;[key:string]:unknown}}
export interface EngineeringRecord {receipt:EngineeringReceipt;images:ModelImage[];origin?:string}
export interface EngineeringDetail {id:string;pointer:string}
/** JSON object order is not an experimental condition. Preserve ordered
 * timelines/layouts, and canonicalize only selectors whose contract is a set. */
function stableCondition<T>(value:T):T{
  if(Array.isArray(value))return value.map(item=>stableCondition(item)) as T;
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stableCondition(item)])) as T;
  return value;
}
/** Descriptions explain a test but do not change its execution conditions. */
export function recipeConditions(recipe:EngineeringRecipe){
  const {samples,scenario}=recipe.observation;
  return stableCondition({skill:recipe.skill,systems:recipe.systems?[...recipe.systems].sort((a,b)=>a-b):undefined,context:recipe.context,
    samples:samples.map(({reason:_,...sample})=>({...sample,...(sample.diagnostic?{diagnostic:{...sample.diagnostic,
      ...(sample.diagnostic.systems?{systems:[...sample.diagnostic.systems].sort((a,b)=>a-b)}:{}),
      ...(sample.diagnostic.hideObjects?{hideObjects:[...sample.diagnostic.hideObjects].sort()}:{}),
    }}:{})})),scenario:scenario?Object.fromEntries(Object.entries(scenario).filter(([key])=>key!=='reason')):undefined});
}

/** Only tests of the accepted implementation can be repeated on a new version.
 * An isolated substitute never silently becomes a production regression test. */
export function engineeringRecipe(action:EngineeringAction,context:Conditions={}):EngineeringRecipe|undefined{
  const experiment=action.verdict==='experiment'?action.experiment:action.verdict==='skill'&&action.skill.operation==='diagnose'?action.skill:undefined;
  if(!experiment||!('draftHash' in experiment.program))return;
  return {purpose:experiment.purpose,observation:structuredClone(experiment.observation),context:structuredClone({cast:context.cast,layout:context.layout,playerView:context.playerView}),
    ...(action.verdict==='skill'&&action.skill.operation==='diagnose'?{skill:action.skill.id,systems:[...action.skill.systems]}:{})};
}

/** Version-scoped working evidence, with an exact, readable historical archive.
 * No size/count threshold drops observations; source changes define the scope. */
export class EngineeringArchive {
  readonly records:EngineeringRecord[]=[];
  private selected=new Set<string>();
  private details=new Map<string,{id:string;pointer:string;value:unknown}>();
  private working=new Map<string,Evidence>();
  private automaticImages=new Set<string>();
  private hash?:string;
  constructor(records:readonly EngineeringRecord[]=[]){for(const record of records)this.add(record);}
  add(record:EngineeringRecord,options:{automatic?:boolean}={}){
    if(this.records.some(item=>item.receipt.id===record.receipt.id))throw Error(`重复工程结果 id：${record.receipt.id}`);
    this.records.push(record);
    if(options.automatic||record.receipt.routing?.kind==='automatic-regression')this.automaticImages.add(record.receipt.id);
    this.working.set(record.receipt.id,evidenceCard(record.receipt.result,true));
  }
  select(id:string){
    if(!this.records.some(item=>item.receipt.id===id))throw Error(`工程结果不存在：${id}；使用 engineering.catalog 中的 id`);
    this.selected.add(id);
  }
  inspect(request:EngineeringDetail){
    const record=this.records.find(item=>item.receipt.id===request.id);
    if(!record)throw Error(`工程结果不存在：${request.id}`);
    const matches=selectEvidence(evidenceView(record.receipt.result),request.pointer);
    const value=matches.length===1?matches[0]!.value:matches;
    this.details.set(JSON.stringify(request),{...request,value});
  }
  repeat(id:string,hash:string):Exclude<EngineeringAction,{verdict:'retest'}>{
    const recipe=this.records.find(record=>record.receipt.id===id)?.receipt.recipe;
    if(!recipe)throw Error(`工程结果 ${id} 没有当前源码复测条件；只可复测 catalog 中 repeatable=true 的正式源码实验，不把独立探针转换成正式证明。`);
    const experiment={purpose:recipe.purpose,program:{draftHash:hash},observation:structuredClone(recipe.observation)};
    return recipe.skill?{verdict:'skill',summary:`沿用 ${id} 的原条件复测当前源码`,skill:{id:recipe.skill,operation:'diagnose',...experiment,systems:[...recipe.systems??[]]}}
      :{verdict:'experiment',summary:`沿用 ${id} 的原条件复测当前源码`,experiment};
  }
  conditions(id:string){return structuredClone(this.records.find(record=>record.receipt.id===id)!.receipt.recipe!.context);}
  current(recipe:EngineeringRecipe,hash:string){
    const key=JSON.stringify(recipeConditions(recipe));
    for(let i=this.records.length-1;i>=0;i--){const {receipt}=this.records[i]!;
      if((receipt.draftHash===hash||(receipt.result.experiment as {sourceHash?:string}|undefined)?.sourceHash===hash)&&receipt.recipe&&JSON.stringify(recipeConditions(receipt.recipe))===key)return receipt.id;
    }
  }
  private active(hash:string){
    if(this.hash!==hash){this.selected.clear();this.details.clear();this.hash=hash;}
    const current=(receipt:EngineeringReceipt)=>receipt.draftHash===hash||(receipt.result.experiment as {sourceHash?:string}|undefined)?.sourceHash===hash;
    const reference=(receipt:EngineeringReceipt)=>receipt.result.kind==='skill-reference';
    return this.records.map(record=>({...record,current:current(record.receipt),reference:reference(record.receipt),
      attached:current(record.receipt)||reference(record.receipt)||this.selected.has(record.receipt.id)||[...this.details.values()].some(detail=>detail.id===record.receipt.id)}));
  }
  snapshot(hash:string){
    const records=this.active(hash);
    return {
      selected:[...this.selected],
      catalog:records.map(({receipt,images,origin,current,reference,attached})=>{
        const experiment=receipt.result.experiment as {sourceHash?:string;purpose?:string}|undefined;
        return {id:receipt.id,draftHash:receipt.draftHash,sourceHash:experiment?.sourceHash,purpose:experiment?.purpose,
          kind:receipt.result.kind,status:receipt.result.status,passed:receipt.result.passed,error:receipt.result.error,
          skill:(receipt.result.diagnosis as {skill?:string}|undefined)?.skill,
          relation:reference?'reference':current?'current-draft':'historical',content:attached?'attached':'read-on-demand',repeatable:!!receipt.recipe,
          ...(origin?{origin:basename(origin)}:{}),imageCount:images.length,evidenceUse:'diagnostic-only'};
      }),
      // One latest result per exact test condition. Reading history does not
      // clear stale tests; only executing those conditions on this hash does.
      regression:[...new Map(records.filter(record=>record.receipt.recipe).map(record=>[sourceHash(JSON.stringify(recipeConditions(record.receipt.recipe!))),record])).values()]
        .map(({receipt,current})=>({id:receipt.id,purpose:receipt.recipe!.purpose,status:current?'current-source':'source-changed',passed:receipt.result.passed,error:receipt.result.error,
          ...(receipt.recipe!.skill?{skill:receipt.recipe!.skill,systems:receipt.recipe!.systems}:{}),
          next:current?'复用实际结果；passed 只代表运行，仍按用户要求检查实际触发与后果。无随机性问题不重复运行。':receipt.recipe!.skill?'系统身份须据新版核对；由评审按实际图片选择适用诊断，或核对后 experiment.repeat。旧结果和 read 不证明新版通过。':'制作期可随时 experiment.repeat；进入完整评审后，新版基线可运行即沿原条件自动复测。历史 purpose 的设计预期不是新增用户要求。'})),
      results:records.filter(record=>record.attached).map(record=>{
        const access=evidenceAccess(record.receipt.result);
        if(this.selected.has(record.receipt.id))return {...record.receipt,result:evidenceView(record.receipt.result),access};
        const {recipe,...receipt}=record.receipt;
        return {...receipt,...(recipe?{recipe:{purpose:recipe.purpose,conditions:'archived; experiment.repeat preserves exact conditions'}}:{}),result:this.working.get(receipt.id)!,access};
      }),
      details:[...this.details.values()],
      detailAccess:'results 是全部时刻的测量卡；相机/逐粒子/材质等原件按需读。analyze 计算几何、运动、事件和任意 JSON Pointer 统计；read.engineeringDetails 精确取值，read.engineering 读取整份原件及图片。自动回归图片在档案中，不默认回灌。',
    };
  }
  images(hash:string){return this.active(hash).filter(record=>record.attached&&(!this.automaticImages.has(record.receipt.id)||this.selected.has(record.receipt.id))).flatMap(record=>record.images);}
}

/** Resume exact archived diagnostics and pixels, never inferred conclusions.
 * Imported runs are references to their original journals, not copied results. */
export async function restoreEngineeringRecords(directory:string,visited=new Set<string>(),continuation=false):Promise<EngineeringRecord[]>{
  directory=resolve(directory);if(visited.has(directory))return [];visited.add(directory);
  const files=await readdir(directory),records:EngineeringRecord[]=[];
  if(files.includes('engineering-imports.json')){
    const imports=JSON.parse(await readFile(join(directory,'engineering-imports.json'),'utf8')) as {directories:string[];continuation?:boolean};
    for(const origin of imports.directories)records.push(...await restoreEngineeringRecords(origin,visited,continuation&&!!imports.continuation));
  }
  for(const file of files.filter(file=>/^(construction-\d+|product-engineering-\d+)-receipt\.json$/.test(file)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
    const receipt=JSON.parse(await readFile(join(directory,file),'utf8')) as EngineeringReceipt;
    if(receipt.id!==file.slice(0,-'-receipt.json'.length)||typeof receipt.draftHash!=='string'||!receipt.result)throw Error(`工程档案格式无效：${file}`);
    const id=continuation?receipt.id:`history/${basename(directory)}/${receipt.id}`;
    const images=Array.isArray(receipt.result.images)&&receipt.result.images.length
      ?await reviewImages(join(directory,receipt.id),receipt.result.images,'construction-experiment'):[];
    records.push({receipt:{...receipt,id},images:images.map(image=>({...image,label:`${id} / ${image.label}`})),origin:directory});
  }
  return records;
}
