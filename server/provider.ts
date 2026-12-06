import { SYSTEM_PROMPT } from './prompt.ts';
import {responseLocale,outputLanguageInstruction} from '../src/i18n/language.ts';
import {Agent as HttpAgent,fetch as httpFetch,FormData,type Response as HttpResponse} from 'undici';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import type {TokenUsage} from '../src/experimentStats.ts';
import {parseCastContext,parseSceneLayout,type CastContext,type SceneLayout} from '../src/world/scene.ts';
import {parseSpellRepairRequest,type SpellRepairRequest} from '../src/runtime/spellRequest.ts';
import {playerView,type PlayerViewSelection} from '../src/rendering/playerView.ts';
import {toolSchema,validateSchema,SchemaError,type Schema,type SchemaDiagnostic} from './agent/schema.ts';
import {randomUUID,createHash} from 'node:crypto';
import {DEEPSEEK_OUTPUT_ALLOWANCE} from './config.ts';
// Disable active-request deadlines as well as application-level budgets.
// Idle connection recycling does not interrupt a model call.
const transport=new HttpAgent({connectTimeout:0,headersTimeout:0,bodyTimeout:0});
type ModelFetch=(url:string,options:{dispatcher:HttpAgent;method:string;signal:AbortSignal;redirect:'error';headers:Record<string,string>;body?:string|FormData})=>Promise<Response|HttpResponse>;
export interface GenerateRequest { prompt: string;cast?:CastContext;layout?:SceneLayout;playerView?:PlayerViewSelection;repair?:SpellRepairRequest }
/** Only the user's ability description is creative input. Layout/cast are
 * isolated verification inputs; game objectives are not part of this API. */
export function parseGenerateRequest(value:unknown):GenerateRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('无效生成请求');
  const input=value as Record<string,unknown>;
  if(Object.keys(input).some(key=>!['prompt','requestId','cast','layout','playerView','repair'].includes(key)))throw Error('生成仅接受招式描述、施法输入、验证布局/视角和明确修改意见；不接受关卡目标');
  if(typeof input.prompt!=='string'||!input.prompt.trim())throw Error('无效生成请求');
  if(input.requestId!==undefined&&(typeof input.requestId!=='string'||!/^[a-zA-Z0-9-]+$/.test(input.requestId)))throw Error('无效请求标识');
  if(input.playerView!==undefined)playerView(input.playerView as PlayerViewSelection);
  const request={prompt:input.prompt,...(input.cast!==undefined?{cast:parseCastContext(input.cast)}:{}),
    ...(input.playerView!==undefined?{playerView:structuredClone(input.playerView) as PlayerViewSelection}:{}),
    ...(input.layout!==undefined?{layout:parseSceneLayout(input.layout)}:{}),...(input.repair!==undefined?{repair:parseSpellRepairRequest(input.repair)}:{})};
  if(request.repair&&request.repair.originalPrompt!==request.prompt)throw Error('定向修复须保留原始招式需求');
  return request;
}
export class GenerationError extends Error {
  constructor(message: string, public readonly rawResponse: unknown, readonly retryable=false, readonly retryAfterMs?:number) { super(message); }
}
/** An explicit upstream length finish is a stage interruption, not a valid
 * candidate or a transport retry. The agent can continue from accepted state. */
