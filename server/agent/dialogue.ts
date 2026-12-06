import {createHash} from 'node:crypto';
import {modelContent,reportedUsage,type ModelImage,type ModelMessage,type ContextCapacity} from '../provider.ts';
import {sourceHash,resolveTextEdits,applyEdits} from './patch.ts';

type Update={op:'add'|'replace'|'remove';path:string;value?:unknown};
export interface SourceChange {path:string;baseHash:string;hash:string;lineChanges:Update[]}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const pointer=(key:string)=>key.replaceAll('~','~0').replaceAll('/','~1');
/** Stable environment facts precede per-step work so a fresh source-version
 * dialogue can reuse the provider's prefix cache without inheriting old reasoning.
 * Only field order changes: paths, values, evidence and image identities stay intact. */
export function promptState(value:unknown):unknown{
  const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
  if(!record(value)||!record(value.input))return value;
  const ordered=(object:Record<string,unknown>,keys:readonly string[])=>Object.fromEntries([
    ...keys.filter(key=>Object.hasOwn(object,key)).map(key=>[key,object[key]]),
    ...Object.entries(object).filter(([key])=>!keys.includes(key)),
  ]);
  const input={...value.input};
  if(record(input.dependencies))input.dependencies=ordered(input.dependencies,['foundation','foundationCatalog','packages','results','lastRead']);
  return {input:ordered(input,['runtime','capabilities','toolIndex','diagnosticTools','dependencies','details','references','models','task','program','prompt','design','repair']),
    ...Object.fromEntries(Object.entries(value).filter(([key])=>key!=='input'))};
}
function occurrences(values:unknown[]){
  const keys=values.map(value=>JSON.stringify(value)),indices=new Map<string|undefined,number[]>();
  keys.forEach((key,index)=>{const list=indices.get(key)??[];list.push(index);indices.set(key,list);});
  return {keys,next(key:string|undefined,start:number){
    const list=indices.get(key)??[];let low=0,high=list.length;
    while(low<high){const middle=(low+high)>>>1;if(list[middle]!<start)low=middle+1;else high=middle;}
    return list[low];
  }};
}
/** JSON Patch preserves the exact state; unchanged source and evidence are not re-emitted. */
export function stateChanges(before:unknown,after:unknown,path='',sourceChanges?:SourceChange[]):Update[]{
  if(same(before,after))return [];
  if(sourceChanges&&path==='/input/code/source'&&typeof before==='string'&&typeof after==='string'&&before){
    sourceChanges.push({path,baseHash:sourceHash(before),hash:sourceHash(after),lineChanges:stateChanges(before.split('\n'),after.split('\n'))});return [];
  }
  if(Array.isArray(before)&&Array.isArray(after)){
    if(after.length>=before.length&&before.every((v,i)=>same(v,after[i])))return after.slice(before.length).map(value=>({op:'add',path:path+'/-',value}));
    // Match retained values before replacing them. Inserting a sorted lookup
    // result must not append every previously read source body to the dialogue.
    const a=occurrences(before),b=occurrences(after),updates:Update[]=[];
    let i=0,j=0;
    while(j<after.length){
      if(i<before.length&&a.keys[i]===b.keys[j]){i++;j++;continue;}
      const match=a.next(b.keys[j],i);
      if(match!==undefined){
        while(i<match){updates.push({op:'remove',path:path+'/'+j});i++;}
        i++;j++;
      }else if(i<before.length&&b.next(a.keys[i],j)===undefined){
        updates.push(...stateChanges(before[i],after[j],path+'/'+j,sourceChanges));i++;j++;
      }else{updates.push({op:'add',path:path+'/'+j,value:after[j]});j++;}
    }
    while(i<before.length){updates.push({op:'remove',path:path+'/'+j});i++;}
    return updates;
  }else if(before&&after&&typeof before==='object'&&typeof after==='object'&&!Array.isArray(before)&&!Array.isArray(after)){
    const a=before as Record<string,unknown>,b=after as Record<string,unknown>;
    return [...Object.keys(a).filter(k=>!Object.hasOwn(b,k)).map(k=>({op:'remove' as const,path:path+'/'+pointer(k)})),
      ...Object.entries(b).flatMap(([key,value])=>Object.hasOwn(a,key)?stateChanges(a[key],value,path+'/'+pointer(key),sourceChanges):[{op:'add' as const,path:path+'/'+pointer(key),value}])];
  }
  return [{op:'replace',path,value:after}];
}
const imageHash=(image:ModelImage)=>createHash('sha256').update(image.dataUrl).digest('hex');
interface ImageLedger {labels:Set<string>;pixels:Map<string,string>}
/** Identical pixels need one attachment, but every observation retains its own
 * complete label. Pixel equality never transfers the first image's provenance. */
