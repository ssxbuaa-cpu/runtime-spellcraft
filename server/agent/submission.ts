import {sourceHash} from './patch.ts';
import {isDeepStrictEqual} from 'node:util';
import {array,choice,objectSchema,schemaDiagnostics,type Schema,type SchemaDiagnostic} from './schema.ts';
import {outputTools,parseResponse,toolParameters,type CandidateRepresentation,type StructuredOutput} from '../provider.ts';

type SubmissionRepresentation=Omit<CandidateRepresentation,'format'>&{format:'candidate'|'tool-arguments'};
type FieldRelocation={from:string;path:string};
type SchemaRepairHint={path:string;instruction:string;edit?:{op:'move'|'remove';from?:string;path:string};preservePaths?:string[]};

export const REPAIR_PROMPT='你只负责修正一份尚未被接受的提交。原任务用于解释语义，不重新设计、评审画面或生成完整作品。依据 correction.document（已解析 JSON）或 correction.original（不可解析文本）、diagnostics、contract 和必要的当前状态，仅调用 repair_submission 并填写 edits；目标提交与版本由宿主绑定，不填写 submissionId/baseHash。error/diagnostics 始终描述待修业务根错误，lastRepairError 只说明上一次纠错操作为何被拒，不能取代根错误或扩大范围。优先核对 repairHints；其中 edit 是契约已确定的局部操作，宿主不会自动执行。保留无关内容。correction.allowedPaths 存在时，只可修改所列出错字段或其内部；仅缺 summary 就只补 summary，不能改正确的 patches/source。correction.relocations 列出 schema 已证实唯一合法目标的错层字段，必须使用 {op:"move",from,path} 原样复制其中一对路径，由宿主搬运原值；不能删除该字段、复制并改值、覆盖目标或猜其他路径。没有 relocations 时不提供 move。JSON 尚不可解析时优先用 oldText/newText 精确替换唯一原文，不推算字符位置；确需定位重复文本或在末尾插入时才用 UTF-16 坐标。补丁诊断的 candidates 仅为当前源码定位证据，须核对，不能当作已匹配或已接受的修改；oldText 可选择唯一精确表达式，不必复写整行注释。JSON 解析错误可能只定位到首个问题；同份原文中清楚可见的同类独立格式错误应在同次 edits 一并修正，不能改写无关正文。JSON Pointer 从 correction.document 根开始，核对父对象存在；不能省略中间层级。diagnostics.code=required 表示字段缺失，必须 op:add；unexpected 表示该路径未定义，修改其值不能使路径合法；其他已有字段才用 replace/remove；relocations 所列字段仅用 move。JSON 字段（尤其 patches 的 oldText/newText）直接 op:replace + value 替换，不能再匹配外层序列化文本；仅 source 字段可用 op:text 局部修改。列出的补丁错误一次全部修正。不重复说明或输出完整源码。修正后宿主重新执行原工具全部校验。';

