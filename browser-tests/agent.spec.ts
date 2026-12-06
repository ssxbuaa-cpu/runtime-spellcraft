import {test,expect,type Page} from './fixtures.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {spatialProgram} from '../tests/fixtures/spatialProgram.ts';

// Handwritten API stubs exercise UI behavior only; no live-model quality claim.
const statistics={usage:{calls:5,reportedCalls:5,promptTokens:12345,completionTokens:6789,totalTokens:19134},timing:{startedAt:1000,finishedAt:66432,elapsedMs:65432}};
// The offline example is always present; API fixtures add their own entries.
const savedSpell=(page:Page,recordId:string)=>page.locator('#saved-spells li').filter({has:page.locator(`[data-spell-run="${recordId}"]`)});
test.beforeEach(async({page})=>{await page.route('**/api/model/spells',r=>r.fulfill({json:{spells:[]}}));});

test('DeepSeek settings save a session key and effort, test capabilities and recover from rejection',async({page})=>{
  const settings={service:'deepseek-cloud',model:'deepseek-flash',reasoningEffort:'high',keyConfigured:false,ready:false,missing:['DeepSeek API Key'],error:'请填写 Key'};
  const saved:any[]=[];let succeeds=false,tests=0;
  await page.route('**/api/model/status',r=>r.fulfill({json:settings}));
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.route('**/api/model/config',r=>{const body=r.request().postDataJSON();saved.push(body);settings.reasoningEffort=body.reasoningEffort;settings.keyConfigured=true;return r.fulfill({json:settings});});
  await page.route('**/api/model/connection-test',r=>{tests++;return succeeds?r.fulfill({json:{...settings,ready:true,capabilitiesVerified:true}}):r.fulfill({status:400,json:{error:'模型服务 HTTP 401：Key 无效或已失效，请重新提交'}});});
  await page.goto('/?mode=lab');await expect(page.locator('#model-key')).toBeEnabled();await expect(page.locator('#generate')).toBeDisabled();
  await page.locator('#model-key').fill('handwritten-secret');await page.locator('#model-effort').selectOption('max');
  await page.locator('#test-connection').click();await expect(page.locator('#model-connection')).toContainText('401');
  await expect(page.locator('#model-key')).toHaveValue('');await expect(page.locator('#generate')).toBeDisabled();
  expect(saved[0]).toEqual({key:'handwritten-secret',reasoningEffort:'max'});
  succeeds=true;await page.locator('#model-key').fill('replacement-secret');await page.locator('#test-connection').click();
  await expect(page.locator('#model-connection')).toContainText('图片与工具调用通过');await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#model-config')).toContainText('max');await expect(page.locator('#model-key')).toHaveValue('');
  await page.locator('#model-effort').selectOption('low');await expect(page.locator('#generate')).toBeDisabled();await page.locator('#test-connection').click();
  await expect(page.locator('#generate')).toBeEnabled();expect(saved[2]).toEqual({key:'',reasoningEffort:'low'});expect(tests).toBe(3);
  expect(await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))).not.toContain('secret');
  await page.screenshot({path:'.local/browser-results/deepseek-settings.png',fullPage:true});
});

test('opening and refreshing automatically checks readiness without key submission or generation; history restores independently',async({page})=>{
  let release!:()=>void,checks=0;const pending=new Promise<void>(resolve=>{release=resolve;});
  const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST')writes.push(r.url());});
  await page.route('**/api/model/status',async route=>{checks++;await pending;await route.fulfill({json:{service:'deepseek-cloud',model:'deepseek-flash',connected:true,environmentReady:true,ready:true}});});
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{candidate:JSON.stringify(quarksComposition),prompt:'手写历史夹具'}}));
  await page.goto('/?mode=lab');await expect(page.locator('#intent')).toHaveValue('手写历史夹具');
  await expect(page.locator('#generate')).toBeDisabled();await expect(page.locator('#run')).toBeEnabled();
  release();await expect(page.locator('#model-connection')).toHaveText('DeepSeek 已连接 · 本地验证就绪');
  await expect(page.locator('#generate')).toBeEnabled();
  await page.reload();await expect(page.locator('#model-connection')).toHaveAttribute('data-status','ready');
  expect(checks).toBeGreaterThanOrEqual(2);expect(writes).toEqual([]);
});