function imageUpdates(images:readonly ModelImage[],previous?:ImageLedger){
  const ledger:ImageLedger={labels:new Set(previous?.labels),pixels:new Map(previous?.pixels)};
  const attached:ModelImage[]=[],aliases:{label:string;samePixelsAs:string}[]=[];
  for(const image of images){
    const hash=imageHash(image),key=image.label+'\0'+hash;
    if(ledger.labels.has(key))continue;
    ledger.labels.add(key);
    const existing=ledger.pixels.get(hash);
    if(existing!==undefined)aliases.push({label:image.label,samePixelsAs:existing});
    else{ledger.pixels.set(hash,image.label);attached.push(image);}
  }
  return {ledger,attached,...(aliases.length?{imageAliases:{
    note:'这些观察的 PNG 字节与 samePixelsAs 对应附件完全相同，复用其像素；label 保留各自版本、场景、角色和时间。像素相同不表示来源相同，不能用旧版/诊断图身份代替当前玩家图。',items:aliases}}:{})};
}
interface SourceReceipt {path:string;operation:'draft'|'revise';baseHash:string;hash:string;from:{toolCallId:string}|{submissionId:string}}
interface Confirmation {source:string;receipt:SourceReceipt}
export type CheckpointReason='context-capacity'|'submission-repaired';
interface ReviewHandoff {reason:'source-version-changed'|CheckpointReason;baseHash:string;hash:string;note:string}
interface Request {messages:ModelMessage[];state:unknown;images:ImageLedger;confirmation?:Confirmation;handoff?:ReviewHandoff}
const codeSource=(state:unknown)=>(state as {input?:{code?:{source?:string}}}|undefined)?.input?.code?.source;
/** Makers keep one dialogue. Review lookups continue within a source version;
 * a changed source starts from the caller's authoritative review state. */
