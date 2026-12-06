import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {CandidateFormatError,GenerationError,UpstreamTruncationError,ContextCapacityError,reportedUsage,toolDefinitions,type CandidateRepresentation,type JsonModel,type ModelImage,type ModelMessage,type StructuredOutput} from '../provider.ts';
import type {ExperimentStats,ExperimentUsage,TokenUsage} from '../../src/experimentStats.ts';
import {SourceCheckError} from './sourceCheck.ts';
import {stageSchema,validateSchema,schemaDiagnostics,SchemaError} from './schema.ts';
import {ToolDialogue,dialogueJournal,type CheckpointReason} from './dialogue.ts';
import {Submission,REPAIR_PROMPT} from './submission.ts';
import {ActionError} from './contracts.ts';
import {PatchError} from './patch.ts';
import {ToolContractError} from './evidenceQuery.ts';
import {reviewWorkingState} from './reviewContext.ts';
import {toolBatch} from './toolBatch.ts';
import {LOOKUP_PROMPT} from './prompts.ts';
import {designAction,referenceAction,type ReferenceAction,type DesignRead} from './contracts.ts';
import {responseLocale,outputLanguageInstruction,type Locale} from '../../src/i18n/language.ts';
export class ContractError extends Error {
  constructor(message:string,readonly candidate:string,readonly codeCheck?:Pick<SourceCheckError,'source'|'scope'|'diagnostics'>,readonly representation?:CandidateRepresentation,readonly interruption?:'upstream-truncation'){super(message);}
}
export interface RetryNotice {stage:string;attempt:number;delayMs:number;nextAttemptAt:number;error:string}

