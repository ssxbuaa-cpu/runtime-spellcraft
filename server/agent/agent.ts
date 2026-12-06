import type {Program} from '../../src/runtime/program.ts';
import {compileProgram} from '../../src/runtime/program.ts';
import {NATIVE_CONTRACT} from '../prompt.ts';
import {AgentSession,ContractError} from './session.ts';
import * as contract from './contracts.ts';
import {BUILD_PROMPT,MODEL_BUILD_PROMPT,REVIEW_PROMPT,MODEL_REVIEW_PROMPT,engineeringToolIndex} from './prompts.ts';
import {prepareDesign,runDesign} from './design.ts';
import {compose,modelPreview,modelObservation,MODEL_CONTRACT,MODEL_CONSUMER_CONTRACT} from './compose.ts';
import {verify,verifyEnvironment,type Verifier,type Evidence} from './verify.ts';
import type {ExperimentStats} from '../../src/experimentStats.ts';
import type {CastContext,SceneLayout} from '../../src/world/scene.ts';
import type {ModelImage} from '../provider.ts';
import {reviewImages} from './reviewImages.ts';
import {applyEdits,sourceHash} from './patch.ts';
import {checkNodeScope,SourceCheckError,type SourceDiagnostic} from './sourceCheck.ts';
import {loadCodeReferences,referenceLibrary,referenceView,readChapters,type Chapter} from './references.ts';
import {revised,revisionFile,type Revision} from './revisions.ts';
import {packedEvidence,evidenceCard,evidenceAccess,inspectEvidence,anchoredObservation,compareEvidence} from './evidence.ts';
import {dependencyLibrary,dependencyContext,dependencySourceIndex,nativeFoundation,type DependencyRequest,type DependencySnapshot} from './dependencies.ts';
import {compileUserRequirements,evaluateUserRequirements} from './requirements.ts';
import {hasCurrentPlayerEvidence} from './acceptance.ts';
import {playerView,type PlayerViewSelection} from '../../src/rendering/playerView.ts';
import {parseSpellRepairRequest,type SpellRepairRequest} from '../../src/runtime/spellRequest.ts';
import {runExperiment} from './experiments.ts';
import {skillCatalog,runSkill} from './skills.ts';
import {EngineeringArchive,engineeringRecipe,type EngineeringRecord} from './engineeringEvidence.ts';
import {analyzeEvidence,refreshAnalysis,type AnalysisAction,type AnalysisSource,type AnalysisRecord} from './analysisTools.ts';
import {RevisionLedger} from './revisionLedger.ts';
import {toolBatch} from './toolBatch.ts';
import {ToolContractError} from './evidenceQuery.ts';
import {responseLocale} from '../../src/i18n/language.ts';
import {translateHost} from '../../src/i18n/translate.ts';