export class ToolDialogue {
  private messages:ModelMessage[]=[];
  private state:unknown;
  private images:ImageLedger={labels:new Set(),pixels:new Map()};
  private confirmation?:Confirmation;
  private usage?:{promptTokens:number;completionTokens:number};
  constructor(private readonly reviewVersions=false){}
  /** Restore a completed, validated turn verbatim. The next prepare computes
   * current agent presentation from its state; no failed response is invented. */
  restore(input:unknown,messages:readonly ModelMessage[],images:readonly ModelImage[],raw:unknown,validated:unknown){
    if(this.ready)throw Error('不能覆盖已开始的对话');
    const request:Request={messages:structuredClone([...messages]),state:structuredClone(promptState(input)),images:imageUpdates(images).ledger};
    if(!this.accept(request,raw))throw Error('不能恢复无效的原始模型消息');
    this.acknowledge(validated);
  }
  get ready(){return this.messages.length>0;}
  /** Only called after schema and business validation. A receipt refers to exact
   * text already available in an assistant call or a validated repair receipt. */
  acknowledge(value:unknown,from?:SourceReceipt['from']){
    const action=(Array.isArray(value)&&value.length===1?value[0]:value) as {verdict?:string;source?:string;baseHash?:string;patches?:unknown[]}|null;
    const before=(this.state as {input?:{code?:{source?:string}}}|undefined)?.input?.code?.source;
    const calls=this.messages.at(-1)?.tool_calls;
    from??=calls?.length===1?{toolCallId:calls[0]!.id}:undefined;
    if(!from||typeof before!=='string'||!action)return;
    let source:string;
    if(action.verdict==='draft'&&typeof action.source==='string')source=action.source;
    else if(action.verdict==='revise'&&action.baseHash===sourceHash(before)&&Array.isArray(action.patches)){
      try{source=applyEdits(before,action.baseHash,resolveTextEdits(before,action.baseHash,action.patches));}catch{return;}
    }else return;
    this.confirmation={source,receipt:{path:'/input/code/source',operation:action.verdict,baseHash:sourceHash(before),hash:sourceHash(source),from}};
  }
  prepare(system:string,input:unknown,images:readonly ModelImage[],checkpoint?:CheckpointReason):Request{
    const state=JSON.parse(JSON.stringify(promptState(input)));
    const before=codeSource(this.state),after=codeSource(state);
    if(this.ready&&(checkpoint||this.reviewVersions&&typeof before==='string'&&typeof after==='string'&&before!==after)){
      // Repair receipts refer to calls in the completed conversation. The full
      // accepted source supersedes reconstruction instructions in this task.
      delete state.submissionRepair;
      const handoff:ReviewHandoff={reason:checkpoint??'source-version-changed',baseHash:sourceHash(before??''),hash:sourceHash(after??''),
        note:'这是源码改变后的新版本评审，不是新需求。input 是完整当前状态，code.source 是权威全文；不必从旧补丁或提交回执重建。先用 revisionChanges 与 comparison 核对本次修改的实际效果；仍有缺陷时继续定位并提交因果修复，准备 pass 时再完整核验原始需求与保护项。原始目标和已核实接口继续有效；历史证据可按索引 read，旧版通过不证明新版通过。'};
      if(checkpoint==='context-capacity')handoff.note='接近服务端物理上下文容量，已在工具完成边界建立新对话。input 是完整权威业务状态：需求、源码、pending、已读接口、证据索引、修订结论继续有效，原始消息完整归档。继续当前任务，不重建设计或重跑已有结果；未附原件按索引读取。不是客户端 token/时间/修复次数预算。';
      if(checkpoint==='submission-repaired')handoff.note='查询参数已由局部纠错完成并执行。新对话以 input 为完整权威状态，保留已读结果和当前问题；原始错误调用与修正完整归档，不继续模仿错误参数结构。下一次严格按当前原生工具 schema 直接填写参数。源码与证据未重新制作。';
      // Begin a new protocol-valid task instead of trimming assistant reasoning
      // or orphaning tool results inside a thinking/tool conversation. No limit
      // triggers this handoff, and prepare remains repeatable until accept.
      const pixels=imageUpdates(images);
      return {messages:[{role:'system',content:system},{role:'user',content:modelContent({...state,reviewHandoff:handoff,...(pixels.imageAliases?{imageAliases:pixels.imageAliases}:{})},pixels.attached)}],
        state,images:pixels.ledger,confirmation:this.confirmation,handoff};
    }
    const pixels=imageUpdates(images,this.images),unseen=pixels.attached,known=pixels.ledger;
    if(!this.ready)return {messages:[{role:'system',content:system},{role:'user',content:modelContent({...state,...(pixels.imageAliases?{imageAliases:pixels.imageAliases}:{})},unseen)}],state,images:known};
    const calls=this.messages.at(-1)?.tool_calls??[];
    const sourceChanges:SourceChange[]=[];
    let updates=stateChanges(this.state,state,'',sourceChanges);
    const confirmation=this.confirmation&&state?.input?.code?.source===this.confirmation.source&&typeof before==='string'&&sourceHash(before)===this.confirmation.receipt.baseHash?this.confirmation:undefined;
    if(confirmation){updates=updates.filter(u=>u.path!==confirmation.receipt.path);sourceChanges.splice(0,sourceChanges.length,...sourceChanges.filter(c=>c.path!==confirmation.receipt.path));}
    const update={stateChanges:updates,...(confirmation?{sourceReceipt:confirmation.receipt}:{}),...(sourceChanges.length?{sourceChanges}:{}),
      note:'本批工具执行结果。stateChanges 是 JSON Patch；sourceReceipt 确认已接受的 draft.source 或 revise.patches，按 from 引用原调用（或 submissionRepair 修正后的提交）重建源码，不重复发送正文。无回执时 sourceChanges 按换行数组应用 lineChanges。baseHash/hash 标明版本；未变事实继续有效，旧图仍属原版本。',newImages:unseen.map(i=>i.label),...(pixels.imageAliases?{imageAliases:pixels.imageAliases}:{})};
    // Every real tool call receives a response. The first contains the shared
    // batch state; others point to that same result instead of duplicating it.
    const results:ModelMessage[]=calls.length?calls.map((call,index)=>({role:'tool',tool_call_id:call.id,content:JSON.stringify(index===0?{...update,batchToolCalls:calls.map(c=>c.id)}:{batchResultsInToolCall:calls[0]!.id})}))
      :[{role:'user',content:JSON.stringify(update)}];
    if(unseen.length)results.push({role:'user',content:modelContent({note:'上述工具结果对应的新图片；此前图片仍在对话中，按批次所属版本使用。'},unseen)});
    return {messages:[...this.messages.map(message=>message.role==='system'?{...message,content:system}:message),...results],state,images:known,confirmation};
  }
  accept(request:Request,raw:unknown){
    const message=(raw as {choices?:{message?:Partial<ModelMessage>}[]}|undefined)?.choices?.[0]?.message;
    // A malformed assistant envelope cannot be continued as a valid tool turn.
    if(!message||message.tool_calls?.some(c=>!c.id||c.type!=='function'))return false;
    const assistant:ModelMessage={role:'assistant',content:message.content??null,
      ...(message.reasoning_content!==undefined?{reasoning_content:message.reasoning_content}:{}),
      ...(message.tool_calls?{tool_calls:message.tool_calls}:{})};
    this.messages=[...request.messages,assistant];this.state=request.state;this.images=request.images;
    this.usage=reportedUsage(raw);
    if(request.confirmation===this.confirmation)this.confirmation=undefined;
    return true;
  }
  /** Calibrate the retained prefix with actual usage. New UTF-8 bytes are a
   * conservative token estimate; it triggers a checkpoint, never a task cutoff. */
  capacityEstimate(request:Request,tools:unknown,capacity:ContextCapacity){
    const estimate=(messages:readonly ModelMessage[])=>messages.reduce((total,message)=>total+64+Buffer.byteLength(JSON.stringify({...message,content:Array.isArray(message.content)?message.content.filter(part=>part.type!=='image_url'):message.content}),'utf8')+
      (Array.isArray(message.content)?message.content.filter(part=>part.type==='image_url').length*capacity.imageTokens:0),0);
    const continued=!request.handoff&&this.ready;
    const promptTokens=continued&&this.usage?this.usage.promptTokens+this.usage.completionTokens+estimate(request.messages.slice(this.messages.length))+Buffer.byteLength(JSON.stringify(tools??[]),'utf8')
      :estimate(request.messages)+Buffer.byteLength(JSON.stringify(tools??[]),'utf8');
    return {promptTokens,outputTokens:capacity.outputTokens,contextTokens:capacity.contextTokens,estimated:true,checkpoint:continued&&promptTokens+capacity.outputTokens>capacity.contextTokens};
  }
}
/** Journal exact message text and image fingerprints without copying PNG bytes into JSON. */
export function dialogueJournal(messages:readonly ModelMessage[]){
  return messages.map(message=>({...message,content:Array.isArray(message.content)?message.content.map(part=>part.type==='image_url'
    ? {...part,image_url:{...part.image_url,url:'sha256:'+createHash('sha256').update(Buffer.from(part.image_url.url.split(',')[1]!,'base64')).digest('hex')}}:part):message.content}));
}