export class AgentSession {
  outputLocale?:Locale;
  private dialogues=new Map<string,ToolDialogue>();
  private rejected=new Map<string,Submission>();
  private repairDialogues=new Map<string,ToolDialogue>();
  private receipts=new Map<string,ReturnType<Submission['receipt']>>();
  private checkpoints=new Map<string,CheckpointReason>();
  private feedback=new Map<string,{code:string;error:string;nextActions:string[];instruction:string;interruption?:{requestId:string;finishReason:'length';operationApplied:false}}>();
  continues(stage:string){return this.dialogues.get(stage)?.ready??false;}
  private sequence=0;
  private readonly startedAt=Date.now();
  private readonly started=performance.now();
  private ended?:{finishedAt:number;elapsedMs:number};
  readonly totals:ExperimentUsage={calls:0,reportedCalls:0,promptTokens:0,completionTokens:0,totalTokens:0};
  readonly retries=new Map<string,RetryNotice>();
  constructor(readonly directory:string,private model:JsonModel,readonly signal:AbortSignal,private onRetry?:(notice:RetryNotice)=>void){}
  restoreStage(stage:string,turn:{input:unknown;messages:readonly ModelMessage[];images:readonly ModelImage[];rawResponse:unknown;validated:unknown}){
    if(this.dialogues.has(stage))throw Error('恢复不能覆盖当前阶段');
    const dialogue=new ToolDialogue(stage==='review'||stage.startsWith('review-model-'));
    dialogue.restore(turn.input,turn.messages,turn.images,turn.rawResponse,turn.validated);
    this.dialogues.set(stage,dialogue);
  }
  snapshot():ExperimentStats{return {usage:{...this.totals},timing:{startedAt:this.startedAt,...(this.ended??{elapsedMs:performance.now()-this.started})}};}
  finish():ExperimentStats{this.ended??={finishedAt:Date.now(),elapsedMs:performance.now()-this.started};return this.snapshot();}
  private count(usage:TokenUsage|undefined){
    if(!usage)return;this.totals.reportedCalls++;
    for(const k of ['promptTokens','completionTokens','totalTokens'] as const)this.totals[k]+=usage[k];
    if(usage.cachedPromptTokens!==undefined&&usage.uncachedPromptTokens!==undefined){
      this.totals.cacheReportedCalls=(this.totals.cacheReportedCalls??0)+1;
      for(const k of ['cachedPromptTokens','uncachedPromptTokens'] as const)this.totals[k]=(this.totals[k]??0)+usage[k]!;
    }
    if(usage.reasoningCompletionTokens!==undefined)this.totals.reasoningCompletionTokens=(this.totals.reasoningCompletionTokens??0)+usage.reasoningCompletionTokens;
  }
  async save(name:string,value:unknown){await mkdir(this.directory,{recursive:true});await writeFile(join(this.directory,`${name}.json`),JSON.stringify(value,null,2),{flag:'wx'});}
  /** A read-only intake has no artifact schema or creative instructions. */
  async lookup(stage:string,input:unknown,read:(action:ReferenceAction|DesignRead)=>Promise<void>|void){
    for(;;)try{return await this.call(`lookup-${stage}`,LOOKUP_PROMPT,{stage,input},async value=>{
      const values=Array.isArray(value)?value:[value];
      const actions=values.map(item=>stage==='design'?designAction(item,true):referenceAction(item,true));
      if(actions.some(action=>!('verdict' in action)||action.verdict!=='read'))throw Error('资料准备仅接受 read');
      const queries=actions as (ReferenceAction|DesignRead)[];
      await toolBatch(queries.map(query=>async()=>read(query)));return queries;
    });}catch(error){if(!(error instanceof ContractError))throw error;}
  }
  async call<T>(stage:string,system:string,input:unknown,validate:(v:unknown)=>T|Promise<T>,images:readonly ModelImage[]=[]):Promise<T>{
    try{
      for(let attempt=1;;attempt++){
        this.signal.throwIfAborted();
        try{return await this.attempt(stage,system,input,validate,images);}
        catch(error){
          if(this.signal.aborted)throw this.signal.reason;
          if(!(error instanceof GenerationError)||!error.retryable)throw error;
          const delayMs=Math.max(error.retryAfterMs??0,Math.min(30000,1000*2**Math.min(attempt-1,5)));
          const notice={stage,attempt,delayMs,nextAttemptAt:Date.now()+delayMs,error:error.message};
          this.retries.set(stage,notice);this.onRetry?.(notice);
          // No retry count limit. Every attempt has its own raw journal and usage.
          // Chunk long Retry-After waits so Node's timer range cannot cause a busy loop.
          let remaining=delayMs;
          while(remaining>0){const wait=Math.min(remaining,30000);await delay(wait,undefined,{signal:this.signal});remaining-=wait;}
        }
      }
    }catch(error){if(this.signal.aborted)throw this.signal.reason;throw error;}
    finally{this.retries.delete(stage);}
  }
  private async attempt<T>(stage:string,system:string,input:unknown,validate:(v:unknown)=>T|Promise<T>,images:readonly ModelImage[]):Promise<T>{
    this.signal.throwIfAborted();
    const id=`${String(++this.sequence).padStart(3,'0')}-${stage}`;
    // Round identity belongs to the journal and isolated dialogue, not to a
    // different tool declaration that invalidates the provider's prompt cache.
    const taskStage=stage.replace(/^lookup-/,''),schema=stageSchema(stage,input),name=taskStage.startsWith('review-model-')?'submit_model_review':taskStage.startsWith('build-model-')?'submit_model':'submit_'+taskStage.replaceAll('-','_');
    // Queries/field repair are mechanical. Engineering retains low reasoning
    // for code correctness without high-effort pre-call simulation; semantic
    // design retains the configured effort.
    const engineering=stage==='build-code'||stage.startsWith('build-model-')||stage==='review'||stage.startsWith('review-model-');
    const mode={stage,...(stage.startsWith('lookup-')?{thinking:'disabled' as const}:engineering?{reasoningEffort:'low' as const}:{})};
    const originalOutput:StructuredOutput|undefined=schema?{name,schema,...mode}:undefined,rejected=this.rejected.get(stage);
    // Bind before the asynchronous call; model arguments cannot select a draft
    // or accidentally reuse an earlier repair's hash. patch still checks staleness.
    const repairBinding=rejected?{submissionId:rejected.id,baseHash:rejected.hash}:undefined;
    const output=rejected?{...rejected.output(),...mode,thinking:'disabled' as const}:originalOutput;
    const taskInput=(input as {input?:{prompt?:string}})?.input;
    const locale=this.outputLocale??responseLocale(taskInput?.prompt??'');
    const prompt=(rejected?REPAIR_PROMPT:system)+'\n'+outputLanguageInstruction(locale);
    if(this.feedback.has(stage))input={...(input as object),feedback:this.feedback.get(stage)};
    if(rejected&&originalOutput)input={...(input as object),correction:rejected.context(originalOutput)};
    else if(this.receipts.has(stage))input={...(input as object),submissionRepair:this.receipts.get(stage)};
    const current=(input as {input?:Record<string,any>})?.input??{};
    const wireInput=rejected&&originalOutput?{stage,input:{prompt:current.prompt,
      ...(current.code?{code:{hash:current.code.hash,...(rejected.needsSource?{source:current.code.source}:{})}}:{}),
      ...(current.pending?{pending:current.pending}:{}),...(current.references?{referenceIds:[...(current.references.catalog??[]),...(current.references.provided??[])].map(({id,title}:{id:string;title:string})=>({id,title}))}:{}),
      ...(rejected.needsSource?{runtime:current.runtime,models:current.models,task:current.task,dependencies:{packages:current.dependencies?.packages},checkedSource:rejected.checkedSource}:{}),
    },correction:rejected.context(originalOutput,true),...(this.feedback.has(stage)?{feedback:this.feedback.get(stage)}:{})}:input;
    const wireImages=rejected?[]:images;
    const hash=(input as {input?:{code?:{hash?:string}}})?.input?.code?.hash;
    // Makers keep their tool dialogue. Each revised source starts a review task
    // from complete current state; same-version queries and repairs continue.
    // Raw requests and responses remain in the journal across these handoffs.
    const continuous=!!schema;
    let dialogue:ToolDialogue|undefined;
    if(continuous){
      const dialogues=rejected?this.repairDialogues:this.dialogues;
      dialogue=dialogues.get(stage)??new ToolDialogue(!rejected&&(stage==='review'||stage.startsWith('review-model-')));dialogues.set(stage,dialogue);
    }
    const workingInput=stage==='review'&&!rejected?reviewWorkingState(wireInput):wireInput;
    let turn=dialogue?.prepare(prompt,workingInput,wireImages,this.checkpoints.get(stage));
    const capacity=turn&&this.model.contextCapacity?dialogue!.capacityEstimate(turn,output?toolDefinitions(output):[],this.model.contextCapacity):undefined;
    if(turn&&capacity?.checkpoint)turn=dialogue!.prepare(prompt,workingInput,wireImages,'context-capacity');
    this.totals.calls++;
    // 精确请求审阅入口：每次调用保存 <序号>-<阶段>-request.json。
    // system=实际提示；input=当前完整状态；conversation（若有）是实际消息序列；promptHash=system 哈希。
    // 图片记录 label/内容哈希；真实 PNG 保存在对应 observation 目录，发送时使用实际像素。
    // 网页与命令行均使用 .local/experiments/ 下同一份生成记录。
    await this.save(`${id}-request`,{stage,system:prompt,input,...(capacity?{capacity}:{}),...(workingInput!==wireInput?{workingView:'task-fields-v1',wireInput:workingInput}:{}),...(rejected?{purpose:'submission-repair',repairBinding,wireInput}:{}),output,...(turn?{conversation:{hash,...(turn.handoff?{handoff:turn.handoff}:{}),messages:dialogueJournal(turn.messages)}}:{}),...(output?{tools:toolDefinitions(output),tool_choice:output.thinking==='disabled'?'required':'auto'}:{}),promptHash:createHash('sha256').update(prompt).digest('hex'),
      ...(wireImages.length?{images:wireImages.map(image=>({label:image.label,sha256:createHash('sha256').update(Buffer.from(image.dataUrl.split(',')[1]!,'base64')).digest('hex')}))}:{})});
    let counted=false,formatError:CandidateFormatError|undefined;
    try{
      const result=await this.model.complete(prompt,wireInput,this.signal,wireImages,output,turn?.messages).catch(error=>{
        if(error instanceof CandidateFormatError){formatError=error;return error.generation;}
        throw error;
      });
      // Invalid provider envelopes are journaled, never made into a tool turn
      // or a business draft that the model must reconstruct by editing wire JSON.
      const retained=turn&&formatError?.representation.format!=='assistant-message'?dialogue!.accept(turn,result.rawResponse):false;
      if(retained)this.checkpoints.delete(stage);
      if(retained&&!rejected)this.receipts.delete(stage);
      this.count(result.usage);counted=true;await this.save(`${id}-response`,result);
      // Wire validation failed before decoding. Keep its exact diagnostic and
      // representation instead of reinterpreting an invalid envelope as business JSON.
      const reject=(error:unknown,submission:Submission,errorTarget:'submission'|'repair'='submission'):never=>{
        if(error instanceof ToolContractError)throw error;
        if(errorTarget==='submission'&&(error instanceof SchemaError||error instanceof CandidateFormatError)&&error.diagnostics?.some(item=>item.code==='ambiguous')){
          error=new ActionError('ambiguous-tool-contract',error.message,toolDefinitions(originalOutput!).map(tool=>tool.function.name),{
            diagnostics:error.diagnostics,rejectedSubmission:{representation:submission.representation,
              ...(submission.format==='json'?{document:JSON.parse(submission.text)}:{original:submission.text})},
          });
        }
        if(error instanceof ActionError){
          this.rejected.delete(stage);
          this.repairDialogues.delete(stage);
          this.feedback.set(stage,{code:error.code,error:error.message,nextActions:error.nextActions,...(error.details?{details:error.details}:{}),instruction:error.code==='ambiguous-tool-contract'
              ?'参数分支无法唯一确定，本次操作未执行。保留完整原提交与当前任务上下文，核对 feedback.details.rejectedSubmission 和 diagnostics，按原意重新提交一种完整操作；不使用 repair_submission，不靠删除有效条件改成其他操作。'
              :'该操作未执行，源码与证据保持原状。使用本阶段普通工具继续处理所缺证据或源码问题，无需 repair_submission。'});
          throw new ContractError(error.message,submission.text);
        }
        this.feedback.delete(stage);
        const message=error instanceof Error?error.message:String(error);
        submission.errorTarget=errorTarget;
        const diagnostics=error instanceof SourceCheckError?{scope:error.scope,diagnostics:error.diagnostics}
          :error instanceof SchemaError||error instanceof CandidateFormatError||error instanceof PatchError?error.diagnostics:undefined;
        if(errorTarget==='submission'){
          submission.error=message;submission.diagnostics=diagnostics;submission.lastRepairError=undefined;
          submission.setSchemaScope(error instanceof SchemaError||error instanceof CandidateFormatError?error.diagnostics:undefined,originalOutput!);
          submission.needsSource=!(error instanceof SchemaError||error instanceof CandidateFormatError);
          submission.checkedSource=error instanceof SourceCheckError?error.source:undefined;
        }else submission.lastRepairError={error:message,...(diagnostics?{diagnostics}:{})};
        if(!rejected)submission.needsText=!retained;
        this.rejected.set(stage,submission);
        throw new ContractError(message,submission.text,error instanceof SourceCheckError?{source:error.source,scope:error.scope,diagnostics:error.diagnostics}:undefined,submission.representation);
      };
      if(formatError){
        if(originalOutput){
          // A bad repair response still concerns the same rejected business
          // submission. Do not create a second submission for the repair itself.
          if(rejected)reject(formatError,rejected,'repair');
          if(formatError.representation.format==='assistant-message'){
            this.feedback.set(stage,{code:'native-tool-required',error:formatError.message,
              nextActions:toolDefinitions(originalOutput).map(tool=>tool.function.name),
              instruction:'本次响应没有合法的本阶段原生工具操作，未执行任何业务内容，源码与证据不变。根据当前任务直接调用已开放的原生工具；参数直接填写该工具要求的字段，不输出普通 JSON、Markdown 或 arguments/tool_calls 信封。不需要 repair_submission，不要修复底层消息格式。'});
            throw new ContractError(formatError.message,result.candidate,undefined,formatError.representation);
          }
          reject(formatError,new Submission(id,result.candidate,{...formatError.representation,format:formatError.representation.format}));
        }
        throw new ContractError(formatError.message,result.candidate,undefined,formatError.representation);
      }
      // Only validated artifacts cross stages. Reasoning continues within its own task.
      const submission=rejected??new Submission(id,result.candidate);
      if(rejected){
        try{
          validateSchema(JSON.parse(result.candidate),output!.schema);
          rejected.patch({...JSON.parse(result.candidate),...repairBinding});
        }catch(error){reject(error,rejected,'repair');}
        await this.save(`${id}-repaired-submission`,{submissionId:rejected.id,hash:rejected.hash,representation:rejected.representation,text:rejected.text});
      }
      let parsed:T,decoded:unknown;try{
        const value=originalOutput?submission.decode(originalOutput):JSON.parse(result.candidate);
        if(schema){
          if(Array.isArray(value)&&(stage.startsWith('lookup-')||stage==='design'||stage==='review'||stage.startsWith('review-model-')||stage==='build-code'||stage.startsWith('build-model-'))){
            validateSchema(value,{type:'array',minItems:1,items:{}});
            const diagnostics=value.flatMap((item,index)=>schemaDiagnostics(item,schema,`$[${index}]`,`/${index}`));
            if(diagnostics.length)throw new SchemaError(diagnostics);
          }else validateSchema(value,schema);
        }
        parsed=await validate(value);
        decoded=value;
      }catch(error){
        if(originalOutput)reject(error,submission);
        throw new ContractError(String(error),result.candidate);
      }
      this.rejected.delete(stage);
      this.repairDialogues.delete(stage);
      if(rejected)this.receipts.set(stage,rejected.receipt());
      if(rejected&&(Array.isArray(decoded)?decoded:[decoded]).every(value=>['read','analyze','experiment','skill'].includes((value as {verdict?:string})?.verdict??'')))
        this.checkpoints.set(stage,'submission-repaired');
      this.dialogues.get(stage)?.acknowledge(decoded,rejected?{submissionId:rejected.id}:undefined);
      this.feedback.delete(stage);
      await this.save(`${id}-validated`,parsed);return parsed;
    }catch(error){
      if(!counted&&error instanceof GenerationError)this.count(reportedUsage(error.rawResponse));
      await this.save(`${id}-failure`,{error:String(error),...(error instanceof ContractError&&error.codeCheck?{codeCheck:error.codeCheck}:{}),...(this.signal.aborted?{aborted:true,reason:String(this.signal.reason)}:{}),...(error instanceof GenerationError?{rawResponse:error.rawResponse,retryable:error.retryable}:{})});
      if(this.signal.aborted)throw this.signal.reason;
      if(error instanceof ContextCapacityError&&dialogue?.ready&&turn&&!turn.handoff){
        this.checkpoints.set(stage,'context-capacity');
        throw new ContractError('服务端拒绝过长上下文；下次从完整当前业务状态换段，保留原件与最大输出额度','');
      }
      if(originalOutput&&error instanceof UpstreamTruncationError){
        // prepare is transactional: no truncated assistant, source change,
        // repair patch or image receipt has been accepted. Keep the complete
        // thinking/tool dialogue and every previously accepted business value.
        // Only native business stages recover; one-shot callers still fail.
        const next=rejected?'继续修复同一 correction 提交；上次截断的修复没有应用，原 submissionId、原文与诊断仍有效。'
          :stage==='build-code'?(current.code?.source?'继续当前 code.hash 的已保存草稿与 pending；提交 revise 落实下一项职责，明确的接口或运行疑问及时 read/experiment/skill。'
            :'继续落实已有设计，立即把已确定且可编译的实质职责提交 draft，用 pending 保留未完成工作；只有明确阻塞当前代码的接口或运行疑问才先 read/experiment/skill。不要在思考内重写整招后才保存。')
          :'根据当前阶段的有效状态与已核实证据调用已声明的工具继续工作；保留已有设计与实现，不重新开始整轮流程。';
        this.feedback.set(stage,{code:'upstream-truncation',error:error.message,nextActions:toolDefinitions(output!).map(tool=>tool.function.name),
          interruption:{requestId:id,finishReason:'length',operationApplied:false},
          instruction:`上次请求被服务端截断，任何部分正文或工具参数均未执行；已接受源码、pending、查询结果与证据保持原状。${next} 不修复或续写截断响应的 JSON/消息信封，直接提交本阶段完整原生工具操作。`});
        throw new ContractError(error.message,'',undefined,undefined,'upstream-truncation');
      }
      throw error;
    }
  }
}