/** A rejected submission is a draft, never accepted source or an executable action. */
export class Submission {
  readonly id:string;
  text:string;
  representation:SubmissionRepresentation;
  error='';
  errorTarget:'submission'|'repair'='submission';
  diagnostics?:unknown;
  lastRepairError?:{error:string;diagnostics?:unknown};
  /** Schema diagnostics bind field repair; a repair-tool error cannot widen it. */
  allowedPaths?:string[];
  /** Only unique schema-proven destinations may receive an unchanged misplaced value. */
  relocations:FieldRelocation[]=[];
  private repairHints:SchemaRepairHint[]=[];
  needsText=false;
  needsSource=false;
  checkedSource?:string;
  private readonly original:string;
  private changes:{baseHash:string;hash:string;edits:unknown[]}[]=[];
  constructor(id:string,text:string,representation:SubmissionRepresentation={format:'candidate'}){
    this.id=id;this.text=text;this.original=text;this.representation={...representation};
  }
  get hash(){return sourceHash(this.text);}
  get format():'json'|'text'{
    try{const value=JSON.parse(this.text);return value!==null&&typeof value==='object'&&(!Array.isArray(value)||this.representation.format==='candidate')?'json':'text';}
    catch{return 'text';}
  }
  private contract(output:StructuredOutput):Schema{return this.representation.format==='tool-arguments'
    ?toolParameters(outputTools(output).find(t=>t.name===this.representation.toolName)!.schema)
    :this.format==='json'&&Array.isArray(JSON.parse(this.text))?{type:'array',minItems:1,items:output.schema}:output.schema;}
  setSchemaScope(diagnostics:SchemaDiagnostic[]|undefined,output:StructuredOutput){
    this.allowedPaths=diagnostics?[...new Set(diagnostics.map(item=>item.pointer))]:undefined;
    const document=diagnostics&&this.format==='json'?JSON.parse(this.text):undefined;
    this.relocations=document?schemaRelocations(document,this.contract(output),diagnostics!):[];
    this.repairHints=document?schemaRepairHints(document,diagnostics!,this.relocations):[];
  }
  context(output:StructuredOutput,includeOriginal=false){return {submissionId:this.id,format:this.format,representation:this.representation,
    allowedTools:['repair_submission'],
    ...(this.allowedPaths?{allowedPaths:this.allowedPaths}:{}),
    ...(this.relocations.length?{relocations:this.relocations}:{}),
    ...(this.repairHints.length?{repairHints:this.repairHints}:{}),
    error:this.error,errorTarget:this.errorTarget,...(this.diagnostics?{diagnostics:this.diagnostics}:{}),
    ...(this.lastRepairError?{lastRepairError:this.lastRepairError}:{}),
    ...(this.format==='text'?{syntax:syntaxLocation(this.text)}:{}),
    contract:this.contract(output),
    ...(includeOriginal||this.needsText?this.format==='json'?{document:JSON.parse(this.text)}:{original:this.text}:{}),
    instruction:'原提交未执行。repair_submission 仅填写 edits，宿主已绑定当前提交与版本；不添加 submissionId/baseHash 或 arguments 包装。error/diagnostics 始终保留待修业务根错误与路径。errorTarget=repair 表示上次纠错操作被拒，待修业务草稿未变；lastRepairError 描述该纠错错误，不是新的业务修改路径。allowedPaths 始终约束当前业务草稿，不能因纠错失败扩大修改范围。repairHints 提供契约事实与可确定的局部 edit，不由宿主自动执行；保留提示中的 preservePaths。relocations 是 schema 已证明的唯一原值迁移，只能提交 {op:"move",from,path} 中列出的一对路径，不能删除或改写该错层字段；无 relocations 时不提供 move。contract 是原提交重验规则，其中工具在纠错阶段不开放。业务参数的 baseHash 仍使用 input.code.hash，不猜造哈希。JSON 路径 edits 按顺序应用，不能替换整个根对象，也不能删空调用批次。candidate 是含 verdict 的业务对象，多工具时为数组；tool-arguments 只含原工具参数；diagnostics.pointer 始终是可修正的业务路径。JSON 模式用 op:replace + path + value 直接改字段；patches 内 oldText/newText 同样是普通字段，不匹配外层 JSON。仅 source 字段可用 op:text 修改内部唯一片段。text 模式优先 oldText/newText 匹配 correction.original 的唯一精确片段；必要时用 start/deleteCount/text。两种文本形式都先对同一份原文定位再原子应用，范围不能重叠；坐标为本次原文从 0 开始的 UTF-16 单元，不是 UTF-8 字节或外层转义文本。syntax.offset 是解析器报错位置，不一定是致错字符；EOF 为 length。只修出错字段并保留无关正文，修正后重新完整校验。'};}
  output():StructuredOutput {
    // JSON values can be any JSON type; the local patch applicator validates them.
    const path:Schema={type:'string',pattern:'^/',description:'非根 JSON Pointer，从已解码 correction.document 根开始；例如 /patches/0/oldText。若 correction.allowedPaths 存在，只修改所列字段或其内部；不能改无关字段。'};
    const edit:Schema=this.format==='json'?{type:'object',anyOf:[
      objectSchema({op:choice('add','replace'),path,value:{description:'实际 JSON 值；不把对象或数组写成字符串。'}}),
      objectSchema({op:choice('remove'),path}),
      ...(this.relocations.length?[objectSchema({op:choice('move'),from:{...path,description:'只能原样使用 correction.relocations[].from；宿主读取该字段原值，不填写 value。'},path:{...path,description:'只能使用同一 correction.relocations 项的 path；这是 schema 已证明的唯一合法空目标，不能猜测、覆盖或改变原值。'}})]:[]),
      objectSchema({op:choice('text'),path:{...path,pattern:'^/(?:.*/)?source$',description:'仅对 source 源码字段做局部字符替换；其他字段（含 patches 的 oldText/newText）用 replace。'},oldText:{type:'string',description:'source 字段中的唯一精确原文。'},newText:{type:'string',description:'替换片段，可为空字符串。'}}),
    ]}
      :{type:'object',anyOf:[
        objectSchema({oldText:{type:'string',description:'优先使用：correction.original 中唯一精确匹配的原文片段，无需数位置。'},newText:{type:'string',description:'替换后的片段；保留无关原文。全部 edits 匹配同一份原文后原子应用。'}}),
        objectSchema({start:{type:'integer',minimum:0,description:'重复片段或 EOF 插入时使用：correction.original 中从 0 开始的 UTF-16 位置；全部 edits 共用原文坐标。'},deleteCount:{type:'integer',minimum:0,description:'从 start 删除的 UTF-16 单元数；插入用 0。'},text:{type:'string',description:'在 start 插入的原文；删除用空字符串，无需复制旧文本。'}}),
      ]};
    return {name:'repair_submission',schema:{...objectSchema({edits:{...array(edit),minItems:1}}),description:'局部修正宿主已绑定的待提交内容，只填写 edits；不传提交身份或哈希。JSON 按 op 选择字段，文本模式选择精确替换或坐标编辑。返回带身份和版本的修正回执，重新执行原工具全部校验；不直接改变已接受源码。'}};
  }
  patch(value:unknown){
    const v=value as {submissionId:string;baseHash:string;edits:unknown[]};
    if(v.submissionId!==this.id||v.baseHash!==this.hash)throw Error('宿主绑定的纠错提交版本不符；未应用迟到或过期的修复');
    if(!Array.isArray(v.edits)||!v.edits.length)throw Error('edits 必须包含实际修改');
    let next:string;
    if(this.format==='json'){
      const original=JSON.parse(this.text);
      for(const edit of v.edits){
        const e=edit as {op?:unknown;from?:unknown;path?:unknown},path=e?.path;
        if(e?.op==='move'){
          if(!this.relocations.some(move=>move.from===e.from&&move.path===path))throw Error('op:move 只接受 correction.relocations 中同一项的 from/path；不能猜测迁移或修改原值');
          continue;
        }
        if(typeof path==='string'&&this.relocations.some(move=>overlaps(path,move.from)||overlaps(path,move.path)))
          throw Error('错层字段必须按 correction.relocations 使用 op:move 原值迁移；不得删除、改写或覆盖其目标');
        if(this.allowedPaths&&(typeof path!=='string'||!this.allowedPaths.some(allowed=>allowed===''||path===allowed||path.startsWith(allowed+'/'))))
          throw Error(`纠错超出出错字段：${String(path)}；仅允许 correction.allowedPaths：${this.allowedPaths.join(', ')}。保留无关源码与补丁。`);
      }
      const value=applyJsonEdits(original,v.edits);
      if(Array.isArray(value)&&!value.length)throw Error('纠错不能删除全部工具调用；查询批次至少保留一项');
      if(isDeepStrictEqual(value,original))throw Error('纠错未改变提交的 JSON 值；空白或对象字段顺序变化不算修复');
      next=JSON.stringify(value);
    }
    else{
      next=spliceText(this.text,v.edits);
    }
    if(next===this.text)throw Error('纠错未改变提交');
    const baseHash=this.hash;this.text=next;
    this.changes.push({baseHash,hash:this.hash,edits:structuredClone(v.edits)});
  }
  receipt(){return {submissionId:this.id,representation:this.representation,originalHash:sourceHash(this.original),hash:this.hash,changes:this.changes,
    ...(this.needsText?{original:this.original}:{}),note:'原提交经过以下局部修改后通过原工具全部校验。修改按顺序应用到原提交，不是对当前源码再次执行这些修改。'};}
  decode(output:StructuredOutput):unknown {
    if(this.representation.format==='candidate')return JSON.parse(this.text);
    const message={
      content:null,tool_calls:[{id:'reconstructed-submission',type:'function',function:{name:this.representation.toolName,arguments:this.text}}],
    };
    // Decode the reconstructed draft through the same validator; never rewrite a raw response journal.
    return JSON.parse(parseResponse({choices:[{finish_reason:'tool_calls',message}]},'reconstructed-submission',output).candidate);
  }
}

