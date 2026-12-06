import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {processCancellation} from '../server/agent/cancellation.ts';

// Exercise the normal UI; its API stores the only authoritative generation result.
const option=(name:string)=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
for(const arg of process.argv.slice(2))if(!/^--(?:prompt|url)=/.test(arg))throw Error('只接受 --prompt=语义 和可选 --url=http://127.0.0.1:5173；命令行与网页使用同一完整生成流程。');
const prompt=option('prompt');if(!prompt?.trim())throw Error('需要 --prompt=语义');
const url=option('url')??'http://127.0.0.1:5173';
if(!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url))throw Error('需要本机实验台地址');
process.env.PLAYWRIGHT_BROWSERS_PATH=resolve('.local/browsers');
const {chromium}=await import('@playwright/test');
const signal=processCancellation();
const browser=await chromium.launch({headless:true,timeout:0,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
context.setDefaultTimeout(0);context.setDefaultNavigationTimeout(0);
const page=await context.newPage();
const cancel=()=>{void context.close();};signal.addEventListener('abort',cancel,{once:true});
let polling:ReturnType<typeof setInterval>|undefined;
try{
  signal.throwIfAborted();
  await page.goto(`${url.replace(/\/$/,'')}/?mode=lab`);await page.locator('#loading').waitFor({state:'hidden'});
  await page.locator('#intent').fill(prompt);
  const response=page.waitForResponse(r=>r.url().endsWith('/api/model/generate')&&r.request().method()==='POST',{timeout:0});
  await page.locator('#generate').click();
  let previous='';
  polling=setInterval(()=>{void page.locator('#model-status').innerText().then(stage=>{
    if(stage!==previous){previous=stage;console.log(JSON.stringify({stage}));}
  }).catch(()=>{});},1500);
  const resultResponse=await response,result=await resultResponse.json();
  clearInterval(polling);
  if(!/^experiment-\d+-[a-z0-9]+$/.test(result.recordId??''))throw Error(result.error??'生成未返回记录 ID');
  const directory=resolve('.local/experiments',`${result.recordId}-agent`);
  await mkdir(directory,{recursive:true});
  // Capture after the UI consumes the result. Lifecycle verification belongs to
  // the agent's requested observations; a continuous preview need never finish.
  await page.waitForFunction(()=>!document.querySelector<HTMLButtonElement>('#generate')?.disabled);
  await page.screenshot({path:resolve(directory,'workbench.png'),fullPage:true});
  const spells=await (await page.request.get(`${url.replace(/\/$/,'')}/api/model/spells`,{timeout:0})).json();
  const observation={recordId:result.recordId,inSpellLibrary:spells.spells.some((s:{recordId:string})=>s.recordId===result.recordId),
    status:await page.locator('#run-status').getAttribute('data-status'),message:await page.locator('#model-status').innerText()};
  await writeFile(resolve(directory,'workbench.json'),JSON.stringify(observation,null,2));
  console.log(JSON.stringify({directory,...observation,agent:result.agent,usage:result.usage,timing:result.timing,error:result.error}));
  if(!resultResponse.ok()||result.agent?.status==='failed')process.exitCode=1;
}finally{
  clearInterval(polling);signal.removeEventListener('abort',cancel);
  await context.close();await browser.close();
}