export interface AgentResult extends ExperimentStats {candidate:string;model:string;agent:{status:'verified'|'needs-review'|'failed';review:contract.Review;rounds:number;reason:string;factualFailures:string[]}}
export interface BuildResult extends ExperimentStats {candidate:string;model:string;design:contract.Design;observation:contract.Observation;phaseTiming:{preparationMs:number;designMs:number;buildMs:number};agent:{status:'needs-review';rounds:0;reason:string}}
export interface ReviewContinuation {requestId:string;input:Record<string,any>;records:{id:string;version:number;hash:string;baseline:boolean;evidence:Evidence;observation:contract.Observation;images:ModelImage[];origin:string}[];changes:Revision[];selectedImages:ModelImage[];observation?:contract.Observation;acceptedReview?:contract.ReviewAction}
export interface ReviewStart {design:contract.Design;source:string;observation:contract.Observation;packages:DependencyRequest[];references:string[];origin:string;engineering?:EngineeringRecord[];continuation?:ReviewContinuation}
/** A journal checkpoint, not an alternate user-authored seed or new design. */
export interface ConstructionStart {origin:string;requestId:string;input:{prompt:string;design:contract.Design;details:Chapter[];dependencies:DependencySnapshot;code:{source:string;hash:string;version:number};pending:string[];check:{diagnostics:SourceDiagnostic[]};changes:{version:number;hash:string;summary:string}[];analysis?:AnalysisRecord;analysisBatch?:AnalysisRecord[];lastAction?:unknown;sourceRead?:{source:string;hash:string};currentTask:{lookup?:{summary:string;references:string[];packages:DependencyRequest[];referenceResults:ReturnType<typeof readChapters>}}};engineering:EngineeringRecord[];models:Record<string,contract.Artifact>}
export interface AgentOptions {verify?:Verifier;cast?:CastContext;layout?:SceneLayout;playerView?:PlayerViewSelection;repair?:SpellRepairRequest;progress?:(stage:string)=>void;reviewStart?:ReviewStart;constructionStart?:ConstructionStart}
/** Stage-boundary regression tests use the same maker loop without claiming acceptance. */
export interface BuildOptions extends AgentOptions {stopAfterBuild:true}
const observationIdentity=(request:contract.Observation)=>JSON.stringify({samples:request.samples.map(({time,camera,diagnostic})=>({time,camera,diagnostic:diagnostic?{
  systems:diagnostic.systems?[...new Set(diagnostic.systems)].sort((a,b)=>a-b):undefined,
  hideObjects:diagnostic.hideObjects?[...new Set(diagnostic.hideObjects)].sort():undefined,
}:undefined})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),scenario:request.scenario?{placements:request.scenario.placements,moves:request.scenario.moves,cast:request.scenario.cast}:null});
export function runAgent(session:AgentSession,prompt:string,model:string,options:BuildOptions):Promise<BuildResult>;
export function runAgent(session:AgentSession,prompt:string,model:string,options?:AgentOptions):Promise<AgentResult>;
export async function runAgent(session:AgentSession,prompt:string,model:string,options:AgentOptions|BuildOptions={}):Promise<AgentResult|BuildResult>{
  const started=performance.now();
  session.outputLocale=responseLocale(options.repair?.feedback??prompt,responseLocale(prompt));
  const say=(zh:string,en:string)=>session.outputLocale==='zh-CN'?zh:en;
  const buildOnly='stopAfterBuild' in options&&options.stopAfterBuild;
  const construction=options.constructionStart;
  if(construction){
    if(options.reviewStart||options.repair)throw Error('制作恢复不能同时指定其他起点');
    if(construction.input.prompt!==prompt||sourceHash(construction.input.code.source)!==construction.input.code.hash)throw Error('制作恢复的需求或源码哈希不一致');
    contract.design(construction.input.design);
    for(const task of construction.input.design.implementation.models)if(!construction.models[task.id])throw Error(`制作恢复缺少已完成的独立模型 ${task.id}，不可猜测或静默重制`);
    await session.save('construction-start',{origin:construction.origin,requestId:construction.requestId,hash:construction.input.code.hash,version:construction.input.code.version});
    await session.save('revision-imports',{code:{directory:construction.origin,prefix:'code',version:construction.input.code.version,hash:construction.input.code.hash}});
  }
  const repair=options.repair?parseSpellRepairRequest(options.repair):undefined;
  if(repair&&(buildOnly||options.reviewStart))throw Error('定向修复不能同时启动制作实验或历史评审');
  if(repair&&repair.originalPrompt!==prompt)throw Error('定向修复须保留原始招式需求');
  const selection=options.playerView;
  const repairProgram=repair?compileProgram(repair.candidate).program:undefined;
  if(buildOnly&&options.reviewStart)throw Error('制作终点实验不能从评审阶段恢复');
  const progress=(stage:string)=>options.progress?.(translateHost(stage,session.outputLocale!)),check=options.verify??verify;
  const userRequirements=compileUserRequirements(prompt);
  await session.save('user-requirements',userRequirements);
  if(!options.verify){
    progress('检查本地验证环境');const environment=await verifyEnvironment(`${session.directory}/preflight`,session.signal);
    await session.save('preflight-evidence',environment);
    if(!environment.passed)throw Error(`验证环境故障（尚未调用模型）: ${environment.error}`);
  }
  const references=await loadCodeReferences(),library=referenceLibrary(references);
  const structured=async<T>(stage:string,system:string,input:unknown,validate:(v:unknown)=>T|Promise<T>,images:readonly ModelImage[]=[]):Promise<T>=>{
    while(true)try{return await session.call(stage,system,{input},validate,images);}
    catch(error){
      if(!(error instanceof ContractError))throw error;
      progress(error.interruption==='upstream-truncation'?`${stage} 服务端截断，保留已接受工作并继续原阶段：${error.message}`:`${stage} 本地检查未通过，返回原步骤修正：${error.message}`);
    }
  };
  const start=options.reviewStart;
  const productionReferences=new Map<string,ReturnType<typeof library.read>[number]>();
  if(construction)for(const chapter of construction.input.details){
    const current=library.read([chapter.id])[0]!;
    if(current.hash!==chapter.hash||current.text!==chapter.text)throw Error(`制作恢复的已读专业正文已改变：${chapter.id}`);
    productionReferences.set(chapter.id,chapter);
  }
  if(start){for(const chapter of library.read(start.references))productionReferences.set(chapter.id,chapter);await session.save('review-start',{origin:start.origin,hash:sourceHash(start.source),design:start.design});}
  const designStarted=performance.now();
  const designed=start||repair||construction?undefined:await runDesign(session,prepareDesign(prompt,references,selection),progress);
  const buildStarted=performance.now();
  const designMs=buildStarted-designStarted;
  if(designed)for(const [id,chapter] of designed.references)productionReferences.set(id,chapter);
  // Repair starts with the actual artifact, without inventing or replaying a design.
  const design=construction?.input.design??start?.design??designed?.design??{name:repairProgram!.name,description:prompt,lifecycle:'unknown' as const,acceptance:[],implementation:{reason:'修复现有成品，不重做设计',models:[],decisions:[]}},plan=design.implementation;
  if(repair)await session.save('repair-start',{program:repairProgram,originalPrompt:prompt,feedback:repair.feedback});
  if(buildOnly)await session.save('design-result',{design,references:[...productionReferences.values()],elapsedMs:designMs,...session.snapshot()});
  // Installed implementation details enter only after design is complete.
  const dependencies=await dependencyLibrary();
  const foundation=await nativeFoundation(dependencies,session.signal);
  const renderFoundation={purpose:'独立模型材质实际经 Quarks Mesh 批次渲染；以下为同一安装版本的真实材质、几何绑定和着色通路，直接复用，不猜 onBeforeCompile、顶点色和透明度规则。',results:foundation.results.filter(result=>'path' in result&&(result.package==='three'||result.package==='@types/three'||result.package==='three.quarks'&&(result.path.includes('SpriteBatch')||result.path.includes('VFXBatch')||result.path.includes('BatchedRenderer')||result.path.includes('/shaders/')||result.path.includes('/materials/'))))};
  const foundationCatalog={status:'available',sources:dependencySourceIndex(foundation.results),
    note:'共同基础源码的来源索引，实际正文已在 dependencies.foundation.results 中提供，直接复用；额外查询正文保存在 dependencies.results。'};
  // Explicit historical reads survive recovery; every subsequent review also
  // receives the same installed foundation bodies at their authoritative path.
  const productionPackages=dependencyContext(dependencies,session.signal,construction?.input.dependencies.results??[],!start&&!repair?{results:foundation.results,path:'/input/dependencies/foundation/results'}:undefined,construction?.input.dependencies);
  if(start&&!start.continuation)await productionPackages.read(start.packages);
  // Makers inherit the design and professional knowledge; API lookups belong to them.
  const designReferences=new Map(productionReferences),designPackages=productionPackages.inheritedResults();
  const inheritedEngineering=construction?.engineering??start?.engineering;
  const constructionEngineering=new EngineeringArchive(inheritedEngineering);
  const engineeringSources=(archive:EngineeringArchive):AnalysisSource[]=>archive.records.map(({receipt})=>({id:receipt.id,hash:(receipt.result.experiment as {sourceHash?:string}|undefined)?.sourceHash??receipt.draftHash,evidence:receipt.result,conditions:receipt.recipe?.observation}));
  const analyze=(action:AnalysisAction,sources:AnalysisSource[])=>{try{return analyzeEvidence(action.analysis,sources);}catch(error){throw new ToolContractError(`确定性分析工具执行异常，停止本轮：${String(error)}`);}};
  if(inheritedEngineering?.length)await session.save('engineering-imports',{directories:[...new Set(inheritedEngineering.flatMap(record=>record.origin?[record.origin]:[]))],...(construction||start?.continuation?{continuation:true}:{})});
  let modelJobs:Promise<contract.Artifact>[]=[];
  const engineeringActions=(action:contract.EngineeringAction,archive:EngineeringArchive,hash:string):{action:Exclude<contract.EngineeringAction,{verdict:'retest'}>;repeatedFrom?:string;conditions?:Parameters<typeof engineeringRecipe>[1]}[]=>{
    try{return action.verdict==='retest'?action.experiments.map(id=>({action:archive.repeat(id,hash),repeatedFrom:id,conditions:archive.conditions(id)})):[{action,repeatedFrom:undefined,conditions:undefined}];}
    catch(error){throw new contract.ActionError('retest-unavailable',String(error),['read','experiment','skill']);}
  };

  // Construction probes share the real verifier, but never become candidate
  // acceptance evidence or mutate the maker's source implicitly.
  const buildCode=async():Promise<contract.CodeArtifact>=>{
    const restored=construction?.input;
    let source=restored?.code.source??'',version=restored?.code.version??0,pending:string[]=restored?.pending??[],diagnostics:SourceDiagnostic[]=restored?.check.diagnostics??[];
    let lastAction:unknown=restored?.lastAction;
    let sourceRead=restored?.sourceRead;
    let lookup=restored?.currentTask.lookup;
    const readReferences=productionReferences;
    const packages=productionPackages;
    const changes:{version:number;hash:string;summary:string}[]=[...restored?.changes??[]];
    const engineering=constructionEngineering;
    let analysis=restored?.analysis;
    let analysisBatch:AnalysisRecord[]=structuredClone(restored?.analysisBatch??[]);
    let analysisSequence=Number(analysis?.id.split('-').at(-1)??0);
    if(restored){
      const active=analysisBatch.length?analysisBatch:analysis?[analysis]:[];
      for(let index=0;index<active.length;index++){
        const prior=active[index]!,result=refreshAnalysis(prior,engineeringSources(engineering));
        if(JSON.stringify(result)===JSON.stringify(prior.result))continue;
        const refreshed={...prior,id:`construction-analysis-${++analysisSequence}`,derivedFrom:prior.id,result};
        active[index]=refreshed;if(analysis?.id===prior.id)analysis=refreshed;await session.save(refreshed.id,refreshed);
      }
      analysisBatch=active;
    }
    if(!restored){
      progress('一次查询效果制作所需的未知契约');
      const reads=await session.lookup('build-code',{prompt,design,runtime:NATIVE_CONTRACT+'\n'+MODEL_CONSUMER_CONTRACT,models:plan.models,references:referenceView(library,[...readReferences.values()],'/input/details'),details:[...readReferences.values()],dependencies:{...packages.snapshot(),foundation}},async action=>{
        library.read(action.references);if('packages' in action)await packages.read(action.packages);
      });
      const references=[...new Set(reads.flatMap(action=>action.references))];
      lookup={summary:reads.map(action=>action.summary).join('\n'),references,packages:reads.flatMap(action=>'packages' in action?action.packages:[]),referenceResults:readChapters(library,references,readReferences)};
    }
    for(;;){
      session.signal.throwIfAborted();
      progress(version?`持续制作代码（草稿第 ${version} 版${diagnostics.length?'，待修正静态检查问题':''}）`:'按已确定设计制作代码');
      // This is the state of one continuing task, not a mandatory one-item turn.
      const currentTask=!version
        ? {kind:'implement',objective:'按已定 design.implementation 先落实共享尺度/参照/时间与主形的实质代码，接口够用就 draft 保存，未完成职责列 pending 后继续 revise；不等所有细节想完，不重新比较设计路线。阻塞当前实现的未知接口及时 read，可运行疑问及时 experiment/skill，已有草稿用 draftHash 复用。已完整则同次附 observation，静态通过即运行。',deliverable:'draft'}
        : diagnostics.length
          ? {kind:'repair',objective:'修复 check.diagnostics 指出的当前草稿问题；完成时在 revise 一并提交 observation，静态通过即运行。',deliverable:'revise'}
          : pending.length
            ? {kind:'implement',objective:'按已确定方案完成 pending；完成时在 revise 一并提交 observation，静态通过即运行。',deliverable:'revise'}
            : {kind:'complete',objective:'当前草稿静态通过，仅缺首次运行采样计划；提交 finish，不重新设计或进行无证据的外观推演。',deliverable:'finish'};
      const actions=await structured('build-code',BUILD_PROMPT,{
        currentTask:{...currentTask,...(lookup?{lookup}:{})},
        prompt,design,models:plan.models,runtime:NATIVE_CONTRACT,toolIndex:engineeringToolIndex,
        references:referenceView(library,[...readReferences.values()],'/input/details'),details:[...readReferences.values()],
        dependencies:{...packages.snapshot(),foundation},
        engineering:{skills:skillCatalog,...engineering.snapshot(sourceHash(source)),note:'按具体风险使用实验或专业技能；experiment.program（技能则为 skill.program）可填 {draftHash:code.hash} 或省略，直接运行当前已接受草稿，独立模型如仍在制作则等待其真实结果再组装。历史完整结果用 read.engineering 按 catalog id 原样读取；实验不改变源码，也不是正式验收。'},
        code:{source,hash:sourceHash(source),version},sourceRead,pending,changes,lastAction,analysis,analysisBatch,
        check:{passed:!!source&&!diagnostics.length,diagnostics,executed:false},
      },async value=>{
        const values=Array.isArray(value)?value:[value];
        if(values.length>1&&values.some(value=>!['read','analyze','experiment','skill','retest'].includes(value?.verdict)))throw Error('只有独立查询和实验可以同次提交');
        return toolBatch(values.map(value=>async()=>{
        const action=contract.codeAction(value,source);
        if(action.verdict==='analyze')analyze(action,engineeringSources(engineering));
        if(action.verdict==='read'){library.read(action.references);await packages.read(action.packages??[]);for(const id of action.engineering??[])engineering.select(id);for(const detail of action.engineeringDetails??[])engineering.inspect(detail);}
        if(contract.isEngineering(action))engineeringActions(action,engineering,sourceHash(source));
        return action;
        }));
      },engineering.images(sourceHash(source)));
      const action=actions[0]!;
      lastAction={verdict:action.verdict==='retest'?'experiment':action.verdict,summary:actions.map(action=>action.summary).join('\n')};
      sourceRead=undefined;
      if(actions.every(item=>['read','analyze','experiment','skill','retest'].includes(item.verdict))){
        analysisBatch=[];
        for(const item of actions){
          if(item.verdict==='analyze'){
            analysis={id:`construction-analysis-${++analysisSequence}`,hash:sourceHash(source),request:item.analysis,result:analyze(item,engineeringSources(engineering))};
            analysisBatch.push(analysis);await session.save(analysis.id,analysis);
          }else if(item.verdict==='read'){
            if(item.source)sourceRead={source,hash:sourceHash(source)};
          }
        }
        const reads=actions.filter((item):item is contract.ReferenceAction=>item.verdict==='read');
        if(reads.length){const references=[...new Set(reads.flatMap(item=>item.references))];lookup={summary:reads.map(item=>item.summary).join('\n'),references,packages:reads.flatMap(item=>item.packages),referenceResults:readChapters(library,references,readReferences)};}
        const jobs=actions.flatMap(item=>contract.isEngineering(item)?engineeringActions(item,engineering,sourceHash(source)):[]);
        const first=engineering.records.length+1;
        const records=await toolBatch(jobs.map(({action:operation,repeatedFrom,conditions},index)=>async()=>{
        const id=`construction-${first+index}`,directory=`${session.directory}/${id}`;
        progress(operation.verdict==='experiment'?'运行制作期微型实验':'执行专业诊断技能');
        // Use an independent generic playground. A current game room/cast is
        // never leaked into the maker through an engineering tool.
        const request=operation.verdict==='experiment'?operation.experiment:operation.skill.operation==='diagnose'?operation.skill:undefined;
        const usesDraft=request&&'draftHash' in request.program;
        const artifacts=usesDraft?await Promise.all(modelJobs):[];
        const context={verify:check,...(conditions??{playerView:selection}),...(usesDraft?{draft:{hash:sourceHash(source),program:compose(plan,new Map(plan.models.map((task,index)=>[task.id,artifacts[index]!])),{source},design.name)}}:{})};
        const outcome=operation.verdict==='experiment'
          ? await runExperiment(operation.experiment,directory,session.signal,context)
          : await runSkill(operation.skill,directory,session.signal,context);
        if('kind' in outcome.result&&outcome.result.kind==='infrastructure')throw Error(`制作实验环境故障: ${outcome.result.error}`);
        const receipt={id,draftHash:sourceHash(source),result:packedEvidence(outcome.result),recipe:engineeringRecipe(operation,context),...(repeatedFrom?{repeatedFrom}:{})};
        await session.save(`${id}-receipt`,receipt);
        return {receipt,images:outcome.images.map(image=>({...image,label:`${id} / ${image.label}`}))};
        }));
        for(const record of records)engineering.add(record);
        continue;
      }
      if(action.verdict==='read'||action.verdict==='analyze'||contract.isEngineering(action))throw Error('未处理的制作查询');
      if(action.verdict==='finish')return {source,observation:action.observation};
      lookup=undefined;
      if(action.verdict==='draft'){
        source=action.source;version=1;
        await session.save(revisionFile('code',version),{version,hash:sourceHash(source),source,name:design.name});
      }else{
        const change=revised(source,version+1,action.summary,action.patches);
        await session.save(revisionFile('code',++version),change);
        source=applyEdits(source,action.baseHash,action.patches);
      }
      pending=action.pending;diagnostics=[];
      try{checkNodeScope(source,'code');}catch(error){if(!(error instanceof SourceCheckError))throw error;diagnostics=error.diagnostics;}
      changes.push({version,hash:sourceHash(source),summary:action.summary});
      await session.save(`code-check-${version}`,{version,hash:sourceHash(source),passed:!diagnostics.length,diagnostics,pending,executed:false});
      if(action.observation&&!pending.length&&!diagnostics.length)return {source,observation:action.observation};
    }
  };

  /** Both paths use this same patch -> run -> pixels -> review loop. */
  const reviewLoop=async(initial:contract.Artifact,initialObservation:contract.Observation,task?:contract.ModelTask,context={packages:productionPackages,references:productionReferences})=>{
    const continuation=!task?start?.continuation:undefined,restored=continuation?.input;
    let source=restored?.code.source??initial.source,observation=continuation?.observation??continuation?.records.at(-1)?.observation??initialObservation,round:number=restored?.revisions.version??1,batch=0,needsRun=restored?.reviewPhase?.needsRun??!continuation;
    let acceptedReview=continuation?.acceptedReview;
    const deferredNotice='宿主：本次仅普通采样，原隔离计划待本版系统身份核对后重新 experiment。';
    const ordinaryObservation=(request:contract.Observation,deferred=false):contract.Observation=>({...request,
      ...(deferred&&request.samples.some(sample=>sample.diagnostic)?{reason:[request.reason,deferredNotice].filter(Boolean).join('\n')}:{}),samples:request.samples.map(sample=>{
      const plain={...sample};delete plain.diagnostic;
      if(deferred&&sample.diagnostic)plain.reason+=`（${deferredNotice}）`;
      return plain;
    })});
    const baselineObservation:contract.Observation={samples:ordinaryObservation(initialObservation).samples};
    const isBaseline=(request:contract.Observation)=>!request.scenario&&request.samples.some(sample=>!sample.diagnostic);
    let queuedObservations:contract.Observation[]=structuredClone(restored?.reviewPhase?.queuedObservations??[]);
    let batches:{id:string;version:number;hash:string;baseline:boolean;evidence:Evidence}[]=[],images:ModelImage[]=[];
    const imageBatches=new Map<string,ModelImage[]>(),imageFrames=new Map<string,ModelImage>(),selectedImages=new Map<string,ModelImage>(),changes:Revision[]=[];
    const archive:typeof batches=[];
    const ledger=new RevisionLedger(structuredClone(restored?.revisionLedger?.outcomes??[]));
    const analyses:AnalysisRecord[]=structuredClone(restored?.analysis?.results??[]);
    const observed=new Map<string,string>();
    const observationRecords=new Map<string,contract.Observation>();
    let observationReceipts:{batch:string;status:'captured'|'already-observed';note?:string}[]=[];
    // Installed API facts remain authoritative across making and review. Send
    // their bodies once per context; do not make reviewers rediscover shader,
    // lifecycle and particle contracts one source fragment at a time.
    const reviewFoundation=task?renderFoundation:foundation;
    const packages=dependencyContext(dependencies,session.signal,restored?.dependencies.results??context.packages.inheritedResults(),{results:reviewFoundation.results,path:'/input/dependencies/foundation/results'},restored?.dependencies);
    let revisionChanges:contract.ReviewAction['changes']=restored?.revisionChanges;
    let questions:{summary:string;read?:contract.ReadRequest}[]=restored?.currentTask.questions??[];
    let focusImages:ModelImage[]|undefined=questions.length?continuation?.selectedImages:undefined;
    let reviewNotes:{summary:string;version:number;hash:string;changes:contract.ReviewAction['changes']}[]=restored?.reviewNotes??[];
    let referenceResults:ReturnType<typeof readChapters>=restored?.references.lastRead??[];
    let checkpointSequence=0;
    const retained={references:new Map<string,unknown>(context.references),evidence:new Map<string,unknown>(),revisions:new Map<string,unknown>(),errors:new Map<string,unknown>()};
    const engineering=new EngineeringArchive(task?[]:constructionEngineering.records);
    let engineeringSequence=0;
    let recentEngineering:string[]=restored?.recentEngineering??[];
    const retainDetails=(value:ReturnType<typeof read>)=>{
      referenceResults=value.referenceResults;
      for(const key of ['references','evidence','revisions'] as const)for(const item of value[key])retained[key].set(key==='references'?(item as {id:string}).id:JSON.stringify(key==='evidence'?(item as {request:unknown}).request:(item as {version:number}).version),item);
      for(const error of value.errors)retained.errors.set(JSON.stringify([error.kind,error.request]),error);
      for(const image of value.images){selectedImages.set(image.label,image);if(!images.some(i=>i.label===image.label))images.push(image);}
    };
    const prefix=task?`model-${task.id}`:'product';
    let analysisSequence=restored?.analysis?.sequence??0;
    const analysisSources=()=>[...engineeringSources(engineering),...[...archive,...batches].map(record=>({id:record.id,hash:record.hash,evidence:record.evidence,conditions:observationRecords.get(record.id)}))];
    const proofIdentities=()=>[...batches.map(record=>({id:record.id,hash:record.hash})),
      ...engineering.records.filter(record=>!!record.receipt.recipe).map(record=>({id:record.receipt.id,hash:record.receipt.draftHash})),
      ...analyses.map(record=>({id:record.id,hash:record.hash,diagnosticFor:record.request.operation!=='fields'&&record.result.results.some(result=>result.hash===record.hash&&result.status!=='unavailable')?record.request.criterion:undefined}))];
    const required=task?['requirements','quality','contracts']:['requirements','quality','contracts','lifecycle',...design.acceptance.map(a=>a.id)];
    const baseHash=restored?.revisions.baseHash??sourceHash(source);
    const config=restored?.program.config??(!task?repairProgram?.config??{}:{});
    if(continuation){
      if(sourceHash(source)!==restored!.code.hash||sourceHash(initial.source)!==baseHash)throw Error('评审恢复的当前/基线源码不一致');
      await session.save('revision-imports',{[prefix]:{directory:start!.origin,prefix,version:round,hash:sourceHash(source)}});
      await session.save('review-imports',{directories:[start!.origin]});
      for(const record of continuation.records){
        const {images:captured,observation:request,origin:_,...evidence}=record;
        (record.version===round?batches:archive).push(evidence);imageBatches.set(record.id,captured);observationRecords.set(record.id,request);
        if(record.version===round)observed.set(observationIdentity(request),record.id);
        for(const image of captured)imageFrames.set(image.label.split(' · ')[0]!,image);
      }
      batch=Math.max(0,...batches.map(record=>Number(record.id.split('-').at(-1))));
      changes.push(...continuation.changes);observationReceipts=restored!.observationReceipts;
      for(const key of ['references','evidence','revisions','errors'] as const)for(const item of restored!.details[key])retained[key].set(key==='references'?item.id:key==='evidence'?JSON.stringify(item.request):key==='revisions'?JSON.stringify(item.version):JSON.stringify([item.kind,item.request]),item);
      for(const image of continuation.selectedImages)selectedImages.set(image.label,image);
      images=restored!.attachedImages.flatMap((id:string)=>imageFrames.get(id)?[imageFrames.get(id)!]:[]);
      engineeringSequence=Math.max(0,...engineering.records.map(record=>Number(record.receipt.id.match(/^product-engineering-(\d+)$/)?.[1]??0)));
      engineering.snapshot(sourceHash(source));
      for(const id of restored!.engineering.selected??restored!.engineering.catalog.filter((item:{relation:string;content:string})=>item.relation==='historical'&&item.content==='attached').map((item:{id:string})=>item.id))engineering.select(id);
      for(const detail of restored!.engineering.details??[])engineering.inspect(detail);
      if(restored!.imageFocus!==undefined){
        const available=new Map([...imageFrames.values(),...engineering.records.flatMap(record=>record.images)].map(image=>[image.label,image]));
        focusImages=restored!.imageFocus.map((label:string)=>{const image=available.get(label);if(!image)throw new ToolContractError(`恢复缺少明确选中的图片：${label}`);return image;});
      }else focusImages=undefined;
      for(let index=0;index<analyses.length;index++){
        const prior=analyses[index]!,result=refreshAnalysis(prior,analysisSources());
        if(JSON.stringify(result)===JSON.stringify(prior.result))continue;
        const refreshed={...prior,id:`${prefix}-analysis-${++analysisSequence}`,derivedFrom:prior.id,result};
        analyses[index]=refreshed;await session.save(refreshed.id,refreshed);
      }
    }else await session.save(revisionFile(prefix,1),{version:1,hash:baseHash,source,name:design.name,config,...(task?{task}:{})});
    const checkpoint=async(phase:string)=>{
      if(task)return;
      // Source/report/PNG originals are referenced, never copied or regenerated.
      await session.save(`${prefix}-checkpoint-${++checkpointSequence}`,{protocol:'review-checkpoint-v2',phase,design,
        revision:{directory:session.directory,prefix,version:round,hash:sourceHash(source)},baselineObservation,observation,
        records:[...archive,...batches].map(record=>({id:record.id,origin:continuation?.records.find(item=>item.id===record.id)?.origin??session.directory})),
        selectedImages:[...selectedImages.keys()],
        input:{prompt,program:{config},revisions:{baseHash,version:round},dependencies:packages.snapshot(),
          details:Object.fromEntries(Object.entries(retained).map(([key,items])=>[key,[...items.values()]])),
          currentTask:{questions},recentEngineering,imageFocus:focusImages?.map(image=>image.label),reviewNotes,revisionChanges,observationReceipts,
          references:{lastRead:referenceResults},engineering:{catalog:engineering.snapshot(sourceHash(source)).catalog,details:engineering.snapshot(sourceHash(source)).details,selected:engineering.snapshot(sourceHash(source)).selected},
          revisionLedger:ledger.snapshot(changes,sourceHash(source),proofIdentities()),analysis:{sequence:analysisSequence,results:analyses.filter(record=>record.hash===sourceHash(source))},
          reviewPhase:{needsRun,queuedObservations},attachedImages:images.map(image=>image.label.split(' · ')[0])}});
    };
    const executeEngineering=async(operation:Exclude<contract.EngineeringAction,{verdict:'retest'}>,program:Program,repeatedFrom?:string,conditions?:Parameters<typeof engineeringRecipe>[1],routing?:{kind?:string;[key:string]:unknown})=>{
      const id=`${prefix}-engineering-${++engineeringSequence}`,directory=`${session.directory}/${id}`;
      progress(repeatedFrom?`沿用 ${repeatedFrom} 的原条件复测当前源码`:operation.verdict==='experiment'?'运行当前程序的工程实验':'执行当前程序的专业诊断技能');
      const experimentContext={verify:check,...(conditions??{cast:options.cast,layout:options.layout,playerView:selection}),draft:{hash:sourceHash(source),program}};
      const outcome=operation.verdict==='experiment'?await runExperiment(operation.experiment,directory,session.signal,experimentContext):await runSkill(operation.skill,directory,session.signal,experimentContext);
      if(outcome.result.kind==='infrastructure')throw Error(`工程诊断环境故障: ${outcome.result.error}`);
      const receipt={id,draftHash:sourceHash(source),result:packedEvidence(outcome.result),recipe:engineeringRecipe(operation,experimentContext),...(repeatedFrom?{repeatedFrom}:{}),...(routing?{routing}:{})};
      await session.save(`${id}-receipt`,receipt);
      return {receipt,images:outcome.images.map(image=>({...image,label:`${id} / ${image.label}`}))};
    };
    const read=(request:contract.ReadRequest)=>{
      const errors:{kind:string;request:unknown;error:string}[]=[];
      const collect=<T,U>(kind:string,items:T[],lookup:(item:T)=>U[]):U[]=>items.flatMap(item=>{
        try{return lookup(item);}catch(error){errors.push({kind,request:item,error:String(error)});return [];}
      });
      const evidence=collect('evidence',request.evidence??[],item=>inspectEvidence([...archive,...batches],[item]));
      const imageIds=[...new Set(request.images??[])];
      const chapters=collect('references',request.references??[],id=>library.read([id]));
      collect('engineering',request.engineering??[],id=>{engineering.select(id);return [];});
      collect('engineeringDetails',request.engineeringDetails??[],detail=>{engineering.inspect(detail);return [];});
      return {
        references:chapters,referenceResults:chapters.map(chapter=>({id:chapter.id,hash:chapter.hash,status:(retained.references.get(chapter.id) as {text?:string}|undefined)?.text===chapter.text?'already-provided':'loaded'})),
        evidence,
        revisions:collect<number,Revision|{version:number;source:string;hash:string}>('revisions',request.revisions??[],version=>{
          if(version===1)return [{version,source:initial.source,hash:baseHash}];
          const change=changes.find(c=>c.version===version);if(!change)throw Error(`修订版本不存在：${version}`);return [change];
        }),
        images:[...collect('images',imageIds,id=>{
          const batch=imageBatches.get(id);if(batch)return batch;
          const frame=imageFrames.get(id);if(frame)return [frame];
          throw Error(`截图批次或图片不存在：${id}`);
        }),...(request.engineering??[]).flatMap(id=>engineering.records.find(record=>record.receipt.id===id)?.images??[])],errors,
      };
    };
    const captureObservations=async(observations:contract.Observation[])=>{
      const program=task?modelPreview(task,{source}):{version:4 as const,name:design.name,config,source};
        observationReceipts=[];
        // Every changed program is tested in the default layout as well as a requested variant.
        if(batch===0){
          const baseline=observations.findIndex(isBaseline);
          if(baseline<0)observations.unshift(baselineObservation);
          else observations[baseline]=anchoredObservation(baselineObservation,observations[baseline]!);
        }
        const captures: {request:contract.Observation;id:string}[]=[];
        for(const request of observations){
          const observationKey=observationIdentity(request);
          const existing=request.replay?undefined:observed.get(observationKey);
          if(existing){observationReceipts.push({batch:existing,status:'already-observed',...(request.reason?{note:request.reason}:{})});continue;}
          const id=`${prefix}-round-${round}-observation-${++batch}`;
          observed.set(observationKey,id);captures.push({request,id});
        }
        const capturedBatches=await toolBatch(captures.map(({request,id})=>async()=>{
          const directory=`${session.directory}/${id}`;
          progress(`${task?`模型 ${task.id} 四视图`:'完整效果'}运行与截图（第 ${round} 版）`);
          const hash=sourceHash(source),revision={directory:session.directory,prefix,version:round,hash};
          let compileFailure:Evidence|undefined;
          try{compileProgram(program);checkNodeScope(program.source);}
          catch(error){
            if(!(error instanceof SyntaxError)&&!(error instanceof SourceCheckError))throw error;
            compileFailure={passed:false,kind:'program',error:String(error),note:'源码编译/静态检查失败，尚未执行；请修复当前源码后重新验证。'};
          }
          const evidence=compileFailure??await check(program,request,directory,session.signal,options.cast,{modelPreview:!!task,revision,...(!task?{layout:options.layout,playerView:selection,userRequirements}:{})});
          await session.save(id,{version:round,hash,observation:request,...(compileFailure?{evidence}:{report:`${id}/report.json`})});
          if(evidence.kind==='infrastructure')throw Error(`验证环境故障: ${evidence.error}`);
          const captured=Array.isArray(evidence.images)&&evidence.images.length?await reviewImages(directory,evidence.images,id):[];
          if(!captured.length&&(evidence.passed||!evidence.error))throw Error('评审缺少实际运行截图');
          return {id,request,captured,evidence,hash};
        }));
        for(const {id,request,captured,evidence,hash} of capturedBatches){
          imageBatches.set(id,captured);images.push(...captured);
          observationRecords.set(id,request);
          for(const image of captured)imageFrames.set(image.label.split(' · ')[0]!,image);
          batches.push({id,version:round,hash,baseline:isBaseline(request),evidence});
          observationReceipts.push({batch:id,status:'captured',...(request.reason?{note:request.reason}:{})});
        }
    };
    for(;;){
      session.signal.throwIfAborted();
      const program=task?modelPreview(task,{source}):{version:4 as const,name:design.name,config,source};
      if(needsRun){
        await checkpoint('capture');
        await captureObservations(queuedObservations.length?queuedObservations.splice(0):[observation]);
      }
      needsRun=false;
      // Registered formal-source probes are executable regression conditions,
      // not reminders the reviewer may indefinitely defer. Reuse current
      // receipts; only a new source reruns them. Independent substitute probes
      // have no recipe. Isolation skills reselect actual system identities via
      // the reviewer from current evidence instead of replaying old indices.
      if(!task&&batches.every(batch=>batch.evidence.passed)){
        const tests=engineering.snapshot(sourceHash(source)).regression.filter(test=>test.status==='source-changed'&&!test.skill);
        const results=await toolBatch(tests.map(test=>()=>executeEngineering(engineering.repeat(test.id,sourceHash(source)),program,test.id,engineering.conditions(test.id),{kind:'automatic-regression'})));
        for(const result of results)engineering.add(result);
      }
      const engineeringFailures=task?[]:engineering.snapshot(sourceHash(source)).regression
        .filter(test=>test.status==='current-source'&&!test.skill&&test.passed===false).map(test=>`${test.id}: ${test.error??'正式源码探针运行失败'}`);
      const factualChecks=task?[]:batches.map(b=>({batch:b.id,baseline:b.baseline,...evaluateUserRequirements(userRequirements,b.evidence)}));
      const requirementFailures=factualChecks.flatMap(b=>b.checks.filter(c=>c.verdict==='failure').map(c=>`${b.batch}: ${c.reason}`));
      const requirementUnknowns=userRequirements.requirements.filter(r=>!factualChecks.some(b=>b.baseline&&b.checks.some(c=>c.id===r.id&&c.verdict==='success')))
        .map(r=>`用户要求 ${r.sources.map(s=>s.quote).join(' / ')} 尚无基线运行事实证明通过；补拍或在确实无法判断时报告 insufficient。`);
      // Known runtime and explicit requirement failures take priority in review.
      const blockedByFacts=requirementFailures.length>0||engineeringFailures.length>0||batches.some(b=>!b.evidence.passed);
      const requiresCompletion=!task&&design.lifecycle==='finite',baselineComplete=batches.some(b=>b.baseline&&b.evidence.status==='finished');
      // A finite effect still needs observed natural completion before passing.
      const awaitingCompletion=requiresCompletion&&!baselineComplete;
      const comparison=compareEvidence(archive.find(b=>b.version===round-1&&b.baseline),batches.find(b=>b.baseline),baselineObservation);
      // A new source version receives a fresh working conversation. Carry the
      // actual preceding baseline pixels needed to test this revision's claims.
      const comparisonImages=comparison?.frames.flatMap(frame=>{
        const image=frame.before&&imageFrames.get(frame.before.image);return image?[image]:[];
      })??[];
      // The reviewer receives actual current pixels and adjacent-version
      // comparisons directly. ToolDialogue deduplicates them within the task.
      const comparisonCurrent=comparison?.frames.flatMap(frame=>{const image=frame.after&&imageFrames.get(frame.after.image);return image?[image]:[];})??[];
      const attached=[...new Map((focusImages??[...images,...comparisonImages,...comparisonCurrent,...engineering.images(sourceHash(source))]).map(image=>[image.label,image])).values()];
      progress(`${task?`评审模型 ${task.id}`:'评审原始需求、完整代码和效果品质'}（第 ${round} 版）`);
      await checkpoint('review');
      const submission=acceptedReview?[acceptedReview]:await structured(task?`review-model-${task.id}`:'review',task?MODEL_REVIEW_PROMPT:REVIEW_PROMPT,{
        currentTask:{kind:blockedByFacts?'repair':questions.length?'resolve-evidence':revisionChanges?.length?'verify-changes':'review',questions,
          objective:blockedByFacts?'按已确定的运行错误或违反用户招式要求的问题定位并提交因果修复，保留其余行为。运行通过不代表外观或动作满足需求，须直接核对实际玩家图。':awaitingCompletion?'有限效果尚未采到自然结束，先按生命周期补拍结束和缺少的动作阶段。running 不是失败，不为结束采样缩短招式。':questions.length?'用返回的证据解决当前问题；能定位根因就提交可运行修复，不重新调查已知事实。直接检查新增玩家证据。':revisionChanges?.length?'依据当前玩家画面和 comparison 核对实际改善、未变或退化及 preserve，再决定是否修改。修订目标须由用户原文支持。':'综合用户目标、当前代码、玩家画面与运行事实，定位缺陷并提交因果修复；全部适用目标有实际证据时才 pass。'},
        prompt,...(!task?{...(repair?{repair:{feedback:repair.feedback,authority:'玩家明确修改意见用于定位；先复测现有成品。按原始需求和本次意见修改招式，保留其余规则。场景只提供实际交互证据，关卡胜负不属于招式正确性的条件；不添加用户未要求的自动求解行为。'}}:{}),acceptanceEvidence:{userRequirements,playerView:playerView(selection),runtimeFacts:factualChecks,
          authority:'用户原文是要求；runtimeFacts 是实际观测。player 图像只能证明其当前版本、场景和时刻；诊断特写不能支持玩家视距通过。事实检查仅覆盖可编译的明确要求，不等于视觉或整招通过。'}}:{}),design:{name:design.name,lifecycle:design.lifecycle,acceptance:design.acceptance.map(({id})=>({id})),
          authority:'acceptance 仅保留修改记录可引用的标签，不是要求清单。设计自选细节不是用户硬要求；仅依据原始 prompt、当前 code 和真实证据验收。不要从标签名称推断额外要求。'},
        ...(task?{task}:{program:{version:4,name:design.name,config},runtime:NATIVE_CONTRACT,toolIndex:engineeringToolIndex}),
        code:{hash:sourceHash(source),source},revisions:{baseHash,version:round,changes:changes.map(({version,hash,reason,changes})=>({version,hash,reason,changes}))},
        revisionLedger:ledger.snapshot(changes,sourceHash(source),proofIdentities()),analysis:{sequence:analysisSequence,results:analyses.filter(record=>record.hash===sourceHash(source))},
        reviewPhase:{mode:'direct',note:'每次正式修改后重新运行并提供新版实际玩家图；新增玩家证据直接交由当前评审核对。先看图和运行事实，再核对 outcomes 并决定下一步。运行成功不等于完整需求通过。'},
        ...(!task?{engineering:{skills:skillCatalog,...engineering.snapshot(sourceHash(source)),currentFailures:engineeringFailures,note:'正式源码探针在新版基线可运行后按原条件自动复测；同源码已有结果直接复用。诊断技能按新版实际系统身份执行。先解释真实结果并复用已验证机制；历史 purpose 的设计预期不是新增要求，passed 不证明接触被触发或完整需求通过。历史用 read.engineering 取回；正式玩家验收使用 experiment 当前源码采样。'}}:{}),
        recentEngineering,references:{...referenceView(library,[...retained.references.values()],'/input/details/references'),lastRead:referenceResults},dependencies:{...packages.snapshot(),foundation:reviewFoundation,...(!task?{foundationCatalog}:{})},details:Object.fromEntries(Object.entries(retained).map(([key,items])=>[key,[...items.values()]])),reviewNotes,revisionChanges,
        batches:batches.map(b=>({...b,evidence:evidenceCard(b.evidence),access:evidenceAccess(b.evidence)})),observationReceipts,
        comparison,
        imageFocus:focusImages?.map(image=>image.label),images:[...imageBatches].map(([batch,items])=>({batch,frames:items.map(image=>image.label.split(' · ')[0])})),attachedImages:attached.map(image=>image.label.split(' · ')[0]),
      },async value=>{
        const values=Array.isArray(value)?value:[value];
        if(!values.length||values.length>1&&values.some(v=>!['read','experiment','skill','retest','analyze'].includes(v?.verdict)))throw Error('只有独立查询、补拍和工程诊断可以同次提交');
        return toolBatch(values.map(value=>async()=>{
        const result=contract.review(value,source,required,task?'model':'program');
        if(result.verdict==='analyze'){
          if(result.analysis.criterion&&!required.includes(result.analysis.criterion))throw new contract.ActionError('analysis-target','analysis.criterion 必须选当前 changes 可用的验收项 ID',['analyze']);
          analyze(result,analysisSources());return result;
        }
        if(result.verdict==='pass'||result.verdict==='revise')ledger.validate(changes,result.outcomes??[],sourceHash(source),proofIdentities(),result.verdict==='revise'?result.changes:undefined);
        if(result.verdict==='pass'){
          contract.requireReviewEvidence({runtimeErrors:batches.some(b=>!b.evidence.passed),baselineImages:batches.some(b=>b.baseline&&!!imageBatches.get(b.id)?.length),
            requiresCompletion,baselineComplete,
            ...(!task?{playerViewImages:batches.some(b=>b.baseline&&!!imageBatches.get(b.id)?.length&&hasCurrentPlayerEvidence(b.evidence,sourceHash(source),selection)),requirementFailures,requirementUnknowns,engineeringFailures}:{})});
          return result;
        }
        if(result.verdict==='insufficient')return result;
        if(contract.isEngineering(result)&&!(result.verdict==='experiment'&&'draftHash' in result.experiment.program)){engineeringActions(result,engineering,sourceHash(source));return result;}
        if('read' in result&&result.read)await packages.read(result.read.packages??[]); // Invalid requests stay in this review.
        const sampling=result.verdict==='experiment'?result.experiment.observation:'observation' in result?result.observation:undefined;
        const scenario=sampling?.scenario;
        if(scenario){
          const initial=batches.find(b=>Array.isArray(b.evidence.initial))?.evidence.initial as {id:string}[]|undefined;
          const ids=new Set(initial?.map(o=>o.id));
          for(const id of [...(scenario.placements??[]),...(scenario.moves??[])].map(p=>p.objectId).concat(scenario.cast?[scenario.cast.casterId,...(scenario.cast.targetId?[scenario.cast.targetId]:[])]:[]))
            if(!ids.has(id))throw new contract.ActionError('scene-selection',`场景对象不存在：${id}；请使用证据 initial 中的对象 id`,['experiment','read']);
        }
        if(result.verdict==='experiment'&&sampling?.samples.some(sample=>sample.diagnostic)){
          const records=batches.map(b=>b.evidence as {initial?:{id:string}[];frames?:{systems?:{index:number}[]}[];final?:{systems?:{index:number}[]}});
          const objects=new Set(records.flatMap(r=>r.initial?.map(o=>o.id)??[]));
          const systems=new Set(records.flatMap(r=>[...(r.frames??[]),...(r.final?[r.final]:[])].flatMap(frame=>frame.systems?.map(s=>s.index)??[])));
          for(const sample of sampling.samples){
            for(const id of sample.diagnostic?.hideObjects??[])if(!objects.has(id))throw new contract.ActionError('diagnostic-selection',`场景对象不存在：${id}；使用当前证据中的对象 id。`,['experiment','read']);
            for(const index of sample.diagnostic?.systems??[])if(!systems.has(index))throw new contract.ActionError('diagnostic-selection',`系统索引未在当前运行中观察到：${index}；使用当前证据中的系统 index。`,['experiment','read']);
          }
        }
        return result;
        }));
      },attached);
      acceptedReview=undefined;
      if(submission.every((r):r is contract.ReviewAction|contract.EngineeringAction|AnalysisAction=>['read','experiment','skill','retest','analyze'].includes(r.verdict))){
        const ordinary=submission.filter((r):r is contract.ReviewAction=>r.verdict==='read');
        const requested=ordinary.flatMap(result=>result.read?[read(result.read)]:[]);
        // Explicit image selection changes focus; the dialogue still retains
        // earlier evidence. A data read merely adds its corresponding images.
        if(ordinary.some(result=>result.read?.images!==undefined)){selectedImages.clear();images=[];}
        for(const result of requested)retainDetails(result);
        if(requested.length)referenceResults=requested.flatMap(result=>result.referenceResults);
        focusImages=requested.flatMap(result=>result.images);
        const engineeringJobs:(()=>Promise<EngineeringRecord>)[]=[];
        const captureRequests:contract.Observation[]=[];
        for(const result of submission){
          if(result.verdict==='analyze'){
            const record={id:`${prefix}-analysis-${++analysisSequence}`,hash:sourceHash(source),request:result.analysis,result:analyze(result,analysisSources())};
            analyses.push(record);await session.save(record.id,record);
          }else if(result.verdict==='experiment'&&'draftHash' in result.experiment.program){
            captureRequests.push(task?anchoredObservation(modelObservation(task),result.experiment.observation):result.experiment.observation);
          }else if(contract.isEngineering(result)){
            for(const {action:operation,repeatedFrom,conditions} of engineeringActions(result,engineering,sourceHash(source))){
            engineeringJobs.push(()=>executeEngineering(operation,program,repeatedFrom,conditions));
            }
          }
        }
        recentEngineering=[];
        if(captureRequests.length){
          queuedObservations=structuredClone(captureRequests);observation=captureRequests.at(-1)!;needsRun=true;
          await checkpoint('capture');
        }
        let records:EngineeringRecord[]=[];
        await toolBatch<void>([
          async()=>{records=await toolBatch(engineeringJobs);},
          ...(captureRequests.length?[async()=>{await captureObservations(captureRequests);}]:[]),
        ]);
        for(const record of records){engineering.add(record);recentEngineering.push(record.receipt.id);focusImages.push(...record.images);}
        questions=submission.map(result=>({summary:result.summary,...('read' in result&&result.read?{read:result.read}:{})}));
        reviewNotes.push(...submission.map(r=>({summary:r.summary,version:round,hash:sourceHash(source),changes:undefined})));
        if(captureRequests.length){queuedObservations=[];needsRun=false;focusImages=undefined;}
        continue;
      }
      const result=submission[0]!;
      if(result.verdict==='analyze')throw Error('未处理的证据分析');
      if('outcomes' in result&&result.outcomes?.length){ledger.record(result.outcomes);await session.save(`${prefix}-outcomes-${round}-${session.snapshot().usage.calls}`,result.outcomes);}
      // Engineering actions were handled above without changing this source.
      if(contract.isEngineering(result))throw Error('未处理的工程查询');
      if(result.verdict==='pass'||result.verdict==='insufficient')return {source,review:result,rounds:round,
        factualFailures:[...requirementFailures,...engineeringFailures,...batches.filter(b=>!b.evidence.passed).map(b=>`${b.id}: ${say('运行检查失败','Runtime check failed')}`)]};
      if(result.read)retainDetails(read(result.read));
      if(result.verdict==='revise'){
        const deferred=result.observation?.samples.some(sample=>sample.diagnostic)?{version:round,hash:sourceHash(source),observation:structuredClone(result.observation)}:undefined;
        const change=revised(source,round+1,result.summary,result.patches,result.changes);
        await session.save(revisionFile(prefix,round+1),change);changes.push(change);
        source=applyEdits(source,result.baseHash,result.patches);
        // System indices describe the old run. Retain useful times/cameras,
        // but select isolated contributions again from the new run's evidence.
        observation=ordinaryObservation(observation);
        revisionChanges=result.changes;archive.push(...batches);
        round++;batch=0;batches=[];images=[];observed.clear();selectedImages.clear();questions=[];focusImages=undefined;recentEngineering=[];reviewNotes=[];retained.evidence.clear();retained.revisions.clear();retained.errors.clear();needsRun=true;
        if(deferred)reviewNotes.push({version:round,hash:sourceHash(source),changes:undefined,
          summary:`宿主采样回执：补丁已接受，所附诊断隔离尚未执行。先用相同时刻和相机取得新版普通玩家基线；以下为旧版提交的完整诊断意图，不能把其中 systems 编号认定为新版本系统身份。依据当前 batches 的实际系统事实核对后，仍有需要再 experiment；这些意图不是已取得的图像或新增验收要求。${JSON.stringify(deferred)}`});
      }
      // Every model rerun includes all four mandatory views, even after supplemental sampling.
      if(result.observation||needsRun){
        images=[];
        observation=task?anchoredObservation(modelObservation(task),result.observation??{samples:[]}):result.observation??observation;
        if(result.verdict==='revise')observation=ordinaryObservation(observation,true);
        needsRun=true;
      }
    }
  };

  const build=async()=>{
  // Every distinct model and the single code task start independently, with the same ABI.
  // Drain all in-flight calls before exposing a failure; cancellation reaches every branch.
  modelJobs=plan.models.map(async task=>{
      if(construction)return construction.models[task.id]!;
      progress(`制作模型 ${task.id}`);
      const packages=dependencyContext(dependencies,session.signal,designPackages,{results:renderFoundation.results,path:'/input/dependencies/foundation/results'});
      const chapters=new Map(designReferences);
      const reads=await session.lookup(`build-model-${task.id}`,{prompt,design,task,runtime:MODEL_CONTRACT,references:referenceView(library,[...chapters.values()],'/input/details'),details:[...chapters.values()],dependencies:{...packages.snapshot(),foundation:renderFoundation}},async action=>{
        library.read(action.references);if('packages' in action)await packages.read(action.packages);
      });
      let referenceResults=readChapters(library,reads.flatMap(action=>action.references),chapters);
      for(;;){
        const action=await structured(`build-model-${task.id}`,MODEL_BUILD_PROMPT,{
          prompt,design,task,references:referenceView(library,[...chapters.values()],'/input/details'),referenceResults,details:[...chapters.values()],dependencies:{...packages.snapshot(),foundation:renderFoundation},
        },async value=>{
          const action=contract.modelAction(value);
          if('verdict' in action){library.read(action.references);await packages.read(action.packages??[]);}
          return action;
        });
        if('verdict' in action){referenceResults=readChapters(library,action.references,chapters);continue;}
        if(buildOnly)return action;
        const reviewed=await reviewLoop(action,modelObservation(task),task,{packages,references:chapters});
        if(reviewed.review.verdict==='insufficient')throw Error(`独立模型 ${task.id} 证据不足：${reviewed.review.summary}`);
        return reviewed;
      }
    });
  const jobs=[buildCode(),...modelJobs];
  const completed=await Promise.allSettled(jobs);
  for(const result of completed)if(result.status==='rejected')throw result.reason;
  const code=(completed[0] as PromiseFulfilledResult<contract.CodeArtifact>).value;
  const models=new Map(plan.models.map((task,index)=>[task.id,(completed[index+1] as PromiseFulfilledResult<contract.Artifact>).value]));
  progress('按环境和模型契约拼装完整代码');
  return {assembled:compose(plan,models,code,design.name),observation:code.observation};
  };
  const repairEnd=Math.max(...userRequirements.requirements.map(r=>r.seconds),5);
  const repairObservation={samples:[0,.15,.35,.6,.85,1].map(fraction=>({time:fraction*repairEnd,camera:playerView(selection).camera,reason:'复测现有招式的实际形态、运动与交互；缺证据时继续定向采样'}))};
  const resumedProgram:Program|undefined=start?{version:4,name:design.name,config:start.continuation?.input.program.config??{},source:start.source}:undefined;
  const {assembled,observation}=repairProgram?{assembled:repairProgram,observation:repairObservation}:start?{assembled:resumedProgram!,observation:start.observation}:await build();
  if(buildOnly){
    const result:BuildResult={candidate:JSON.stringify(assembled),model,design:design as contract.Design,observation,phaseTiming:{preparationMs:designStarted-started,designMs,buildMs:performance.now()-buildStarted},...session.finish(),agent:{status:'needs-review',rounds:0,reason:say('制作完成，完整成品尚未运行或进行模型视觉评审；制作期实验不能代替正式验收。','Build complete. The assembled spell has not yet run or received visual review; construction experiments do not replace acceptance.')}};
    await session.save('result',result);progress(result.agent.reason);return result;
  }
  const product=await reviewLoop(assembled,observation);
  const candidate:Program={...assembled,source:product.source};
  const result:AgentResult={candidate:JSON.stringify(candidate),model,...session.finish(),agent:{status:product.factualFailures.length?'failed':product.review.verdict==='pass'?'verified':'needs-review',review:product.review,rounds:product.rounds,factualFailures:product.factualFailures,
    reason:product.factualFailures.length?say(`事实检查失败：${product.factualFailures.join('；')}`,`Factual checks failed: ${product.factualFailures.join('; ')}`):product.review.verdict==='insufficient'?say(`证据不足：${product.review.summary}`,`Insufficient evidence: ${product.review.summary}`):say('验收通过（当前玩家视角及已观测场景）','Accepted for the current player view and observed scenarios')}};
  await session.save('result',result);progress(result.agent.reason);return result;
}
