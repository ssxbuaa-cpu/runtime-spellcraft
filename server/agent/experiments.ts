import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {compileProgram,type Program} from '../../src/runtime/program.ts';
import type {CastContext,SceneLayout} from '../../src/world/scene.ts';
import type {PlayerViewSelection} from '../../src/rendering/playerView.ts';
import type {ModelImage} from '../provider.ts';
import {observation,type Observation} from './contracts.ts';
import {checkNodeScope} from './sourceCheck.ts';
import {sourceHash} from './patch.ts';
import {verify,type Evidence,type Verifier} from './verify.ts';
import {reviewImages} from './reviewImages.ts';

export interface ExperimentRequest {purpose:string;program:Program|{draftHash:string};observation:Observation}
export interface ExperimentContext {cast?:CastContext;layout?:SceneLayout;playerView?:PlayerViewSelection;verify?:Verifier;draft?:{hash:string;program:Program}}
export interface ExperimentResult {result:Evidence;images:ModelImage[]}

/** Experiments are separate native v4 programs, never implicit draft updates. */
export function experimentRequest(value:unknown,currentHash?:string):ExperimentRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('实验需要 purpose/program/observation 对象');
  const request={...value as Record<string,unknown>};
  if(request.program===undefined&&currentHash)request.program={draftHash:currentHash};
  if(Object.keys(request).some(key=>!['purpose','program','observation'].includes(key))||typeof request.purpose!=='string'||!request.purpose.trim())throw Error('实验只接受 purpose/program/observation，purpose 必须说明要验证的工程问题');
  let program:ExperimentRequest['program'];
  if(request.program&&typeof request.program==='object'&&'draftHash' in request.program){
    const reference=request.program as Record<string,unknown>;
    if(Object.keys(reference).some(key=>!['draftHash','version'].includes(key))||'version' in reference&&reference.version!==4||typeof reference.draftHash!=='string'||!(/^[a-f0-9]{64}$/).test(reference.draftHash))throw Error('实验 program 引用接受当前 code.hash：{draftHash:code.hash}，可附 version:4，不混入 source/config');
    program={draftHash:reference.draftHash};
  }else{
    program=compileProgram(request.program).program;
    checkNodeScope(program.source,'program');
  }
  return {purpose:request.purpose,program,observation:observation(request.observation)};
}

/** Referencing accepted code avoids a second copy of the same implementation.
 * Hash checks occur both at submission and execution, before any browser work. */
export function resolveExperiment(input:ExperimentRequest,draft?:ExperimentContext['draft']):ExperimentRequest&{program:Program}{
  const request=experimentRequest(input);
  if(!('draftHash' in request.program))return request as ExperimentRequest&{program:Program};
  if(!draft||draft.hash!==request.program.draftHash)throw Error('实验 draftHash 不匹配当前可执行源码；先保存实质 draft/revise，再引用当前 code.hash');
  const program=compileProgram(draft.program).program;
  checkNodeScope(program.source,'program');
  return {...request,program};
}

/** Reuse the production browser/runtime, keeping experiment evidence out of acceptance. */
export async function runExperiment(input:ExperimentRequest,directory:string,signal:AbortSignal,context:ExperimentContext={}):Promise<ExperimentResult>{
  const request=resolveExperiment(input,context.draft);signal.throwIfAborted();
  await mkdir(directory,{recursive:true});
  const identity={kind:'construction-experiment',purpose:request.purpose,sourceHash:sourceHash(request.program.source),
    ...('draftHash' in input.program?{draftHash:input.program.draftHash}:{}),
    programHash:sourceHash(JSON.stringify(request.program)),evidenceUse:'diagnostic-only',
    measurements:'emitter.userData.probe values are generated instrumentation, not independent host assertions'};
  await writeFile(join(directory,'experiment.json'),JSON.stringify({...identity,program:request.program,observation:request.observation},null,2));
  const evidence=await (context.verify??verify)(request.program,request.observation,directory,signal,context.cast,{experiment:true,layout:context.layout,playerView:context.playerView});
  const result:Evidence={...evidence,experiment:identity,
    implementationUse:{
      verified:'仅本次源码、场景、实际采样和已执行分支；passed 只描述验证器运行，不判完整需求达成。',
      next:evidence.passed?'复用这份已运行源码中的机制与已证实参数；先核对关键数据、边界和反例是否确实被本次触发，再落实或修订正式代码。':'依据本次原始异常/失败事实修复对应代码并同条件复测；已有成功帧不证明失败分支正确。',
      transfer:'若正式代码改变算法、索引/拓扑、规模、生命周期或真实接触/质量条件，这些变化仍需运行验证。模拟输入只证明该模拟，不能代替真实场景查询与作用。',
      acceptance:'完整源码仍须普通玩家视角、实际作用、结束与用户要求验收；本结果保持 diagnostic-only。',
    }};
  // Construction failure can legitimately precede the first screenshot. Preserve
  // its exception instead of replacing it with a missing-image error.
  const images=Array.isArray(evidence.images)&&evidence.images.length?await reviewImages(directory,evidence.images,'construction-experiment'):[];
  await writeFile(join(directory,'experiment-result.json'),JSON.stringify(result,null,2));
  return {result,images};
}