test('local startup failure remains visible beside restored history and automatically recovers',async({page})=>{
  let ready=false,checks=0;
  await page.route('**/api/model/status',route=>{checks++;return route.fulfill({json:{service:'deepseek-cloud',model:'deepseek-flash',connected:true,environmentReady:ready,ready,...(!ready?{error:'本地验证不可用：spawn EPERM'}:{})}});});
  await page.route('**/api/model/last-generation',route=>route.fulfill({json:{candidate:JSON.stringify(quarksComposition),prompt:'手写历史夹具'}}));
  await page.goto('/?mode=lab');await expect(page.locator('#intent')).toHaveValue('手写历史夹具');
  await expect(page.locator('#model-connection')).toContainText('spawn EPERM');await expect(page.locator('#generate')).toBeDisabled();
  ready=true;await expect(page.locator('#model-connection')).toHaveAttribute('data-status','ready',{timeout:15000});
  await expect(page.locator('#generate')).toBeEnabled();expect(checks).toBeGreaterThanOrEqual(2);
});

test('generated spells can be recast with current input and removed across reloads without further agent calls',async({page})=>{
  const candidate=JSON.stringify({...spatialProgram,name:'手写招式列表测试',config:{...spatialProgram.config,reference:'point',report:true}});
  const spell={recordId:'experiment-123-abc',name:'手写招式列表测试',candidate,prompt:'手写列表夹具',model:'handwritten-stub',...statistics,agent:{status:'needs-review',reason:'手写接口测试'}};
  const row=savedSpell(page,spell.recordId);
  let spells:typeof spell[]=[],calls=0;
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:spells.length?spell:{}}));
  await page.route('**/api/model/spells',r=>r.fulfill({json:{spells}}));
  await page.route('**/api/model/spells/remove',r=>{
    expect(r.request().postDataJSON()).toEqual({recordId:spell.recordId});spells=[];return r.fulfill({json:{removed:true}});
  });
  await page.route('**/api/model/record-stream/**',r=>r.fulfill({json:{token:'fixture',saved:true}}));
  await page.route('**/api/model/generate',r=>{calls++;spells=[spell];return r.fulfill({json:spell});});
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await page.locator('.scene-settings summary').click();await expect(page.locator('#hit-feedback')).not.toBeChecked();
  await page.locator('#hit-feedback').check();
  await page.locator('.cast-context summary').click();
  await page.locator('#cast-x').fill('8');await page.locator('#cast-y').fill('5');await page.locator('#cast-z').fill('8');await page.locator('#cast-point').click();
  await page.locator('#intent').fill(spell.prompt);await page.locator('#generate').click();
  await expect(row).toHaveCount(1);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#model-status')).toContainText('完整候选可手动重播');
  await row.getByRole('button',{name:'再次释放',exact:true}).click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('ground');
  await page.locator('#cast-x').fill('4');await page.locator('#cast-z').fill('0');await page.locator('#cast-point').click();
  await row.getByRole('button',{name:'再次释放',exact:true}).click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('target');
  await expect(page.locator('#experiment-elapsed')).toHaveText('1 分 5.4 秒');
  await page.reload();await expect(row).toHaveCount(1);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await row.getByRole('button',{name:`删除招式 ${spell.name}`,exact:true}).click();
  await expect(row).toHaveCount(0);
  await page.reload();await expect(row).toHaveCount(0);
  await expect(page.locator('#saved-spells [data-spell-run^="builtin-"]').first()).toBeVisible();expect(calls).toBe(1);
});

