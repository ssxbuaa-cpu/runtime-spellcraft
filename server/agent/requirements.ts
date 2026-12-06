import {FIXED_STEP} from '../../src/runtime/Runtime.ts';
import {responseLocale} from '../../src/i18n/language.ts';
import {translateHost} from '../../src/i18n/translate.ts';

export interface RequirementSource {origin:'user';quote:string;start:number;end:number}
/** Sentence boundaries include English periods, but never the dot in 2.5. */
function sentences(prompt:string){
  const abbreviationDots=new Set<number>();
  for(const match of prompt.matchAll(/\b(?:e\.g\.|i\.e\.)/gi))for(let j=0;j<match[0].length;j++)if(match[0][j]==='.')abbreviationDots.add(match.index!+j);
  const spans:{start:number;end:number}[]=[];let start=0;
  for(let i=0;i<prompt.length;i++){
    const char=prompt[i]!;
    if(/[。！？!?；;\r\n]/u.test(char)||char==='.'&&!abbreviationDots.has(i)&&!(/\d/.test(prompt[i-1]??'')&&/\d/.test(prompt[i+1]??''))){
      if(i>start)spans.push({start,end:i});start=i+1;
    }
  }
  if(start<prompt.length)spans.push({start,end:prompt.length});
  return spans;
}
/** Source anchors, not an inferred checklist: no new subject, number or rule.
 * Whole prompt/sentences retain scope; clauses permit focused citations. */