function syntaxLocation(text:string){
  try{JSON.parse(text);return {length:text.length,unit:'UTF-16',error:'JSON 根值不符合提交格式，请局部修正为契约要求的对象。'};}
  catch(error){
    const message=String(error),match=message.match(/position (\d+)/);
    const offset=match?Number(match[1]):/end of JSON/i.test(message)?text.length:undefined;
    const start=offset===undefined?0:Math.max(0,offset-80);
    return {length:text.length,unit:'UTF-16',error:message,...(offset===undefined?{}:{offset}),near:{start,text:text.slice(start,offset===undefined?80:offset+80)}};
  }
}

/** All spans refer to one hash-guarded immutable draft, including repeated text. */
function spliceText(original:string,values:unknown[]){
  const edits=values.map(value=>{
    if(value&&typeof value==='object'&&Object.keys(value).sort().join(',')==='newText,oldText'){
      const e=value as {oldText:string;newText:string};
      const start=uniqueTextIndex(original,e);
      if(e.oldText===e.newText)throw Error('文本纠错片段未改变');
      return {start,deleteCount:e.oldText.length,text:e.newText};
    }
    const e=value as {start:number;deleteCount:number;text:string};
    if(!e||Object.keys(e).sort().join(',')!=='deleteCount,start,text'||!Number.isSafeInteger(e.start)||!Number.isSafeInteger(e.deleteCount)||e.start<0||e.deleteCount<0||e.start>original.length||e.deleteCount>original.length-e.start||typeof e.text!=='string')
      throw Error('文本纠错需要唯一精确 oldText/newText，或原文范围内的 start/deleteCount/text；坐标为 correction.original 的 UTF-16 位置，不混用两种字段');
    return e;
  }).sort((a,b)=>a.start-b.start);
  for(let i=1;i<edits.length;i++){
    const previous=edits[i-1]!,current=edits[i]!;
    if(current.start===previous.start||current.start<previous.start+previous.deleteCount)throw Error('文本纠错范围重叠或同位置插入有歧义，请合并');
  }
  let next=original;
  for(const e of edits.reverse())next=next.slice(0,e.start)+e.text+next.slice(e.start+e.deleteCount);
  return next;
}