test('generation snapshots its spatial input while replay uses the current selection',async({page})=>{
  let submitted:Record<string,unknown>|undefined,release!:()=>void;
  const responseReady=new Promise<void>(resolve=>{release=resolve;});
  const candidate=JSON.stringify({...spatialProgram,config:{...spatialProgram.config,reference:'point',report:true}});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.route('**/api/model/generate',async r=>{
    submitted=r.request().postDataJSON();await responseReady;
    await r.fulfill({json:{candidate,model:'handwritten-stub',...statistics,agent:{status:'verified',reason:'手写接口测试：仅模拟已通过响应'}}});
  });
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await page.locator('.scene-settings summary').click();await page.locator('#hit-feedback').check();
  await page.locator('.cast-context summary').click();
  await page.locator('#cast-x').fill('8');await page.locator('#cast-y').fill('5');await page.locator('#cast-z').fill('8');
  await page.locator('#cast-point').click();await page.locator('#intent').fill('手写空间输入传递测试');
  await page.locator('#generate').click();
  try{
    await expect.poll(()=>submitted?.cast).toEqual({casterId:'caster',point:{x:8,y:5,z:8}});
    for(const id of ['model-key','model-effort','test-connection'])await expect(page.locator('#'+id)).toBeDisabled();
    await expect(page.locator('#hit-feedback')).toBeDisabled();await expect(page.locator('#hit-feedback')).not.toBeChecked();
    await page.locator('#cast-x').fill('4');await page.locator('#cast-z').fill('0');await page.locator('#cast-point').click();
  }finally{release();}
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-feedback')).toBeEnabled();await expect(page.locator('#hit-feedback')).toBeChecked();
  await expect(page.locator('#hit-events')).toContainText('ground');
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('target');
});
for(const status of ['failed','needs-review'] as const)test(`${status} agent candidate is retained without automatic execution and permits manual replay`,async({page})=>{
  const candidate=JSON.stringify({...spatialProgram,config:{...spatialProgram.config,report:true}});
  const reason=status==='failed'?'事实检查失败：结束超过用户期限':'证据不足：玩家图像未显示完整形态';
  const spell={recordId:'experiment-789-abc',name:spatialProgram.name,candidate,prompt:'handwritten UI fixture',model:'handwritten-stub',...statistics,agent:{status,reason}};
  const row=savedSpell(page,spell.recordId);
  let generated=false,calls=0,uploads=0;
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:generated?spell:{}}));
  await page.route('**/api/model/spells',r=>r.fulfill({json:{spells:generated?[spell]:[]}}));
  await page.route('**/api/model/record-stream/**',r=>{uploads++;return r.fulfill({json:{token:'fixture',saved:true}});});
  await page.route('**/api/model/generate',r=>{generated=true;calls++;return r.fulfill({json:spell});});
  await page.goto('/?mode=lab');await page.locator('#intent').fill('handwritten UI fixture');await page.locator('#generate').click();
  await expect(page.locator('#model-status')).toContainText('未通过');await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#agent-review-text')).toContainText(reason);
  await expect(row).toContainText(status==='failed'?'AI评审未通过':'待验收');
  await expect(page.locator('#input-tokens')).toHaveText('12,345');await expect(page.locator('#output-tokens')).toHaveText('6,789');
  await expect(page.locator('#experiment-elapsed')).toHaveText('1 分 5.4 秒');
  await row.getByRole('button',{name:'再次释放',exact:true}).click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('target');
  await expect(page.locator('#agent-review-text')).toContainText(reason);
  await page.reload();await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#run')).toBeEnabled();
  await expect(row).toContainText(status==='failed'?'AI评审未通过':'待验收');
  expect(calls).toBe(1);expect(uploads).toBe(0);
});