export class UpstreamTruncationError extends GenerationError {
  constructor(rawResponse:unknown){super('模型服务以 finish_reason=length 结束响应（服务端单次输出额度或上下文限制），响应不完整；未执行候选或部分工具参数',rawResponse);}
}
export class ContextCapacityError extends GenerationError {}
export interface ContextCapacity {contextTokens:number;outputTokens:number;imageTokens:number}
export interface Generation { rawResponse?: unknown; rawContent: string; candidate: string; thinking: string; model: string; usage?: TokenUsage;transport?:{inlineBytes:number;wireBytes:number;images:{sha256:string;fileId:string;uploaded:boolean}[]} }
export interface CandidateRepresentation {format:'candidate'|'tool-arguments'|'assistant-message';toolName?:string}
/** Completed model output that failed local validation; never a partial stream. */
export class CandidateFormatError extends GenerationError {
  constructor(readonly generation:Generation,message='最终回答不是单个有效 JSON 程序',readonly representation:CandidateRepresentation={format:'candidate'},readonly diagnostics?:SchemaDiagnostic[]){super(message,generation.rawResponse);}
}
export interface ModelProvider { generate(request: GenerateRequest, signal: AbortSignal): Promise<Generation>; status(signal: AbortSignal): Promise<string> }
export interface ModelImage {label:string;dataUrl:string}
export type ModelContent=string|null|({type:'text';text:string}|{type:'image_url';image_url:{url:string;detail:'high'}}|{type:'file';file_id:string})[];
export interface ModelMessage {role:'system'|'user'|'assistant'|'tool';content:ModelContent;reasoning_content?:string;tool_calls?:{id:string;type:string;function:{name:string;arguments:string}}[];tool_call_id?:string}
export function modelContent(input:unknown,images:readonly ModelImage[]=[]):ModelContent{
  return images.length?[{type:'text',text:JSON.stringify(input)},...images.flatMap(image=>[
    {type:'text' as const,text:image.label},{type:'image_url' as const,image_url:{url:image.dataUrl,detail:'high' as const}},
  ])]:JSON.stringify(input);
}
export interface StructuredOutput {name:string;schema:Schema;thinking?:'disabled';reasoningEffort?:import('./config.ts').ThinkingEffort;stage?:string}
export function outputTools(output:StructuredOutput):StructuredOutput[]{
  const flatten=(schema:Schema):Schema[]=>schema.anyOf?schema.anyOf.flatMap(flatten):[schema];
  const variants=flatten(output.schema);
  const actionsOnly=variants.filter(v=>v.properties?.verdict?.enum?.length===1);
  // A model maker can submit its source or inspect dependencies. Separate tools
  // keep required read arguments ordinary fields instead of optional envelopes.
  const artifacts=variants.filter(v=>!actionsOnly.includes(v));
  if(artifacts.length&&(artifacts.length!==1||!actionsOnly.length))return [output];
  const actions=[...new Set(actionsOnly.map(v=>String(v.properties!.verdict!.enum![0])))];
  const tools=[...artifacts.map(schema=>({name:output.name,schema})),...actions.map((action):StructuredOutput=>{
    const selected=actionsOnly.filter(v=>v.properties!.verdict!.enum![0]===action);
    return {name:`${output.name}_${action}`,schema:selected.length===1?selected[0]!:{type:'object',anyOf:selected}};
  })];
  // Each mode is an ordinary native tool with its own contract. In particular,
  // a render query must not advertise the geometry selector or values pointers
  // as if every operation accepted interchangeable parameters.
  return tools.flatMap(tool=>{
    const field=['analysis','skill'].find(key=>tool.schema.properties?.[key]?.anyOf);
    if(!field)return [tool];
    const nested=tool.schema.properties![field]!,variants=nested.anyOf!;
    const modes=[...new Set(variants.flatMap(v=>v.properties?.operation?.enum??[]))];
    return modes.map(mode=>{
      const selected=variants.filter(v=>v.properties?.operation?.enum?.includes(mode)).map(v=>({...v,properties:{...v.properties,operation:{...v.properties!.operation,enum:[mode]}}}));
      return {name:`${tool.name}_${mode}`,schema:{...tool.schema,description:[selected[0]?.description,tool.schema.description].filter(Boolean).join('\n'),properties:{...tool.schema.properties,[field]:selected.length===1?selected[0]!:{...nested,anyOf:selected}}}};
    });
  });
}
export function toolParameters(schema:Schema):Schema{
  // The operation description belongs to the function, not a duplicate copy
  // inside its argument object. Property-level guidance stays in the schema.
  const {description:_,...parameters}=toolSchema(schema);
  // The selected tool already identifies the action. Do not ask the model to repeat it.
  if(flatRead(schema)){
    const {verdict:_,read,...properties}=parameters.properties!;
    return {...parameters,properties:{...properties,...read!.properties},required:[...(parameters.required??[]).filter(key=>key!=='verdict'&&key!=='read'),...(read!.required??[])]};
  }
  if(parameters.properties?.verdict){const {verdict:_,...properties}=parameters.properties;return {...parameters,properties,required:parameters.required?.filter(key=>key!=='verdict')};}
  return parameters;
}
/** Every native read has the same top-level arguments. The review archive keeps
 * its established nested business record; only the transport converts it. */
