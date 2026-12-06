import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import type {Program} from '../../src/runtime/program.ts';
import type {Observation} from './contracts.ts';
import type {CastContext,SceneLayout} from '../../src/world/scene.ts';
import type {RevisionRef} from './revisions.ts';
import type {PlayerViewSelection} from '../../src/rendering/playerView.ts';
import type {UserRequirements} from './requirements.ts';
export interface Evidence { passed:boolean; status?:string; error?:string; [key:string]:unknown }
export interface ProbeOptions {modelPreview?:boolean;experiment?:boolean;revision?:RevisionRef;layout?:SceneLayout;playerView?:PlayerViewSelection;userRequirements?:UserRequirements}
export type Verifier=(program:Program,observation:Observation,directory:string,signal:AbortSignal,cast?:CastContext,options?:ProbeOptions)=>Promise<Evidence>;
export const verify:Verifier=(program,observation,directory,signal,cast,options)=>runProbe({...(options?.revision?{revision:options.revision}:{program}),observation,cast,options:{modelPreview:options?.modelPreview,experiment:options?.experiment,layout:options?.layout,playerView:options?.playerView,userRequirements:options?.userRequirements}},directory,signal);
export const verifyEnvironment=(directory:string,signal:AbortSignal)=>runProbe({preflight:true},directory,signal);

function infrastructure(error:unknown):Evidence{
  const details=error instanceof Error?error.message:String(error);
  const permission=/\b(?:EPERM|EACCES)\b/.test(details);
  return {passed:false,kind:'infrastructure',error:permission
    ? `本地验证进程启动被拒绝（${details}）。请停止当前实验台，从允许启动子进程的终端重新运行 npm run dev；若仍被拒绝，检查系统安全软件对 Node/Chromium 的限制。这不是模型或生成代码错误。`
    : `本地验证器未能完成：${details}。请确认已运行 npm run browser:install，并检查验证目录中的 process.json / report.json。`};
}
async function runProbe(payload:unknown,directory:string,signal:AbortSignal):Promise<Evidence>{
  signal.throwIfAborted();
  await mkdir(directory,{recursive:true});const input=resolve(directory,'input.json');await writeFile(input,JSON.stringify(payload),{flag:'wx'});
  const env:NodeJS.ProcessEnv={};for(const k of ['PATH','SystemRoot','WINDIR','TEMP','TMP','LOCALAPPDATA','USERPROFILE'])if(process.env[k])env[k]=process.env[k];
  const result=await new Promise<{code:number|null;output:string;error?:string}>((done,reject)=>{
    // Match the Windows browser runner's V8 startup workaround.
    const runtimeArgs=process.platform==='win32'?['--single-threaded']:[];
    const child=spawn(process.execPath,[...runtimeArgs,'--experimental-transform-types',resolve('scripts/agent-browser.ts'),input,resolve(directory)],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',killProcess:ReturnType<typeof spawn>|undefined;
    const kill=()=>{if(child.pid&&child.exitCode===null){
      if(process.platform==='win32'){
        try{killProcess=spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killProcess.once('error',()=>child.kill('SIGKILL'));}
        catch{child.kill('SIGKILL');}
      }else child.kill('SIGKILL');
    }};
    signal.addEventListener('abort',kill,{once:true});if(signal.aborted)kill();
    for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output+=String(data);});
    child.once('error',error=>{signal.removeEventListener('abort',kill);reject(error);});
    child.once('close',code=>{signal.removeEventListener('abort',kill);killProcess?.unref();done({code,output});});
  }).catch(error=>({code:null,output:'',error:String(error)}));
  await writeFile(join(directory,'process.json'),JSON.stringify(result,null,2));signal.throwIfAborted();
  if(result.code!==0)return infrastructure(result.error??result.output);
  try{
    const report=JSON.parse(await readFile(join(directory,'report.json'),'utf8')) as Evidence;
    return !report.passed&&report.kind==='infrastructure'?infrastructure(report.error):report;
  }catch(error){return infrastructure(error);}
}
