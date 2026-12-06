import {createHash} from 'node:crypto';

export interface LineEdit {op:'insert'|'replace'|'delete';startLine:number;endLine:number;oldText:string;newText:string}
export interface TextEdit {oldText:string;newText:string}
interface SourceExcerpt {startLine:number;endLine:number;text:string}
export interface PatchDiagnostic {
  pointer:string;code:'not-found'|'ambiguous';message:string;
  candidates?:{anchor:'prefix'|'suffix';matchedLength:number;source:SourceExcerpt}[];
}
export class PatchError extends Error {
  constructor(message:string,readonly diagnostics:PatchDiagnostic[]){super(message);}
}
export const sourceHash=(source:string)=>createHash('sha256').update(source).digest('hex');
function checkHash(source:string,baseHash:string){
  const expected=sourceHash(source);
  if(baseHash!==expected)throw Error(`补丁 baseHash 与当前代码不符；业务参数 /baseHash 需要当前源码哈希 ${expected}，从 input.code.hash 原样复制。修复工具自身不接受哈希；只修正业务字段，保留其他修改。`);
}
function lineSpan(source:string,at:number,length:number){
  const start=at===0?0:source.lastIndexOf('\n',at-1)+1,next=source.indexOf('\n',at+length),end=next<0?source.length:next;
  const text=source.slice(start,end),startLine=source.slice(0,start).split('\n').length;
  return {start,end,excerpt:{startLine,endLine:startLine+text.split('\n').length-1,text}};
}
/** Evidence only: an unmatched patch is never applied or corrected by approximate matching. */
function matchingEdges(source:string,text:string):NonNullable<PatchDiagnostic['candidates']>{
  const candidates:NonNullable<PatchDiagnostic['candidates']>=[];
  for(const anchor of ['prefix','suffix'] as const){
    const fragment=(length:number)=>anchor==='prefix'?text.slice(0,length):text.slice(text.length-length);
    let low=0,high=text.length;
    while(low<high){const middle=Math.ceil((low+high)/2);if(source.includes(fragment(middle)))low=middle;else high=middle-1;}
    const matched=fragment(low),at=source.indexOf(matched);
    // A partial identifier such as the v in "var" is not source evidence for
    // "vertexColors". Never suggest such a coincidental spelling match.
    const split=anchor==='prefix'?low:text.length-low;
    if(/[$\w]/.test(text[split-1]??'')&&/[$\w]/.test(text[split]??''))continue;
    if(!matched.trim()||source.indexOf(matched,at+1)>=0)continue;
    const excerpt=lineSpan(source,at,matched.length).excerpt;
    if(!candidates.some(candidate=>candidate.source.startLine===excerpt.startLine&&candidate.source.endLine===excerpt.endLine))
      candidates.push({anchor,matchedLength:low,source:excerpt});
  }
  return candidates;
}
/** Exact character edits become equivalent, nonoverlapping line patches for the journal. */
export function resolveTextEdits(source:string,baseHash:string,values:unknown[]):LineEdit[]{
  checkHash(source,baseHash);
  const diagnostics:PatchDiagnostic[]=[];
  const edits=values.flatMap((value,index)=>{
    const e=value as TextEdit;
    if(!e||Object.keys(e).sort().join(',')!=='newText,oldText'||typeof e.oldText!=='string'||!e.oldText||typeof e.newText!=='string')throw Error(`patches[${index}]: 需要非空 oldText 和字符串 newText；插入时包含唯一上下文`);
    const at=source.indexOf(e.oldText);
    if(at<0){
      const message=`patches[${index}].oldText: 当前版本未找到精确原文；请读取当前 source，保留缩进和换行`;
      diagnostics.push({pointer:`/patches/${index}/oldText`,code:'not-found',message,candidates:matchingEdges(source,e.oldText)});return [];
    }
    if(source.indexOf(e.oldText,at+1)>=0){
      const message=`patches[${index}].oldText: 匹配多处，请扩展唯一上下文`;
      diagnostics.push({pointer:`/patches/${index}/oldText`,code:'ambiguous',message});return [];
    }
    return [{index,at,end:at+e.oldText.length,newText:e.newText}];
  }).sort((a,b)=>a.at-b.at);
  if(diagnostics.length)throw new PatchError(diagnostics.map(item=>item.message).join('\n'),diagnostics);
  for(let i=1;i<edits.length;i++)if(edits[i]!.at<edits[i-1]!.end)
    throw Error(`patches[${edits[i-1]!.index}] 与 patches[${edits[i]!.index}] 的原文字符范围重叠，请合并为一个补丁`);
  const replaceSpan=(start:number,end:number)=>{
    let result='',cursor=start;
    for(const edit of edits){
      if(edit.at<start||edit.end>end)continue;
      result+=source.slice(cursor,edit.at)+edit.newText;cursor=edit.end;
    }
    return result+source.slice(cursor,end);
  };
  let spans=edits.map(edit=>{const {start,end}=lineSpan(source,edit.at,edit.end-edit.at);return {start,end};});
  // Expanding adjacent character edits can touch the same line. Merge their
  // journal spans only after checking the original character ranges above.
  for(;;){
    const merged:typeof spans=[];
    for(const span of spans.sort((a,b)=>a.start-b.start)){
      const previous=merged.at(-1);
      if(previous&&span.start<=previous.end)previous.end=Math.max(previous.end,span.end);
      else merged.push({...span});
    }
    spans=merged;
    const empty=spans.find(span=>replaceSpan(span.start,span.end)==='');
    if(!empty)break;
    // A legacy line delete removes its separator too. Include a neighbouring
    // line when the requested character replacement instead leaves a blank line.
    if(empty.end<source.length){const next=source.indexOf('\n',empty.end+1);empty.end=next<0?source.length:next;}
    else if(empty.start>0)empty.start=empty.start===1?0:source.lastIndexOf('\n',empty.start-2)+1;
    else throw Error('修改后代码不能为空');
  }
  const patches:LineEdit[]=spans.map(span=>{
    const oldText=source.slice(span.start,span.end),startLine=source.slice(0,span.start).split('\n').length;
    return {op:'replace',startLine,endLine:startLine+oldText.split('\n').length-1,oldText,newText:replaceSpan(span.start,span.end)};
  });
  const result=applyEdits(source,baseHash,patches);
  if(result!==replaceSpan(0,source.length))throw Error('内部补丁转换未保持精确字符替换结果');
  return patches;
}