function flatRead(schema:Schema){return schema.properties?.verdict?.enum?.[0]==='read'&&schema.properties?.read?.type==='object';}
function readOuterField(schema:Schema,key:string){return key!=='verdict'&&key!=='read'&&Object.hasOwn(schema.properties??{},key);}
function toolValue(schema:Schema,args:unknown):unknown{
  const action=schema.properties?.verdict?.enum?.[0];
  if(action===undefined||!args||typeof args!=='object'||Array.isArray(args))return args;
  if(flatRead(schema)){
    const entries=Object.entries(args);
    return {verdict:action,...Object.fromEntries(entries.filter(([key])=>readOuterField(schema,key))),read:Object.fromEntries(entries.filter(([key])=>!readOuterField(schema,key)))};
  }
  return {verdict:action,...args};
}
function businessPointer(schema:Schema,pointer:string){
  if(!flatRead(schema)||!pointer)return pointer;
  const key=pointer.slice(1).split('/')[0]!.replaceAll('~1','/').replaceAll('~0','~');
  return readOuterField(schema,key)?pointer:'/read'+pointer;
}
export function toolDefinitions(output:StructuredOutput){
  return outputTools(output).map(tool=>({type:'function',function:{name:tool.name,description:[tool.schema.description,'工具名决定操作，参数不含 verdict 或 result；可选字段不用时省略，数组仅表示列表。'].filter(Boolean).join('\n'),parameters:toolParameters(tool.schema)}}));
}
export interface JsonModel {readonly contextCapacity?:ContextCapacity; complete(system: string, input: unknown, signal: AbortSignal, images?:readonly ModelImage[],output?:StructuredOutput,messages?:readonly ModelMessage[]): Promise<Generation> }
export interface ProviderConfig { service?: 'local' | 'deepseek-cloud'; baseUrl: string; model: string; apiKey?: string;reasoningEffort?:import('./config.ts').ThinkingEffort;imageTransport?:'file'|'inline' }
/** A stream's usage is cumulative; take the last report, never sum repeated chunks. */
export function reportedUsage(raw:unknown):TokenUsage|undefined{
  if(!raw||typeof raw!=='object')return;
  const r=raw as {usage?:unknown;chunks?:unknown[]};
  const usage=r.usage as {prompt_tokens?:number;completion_tokens?:number;total_tokens?:number;
    prompt_cache_hit_tokens?:number;prompt_cache_miss_tokens?:number;prompt_tokens_details?:{cached_tokens?:number};completion_tokens_details?:{reasoning_tokens?:number}}|undefined;
  const valid=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
  if(usage&&[usage.prompt_tokens,usage.completion_tokens,usage.total_tokens].every(valid)){
    const result:TokenUsage={promptTokens:usage.prompt_tokens!,completionTokens:usage.completion_tokens!,totalTokens:usage.total_tokens!};
    const cached=usage.prompt_cache_hit_tokens??usage.prompt_tokens_details?.cached_tokens;
    // A reported cache subset permits exact subtraction. If the provider also
    // reports misses, require the split to reconcile rather than hiding bad data.
    const uncached=usage.prompt_cache_miss_tokens??(valid(cached)?result.promptTokens-cached:undefined);
    if(valid(cached)&&valid(uncached)&&cached+uncached===result.promptTokens){result.cachedPromptTokens=cached;result.uncachedPromptTokens=uncached;}
    const reasoning=usage.completion_tokens_details?.reasoning_tokens;
    if(valid(reasoning)&&reasoning<=result.completionTokens)result.reasoningCompletionTokens=reasoning;
    return result;
  }
  if(Array.isArray(r.chunks))for(let index=r.chunks.length-1;index>=0;index--){const found=reportedUsage(r.chunks[index]);if(found)return found;}
}
export function validateConfig(config: ProviderConfig) {
  if (!config.baseUrl.trim()) throw new Error('尚未配置本机模型地址，请填写 .env.local 的 LOCAL_MODEL_BASE_URL');
  const url = new URL(config.baseUrl);
  if (config.service === 'deepseek-cloud') {
    if (config.baseUrl !== 'https://api.deepseek.com') throw new Error('官方云模式只允许固定的 https://api.deepseek.com 地址');
    if (!config.apiKey?.trim()) throw new Error('请提交 DeepSeek 官方 API Key');
  } else if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error('本机模式只允许回环 HTTP 地址；使用官方 Key 请将服务端 MODEL_PROVIDER 设为 deepseek-cloud');
  if (!config.model.trim()) throw new Error('请在 .env.local 设置 LOCAL_MODEL_NAME');
  return config;
}
export function parseResponse(raw: unknown, model: string,output?:StructuredOutput): Generation {
  const r = raw as { choices?: { message?: { content?: unknown; reasoning_content?: unknown;tool_calls?:{id:string;type:string;function:{name:string;arguments:string}}[] }; finish_reason?: string }[] };
  const choice = r?.choices?.[0]; const message = choice?.message;
  const fail = (message: string): never => { throw new GenerationError(message, raw); };
  if (choice?.finish_reason === 'length') throw new UpstreamTruncationError(raw);
  if(output){
    if(!['tool_calls','stop'].includes(choice?.finish_reason??''))return fail(`工具输出需要完整工具调用，收到 ${choice?.finish_reason??'未知结束状态'}；未降级为普通 JSON`);
    const usage=reportedUsage(raw),thinking=typeof message?.reasoning_content==='string'?message.reasoning_content:'';
    const generation=(rawContent:string,candidate=rawContent):Generation=>({rawResponse:raw,rawContent,candidate,thinking,model,...(usage?{usage}:{})});
    // A completed but malformed result is corrected by the same agent stage.
    // Preserve wire text exactly, and never pass reasoning back as a candidate.
    const invalidMessage=(error:string,diagnostics?:SchemaDiagnostic[]):never=>{throw new CandidateFormatError(generation(JSON.stringify({content:message?.content??null,tool_calls:message?.tool_calls??[]})),error,{format:'assistant-message'},diagnostics);};
    const available=outputTools(output);
    const allowed=`当前允许工具：${available.map(t=>t.name).join(', ')}；本次提交未执行`;
    if(choice?.finish_reason!=='tool_calls')return invalidMessage(`工具输出需要完整工具调用，收到 stop；${allowed}，未降级为普通 JSON`);
    const calls=message?.tool_calls;
    if(!Array.isArray(calls)||!calls.length)return invalidMessage(`$.tool_calls: 需要非空工具调用数组；${allowed}`);
    const selected=calls.map(call=>available.find(t=>t.name===call?.function?.name));
    const callIds=new Set<string>();
    for(const [i,call] of calls.entries()){
      const path=`$.tool_calls[${i}]`;
      if(typeof call?.id!=='string'||!call.id.trim()||callIds.has(call.id))return invalidMessage(`${path}.id: 需要非空且本批唯一的工具调用 id；${allowed}`);
      callIds.add(call.id);
      if(call?.type!=='function')return invalidMessage(`${path}.type: 需要 function；${allowed}`);
      if(!selected[i])return invalidMessage(`${path}.function.name: 未声明的工具 ${JSON.stringify(call.function?.name??null)}；${allowed}`);
      if(typeof call.function.arguments!=='string')return invalidMessage(`${path}.function.arguments: 需要 JSON 字符串；${allowed}`);
    }
    const parallel=calls.length>1;
    if(parallel&&selected.some(tool=>{
      const action=toolSchema(tool!.schema).properties?.verdict?.enum?.[0];
      return action!=='read'&&!(['experiment','skill','analyze'].includes(String(action))&&/review|build_code/.test(output.name));
    }))return invalidMessage('只有本阶段声明的独立查询（read/analyze/experiment/skill）可以同次提交；源码修改或最终通过需单独提交');
    const parameterErrors:string[]=[],parameterDiagnostics:SchemaDiagnostic[]=[];
    let parseableBatch=true;
    const values=calls.map((call,i)=>{
      const tool=selected[i]!,rawContent=call.function.arguments;
      let value:unknown,parameterValidation=true;
      try{const parameters=toolParameters(tool.schema),args=JSON.parse(rawContent);
        value=toolValue(tool.schema,args);
        validateSchema(args,parameters);parameterValidation=false;validateSchema(value,tool.schema);return value;}
      catch(error){
        const message=(error as Error).message,position=message.match(/position (\d+)/)?.[1];
        const excerpt=position===undefined?'':`；错误附近原文：${JSON.stringify(rawContent.slice(Math.max(0,Number(position)-80),Number(position)+80))}`;
        const diagnostics=error instanceof SchemaError?error.diagnostics:undefined;
        if(parallel){
          if(error instanceof SyntaxError)parseableBatch=false;
          parameterErrors.push(`工具 ${tool.name} 参数无效（/tool_calls/${i}/function/arguments 内）：${message}${excerpt}`);
          parameterDiagnostics.push(...(diagnostics??[]).map(d=>({...d,pointer:`/${i}${parameterValidation?businessPointer(tool.schema,d.pointer):d.pointer}`})));
          return value;
        }
        throw new CandidateFormatError(generation(rawContent),`工具参数无效：${message}${excerpt}`,{format:'tool-arguments',toolName:tool.name},diagnostics);
      }
    });
    if(parameterErrors.length){
      // These are real native calls with complete JSON arguments. Repair the
      // business array atomically instead of asking the model to edit the wire
      // envelope or regenerate successful lookups. Exact wire arguments remain
      // in rawContent/rawResponse; no member of this batch has executed.
      if(parseableBatch)throw new CandidateFormatError(generation(JSON.stringify(calls),JSON.stringify(values)),
        parameterErrors.join('\n')+'\n本批参数均为完整 JSON；diagnostics.pointer 指向待修业务数组，整批尚未执行。',
        {format:'candidate'},parameterDiagnostics);
      return invalidMessage(parameterErrors.join('\n'));
    }
    const candidate=JSON.stringify(parallel?values:values[0]),rawContent=parallel?JSON.stringify(calls):calls[0]!.function.arguments;
    return generation(rawContent,candidate);
  }
  if (choice?.finish_reason && choice.finish_reason !== 'stop') fail(`模型服务未正常完成：${choice.finish_reason}`);
  if (!message || typeof message.content !== 'string') return fail('模型没有返回文本程序');
  let content = message.content.trim(); let thinking = typeof message.reasoning_content === 'string' ? message.reasoning_content : '';
  content = content.replace(/<think>([\s\S]*?)<\/think>/g, (_whole, thought: string) => { thinking += thought; return ''; }).trim();
  if (content.includes('<think>')) fail('模型仅返回了未完成的思考内容');
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(content); if (fence) content = fence[1]!;
  const usage = reportedUsage(raw);
  const generation={ rawResponse: raw, rawContent: message.content, candidate: content, thinking, model, ...(usage ? { usage } : {}) };
  // Preserve the complete answer for agent correction; never repair its text here.
  try { JSON.parse(content); } catch(error) { throw new CandidateFormatError(generation,`最终回答不是单个有效 JSON 程序：${String(error)}`); }
  return generation;
}