test('verified response preserves layout edited during generation and waits for manual replay',async({page})=>{
  const candidate=JSON.stringify({...spatialProgram,config:{...spatialProgram.config,report:true}});
  let submitted:any,release!:()=>void,calls=0,uploads=0;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.route('**/api/model/record-stream/**',r=>{uploads++;return r.fulfill({json:{token:'fixture',saved:true}});});
  await page.route('**/api/model/generate',async r=>{
    calls++;submitted=r.request().postDataJSON();await pending;
    await r.fulfill({json:{candidate,model:'handwritten-stub',...statistics,agent:{status:'verified',reason:'手写接口测试：提交布局已通过'}}});
  });
  await page.goto('/?mode=lab');await expect(page.locator('#loading')).toBeHidden();
  await page.locator('[data-object=wall]').click();await expect(page.locator('#object-z')).toHaveValue('0.00');
  await page.locator('#intent').fill('手写延迟响应布局保护测试');await page.locator('#generate').click();
  try{
    await expect.poll(()=>submitted?.layout?.objects.find((object:any)=>object.id==='wall')?.position).toEqual([0,2,0]);
    await page.locator('#object-z').fill('6');await page.locator('#object-z').press('Tab');
    await expect(page.locator('#object-info')).toContainText('0.00, 2.00, 6.00');
    await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  }finally{release();}
  await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#model-status')).toContainText('制作期间场景布局已改变；验收只对应提交时的布局');
  await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#agent-review-text')).toContainText('提交布局已通过');
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#object-z')).toHaveValue('6.00');
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#hit-events')).toContainText('target');
  await expect(page.locator('#object-z')).toHaveValue('6.00');
  expect(calls).toBe(1);expect(uploads).toBe(0);
});

test('unverified visual review survives playback completion and history restoration',async({page})=>{
  const candidate=JSON.stringify(quarksComposition),agent={status:'needs-review',reason:'运行检查通过，视觉未验证',review:{criteria:[{id:'shape',status:'unverified',evidence:'未提供图像输入'}]}};
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{candidate,prompt:'fixture',model:'handwritten-stub',agent,latestExperiment:{...statistics,prompt:'fixture',status:'needs-review'}}}));
  await page.goto('/?mode=lab');await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(page.locator('#agent-review-text')).toContainText('视觉未验证');
  await page.locator('#run').click();await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished',{timeout:20000});
  await expect(page.locator('#agent-review-text')).toContainText('未提供图像输入');
  await expect(page.locator('#input-tokens')).toHaveText('12,345');await expect(page.locator('#experiment-elapsed')).toHaveText('1 分 5.4 秒');
});

test('live progress and cancellation preserve partial usage and final wall time',async({page},info)=>{
  let requestId='',cancelled=false,release!:()=>void,received!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;}),requested=new Promise<void>(resolve=>{received=resolve;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.route('**/api/model/generate',async r=>{requestId=r.request().postDataJSON().requestId;received();await pending;await r.fulfill({json:{}}).catch(()=>{});});
  await page.route('**/api/model/progress',r=>r.fulfill({json:{requestId,busy:!cancelled,stage:'制作中',calls:2,
    usage:{calls:2,reportedCalls:1,promptTokens:1200,completionTokens:400,totalTokens:1600},
    timing:{startedAt:1000,elapsedMs:cancelled?123456:120000,...(cancelled?{finishedAt:124456}:{})}}}));
  await page.goto('/?mode=lab');await page.locator('#intent').fill('一团光点飘起来');await page.locator('#generate').click();await requested;
  await expect(page.locator('#input-tokens')).toHaveText('≥ 1,200');await expect(page.locator('#experiment-elapsed')).toHaveText('2 分 0.0 秒');
  cancelled=true;await page.locator('#cancel-generation').click();release();
  await expect(page.locator('#model-status')).toHaveText('已取消生成。');await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#output-tokens')).toHaveText('≥ 400');await expect(page.locator('#experiment-elapsed')).toHaveText('2 分 3.5 秒');
  await expect(page.locator('#experiment-stats-note')).toContainText('用量不完整（1/2 次调用已返回）');
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await page.screenshot({path:info.outputPath('experiment-statistics.png')});
});

