import type {Observation} from './contracts.ts';
export interface RunReport {
  status:string;error?:string;elapsed:number;invalid:number;firstInvalid?:unknown;peakParticles:number;
  initialStats:{bodies:number;colliders:number};
  cleanup:{visuals:number;batches:number;stats:{bodies:number;colliders:number}};
  initial?:unknown[];frames?:{time?:number;objects?:unknown[]}[];final?:{time?:number;objects?:unknown[]};
}
/** Scene state is observed at supplied snapshots, not at every physics step. */
function sampledSceneFinite(report:RunReport){
  let invalid=0,snapshots=0,objects=0,firstInvalid:unknown;
  const inspect=(items:unknown[]|undefined,sample:{source:string;time?:number;frame?:number})=>{
    if(!Array.isArray(items))return;
    snapshots++;
    items.forEach((item,objectIndex)=>{
      objects++;const object=item as Record<string,any>|null;
      const check=(field:string,value:unknown[])=>{
        if(value.every(Number.isFinite))return;
        invalid++;firstInvalid??={...sample,objectIndex,...(typeof object?.id==='string'?{objectId:object.id}:{}),field,
          value:value.map(value=>typeof value==='number'&&Number.isFinite(value)||value===null?value:String(value))};
      };
      for(const [field,vector] of [['position',object?.position],['forward',object?.forward],['bounds.min',object?.bounds?.min],['bounds.max',object?.bounds?.max]] as const){
        check(field,[vector?.x,vector?.y,vector?.z]);
      }
      // The caster has no health field; a present nonfinite health is invalid.
      if(object?.health!==undefined)check('health',[object.health]);
    });
  };
  inspect(report.initial,{source:'initial',time:0});
  report.frames?.forEach((frame,index)=>inspect(frame.objects,{source:'frame',frame:index,time:frame.time}));
  if(report.final)inspect(report.final.objects,{source:'final',time:report.final.time});
  return snapshots?{id:'sceneFinite',passed:invalid===0,actual:invalid,expected:0,snapshots,objects,
    scope:'initial, supplied sampled frames and final only; not every fixed step',...(firstInvalid?{firstInvalid}:{})}:undefined;
}
/** Every deterministic rejection carries its actual value and acceptance bound. */
export function assessRun(report:RunReport,observation:Observation,errors:string[]){
  const sceneFinite=sampledSceneFinite(report);
  const checks=[
    {id:'executionStatus',passed:['finished','running'].includes(report.status),actual:report.status,expected:['finished','running']},
    {id:'observation',passed:report.status==='finished'||report.elapsed+1e-8>=Math.max(...observation.samples.map(s=>s.time)),actual:report.elapsed,expected:{sampleThrough:Math.max(...observation.samples.map(s=>s.time)),orNaturalCompletion:true}},
    {id:'finite',passed:report.invalid===0,actual:report.invalid,expected:0,...(report.firstInvalid?{firstInvalid:report.firstInvalid}:{})},
    ...(sceneFinite?[sceneFinite]:[]),
    {id:'forcedVisualCleanup',passed:report.cleanup.visuals===0&&report.cleanup.batches===0,actual:{visuals:report.cleanup.visuals,batches:report.cleanup.batches},expected:{visuals:0,batches:0}},
    {id:'forcedPhysicsCleanup',passed:report.cleanup.stats.bodies===report.initialStats.bodies&&report.cleanup.stats.colliders===report.initialStats.colliders,actual:{bodies:report.cleanup.stats.bodies,colliders:report.cleanup.stats.colliders},expected:report.initialStats},
    {id:'executionErrors',passed:!report.error&&!errors.length,actual:[...(report.error?[report.error]:[]),...errors],expected:[]}
  ];
  // No emission may be the designed response to a missing target. The semantic
  // review judges it against the cast context and criteria, not a universal >0 rule.
  return {passed:checks.every(c=>c.passed),observation,naturalCompletion:{observed:report.status==='finished',status:report.status,elapsed:report.elapsed,note:'cleanup/forced*Cleanup 是采样后宿主强制释放的结果，不能证明自然结束。'},particleActivity:{peakParticles:report.peakParticles,requiresSemanticReview:true},checks,failedChecks:checks.filter(c=>!c.passed)};
}
