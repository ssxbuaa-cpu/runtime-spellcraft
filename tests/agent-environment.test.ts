import {expect,test,vi} from 'vitest';
import {spawn} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {verifyEnvironment} from '../server/agent/verify.ts';
import {runAgent} from '../server/agent/agent.ts';
import {AgentSession} from '../server/agent/session.ts';

vi.mock('node:child_process',()=>({spawn:vi.fn()}));
const root=resolve('.local/tests');
async function fixture(run:(directory:string)=>Promise<void>){
  await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'environment-'));
  try{await run(directory);}finally{vi.mocked(spawn).mockReset();if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');await rm(directory,{recursive:true,force:true});}
}

test.each(['sync','async'])('launch denial (%s) is saved and stops before any paid model calls',async mode=>fixture(async directory=>{
  const error=Object.assign(new Error('spawn EPERM'),{code:'EPERM'});
  vi.mocked(spawn).mockImplementation((()=>{
    if(mode==='sync')throw error;
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
    queueMicrotask(()=>child.emit('error',error));return child;
  }) as unknown as typeof spawn);
  const complete=vi.fn();const session=new AgentSession(directory,{complete},new AbortController().signal);
  await expect(runAgent(session,'fixture','stub')).rejects.toThrow(/尚未调用模型.*启动被拒绝/);
  expect(complete).not.toHaveBeenCalled();expect(session.totals.calls).toBe(0);
  expect(JSON.parse(await readFile(join(directory,'preflight/process.json'),'utf8')).error).toContain('EPERM');
  expect(JSON.parse(await readFile(join(directory,'preflight-evidence.json'),'utf8'))).toMatchObject({passed:false,kind:'infrastructure'});
}));

test.each([true,false])('bootstrap report preserves readiness or explains nested Chromium failure (%s)',async passed=>fixture(async directory=>{
  await writeFile(join(directory,'report.json'),JSON.stringify({passed,kind:'infrastructure',...(passed?{status:'ready'}:{error:'browserType.launch: spawn EPERM'})}));
  vi.mocked(spawn).mockImplementation((()=>{
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
    queueMicrotask(()=>child.emit('close',0));return child;
  }) as unknown as typeof spawn);
  const evidence=await verifyEnvironment(directory,new AbortController().signal);
  expect(evidence.passed).toBe(passed);
  if(passed)expect(evidence.status).toBe('ready');else expect(evidence.error).toContain('启动被拒绝');
}));