for(const status of ['cancelled','failed'] as const)test(`${status} production retains the current candidate for manual replay immediately and after reload`,async({page})=>{
  const candidate=JSON.stringify({...spatialProgram,name:'中断制作的完整招式'});
  const spell={recordId:'experiment-456-abc',name:'中断制作的完整招式',candidate,prompt:'手写中断恢复测试',status,...statistics,
    agent:{status:'needs-review',reason:'制作中断；未通过验收，可手动再次释放。'}};
  const row=savedSpell(page,spell.recordId);
  let ended=false,requestId='',calls=0,uploads=0,release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:ended?{...spell,latestExperiment:spell}:{}}));
  await page.route('**/api/model/spells',r=>r.fulfill({json:{spells:ended?[spell]:[]}}));
  await page.route('**/api/model/progress',r=>r.fulfill({json:{recordId:spell.recordId,requestId,busy:!ended,stage:'评审中',...statistics}}));
  await page.route('**/api/model/record-stream/**',r=>{uploads++;return r.fulfill({json:{token:'fixture',saved:true}});});
  await page.route('**/api/model/generate',async r=>{
    calls++;requestId=r.request().postDataJSON().requestId;
    if(status==='cancelled')await pending;
    ended=true;await r.fulfill({status:400,json:{recordId:spell.recordId,status,...statistics,error:'手写中断'}}).catch(()=>{});
  });
  await page.goto('/?mode=lab');await page.locator('#intent').fill(spell.prompt);await page.locator('#generate').click();
  if(status==='cancelled'){
    await expect.poll(()=>requestId).not.toBe('');ended=true;
    await page.locator('#cancel-generation').click();release();
  }
  await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(row).toContainText('未通过验收');
  await expect(page.locator('#agent-review-text')).toContainText('未通过验收');
  await row.getByRole('button',{name:'再次释放',exact:true}).click();
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','finished');
  await expect(page.locator('#experiment-stats-note')).toContainText(status==='cancelled'?'已取消':'未完成');
  await expect(page.locator('#experiment-elapsed')).toHaveText('1 分 5.4 秒');
  await page.reload();
  await expect(page.locator('#program')).toHaveText(candidate);
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
  await expect(row).toContainText('未通过验收');
  expect(calls).toBe(1);expect(uploads).toBe(0);
});

test('transport failure statistics survive refresh without requiring a candidate',async({page})=>{
  let failed=false;
  const latestExperiment={...statistics,prompt:'实验失败的手写模拟',status:'failed'};
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:failed?{latestExperiment}:{}}));
  await page.route('**/api/model/generate',r=>{failed=true;return r.fulfill({status:400,json:{...statistics,status:'failed',error:'handwritten transport failure'}});});
  await page.goto('/?mode=lab');await page.locator('#intent').fill(latestExperiment.prompt);await page.locator('#generate').click();
  await expect(page.locator('#model-status')).toContainText('handwritten transport failure');
  await expect(page.locator('#input-tokens')).toHaveText('12,345');
  await page.reload();await expect(page.locator('#experiment-stats-label')).toContainText(latestExperiment.prompt);
  await expect(page.locator('#output-tokens')).toHaveText('6,789');await expect(page.locator('#experiment-elapsed')).toHaveText('1 分 5.4 秒');
  await expect(page.locator('#run-status')).toHaveAttribute('data-status','idle');
});

test('retry warning remains visible during recovery and generation can be cancelled',async({page})=>{
  let requestId='',cancelled=false,release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/model/last-generation',r=>r.fulfill({json:{}}));
  await page.route('**/api/model/generate',async r=>{requestId=r.request().postDataJSON().requestId;await pending;await r.fulfill({json:{}}).catch(()=>{});});
  await page.route('**/api/model/progress',r=>r.fulfill({json:{requestId,busy:!cancelled,stage:'制作其他节点',calls:3,retries:[{stage:'build-fire',attempt:2,nextAttemptAt:Date.now()-100,error:'模型传输中断'}]}}));
  await page.goto('/?mode=lab');await page.locator('#intent').fill('handwritten retry UI fixture');await page.locator('#generate').click();
  try{
    await expect(page.locator('#model-status')).toContainText('build-fire');
    await expect(page.locator('#model-status')).toContainText('正在自动重试');
    await expect(page.locator('#generate')).toBeDisabled();
    cancelled=true;await page.locator('#cancel-generation').click();
    await expect(page.locator('#model-status')).toHaveText('已取消生成。');
    await expect(page.locator('#generate')).toBeEnabled();
  }finally{release();}
});

test('workbench only offers normal generation and the spell library',async({page})=>{
  await page.goto('/?mode=lab');
  await expect(page.locator('#generate')).toBeVisible();
  await expect(page.locator('#saved-spells')).toBeAttached();
  await expect(page.locator('#experiment-history,.experiments,.acceptance-experiments')).toHaveCount(0);
});
