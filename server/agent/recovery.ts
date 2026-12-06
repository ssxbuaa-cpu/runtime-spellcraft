import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import type {ModelImage,ModelMessage} from '../provider.ts';
import type {ConstructionStart,ReviewStart,ReviewContinuation} from './agent.ts';
import type {AgentSession} from './session.ts';
import {restoreEngineeringRecords} from './engineeringEvidence.ts';
import {restoreRevision,readRevisionEntry,type Revision} from './revisions.ts';
import {restoreDesign} from './design.ts';
import {reviewImages} from './reviewImages.ts';
import {applyEdits,sourceHash} from './patch.ts';
import type {ReviewAction} from './contracts.ts';

const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
/** Resume a failed request at a completed tool boundary. Journal files,
 * accepted source, tool output and pixels remain immutable. Unsupported partial
 * submission repairs fail explicitly instead of fabricating a new history. */
async function restoreBoundary(session:AgentSession,directory:string,requestId:string,stage:'build-code'|'review'){
  directory=resolve(directory);
  if(!new RegExp(`^\\d+-${stage}$`).test(requestId))throw Error('恢复请求 id 与阶段不一致');
  const files=await readdir(directory),read=async(name:string)=>JSON.parse(await readFile(join(directory,name+'.json'),'utf8'));
  if(!files.includes(requestId+'-failure.json')||files.includes(requestId+'-response.json'))throw Error('恢复只接受没有模型响应的失败请求');
  const failed=await read(requestId+'-request');
  if(failed.purpose||failed.input.feedback||failed.input.submissionRepair)throw Error('此边界含未完成提交恢复，不能当作普通工具步骤恢复');
  const accepted=files.filter(file=>new RegExp(`^\\d+-${stage}-validated\\.json$`).test(file)&&Number(file.split('-')[0])<Number(requestId.split('-')[0])).sort((a,b)=>Number(a.split('-')[0])-Number(b.split('-')[0])).at(-1)?.replace('-validated.json','');
  if(!accepted)throw Error('恢复缺少已接受的模型步骤');
  const previous=await read(accepted+'-request'),response=await read(accepted+'-response'),validated=await read(accepted+'-validated');
  if(previous.purpose||!previous.conversation?.messages||previous.input.feedback||previous.input.submissionRepair)throw Error('上一完成步骤不是可原样恢复的普通工具边界');
  const input=failed.input.input;
  if(stage==='review'&&input.reviewPhase?.mode!=='direct')throw Error('评审档案不属于当前直接评审契约；请从原始需求重新运行');
  const revision=await restoreRevision(directory,stage==='build-code'?'code':'product',stage==='build-code'?input.code.version:input.revisions.version);
  if(revision.hash!==input.code.hash||revision.source!==input.code.source)throw Error('恢复请求与已接受源码档案不一致');
  const engineering=await restoreEngineeringRecords(directory,new Set(),true);
  const catalog=(failed.input.input.engineering.catalog as {id:string}[]).map(item=>item.id);
  if(JSON.stringify(catalog)!==JSON.stringify(engineering.map(record=>record.receipt.id)))throw Error('恢复工程档案与原请求不一致');
  const pixels=new Map<string,string>(),scanned=new Set<string>();
  const scan=async(root:string):Promise<void>=>{
    root=resolve(root);if(scanned.has(root))return;scanned.add(root);
    for(const entry of await readdir(root,{withFileTypes:true})){
      const path=join(root,entry.name);
      if(entry.isDirectory())await scan(path);
      else if(entry.name.endsWith('.png')){const bytes=await readFile(path);pixels.set(digest(bytes),'data:image/png;base64,'+bytes.toString('base64'));}
      else if(entry.name==='review-imports.json')for(const origin of JSON.parse(await readFile(path,'utf8')).directories)await scan(origin);
    }
  };
  await scan(directory);for(const record of engineering)if(record.origin)await scan(record.origin);
  const image=(hash:string)=>{const url=pixels.get(hash);if(!url)throw Error(`原始图片缺失：${hash}`);return url;};
  const images=new Map<string,ModelImage>();
  for(const file of files.filter(file=>new RegExp(`^\\d+-${stage}-request\\.json$`).test(file)&&Number(file.split('-')[0])<=Number(accepted.split('-')[0])).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
    const request=await read(file.replace('.json',''));if(request.purpose)continue;
    if(stage==='review'&&request.conversation?.handoff)images.clear();
    for(const item of request.images??[])images.set(item.label+'\0'+item.sha256,{label:item.label,dataUrl:image(item.sha256)});
  }
  const messages=(previous.conversation.messages as ModelMessage[]).map(message=>({...message,content:Array.isArray(message.content)?message.content.map(part=>part.type==='image_url'
    ? {...part,image_url:{...part.image_url,url:part.image_url.url.startsWith('sha256:')?image(part.image_url.url.slice(7)):part.image_url.url}}:part):message.content}));
  session.restoreStage(stage,{input:previous.wireInput??previous.input,messages,images:[...images.values()],rawResponse:response.rawResponse,validated});
  await session.save('recovery',{origin:directory,stage,failedRequest:requestId,acceptedRequest:accepted,
    originalInputHash:digest(JSON.stringify(failed.input)),originalMessagesHash:digest(JSON.stringify(previous.conversation.messages)),
    sourceHash:revision.hash,note:'恢复最后已接受的原始对话、源码、依赖查询和实验原件；下一步骤应用当前 agent 契约。未重写原请求、模型响应或证据，历史用量由原段记账。'});
  return {directory,requestId,input,engineering,revision,files,read};
}

