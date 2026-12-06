/** CLI runs have no deadline; Ctrl+C/termination propagates to requests and probes. */
export function processCancellation(){
  const controller=new AbortController();
  for(const name of ['SIGINT','SIGTERM'] as const)process.once(name,()=>controller.abort(new Error(`用户取消：${name}`)));
  return controller.signal;
}