/** All coordinates refer to the same immutable source. Validate before applying atomically. */
export function applyEdits(source:string,baseHash:string,values:unknown[]):string{
  checkHash(source,baseHash);
  const lines=source.split('\n'),edits:LineEdit[]=[];
  for(const value of values){
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('补丁必须为对象');
    const e=value as LineEdit,keys=['op','startLine','endLine','oldText','newText'];
    if(Object.keys(e).length!==keys.length||keys.some(k=>!(k in e))||!['insert','replace','delete'].includes(e.op)||!Number.isInteger(e.startLine)||!Number.isInteger(e.endLine)||typeof e.oldText!=='string'||typeof e.newText!=='string')throw Error('无效行级补丁');
    if(e.op==='insert'){
      if(e.startLine<1||e.startLine>lines.length+1||e.endLine!==e.startLine||e.oldText!==''||!e.newText)throw Error('insert 在 startLine 之前插入；末尾用总行数+1，endLine=startLine，oldText为空');
    }else{
      if(e.startLine<1||e.endLine<e.startLine||e.endLine>lines.length||lines.slice(e.startLine-1,e.endLine).join('\n')!==e.oldText)throw Error('替换/删除行范围或 oldText 与原文不符');
      if(e.op==='delete'?e.newText!=='':!e.newText)throw Error('delete 的 newText 必须为空，replace 必须非空');
    }
    edits.push(e);
  }
  edits.sort((a,b)=>a.startLine-b.startLine);
  for(let i=1;i<edits.length;i++)if(edits[i]!.startLine<=edits[i-1]!.endLine)throw Error('补丁重叠或插入位置歧义，请合并为一个补丁');
  for(const e of edits.reverse())lines.splice(e.startLine-1,e.op==='insert'?0:e.endLine-e.startLine+1,...(e.op==='delete'?[]:e.newText.split('\n')));
  const result=lines.join('\n');if(!result.trim())throw Error('修改后代码不能为空');
  if(values.length&&result===source)throw Error('补丁未改变代码');
  return result;
}
