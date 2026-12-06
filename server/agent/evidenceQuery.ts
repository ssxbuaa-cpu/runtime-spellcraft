/** One JSON Pointer implementation for discovery, exact reads and analysis.
 * Addresses always refer to the decoded evidence view, never archive encoding. */
export const pointerToken=(key:string)=>key.replaceAll('~','~0').replaceAll('/','~1');
export class ToolContractError extends Error {readonly code='tool-contract-invariant';}
export interface EvidenceValue {pointer:string;value:unknown}
export interface MissingEvidence {pointer:string;matched:string;missing:string;available:{pointer:string;type:string}[];reason:string}
const kind=(value:unknown)=>Array.isArray(value)?'array':value===null?'null':typeof value;
export function evidenceFields(value:unknown,pointer=''){
  return value&&typeof value==='object'?Object.entries(value).map(([key,value])=>({pointer:pointer+'/'+pointerToken(key),type:kind(value)})):[];
}
export function queryEvidence(value:unknown,pointer:string){
  const missing:MissingEvidence[]=[];
  if(pointer!==''&&!pointer.startsWith('/'))return {values:[] as EvidenceValue[],missing:[{pointer,matched:'',missing:pointer,available:evidenceFields(value),reason:'使用 JSON Pointer；根地址为空字符串，字段地址以 / 开始。'}]};
  let selected:EvidenceValue[]=[{pointer:'',value}];
  for(const token of pointer===''?[]:pointer.slice(1).split('/').map(key=>key.replaceAll('~1','/').replaceAll('~0','~'))){
    selected=selected.flatMap(item=>{
      const fields=evidenceFields(item.value,item.pointer);
      const keys=item.value&&typeof item.value==='object'?(token==='*'?Object.keys(item.value):Object.hasOwn(item.value,token)?[token]:[]):[];
      if(!keys.length)missing.push({pointer,matched:item.pointer,missing:token,available:fields,reason:token==='*'&&Array.isArray(item.value)&&!item.value.length?'实际数组为空；该时刻没有成员。':'此地址无该字段；available 是真实可直接复用的地址。字段未被采集时需补采，不能猜值。'});
      return keys.map(key=>({pointer:item.pointer+'/'+pointerToken(key),value:(item.value as Record<string,unknown>)[key]}));
    });
  }
  return {values:selected,missing};
}
export function selectEvidence(value:unknown,pointer:string){
  const result=queryEvidence(value,pointer);
  if(result.missing.length)throw Error(`证据路径不存在：${JSON.stringify(result.missing)}`);
  return result.values;
}
/** A host representation bug is fatal to this run, never model-repair feedback. */
export function assertEvidenceCard(card:unknown,view:unknown,pointer=''){
  if(card===undefined)return;
  if(card!==null&&typeof card==='object'){
    for(const [key,value] of Object.entries(card))assertEvidenceCard(value,view,pointer+'/'+pointerToken(key));
    return;
  }
  const result=queryEvidence(view,pointer);
  if(result.missing.length||result.values.length!==1||!Object.is(result.values[0]!.value,card))
    throw new ToolContractError(`工具展示值与可查询地址不一致，实验已停止：${pointer}`);
}