// Assemble protocol chunks only; never repair generated text or execute partial output.
async function readCompletionStream(response:Response|HttpResponse){
  if(!response.body)throw new GenerationError('模型流没有响应体',{});
  const reader=response.body.getReader(),decoder=new TextDecoder(),chunks:unknown[]=[];
  let buffer='',content='',reasoning='',finish:string|undefined,usage:unknown,done=false;
  const toolCalls=new Map<number,{id:string;type:string;function:{name:string;arguments:string}}>();
  const consume=(event:string)=>{
    const data=event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
    if(!data)return;if(data==='[DONE]'){done=true;return;}
    const chunk=JSON.parse(data);chunks.push(chunk);
    if(chunk.error)throw new GenerationError('模型流返回错误',{chunks});
    for(const choice of chunk.choices??[]){
      if(choice.index!==0)continue;
      content+=choice.delta?.content??'';reasoning+=choice.delta?.reasoning_content??'';
      for(const delta of choice.delta?.tool_calls??[]){
        if(!Number.isInteger(delta.index)||delta.index<0)throw new GenerationError('工具流缺少有效 index',{chunks});
        const call=toolCalls.get(delta.index)??{id:'',type:'function',function:{name:'',arguments:''}};
        if(delta.id)call.id+=delta.id;if(delta.type)call.type=delta.type;
        call.function.name+=delta.function?.name??'';call.function.arguments+=delta.function?.arguments??'';
        toolCalls.set(delta.index,call);
      }
      if(choice.finish_reason)finish=choice.finish_reason;
    }
    if(chunk.usage)usage=chunk.usage;
  };
  try{
    while(!done){
      const part=await reader.read();buffer+=decoder.decode(part.value,{stream:!part.done});
      let boundary:RegExpExecArray|null;
      while((boundary=/\r?\n\r?\n/.exec(buffer))){consume(buffer.slice(0,boundary.index));buffer=buffer.slice(boundary.index+boundary[0].length);}
      if(part.done){if(buffer.trim())consume(buffer);break;}
    }
    if(!done||!finish){
      if(finish==='length')throw new UpstreamTruncationError({chunks});
      throw new GenerationError('模型流未完整结束，未获得候选代码',{chunks},true);
    }
    return {choices:[{message:{content,reasoning_content:reasoning,...(toolCalls.size?{tool_calls:[...toolCalls].sort(([a],[b])=>a-b).map(([,call])=>call)}:{})},finish_reason:finish}],usage,chunks};
  }catch(error){
    if(error instanceof GenerationError)throw error;
    if(finish==='length')throw new UpstreamTruncationError({stage:'stream',message:String(error),chunks});
    throw new GenerationError('模型流传输或协议中断，未获得完整候选代码',{stage:'stream',message:String(error),chunks},!(error instanceof SyntaxError));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export class OpenAICompatibleProvider implements ModelProvider {
  private imageUploads=new Map<string,Promise<{id:string;expiresAt:number;uploaded:boolean}>>();
  constructor(private readonly config: ProviderConfig, private readonly fetcher: ModelFetch = httpFetch) { validateConfig(config); }
  get contextCapacity():ContextCapacity|undefined{return this.config.service==='deepseek-cloud'?{contextTokens:1048576,outputTokens:DEEPSEEK_OUTPUT_ALLOWANCE,imageTokens:1024}:undefined;}
  private async request(path: string, signal: AbortSignal, body?: unknown) {
    let phase='request';
    try {
      const multipart=body instanceof FormData;
      const options={dispatcher:transport,method:body?'POST':'GET',signal,redirect:'error' as const,headers:{...(!multipart?{'Content-Type':'application/json'}:{}),...(this.config.apiKey?{Authorization:`Bearer ${this.config.apiKey}`}:{})},...(body?{body:multipart?body:JSON.stringify(body)}:{})};
      const response = await this.fetcher(`${this.config.baseUrl.replace(/\/$/, '')}/${path}`,options);
      phase='response-body';
      if (!response.ok) {
        const help: Record<number, string> = { 401: 'Key 无效或已失效，请重新提交', 402: '账户余额不足，请检查 DeepSeek 账户余额', 403: '访问被拒绝，请检查 Key 权限', 429: '请求过多，等待重试', 400: '模型请求参数不被服务支持', 503: '模型服务暂不可用' };
        const header=response.headers.get('retry-after');
        const delay=header===null?NaN:/^\d+(\.\d+)?$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
        const retryable=[408,429,500,502,503,504].includes(response.status);
        // A failed error-body read must not turn an authentication error into a retry.
        const body=await response.text().catch(error=>String(error));
        const contextOverflow=response.status===400&&/context.{0,80}(?:length|limit|maximum|exceed)|maximum.{0,80}context|上下文.{0,40}(?:超|限)/i.test(body);
        const message=contextOverflow?'服务端上下文容量超限；不是客户端额度或输出截断。原始错误已留档，需要调整工作上下文后再提交':help[response.status]??'请求失败';
        if(contextOverflow)throw new ContextCapacityError(`模型服务 HTTP 400：${message}`,{status:response.status,body});
        throw new GenerationError(`模型服务 HTTP ${response.status}：${message}`, {status:response.status,body},retryable,Number.isFinite(delay)?Math.max(0,delay):undefined);
      }
      return response.headers.get('content-type')?.includes('text/event-stream')?await readCompletionStream(response):await response.json() as unknown;
    } catch(error) {
      if(signal.aborted||error instanceof GenerationError)throw error;
      const message=error instanceof Error?error.message:String(error);
      const invalidJson=error instanceof SyntaxError;
      const code=error instanceof Error?(error.cause as {code?:unknown}|undefined)?.code:undefined;
      throw new GenerationError(invalidJson?'模型服务响应不是完整有效的 JSON，未获得候选代码。':'模型请求或响应传输中断，未获得完整候选代码。',
        {stage:invalidJson?'protocol':'transport',phase,message,...(typeof code==='string'?{code}:{})},!invalidJson);
    }
  }
  /** Content-addressed file references reduce upload bytes, not image tokens.
   * Logical journals keep original pixels; provider receipts record the wire IDs. */
  private async fileMessages(messages:readonly ModelMessage[],signal:AbortSignal){
    const receipts:NonNullable<Generation['transport']>['images']=[];
    const namespace=createHash('sha256').update(this.config.baseUrl+'\0'+this.config.apiKey).digest('hex');
    const directory=resolve('.local/provider-images',namespace);
    const converted=await Promise.all(messages.map(async message=>({...message,content:Array.isArray(message.content)?await Promise.all(message.content.map(async part=>{
      if(part.type!=='image_url'||!part.image_url.url.startsWith('data:'))return part;
      const match=/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url.url);
      if(!match)throw new GenerationError('图片 data URL 格式无效，未上传或调用模型',{stage:'image-upload'});
      const bytes=Buffer.from(match[2]!,'base64'),sha256=createHash('sha256').update(bytes).digest('hex');
      let pending=this.imageUploads.get(sha256),reused=!!pending;
      if(!pending){
        pending=(async()=>{
          const path=join(directory,sha256+'.json');
          try{const cached=JSON.parse(await readFile(path,'utf8'));
            if(typeof cached.id==='string'&&cached.id.startsWith('file-api-')&&cached.expiresAt>Date.now()/1000)return {...cached,uploaded:false};
          }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
          const form=new FormData();form.set('purpose','user_data');form.set('expires_after[anchor]','created_at');form.set('expires_after[seconds]','2592000');
          form.set('file',new File([bytes],sha256+'.'+match[1]!.slice(6),{type:match[1]}));
          const raw=await this.request('files',signal,form) as {id?:string;expires_at?:number};
          if(typeof raw.id!=='string'||!raw.id.startsWith('file-api-')||!Number.isFinite(raw.expires_at))throw new GenerationError('图片上传未返回有效 file_id 或到期时间',{stage:'image-upload',response:raw});
          const result={id:raw.id,expiresAt:raw.expires_at!};await mkdir(directory,{recursive:true});await writeFile(path,JSON.stringify(result));
          return {...result,uploaded:true};
        })();
        this.imageUploads.set(sha256,pending);
      }
      let file:Awaited<typeof pending>;
      try{file=await pending;}catch(error){this.imageUploads.delete(sha256);throw error;}
      if(file.expiresAt<=Date.now()/1000){this.imageUploads.delete(sha256);throw new GenerationError('图片 file_id 已到期，请重新提交以重新上传',{stage:'image-upload',sha256},true);}
      receipts.push({sha256,fileId:file.id,uploaded:!reused&&file.uploaded});
      return {type:'file' as const,file_id:file.id};
    })):message.content})));
    return {messages:converted,receipts};
  }
  async status(signal: AbortSignal) {
    const raw = await this.request('models', signal) as { data?: { id: string }[] };
    if (!raw.data?.some(m => m.id === this.config.model)) throw new Error(`服务可连接，但未列出配置模型 ${this.config.model}`);
    return this.config.model;
  }
  /** Explicit UI test: image input, tool arguments and a real tool-result continuation. */
  async testConnection(signal:AbortSignal){
    const nonce=randomUUID(),output:StructuredOutput={name:'connection_probe',schema:{type:'object',properties:{nonce:{type:'string',enum:[nonce]}},required:['nonce'],additionalProperties:false}};
    const system='连接自检。收到测试图片后调用 connection_probe，nonce 原样使用输入值。工具结果要求再次确认时，再调用同一工具。';
    const images=[{label:'connection-test.png',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGNoIBEwjGoY1TB8NQAAJYSAEGy7FvQAAAAASUVORK5CYII='}];
    const messages:ModelMessage[]=[{role:'system',content:system},{role:'user',content:modelContent({nonce},images)}];
    const first=await this.complete(system,{nonce},signal,images,output,messages);
    const assistant:ModelMessage={...(first.rawResponse as {choices:{message:ModelMessage}[]}).choices[0]!.message,role:'assistant'};
    messages.push(assistant,...assistant.tool_calls!.map(call=>({role:'tool' as const,tool_call_id:call.id,content:'已收到。请再次调用 connection_probe 确认工具结果续接。'})));
    await this.complete(system,{nonce},signal,[],output,messages);
  }
  async generate(request: GenerateRequest, signal: AbortSignal) {
    return this.complete(SYSTEM_PROMPT+'\n'+outputLanguageInstruction(responseLocale(request.repair?.feedback??request.prompt,responseLocale(request.prompt))), {prompt:request.prompt}, signal);
  }
  async complete(system: string, input: unknown, signal: AbortSignal, images:readonly ModelImage[]=[],output?:StructuredOutput,messages?:readonly ModelMessage[]) {
    const content=modelContent(input,images);
    const cloud=this.config.service==='deepseek-cloud';
    const original=messages??[{role:'system' as const,content:system},{role:'user' as const,content}];
    const files=cloud&&this.config.imageTransport!=='inline'?await this.fileMessages(original,signal):undefined;
    // A server response allowance is independent of thinking effort. No client
    // task budget, deadline or retry limit is imposed; local services keep defaults.
    const raw = await this.request('chat/completions', signal, { model: this.config.model, stream: cloud,
      ...(this.config.service === 'deepseek-cloud'
        ? { thinking: { type: output?.thinking??'enabled' }, ...(output?.thinking==='disabled'?{}:{reasoning_effort:output?.reasoningEffort??this.config.reasoningEffort??'high'}), max_tokens:DEEPSEEK_OUTPUT_ALLOWANCE, ...(!output?{response_format: { type: 'json_object' }}:{}), stream_options: { include_usage:true } }
        : { temperature: 0.2 }),
      ...(output?{tools:toolDefinitions(output),tool_choice:output.thinking==='disabled'?'required':'auto'}:{}),
      // 独立步骤使用 system/user；评审由 Agent 传入同版连续工具对话及增量证据。
      messages:files?.messages??original });
    const wire=files?.receipts.length?{inlineBytes:Buffer.byteLength(JSON.stringify(original)),wireBytes:Buffer.byteLength(JSON.stringify(files.messages)),images:files.receipts}:undefined;
    try{return {...parseResponse(raw, this.config.model,output),...(wire?{transport:wire}:{})};}
    catch(error){if(error instanceof CandidateFormatError&&wire)error.generation.transport=wire;throw error;}
  }
}