export function requirementAnchors(prompt:string):({id:string}&RequirementSource)[]{
  const spans=new Map<string,{start:number;end:number}>();
  const add=(start:number,end:number)=>{while(start<end&&/\s/u.test(prompt[start]!))start++;while(end>start&&/\s/u.test(prompt[end-1]!))end--;if(end>start)spans.set(`${start}:${end}`,{start,end});};
  add(0,prompt.length);
  for(const sentence of sentences(prompt)){
    add(sentence.start,sentence.end);
    for(const match of prompt.slice(sentence.start,sentence.end).matchAll(/[^，,]+/gu))add(sentence.start+match.index!,sentence.start+match.index!+match[0].length);
  }
  return [...spans.values()].map(({start,end})=>({id:`user:${start}:${end}`,origin:'user',quote:prompt.slice(start,end),start,end}));
}
export interface CompletionRequirement {id:'user-completion';kind:'complete-by';seconds:number;sources:RequirementSource[]}
export interface UserRequirements {
  protocol:'user-runtime-requirements-v1';
  requirements:CompletionRequirement[];
  unresolved:{source:RequirementSource;reason:string}[];
  scope:string;
  anchors:ReturnType<typeof requirementAnchors>;
}
export type FactVerdict='success'|'failure'|'insufficient';
function secondsValue(text:string){
  if(/^\d+(?:\.\d+)?$/.test(text))return Number(text);
  if(/^[a-z\s-]+$/i.test(text))return englishNumber(text);
  const digits:Record<string,number>={'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  const units:Record<string,number>={'十':10,'百':100,'千':1000};
  const [integer,fraction]=text.split('点');let result=0,current=0,lastUnit=Infinity;
  if(!integer)return NaN;
  if(/^[零〇一二两三四五六七八九]+$/.test(integer)){
    if(fraction!==undefined&&(!fraction||[...fraction].some(char=>!Object.hasOwn(digits,char))))return NaN;
    return Number([...integer].map(char=>digits[char]).join('')+(fraction?'.'+[...fraction].map(char=>digits[char]).join(''):''));
  }
  for(const char of integer){
    if(Object.hasOwn(digits,char))current=digits[char]!;
    else if(units[char]&&units[char]!<lastUnit){result+=(current||1)*units[char]!;current=0;lastUnit=units[char]!;}
    else return NaN;
  }
  if(fraction!==undefined&&(!fraction||[...fraction].some(char=>!Object.hasOwn(digits,char))))return NaN;
  return result+current+(fraction?Number('0.'+[...fraction].map(char=>digits[char]).join('')):0);
}
/** A strict number grammar avoids interpreting malformed word sequences. */
function englishNumber(text:string):number{
  const small=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
  const tens=['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
  const [whole,fraction,...extra]=text.toLowerCase().trim().split(/\s+point\s+/);
  if(extra.length)return NaN;
  const words=whole!.replaceAll('-',' ').split(/\s+/);
  const underHundred=(parts:string[]):number=>{
    if(parts.length===1&&small.includes(parts[0]!))return small.indexOf(parts[0]!);
    const ten=tens.indexOf(parts[0]!);
    if(ten>=0&&(parts.length===1||parts.length===2&&small.indexOf(parts[1]!)>0&&small.indexOf(parts[1]!)<10))return (ten+2)*10+(parts.length===2?small.indexOf(parts[1]!):0);
    return NaN;
  };
  const group=(parts:string[]):number=>{
    if(parts[1]!=='hundred')return underHundred(parts);
    const digit=small.indexOf(parts[0]!);if(digit<1||digit>9)return NaN;
    const tail=parts.slice(parts[2]==='and'?3:2);
    if(parts.at(-1)==='and')return NaN;
    return digit*100+(tail.length?underHundred(tail):0);
  };
  const thousand=words.indexOf('thousand');
  const head=thousand<0?0:group(words.slice(0,thousand));
  const tail=thousand<0?words:words.slice(thousand+1+(words[thousand+1]==='and'?1:0));
  if(thousand>=0&&(!head||words.at(-1)==='and'))return NaN;
  const integer=head*1000+(tail.length?group(tail):0);
  if(fraction===undefined)return integer;
  const decimals=fraction.split(/\s+/).map(word=>small.indexOf(word));
  return decimals.some(n=>n<0||n>9)?NaN:integer+Number('0.'+decimals.join(''));
}
export interface RequirementCheck {
  id:string;kind:'complete-by';verdict:FactVerdict;requirement:CompletionRequirement;
  actual:{status?:string;elapsed?:number;naturalCompletion?:unknown};
  expected:{naturalCompletion:true;seconds:number;fixedStepTolerance:number;latest:number};
  reason:string;
}

/** Deliberately narrow grammar, not a general natural-language requirement
 * extractor. Only an unqualified whole-effect completion clause is executable.
 * In particular, implementation choices/design acceptance are never inputs. */
export function compileUserRequirements(prompt:string):UserRequirements {
  const say=(zh:string,en:string)=>responseLocale(prompt)==='zh-CN'?zh:en;
  const matched:{seconds:number;source:RequirementSource}[]=[],unresolved:UserRequirements['unresolved']=[];
  for(const sentence of sentences(prompt))for(const clause of prompt.slice(sentence.start,sentence.end).matchAll(/[^，,]+/gu)){
    const start=sentence.start+clause.index!;
    const source:RequirementSource={origin:'user',quote:clause[0],start,end:start+clause[0].length};
    const text=clause[0].trim();
    const preceding=prompt.slice(sentence.start,start);
    const sentenceTail=prompt.slice(source.end,sentence.end);
    const conditionalContext=/(?:如果|假如|假设|若|否则|建议|可选|例如|比如|或者|不要求|无需|不用|并非|不是|\be\.g\.|\b(?:if|unless|when|once|after|before|until|otherwise|optional|optionally|alternatively|perhaps|suggest|suggested|example|or|not|required to)\b)/i.test(preceding+sentenceTail);
    // Exact clause matching excludes local subjects (e.g. charging), conditions,
    // negations, relative phase clocks, suggestions, and quoted alternatives.
    const chinese=/^(?:(?:(?:整个|整体|全部)?(?:招式|效果|程序|施放|施法)|整招)\s*)?(?:(?:必须|应当|应该|需要|应|要)\s*)?(?:在\s*)?([零〇一二两三四五六七八九十百千点\d.]+)\s*秒\s*内\s*(?:自然)?(?:结束|消散)\s*$/.exec(text);
    const english=/^(?:(?:the\s+)?(?:whole\s+|entire\s+)?(?:spell|effect|program)\s+)?(?:(?:must|should|shall|needs? to|has to)\s+)?(?:naturally\s+)?(?:end|finish|complete|disappear|dissipate|fade out|be (?:finished|complete|over))(?:\s+naturally)?\s+(?:within|in|by|no later than|in at most)\s+(\d+(?:\.\d+)?|[a-z]+(?:[ -]+[a-z]+)*?)\s*(?:seconds?|secs?|s)$/i.exec(text);
    const match=chinese??english,seconds=match?secondsValue(match[1]!):undefined;
    // A bare time clause followed by another action may close only a preceding
    // phase. Without an explicit whole-effect subject, leave that scope open.
    const explicitSubject=/^(?:(?:整个|整体|全部)?(?:招式|效果|程序|施放|施法)|整招|(?:the\s+)?(?:whole\s+|entire\s+)?(?:spell|effect|program)\b)/i.test(text);
    // An omitted subject can refer back to a named phase, or use the clock of
    // the previous event. These are grammatical scope cues, not effect classes.
    const localContext=/(?:阶段|步骤|环节|过程|\bphase\b|\bstage\b|\bstep\b|\bprocess\b)/i.test(preceding)||/(?:后|起|开始时|结束时)\s*[，,]\s*$/.test(preceding);
    const ambiguousContext=conditionalContext||(!explicitSubject&&(!!sentenceTail.trim()||localContext));
    if(seconds!==undefined&&Number.isFinite(seconds)&&seconds>=0&&!ambiguousContext){matched.push({seconds,source});continue;}
    if(/(?:秒|\b(?:seconds?|secs?|s)\b)/i.test(text)&&/(?:结束|消散|\b(?:end|finish|complete|over|disappear|dissipate|fade)\b)/i.test(text)){
      unresolved.push({source,reason:say('未匹配无条件的整招结束期限；保留原文交由语义取证，不把局部阶段、条件或建议转为硬要求。','No unqualified whole-spell deadline matched. Local phases, conditions and suggestions remain for semantic review.')});
    }
  }
  const values=[...new Set(matched.map(item=>item.seconds))];
  if(values.length>1){
    unresolved.push(...matched.map(item=>({source:item.source,reason:say('原始需求含不同结束期限，不能确定哪一项是权威约束。','Conflicting deadlines in the original request; no authoritative deadline can be selected.')})));
  }
  return {protocol:'user-runtime-requirements-v1',
    anchors:requirementAnchors(prompt),
    requirements:values.length===1?[{id:'user-completion',kind:'complete-by',seconds:values[0]!,sources:matched.map(item=>item.source)}]:[],
    unresolved,
    scope:responseLocale(prompt)==='zh-CN'?'支持阿拉伯、中文及英文数字秒数，独立无条件的整招结束句；局部阶段、相对时钟、条件、建议、冲突数字保留待语义取证。未编译不代表没有要求。期限只约束招式行为，不限制制作或验证时间。':'Supports numeric, Chinese and English-word seconds in standalone unconditional whole-spell completion clauses. Local stages, relative clocks, conditions, suggestions and conflicts remain for semantic review. Uncompiled text still contains requirements. Deadlines constrain spell behaviour, never generation or verification time.'};
}

/** Assess actual runtime lifecycle facts. A single fixed simulation step is the
 * documented quantization tolerance, never an execution timeout or a cleanup.
 * Empty checks explicitly do not claim that the spell meets the user request. */
export function evaluateUserRequirements(requirements:UserRequirements,report:{status?:unknown;elapsed?:unknown;naturalCompletion?:unknown}){
  const status=typeof report.status==='string'?report.status:undefined;
  const elapsed=typeof report.elapsed==='number'&&Number.isFinite(report.elapsed)&&report.elapsed>=0?report.elapsed:undefined;
  const natural=report.naturalCompletion as {observed?:unknown;elapsed?:unknown;status?:unknown}|undefined;
  const checks:RequirementCheck[]=requirements.requirements.map(requirement=>{
    const latest=requirement.seconds+FIXED_STEP;
    const expected={naturalCompletion:true as const,seconds:requirement.seconds,fixedStepTolerance:FIXED_STEP,latest};
    let verdict:FactVerdict='insufficient',reason='缺少可信的运行状态/模拟时间，不能从源码或强制清理推断自然完成。';
    const coherent=!natural||(natural.observed===(status==='finished')&&natural.status===status&&natural.elapsed===elapsed);
    if(elapsed!==undefined&&coherent&&status==='finished'){
      verdict=elapsed<=latest+1e-8?'success':'failure';
      reason=verdict==='success'?'已观察到整招在用户期限加一个固定步容差内自然结束。':'已自然结束，但实际时刻超过用户期限加一个固定步容差。';
    }else if(elapsed!==undefined&&coherent&&status==='running'){
      verdict=elapsed>latest+1e-8?'failure':'insufficient';
      reason=verdict==='failure'?'模拟时刻已超过用户结束期限及固定步容差，招式仍在运行。':'目前采样只证明仍在运行，需继续观察自然结束；这不是超时失败。';
    }
    return {id:requirement.id,kind:requirement.kind,verdict,requirement,actual:{status,elapsed,...(natural?{naturalCompletion:natural}:{})},expected,reason:translateHost(reason,responseLocale(requirements.anchors[0]?.quote??''))};
  });
  const verdict:FactVerdict=checks.some(check=>check.verdict==='failure')?'failure':checks.length&&checks.every(check=>check.verdict==='success')?'success':'insufficient';
  return {protocol:requirements.protocol,applicable:checks.length>0,verdict,checks,
    note:responseLocale(requirements.anchors[0]?.quote??'')==='zh-CN'?'此结果仅覆盖列出的可确定性验证要求，不是整体语义或视觉通过。unresolved 原文仍需语义取证；取消、错误与缺失数据不冒充完成。':'This result covers only the listed deterministic checks, not overall semantic or visual acceptance. Unresolved text still needs semantic review; cancellation, errors and missing data do not count as completion.'};
}