function uniqueTextIndex(text:unknown,e:{oldText:string;newText:string}){
  if(typeof text!=='string'||typeof e.oldText!=='string'||typeof e.newText!=='string'||!e.oldText&&text!=='')throw Error('文本纠错需要字符串目标和 oldText/newText；仅空目标允许空 oldText');
  if(text==='')return 0;
  const at=text.indexOf(e.oldText);
  if(at<0||text.indexOf(e.oldText,at+1)>=0)throw Error('文本纠错 oldText 必须唯一精确匹配当前待提交原文');
  return at;
}
function replaceText(text:unknown,e:{oldText:string;newText:string}){
  const at=uniqueTextIndex(text,e);
  return (text as string).slice(0,at)+e.newText+(text as string).slice(at+e.oldText.length);
}

const overlaps=(a:string,b:string)=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/');
const own=(obj:any,key:string)=>obj!==null&&typeof obj==='object'&&Object.hasOwn(obj,key);
const pointerPart=(key:string)=>key.replaceAll('~','~0').replaceAll('/','~1');
function pointerKeys(path:string){
  if(typeof path!=='string'||!path.startsWith('/'))throw Error('需要非根 JSON Pointer path');
  if(/~(?![01])/.test(path))throw Error('JSON Pointer 转义无效');
  const keys=path.slice(1).split('/').map(k=>k.replaceAll('~1','/').replaceAll('~0','~'));
  if(keys.some(k=>['__proto__','prototype','constructor'].includes(k)))throw Error('不允许该纠错路径');
  return keys;
}
function jsonLocation(value:unknown,path:string){
  const keys=pointerKeys(path);let parent:any=value;
  for(const key of keys.slice(0,-1)){if(!own(parent,key))throw Error(`纠错路径不存在：${path}`);parent=parent[key];}
  if(parent===null||typeof parent!=='object')throw Error(`纠错路径父项不是对象：${path}`);
  return {parent,key:keys.at(-1)!};
}

