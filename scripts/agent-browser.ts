import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createServer,type ViteDevServer} from 'vite';
import type {Browser} from '@playwright/test';
import type {createProbe} from '../src/runtime/AgentProbe.ts';
import {assessRun} from '../server/agent/checks.ts';
import {observation as parseObservation} from '../server/agent/contracts.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import type {ReviewFrame} from '../server/agent/reviewImages.ts';
import {resolveRevision} from '../server/agent/revisions.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {evaluateUserRequirements} from '../server/agent/requirements.ts';
import {FIXED_STEP} from '../src/runtime/Runtime.ts';
declare global { interface Window { agentProbe:Awaited<ReturnType<typeof createProbe>> } }

process.env.PLAYWRIGHT_BROWSERS_PATH=resolve('.local/browsers');
const {chromium}=await import('@playwright/test');
const input=JSON.parse(await readFile(process.argv[2]!,'utf8')),directory=process.argv[3]!;
await mkdir(directory,{recursive:true});
let server:ViteDevServer|undefined;
let browser:Browser|undefined;
let phase:'bootstrap'|'program'='bootstrap';
let partialEvidence:Record<string,unknown>|undefined;
try{
  server=await createServer({configFile:false,root:process.cwd(),logLevel:'error',server:{host:'127.0.0.1',port:0,watch:null,hmr:false},optimizeDeps:{include:['three','three.quarks','@dimforge/rapier3d-compat']}});
  // Serve a plain harness, without Vite's injected HMR client.
  const html=await readFile(resolve('scripts/agent-preview.html'),'utf8');
  await server.listen();const address=server.httpServer!.address();if(!address||typeof address==='string')throw Error('预览服务地址不可用');
  const origin=`http://127.0.0.1:${address.port}`;
  browser=await chromium.launch({headless:true,timeout:0,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:960,height:540},serviceWorkers:'block'}),page=await context.newPage();
  context.setDefaultTimeout(0);context.setDefaultNavigationTimeout(0);
  await context.routeWebSocket('**/*',socket=>socket.close());
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.route(origin+'/agent-preview',r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto(origin+'/agent-preview');
  // Load dependencies before blocking ALL subsequent requests, including localhost APIs.
  await page.evaluate(async()=>{const path='/src/runtime/AgentProbe.ts';(window as unknown as {createProbe:typeof createProbe}).createProbe=(await import(/* @vite-ignore */ path)).createProbe;});
  await context.unroute('**/*');await context.route('**/*',r=>r.abort());
  if(errors.length)throw Error(`验证环境初始化错误: ${errors.join('\n')}`);
  // Exercise WebGL/Rapier as well as process, browser and module startup before paid calls.
  if(input.preflight){
    const probe=await page.evaluate(async program=>{
      const probe=await (window as unknown as {createProbe:typeof createProbe}).createProbe(program);
      probe.advance(1/60);probe.render({position:[11,9,13],target:[0,2,0],relativeTo:'world'});return probe.finish();
    },quarksComposition);
    if(probe.status==='error'||errors.length)throw Error(`验证环境试运行失败: ${probe.error??errors.join('\n')}`);
    await writeFile(join(directory,'report.json'),JSON.stringify({passed:true,kind:'infrastructure',status:'ready'}));
  }else{
  const observation=parseObservation(input.observation);
  const program=input.revision?await resolveRevision(input.revision):input.program;
  phase='program';
  await writeFile(join(directory,'execution.json'),JSON.stringify({phase,pid:process.pid}));
  await page.evaluate(async ({program,cast,options})=>{window.agentProbe=await (window as unknown as {createProbe:typeof createProbe}).createProbe(program,cast,options);},{program,cast:input.cast,options:{...input.options,scenario:observation.scenario}});
  const frames:unknown[]=[],images:ReviewFrame[]=[];
  const resolved=await page.evaluate(()=>window.agentProbe.context);
  const view=resolved.playerView,hash=sourceHash(program.source);
  const sceneState={initial:resolved.initial,cast:resolved.cast,scenario:observation.scenario??null};
  // Semantic labels do not change the scene/pixel identity used by blind viewing.
  const sceneId=sourceHash(JSON.stringify(sceneState)),scene=sceneState;
  partialEvidence={frames,images,observation,sourceHash:hash,artifactHash:input.revision?.hash??hash,scene:{id:sceneId,...scene}};
  const requirements=input.options?.userRequirements;
  // A user lifetime bound adds a simulation observation, never a wall-clock
  // deadline or forced completion. Later model samples remain intact.
  const samples=[...observation.samples];
  if(!input.options?.modelPreview&&samples.some(sample=>!sample.diagnostic))for(const requirement of requirements?.requirements??[]){
    const time=requirement.seconds+2*FIXED_STEP;
    if(!samples.some(s=>s.time===time&&!s.diagnostic))samples.push({time,camera:view.camera,reason:'宿主核验用户明确结束上界（含固定步容差）'});
  }
  const playerTimes=new Set<number>();
  let completedSamples=0,captureFailure:{request:unknown;stage:string;role?:string;error:string}|undefined;
  for(const request of samples.sort((a,b)=>a.time-b.time)){
    let stage='advance',captureRole:'player'|'diagnostic'|undefined;
    try{
    await page.evaluate(t=>window.agentProbe.advance(t),request.time);
    const roles:('player'|'diagnostic')[]=request.diagnostic||input.options?.modelPreview||playerTimes.has(request.time)?['diagnostic']:['player','diagnostic'];
    let status:string|undefined;
    for(const role of roles){
      stage='render';captureRole=role;
      const {frame,...camera}=await page.evaluate(({role,camera,diagnostic})=>role==='player'?window.agentProbe.renderPlayerView():window.agentProbe.render(camera,diagnostic),{role,camera:request.camera,diagnostic:request.diagnostic});
      const file=`frame-${frames.length+1}.png`;
      // Capture the full authoritative canvas raster.
      stage='screenshot';
      await page.locator('canvas').first().screenshot({path:join(directory,file),timeout:0});
      const metadata={role,sourceHash:hash,artifactHash:input.revision?.hash??hash,revision:input.revision?.version,sceneId,...(role==='player'?{view}:{}),...(request.diagnostic?{diagnostic:request.diagnostic}:{}),resolvedCamera:camera};
      frames.push({...frame,requestedTime:request.time,camera,reason:request.reason,...metadata});
      images.push({file,time:frame.time,requestedTime:request.time,camera:role==='player'?camera.requested:request.camera,reason:request.reason,...metadata});
      status=frame.status;
      if(role==='player')playerTimes.add(request.time);
    }
    completedSamples++;
    // A terminal program error cannot produce later evidence. Keep its first
    // actual frame and diagnostics; do not label repeated frozen images as new
    // observations. Natural completion still permits requested camera views.
    if(status==='error')break;
    }catch(error){
      // A bad isolation request must not erase earlier captures or impersonate
      // a runtime exception. Finish the actual run and return its partial data.
      captureFailure={request,stage,...(captureRole?{role:captureRole}:{}),error:String(error)};break;
    }
  }
  // Sampling ends at the AI's last request, even if the product is still running.
  const report=await page.evaluate(()=>window.agentProbe.finish());
  partialEvidence={...partialEvidence,...report};
  const assessment=assessRun({...report,frames:frames as NonNullable<Parameters<typeof assessRun>[0]['frames']>},observation,errors);
  const captureCheck={id:'capture',passed:!captureFailure,actual:captureFailure??{completedSamples},expected:'requested captures until a terminal runtime error; no capture exception'};
    await writeFile(join(directory,'report.json'),JSON.stringify({...report,...assessment,
      passed:assessment.passed&&captureCheck.passed,checks:[...assessment.checks,captureCheck],failedChecks:[...assessment.failedChecks,...(captureCheck.passed?[]:[captureCheck])],
      ...(captureFailure?{kind:'program',error:report.error??captureFailure.error,runtimeError:report.error??null}:{}),
      capture:{complete:completedSamples===samples.length,completedSamples,requestedSamples:samples.length,completedFrames:frames.length,...(captureFailure?{failure:captureFailure}:{})},
      errors,frames,images,sourceHash:hash,artifactHash:input.revision?.hash??hash,scene:{id:sceneId,...scene},...(requirements?{userRequirements:requirements,userRequirementAssessment:evaluateUserRequirements(requirements,report)}:{}),note:'玩家视角为宿主指定的新协议；同一模拟时刻保留诊断视图。用户结束上界仅添加模拟采样，不限制验证墙钟时间。status为停止清理前状态；running不代表自然结束。capture.complete=false 表示采样未完整结束，已成功的帧仍保留；capture.failure 与 runtimeError 区分采样异常和程序异常。每批独立重跑，不保证随机轨迹相同。'},null,2));
  }
}catch(error){
  await writeFile(join(directory,'report.json'),JSON.stringify({...partialEvidence,passed:false,kind:phase==='bootstrap'?'infrastructure':'program',error:String(error),...(partialEvidence?{capture:{complete:false,error:String(error)}}:{})},null,2));
}finally{await browser?.close();await server?.close();}
