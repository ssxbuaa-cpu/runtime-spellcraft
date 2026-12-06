import {compileProgram,type Program} from './program.ts';
import type {VisualEffects} from '../world/VisualEffects.ts';
import type {CastContext} from '../world/scene.ts';
export interface Instance {id:string;program:Program;cast?:CastContext;status:'running'|'finished'|'cancelled'|'error';elapsed:number;error?:string}
export const FIXED_STEP=1/60;
/** Host lifecycle and one clock only. All effect logic is native Quarks code. */
export class Runtime {
  readonly instances=new Map<string,Instance>();
  onStep?:()=>void;
  onTrace?:(line:string)=>void;
  /** A game can keep its physical world alive between casts. Lab playback remains isolated. */
  continuousWorld=false;
  private sequence=0;
  private ticks=0;
  private accumulator=0;
  private isPaused=true;
  constructor(readonly visuals:VisualEffects){}
  get paused(){return this.isPaused;}
  set paused(value:boolean){this.isPaused=value;this.clearAccumulator();}
  clearAccumulator(){this.accumulator=0;}
  validate(input:unknown){return compileProgram(input);}
  start(input:unknown,cast?:CastContext,options:{preserveWorld?:boolean}={}){
    const {program}=this.validate(input);this.stopAll();this.instances.clear();this.ticks=0;
    const id=`run-${++this.sequence}`,run:Instance={id,program,status:'running',elapsed:0};this.instances.set(id,run);
    try{if(!options.preserveWorld)this.visuals.world?.reset();run.cast=this.visuals.world?.beginCast(cast);this.visuals.create(id,program);this.onTrace?.(`${id}: started`);}
    catch(e){this.fail(run,e);}
    return id;
  }
  private fail(run:Instance,e:unknown){run.status='error';run.error=e instanceof Error?e.message:String(e);this.visuals.reset();this.visuals.world?.endRun();this.onTrace?.(`${run.id}: ${run.error}`);}
  step(){
    const run=[...this.instances.values()].find(r=>r.status==='running');
    if(!run){if(this.continuousWorld){this.visuals.world?.step(FIXED_STEP);this.onStep?.();}return;}
    try{
      this.visuals.world?.step(FIXED_STEP);this.visuals.step(FIXED_STEP);run.elapsed=++this.ticks*FIXED_STEP;
      if(this.visuals.finished(run.id)){run.status='finished';this.visuals.reset();this.visuals.world?.endRun();this.onTrace?.(`${run.id}: finished`);}
    }catch(e){this.fail(run,e);}
    this.onStep?.();
  }
  advance(delta:number){
    if(this.paused||!Number.isFinite(delta)||delta<=0)return 0;
    this.accumulator+=Math.min(delta,FIXED_STEP*5);let steps=0;
    while(this.accumulator+1e-12>=FIXED_STEP&&steps<5){this.step();this.accumulator=Math.max(0,this.accumulator-FIXED_STEP);steps++;}
    return steps;
  }
  stopAll(){for(const run of this.instances.values())if(run.status==='running')run.status='cancelled';this.visuals.reset();this.visuals.world?.endRun();this.clearAccumulator();}
  reset(restoreLayout=false){this.stopAll();this.visuals.world?.reset(restoreLayout);this.instances.clear();this.ticks=0;this.paused=true;}
}