/** Hints describe contract facts; they never apply edits or invent field values. */
function schemaRepairHints(document:unknown,diagnostics:SchemaDiagnostic[],relocations:FieldRelocation[]):SchemaRepairHint[]{
  return diagnostics.flatMap<SchemaRepairHint>(diagnostic=>{
    const path=diagnostic.pointer,move=relocations.find(item=>item.from===path);
    if(move)return [{path,edit:{op:'move' as const,...move},instruction:'该字段的唯一合法目标已由 schema 证明；按这对路径迁移原值，不能删除条件或改值。'}];
    if(diagnostic.code==='required')return relocations.some(item=>item.path===path)?[]:[{path,instruction:'缺少该字段；使用 op:add 填写符合 contract 的值，不修改已有正确字段。'}];
    if(diagnostic.code!=='unexpected')return [];
    const keys=pointerKeys(path),root=Array.isArray(document)?document[Number(keys[0])]:document;
    const summaryPath=Array.isArray(document)?'/'+keys[0]+'/summary':'/summary';
    // summary is non-executable tool metadata. A misplaced extra summary can
    // be removed when the canonical summary is already valid. Other unknown
    // data may carry essential conditions, so never prescribe blind deletion.
    if(keys.at(-1)==='summary'&&path!==summaryPath&&own(root,'summary')&&typeof root.summary==='string'&&root.summary.trim()
      &&!diagnostics.some(item=>overlaps(item.pointer,summaryPath)))return [{path,edit:{op:'remove' as const,path},preservePaths:[summaryPath],
        instruction:`仅删除这个未定义的额外 summary；合法 ${summaryPath} 已存在，保留其原值及全部实验/场景条件。add/replace 非法字段不能使它合法。`}];
    return [{path,instruction:'该路径不在当前契约中；add/replace 它的值不能使它合法。核对 contract 与原意；只使用已列出的 relocation，不猜迁移，也不能为通过结构校验丢弃必要条件。'}];
  });
}

/** Discover destinations from the actual schema, never from names or prose.
 * Each candidate keeps the exact value and must remove its diagnostic without
 * adding another. Batch items remain independent tool submissions. */
