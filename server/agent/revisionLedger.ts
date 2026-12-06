import type {Revision} from './revisions.ts';
import {ActionError} from './contracts.ts';

export interface RevisionOutcome {version:number;change:number;status:'improved'|'unchanged'|'regressed'|'unresolved';evidence:string[];reason:string}
export interface EvidenceIdentity {id:string;hash:string;diagnosticFor?:string}
/** Interpretations are explicitly model conclusions, never host measurements. */
export class RevisionLedger {
  constructor(readonly outcomes:RevisionOutcome[]=[]){ }
  pending(changes:readonly Revision[]){return changes.flatMap(revision=>(revision.changes??[]).flatMap((claim,change)=>
    this.outcomes.some(outcome=>outcome.version===revision.version&&outcome.change===change)?[]:[{version:revision.version,change,hash:revision.hash,...claim}]));}
  diagnosticRequirements(changes:readonly Revision[],hash:string,evidence:readonly EvidenceIdentity[]){
    const claims=this.pending(changes);
    return [...new Set(claims.map(claim=>claim.criterion))].map(criterion=>({criterion,
      when:'if-repeating-without-improvement',
      analyses:evidence.filter(item=>item.hash===hash&&item.diagnosticFor===criterion).map(item=>item.id),
      instruction:'需要修改此目标且触发 when 时，先取得针对该 criterion+question 的实测分析；独立目标同批 analyze。outcomes 引用对应当前源码分析 id。'}));
  }
  validate(changes:readonly Revision[],outcomes:RevisionOutcome[],hash:string,evidence:readonly EvidenceIdentity[],next?:Revision['changes']){
    const pending=this.pending(changes),keys=new Set<string>();
    for(const outcome of outcomes){
      const key=`${outcome.version}/${outcome.change}`;
      if(keys.has(key)||!pending.some(item=>item.version===outcome.version&&item.change===outcome.change))throw new ActionError('revision-outcome','outcomes 只填写 revisionLedger.pending 中尚未核对的修订项，每项一次',['read','analyze','experiment']);
      keys.add(key);
      if(!outcome.evidence.length||outcome.evidence.some(id=>!evidence.some(item=>item.id===id&&item.hash===hash)))throw new ActionError('revision-evidence','修订结论必须引用当前源码的实际批次或分析 id，历史结果不能证明新版',['analyze','experiment']);
    }
    if(pending.some(item=>!keys.has(`${item.version}/${item.change}`)))throw new ActionError('revision-outcome-missing','再次修改或通过前，必须用 outcomes 核对上次每项预期及保护项；先读 revisionLedger.pending 和实际比较，不把预期当实测结论',['analyze','experiment','read','revise','pass']);
    const missing=new Set<string>();
    for(const outcome of outcomes.filter(item=>item.status!=='improved')){
      const claim=pending.find(item=>item.version===outcome.version&&item.change===outcome.change)!;
      if(next?.some(change=>change.criterion===claim.criterion)&&!outcome.evidence.some(id=>evidence.some(item=>item.id===id&&item.diagnosticFor===claim.criterion&&item.hash===hash)))
        missing.add(claim.criterion);
    }
    if(missing.size)throw new ActionError('diagnosis-required',
      `这些目标缺少所需诊断，不能继续猜改：${[...missing].join('、')}。这是本次拟议修改的全部缺项；按 revisionLedger.diagnosticRequirements 一次并列 analyze，填写各自 criterion+question，再在 outcomes 引用当前源码分析 id。缺实际数据才补采。`,
      ['analyze','experiment','skill'],{missingCriteria:[...missing],requirements:this.diagnosticRequirements(changes,hash,evidence)});
  }
  record(outcomes:RevisionOutcome[]){this.outcomes.push(...structuredClone(outcomes));}
  snapshot(changes:readonly Revision[],hash='',evidence:readonly EvidenceIdentity[]=[]){return {pending:this.pending(changes),outcomes:this.outcomes,
    currentEvidence:evidence.filter(item=>item.hash===hash),
    diagnosticRequirements:this.diagnosticRequirements(changes,hash,evidence),
    authority:'outcomes 是有引用的模型推断；原始测量独立保留。改善不是全目标通过。生成修改前先检查 diagnosticRequirements 的全部拟改目标；满足 when 且 analyses 为空时同批补齐，避免写完整修改后才逐项发现前提。任意工程实验不自动充当诊断；不设修复次数上限。'};}
}
