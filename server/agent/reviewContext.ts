type Data=Record<string,any>;
const pick=(value:Data,keys:readonly string[])=>Object.fromEntries(keys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
/** Select exact working fields by task, not by token count. The session journals
 * the complete business state, and evidence tools address the immutable reports.
 * No model summary, truncated source, sampled timeline or invented measurement. */
export function reviewWorkingState(wrapper:unknown):unknown{
  const root=wrapper as {input?:Data},input=root?.input;
  if(!input||!Array.isArray(input.batches)||!input.engineering)return wrapper;
  const query=input.currentTask?.kind==='resolve-evidence';
  const frameKeys=['index','time','requestedTime','status','role','diagnostic','reason'];
  const systemKeys=query?['index','name','count']:['index','name','count','worldSpace','visualBounds','statistics'];
  const frame=(value:Data)=>({...pick(value,query?frameKeys:[...frameKeys,'foregroundPixels']),
    ...(Array.isArray(value.systems)?{systems:value.systems.map((system:Data)=>pick(system,systemKeys))}:{})});
  const batches=input.batches.map((batch:Data)=>({...batch,evidence:{
    ...pick(batch.evidence,['passed','status','kind','error','errors','elapsed','sourceHash','artifactHash','initial','cast','scenario','actions','pendingMoves','cleanup','naturalCompletion','sceneMotion','invalid','firstInvalid','failedChecks']),
    ...(Array.isArray(batch.evidence.frames)?{frames:batch.evidence.frames.map(frame)}:{}),
    ...(batch.evidence.final?{final:{...frame(batch.evidence.final),...pick(batch.evidence.final,['events','objects'])}}:{})},
    availability:'按 access 查询完整同版本报告；这里仅选择当前任务的精确字段，未附字段不是没有测量。read.evidence 可取原始帧/系统，analyze 可批量取值与计算。'}));
  const selected=new Set([...(input.engineering.selected??[]),...(input.recentEngineering??[])]);
  const engineering={...input.engineering,results:(input.engineering.results??[]).map((receipt:Data)=>selected.has(receipt.id)?receipt:{
    ...receipt,result:{...pick(receipt.result,['passed','status','kind','error','errors','sourceHash','artifactHash','experiment']),
      ...(receipt.result.diagnosis?{diagnosis:pick(receipt.result.diagnosis,['skill','questions','interpretation'])}:{})},
    availability:'完整测量已归档；直接按 access analyze，或 read.engineeringDetails 取精确路径，read.engineering 取全文及图片。'})};
  // DeepSeek caches prefixes. Place exact, stable task facts before changing
  // questions and receipts, so a query does not invalidate the entire prefix.
  const stableKeys=['prompt','program','runtime','toolIndex','design','code','dependencies','details'];
  const dynamic=Object.fromEntries(Object.entries(input).filter(([key])=>!stableKeys.includes(key)));
  return {...root,input:{...pick(input,stableKeys),...dynamic,batches,engineering,workingContext:{kind:query?'tool-results':'review',
    note:'原始需求、当前源码、当前玩家证据、修订账本和本批精确工具结果均在本请求。报告全文按 id/pointer 读取；不需要再问模型如何解码归档。所有时间点和系统身份保留，未展示的字段不表示不存在；原始业务状态、消息与 PNG 完整归档。'}}};
}