function schemaRelocations(document:unknown,contract:Schema,diagnostics:SchemaDiagnostic[]):FieldRelocation[]{
  const signature=(item:SchemaDiagnostic)=>JSON.stringify([item.pointer,item.code,item.expected]);
  const baseline=new Set(schemaDiagnostics(document,contract).map(signature));
  const moves:FieldRelocation[]=[];
  for(const diagnostic of diagnostics){
    if(diagnostic.code!=='unexpected')continue;
    const from=diagnostic.pointer,{parent,key}=jsonLocation(document,from),value=parent[key],candidates=new Set<string>();
    const visit=(data:unknown,schema:Schema,pointer:string)=>{
      if(schema.anyOf){for(const variant of schema.anyOf)visit(data,variant,pointer);return;}
      if(schema.type==='array'&&Array.isArray(data)&&schema.items){data.forEach((item,index)=>visit(item,schema.items!,pointer+'/'+index));return;}
      if(schema.type!=='object'||!data||typeof data!=='object'||Array.isArray(data))return;
      for(const [field,definition] of Object.entries(schema.properties??{})){
        const path=pointer+'/'+pointerPart(field);
        if(field===key&&!own(data,field)&&!overlaps(from,path)&&!schemaDiagnostics(value,definition).length)candidates.add(path);
        if(own(data,field))visit((data as Record<string,unknown>)[field],definition,path);
      }
    };
    if(Array.isArray(document)&&contract.type==='array'&&contract.items){
      const index=Number(pointerKeys(from)[0]);
      if(Number.isSafeInteger(index)&&index>=0&&index<document.length)visit(document[index],contract.items,'/'+index);
    }else visit(document,contract,'');
    const valid=[...candidates].filter(path=>{
      const relocated=applyJsonEdits(document,[{op:'move',from,path}]);
      const after=schemaDiagnostics(relocated,contract);
      return !after.some(item=>item.pointer===from&&item.code==='unexpected')&&after.every(item=>baseline.has(signature(item)));
    });
    if(valid.length===1)moves.push({from,path:valid[0]!});
  }
  // Two misplaced fields cannot both claim one destination.
  return moves.filter(move=>moves.filter(other=>other.path===move.path).length===1);
}

export function applyJsonEdits(value:unknown,edits:unknown[]):unknown {
  const result=structuredClone(value);
  for(const item of edits){
    const e=item as {op:string;path:string;from:string;value?:unknown;oldText:string;newText:string};
    if(!e||!['add','replace','remove','text','move'].includes(e.op)||typeof e.path!=='string'||!e.path.startsWith('/')||Object.keys(e).some(k=>!(e.op==='move'?['op','from','path']:e.op==='text'?['op','path','oldText','newText']:['op','path','value']).includes(k)))throw Error('需要合法纠错操作与非根 JSON Pointer path');
    if(e.op==='move'){
      const source=jsonLocation(result,e.from),destination=jsonLocation(result,e.path);
      if(Array.isArray(source.parent)||Array.isArray(destination.parent)||!own(source.parent,source.key)||own(destination.parent,destination.key)||overlaps(e.from,e.path))throw Error('字段迁移需要已有对象字段与不同的空目标，不能覆盖或嵌套迁移');
      destination.parent[destination.key]=source.parent[source.key];delete source.parent[source.key];continue;
    }
    if(e.op!=='text'&&(e.op==='remove'?'value' in e:!('value' in e)))throw Error('add/replace 需要 value；remove 不含 value');
    const {parent,key}=jsonLocation(result,e.path);
    if(e.op==='text'){
      if(!e.path.endsWith('/source'))throw Error(`纠错 ${e.path} 应用 op:replace 和 value 直接替换字段；op:text 仅用于 source 源码字段，不匹配外层 JSON。`);
      if(!own(parent,key))throw Error(`纠错路径不存在：${e.path}`);
      parent[key]=replaceText(parent[key],e);continue;
    }
    if(Array.isArray(parent)){
      const at=key==='-'&&e.op==='add'?parent.length:/^(0|[1-9]\d*)$/.test(key)?Number(key):NaN;
      if(!Number.isSafeInteger(at)||at<0||at>parent.length||(e.op!=='add'&&at===parent.length))throw Error(`纠错数组索引无效：${e.path}`);
      if(e.op==='add')parent.splice(at,0,structuredClone(e.value));else if(e.op==='remove')parent.splice(at,1);else parent[at]=structuredClone(e.value);
    }else{
      if(e.op!=='add'&&!own(parent,key))throw Error(`纠错路径不存在：${e.path}`);
      if(e.op==='remove')delete parent[key];else parent[key]=structuredClone(e.value);
    }
  }
  return result;
}