export async function restoreConstruction(session:AgentSession,directory:string,requestId:string):Promise<ConstructionStart>{
  const boundary=await restoreBoundary(session,directory,requestId,'build-code');
  const {input,engineering,files,read}=boundary;directory=boundary.directory;
  const models:ConstructionStart['models']={};
  for(const task of input.design.implementation.models){
    const prefix=`model-${task.id}`,last=files.filter(file=>new RegExp(`^\\d+-review-${prefix}-validated\\.json$`).test(file)).sort((a,b)=>Number(a.split('-')[0])-Number(b.split('-')[0])).at(-1);
    const result=last?await read(last.replace('.json','')):undefined;
    const verdict=Array.isArray(result)?result[0]:result;
    if(verdict?.verdict!=='pass')throw Error(`独立模型 ${task.id} 尚无完整通过记录`);
    const model=await restoreRevision(directory,prefix);if(model.hash!==verdict.baseHash)throw Error(`独立模型 ${task.id} 的通过记录与源码不一致`);
    models[task.id]={source:model.source};
  }
  return {origin:directory,requestId,input,engineering,models};
}

/** Continue the failed review with original captures, lookup receipts and revisions. */
export async function restoreReview(session:AgentSession,directory:string,requestId?:string):Promise<ReviewStart>{
  if(!requestId||/^product-checkpoint-\d+$/.test(requestId))return restoreReviewCheckpoint(session,directory,requestId);
  const boundary=await restoreBoundary(session,directory,requestId,'review');
  const {input,engineering,files,read}=boundary;directory=boundary.directory;
  const base=await restoreRevision(directory,'product',1),records:ReviewContinuation['records']=[],visited=new Set<string>();
  const wanted=new Set(input.images.map((batch:{batch:string})=>batch.batch));
  const collect=async(origin:string):Promise<void>=>{
    origin=resolve(origin);if(visited.has(origin))return;visited.add(origin);
    const entries=await readdir(origin);
    if(entries.includes('review-imports.json'))for(const parent of JSON.parse(await readFile(join(origin,'review-imports.json'),'utf8')).directories)await collect(parent);
    for(const file of entries.filter(file=>/^product-round-\d+-observation-\d+\.json$/.test(file))){
      const id=file.slice(0,-5);if(!wanted.has(id))continue;
      const record=JSON.parse(await readFile(join(origin,file),'utf8'));
      const evidence=record.evidence??JSON.parse(await readFile(join(origin,record.report),'utf8'));
      const images=evidence.images?.length?await reviewImages(join(origin,id),evidence.images,id):[];
      records.push({id,version:record.version,hash:record.hash,baseline:!record.observation.scenario&&record.observation.samples.some((sample:{diagnostic?:unknown})=>!sample.diagnostic),evidence,observation:record.observation,images,origin});
    }
  };
  await collect(directory);records.sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));
  if(records.length!==wanted.size||new Set(records.map(record=>record.id)).size!==wanted.size)throw Error('评审观察档案不完整或有重复身份');
  const changes:Revision[]=[];for(let version=2;version<=input.revisions.version;version++)changes.push(await readRevisionEntry(directory,'product',version) as Revision);
  const allImages=new Map([...records,...engineering].flatMap(record=>record.images.map(image=>[image.label.split(' · ')[0]!,image] as const))),selected=new Map<string,ModelImage>();
  for(const file of files.filter(file=>/^\d+-review-validated\.json$/.test(file)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
    const id=file.replace('-validated.json',''),request=await read(id+'-request');if(request.input.input.code.hash!==input.code.hash)continue;
    const value=await read(id+'-validated'),actions=Array.isArray(value)?value:[value];
    const selections=actions.filter(action=>action.read).map(action=>{
      const requested=action.read;
      const ids=[...requested.images??[],...(requested.evidence??[]).flatMap((item:{batch:string;frame?:number;system?:number})=>item.frame!==undefined?[`${item.batch}/frame-${item.frame+1}.png`]:item.system!==undefined?[item.batch]:[])];
      return {explicit:requested.images!==undefined,images:[...ids.flatMap((id:string)=>allImages.has(id)?[allImages.get(id)!]:records.find(record=>record.id===id)?.images??[]),...(requested.engineering??[]).flatMap((id:string)=>engineering.find(record=>record.receipt.id===id)?.images??[])]};
    });
    if(selections.some(item=>item.explicit))selected.clear();
    for(const item of selections)for(const image of item.images)selected.set(image.label,image);
  }
  const first=records.find(record=>record.version===1&&record.baseline);if(!first)throw Error('评审恢复缺少初始基线采样');
  return {origin:directory,design:await restoreDesign(directory,input.design),source:base.source,observation:first.observation,
    packages:input.dependencies.results.map((result:{request:unknown})=>result.request),references:input.details.references.map((chapter:{id:string})=>chapter.id),engineering,
    continuation:{requestId,input,records,changes,selectedImages:[...selected.values()]}};
}

