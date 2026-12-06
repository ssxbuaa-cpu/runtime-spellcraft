/** Start every independent operation, then drain the whole batch before exposing
 * a failure. Results keep submission order even when execution finishes out of order. */
export async function toolBatch<T>(operations:readonly (()=>Promise<T>)[]):Promise<T[]>{
  const completed=await Promise.allSettled(operations.map(operation=>Promise.resolve().then(operation)));
  const failure=completed.find(result=>result.status==='rejected');
  if(failure?.status==='rejected')throw failure.reason;
  return completed.map(result=>(result as PromiseFulfilledResult<T>).value);
}