/** Resume a completed capture or direct-review tool boundary. */
async function restoreReviewCheckpoint(session:AgentSession,directory:string,name?:string):Promise<ReviewStart>{
  directory=resolve(directory);
  const latestBoundary=name===undefined;
  name??=(await readdir(directory)).filter(file=>/^product-checkpoint-\d+\.json$/.test(file)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).at(-1)?.slice(0,-5);
  if(!name)throw Error('没有可恢复的评审阶段 checkpoint');
  const checkpoint=JSON.parse(await readFile(join(directory,name+'.json'),'utf8'));
  if(checkpoint.protocol!=='review-checkpoint-v2')throw Error('未知 checkpoint 格式');
  const {revision,input}=checkpoint;
  const current=await restoreRevision(revision.directory,revision.prefix,revision.version),base=await restoreRevision(revision.directory,revision.prefix,1);
  if(current.hash!==revision.hash||sourceHash(current.source)!==revision.hash)throw Error('checkpoint 源码哈希不一致');
  const records:ReviewContinuation['records']=[];
  for(const reference of checkpoint.records){
    const origin=resolve(reference.origin),id=reference.id;
    if(!/^product-round-\d+-observation-\d+$/.test(id)||records.some(record=>record.id===id))throw Error('checkpoint 观察身份无效或重复');
    const record=JSON.parse(await readFile(join(origin,id+'.json'),'utf8'));
    const evidence=record.evidence??JSON.parse(await readFile(join(origin,record.report),'utf8'));
    if(record.version===revision.version&&record.hash!==revision.hash||evidence.sourceHash&&evidence.sourceHash!==record.hash)throw Error('checkpoint 观察源码身份不一致');
    records.push({id,origin,version:record.version,hash:record.hash,baseline:!record.observation.scenario&&record.observation.samples.some((sample:{diagnostic?:unknown})=>!sample.diagnostic),
      observation:record.observation,evidence,images:evidence.images?.length?await reviewImages(join(origin,id),evidence.images,id):[]});
  }
  if(!records.some(record=>record.version===revision.version)&&!(checkpoint.phase==='capture'&&input.reviewPhase?.needsRun))throw Error('checkpoint 缺少当前实际运行');
  const changes:Revision[]=[];for(let version=2;version<=revision.version;version++)changes.push(await readRevisionEntry(revision.directory,revision.prefix,version) as Revision);
  const engineering=await restoreEngineeringRecords(directory,new Set(),true);
  const images=new Map([...records,...engineering].flatMap(record=>record.images.map(image=>[image.label,image] as const)));
  const selectedImages=(checkpoint.selectedImages as string[]).map(label=>{const image=images.get(label);if(!image)throw Error('checkpoint 选中图片缺失');return image;});
  // A capture checkpoint can be interrupted after a revision is saved; its patch
  // can be newer than that checkpoint when its capture was interrupted. Replay
  // only the exact validated action whose patch matches the saved revision.
  // This performs no model call and never reconstructs a creative decision.
  let acceptedReview:ReviewAction|undefined,acceptedFile:string|undefined;
  if(latestBoundary){
    const latest=await restoreRevision(directory,'product');
    if(latest.version>current.version){
      if(latest.version!==current.version+1)throw Error('检查点与已接受修订之间缺少业务边界');
      const files=(await readdir(directory)).filter(file=>/^\d+-review-validated\.json$/.test(file)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      for(const file of files.reverse()){
        const value=JSON.parse(await readFile(join(directory,file),'utf8'));
        for(const action of Array.isArray(value)?value:[value])if(action.verdict==='revise'&&action.baseHash===current.hash&&sourceHash(applyEdits(current.source,action.baseHash,action.patches))===latest.hash){acceptedReview=action;acceptedFile=file;break;}
        if(acceptedReview)break;
      }
      if(!acceptedReview)throw Error('已保存的新修订缺少匹配的已接受模型提交');
    }
  }
  await session.save('recovery',{origin:directory,checkpoint:name,phase:checkpoint.phase,sourceHash:current.hash,...(acceptedFile?{acceptedReview:acceptedFile}:{}),
    note:'引用原始源码、运行报告与 PNG；已完成的采样和工具结果直接继续，不重跑已有证据。当前业务状态开启合法新对话，原段用量单独保留。'});
  return {origin:directory,design:checkpoint.design,source:base.source,observation:checkpoint.baselineObservation,
    packages:[],references:input.details.references.map((chapter:{id:string})=>chapter.id),engineering,
    continuation:{requestId:name,input:{...input,code:{source:current.source,hash:current.hash}},records,changes,selectedImages,observation:checkpoint.observation,acceptedReview}};
}
