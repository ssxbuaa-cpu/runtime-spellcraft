import {t,setText,bindStatic,locale,hostText,updateText,setAttributeText} from '../i18n/ui.ts';
import {Runtime} from '../runtime/Runtime.ts';
import {FrameArchive} from '../recording/FrameArchive.ts';
import type {ExperimentStats} from '../experimentStats.ts';
import type {CastContext} from '../world/scene.ts';
import type {SavedSpell} from '../../server/generationHistory.ts';
import type {PlayerViewSelection} from '../rendering/playerView.ts';
import type {SpellRepairRequest} from '../runtime/spellRequest.ts';

type ExperimentDisplay=Partial<ExperimentStats>&{prompt?:string;recordId?:string;status?:string};
interface SpellGeneration {prompt:string;repair?:SpellRepairRequest;playerView?:PlayerViewSelection;isolated?:boolean}

export class BehaviorPanel {
  private readonly root=document.createElement('section');
  private readonly listeners=new AbortController();
  private request?:AbortController;
  private active?:string;
  private candidate='';
  private candidateRecordId?:string;
  private lastGeneration?:unknown;
  private recordId?:string;
  private lastFailure?:string;
  private fullTrace:string[]=[];
  private frames=new FrameArchive();
  private saving=Promise.resolve();
  private recording=false;
  private observedEnd?:string;
  private statistics?:ExperimentDisplay;
  private spells:SavedSpell[]=[];
  private modelReady=false;
  private connectionCheck?:Promise<void>;
  private connectionRetry?:ReturnType<typeof setTimeout>;
  private settingsDirty=false;
  private cloudSettings=true;
  get availableSpells():readonly SavedSpell[]{return this.spells;}
  get currentCandidate(){return this.candidate;}
  get currentSpellRecordId(){return this.candidateRecordId;}
  get generating(){return !!this.request;}
  get generationReady(){return this.modelReady&&!this.request;}
  get generationMessage(){return this.el('model-status').textContent??'';}
  get currentPrompt(){return this.el<HTMLTextAreaElement>('intent').value;}
  cancelGeneration(){this.request?.abort();}
  generateSpell(request:SpellGeneration){this.el<HTMLTextAreaElement>('intent').value=request.prompt;return this.generate(request);}
  get element(){return this.root;}
  selectSpell(spell:SavedSpell){this.showSavedSpell(spell);}
  onCreate?:()=>void;

  constructor(private readonly runtime:Runtime,private readonly resetWorld:()=>void,private readonly paused:(value:boolean)=>void,
    private readonly builtinSpells:readonly SavedSpell[]=[],private readonly usePlayerView:(selection?:PlayerViewSelection)=>void=()=>{}) {
    runtime.onTrace=line=>this.fullTrace.push(line);
    this.root.className='behavior-panel';
    this.root.innerHTML=`<section class="intent-section">
      <div class="section-heading"><h2><label for="intent">招式描述</label></h2><span id="model-config">正在读取配置…</span></div>
      <textarea id="intent" rows="5" placeholder="例如：从左侧发射无视重力的火球，穿过墙，在目标上爆炸，造成25点伤害。火星受重力落下，4秒内结束。"></textarea>
      <p class="code-hint">描述它是什么样、如何运动、碰到物体会怎样，以及何时结束。可以围绕自身、沿指向释放，也可以形成一片区域。</p>
      <details class="model-settings" open><summary>DeepSeek 设置</summary>
        <label for="model-key">API Key</label>
        <input id="model-key" type="password" autocomplete="off" spellcheck="false" placeholder="输入 DeepSeek API Key">
        <label for="model-effort">思考强度</label>
        <select id="model-effort"><option value="low">Low · 较轻</option><option value="high" selected>High · 标准</option><option value="max">Max · 最强</option></select>
        <button id="test-connection">保存并测试连接</button>
        <p class="code-hint" id="model-key-hint">Key 仅保存在本地服务进程中。测试会验证图片和工具调用，产生少量 API 用量。</p>
      </details>
      <p id="model-connection" role="status" data-status="checking">正在连接模型并检查本地验证环境…</p>
      <div class="generation-actions"><button id="generate" class="primary" disabled>生成招式</button><button id="cancel-generation" hidden>取消制作</button></div>
      <p id="model-status" role="status">写下你的想法，Agent 将制作并试运行这招，随后展示结果与验收状态。</p>
      <section id="experiment-stats" aria-label="生成统计" hidden>
        <p id="experiment-stats-label"></p>
        <dl><div><dt>输入 token</dt><dd id="input-tokens">—</dd></div><div><dt>输出 token</dt><dd id="output-tokens">—</dd></div><div><dt>现实耗时</dt><dd id="experiment-elapsed">—</dd></div></dl>
        <p class="code-hint">从开始制作到结束的实际等待时间，含模型思考、生成与验证；并行任务不重复累加。</p>
        <p id="experiment-stats-note"></p>
      </section>
      <details id="agent-review" hidden><summary>Agent 验收结果</summary><pre id="agent-review-text"></pre></details>
    </section><section class="code-section">
      <div class="section-heading"><h2 id="code-title">生成代码</h2><div><button id="code-view">查看 JSON</button> <button id="copy-code" disabled>复制 JSON</button></div></div>
      <pre id="source-code" tabindex="0" aria-label="JavaScript source">尚未生成代码</pre>
      <pre id="program" hidden tabindex="0" aria-label="程序 JSON">尚未生成代码</pre>
      <p class="code-hint">重新运行使用当前代码，不再调用模型。重置实验保留语义、代码和调整后的布局。</p>
      <p id="record-status" role="status"></p>
    </section>`;
    bindStatic(this.root,this.listeners.signal);
    document.querySelector('.sidebar')!.append(this.root);
    const on=(id:string,action:()=>void|Promise<void>)=>this.el(id).addEventListener('click',()=>{
      try{const result=action();if(result)void result.catch(e=>this.error(e));}catch(e){this.error(e);}
    },{signal:this.listeners.signal});
    on('generate',async()=>{if(this.onCreate)this.onCreate();else await this.generate();});on('cancel-generation',()=>this.request?.abort());
    on('test-connection',()=>this.checkConnection(true));
    for(const id of ['model-key','model-effort'])this.el(id).addEventListener('input',()=>{
      this.settingsDirty=true;this.modelReady=false;clearTimeout(this.connectionRetry);
      setText(this.el('model-connection'),()=>t("设置已修改，请保存并测试连接。"));this.el('model-connection').dataset.status='pending';this.refresh();
    },{signal:this.listeners.signal});
    this.el('saved-spells').addEventListener('click',event=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button');if(!button||button.disabled||this.request)return;
      const spell=this.spells.find(s=>s.recordId===(button.dataset.spellRun??button.dataset.spellDelete));if(!spell)return;
      if(button.dataset.spellRun)this.replay(spell);
      else{
        button.disabled=true;
        void this.api('/spells/remove',{recordId:spell.recordId}).then(()=>{
          if(this.listeners.signal.aborted)return;
          this.spells=this.spells.filter(s=>s.recordId!==spell.recordId);this.renderSpells();
        }).catch(error=>{if(!this.listeners.signal.aborted){button.disabled=false;setText(this.el('spell-library-status'),()=>t("删除失败：{0}",(error as Error).message));}});
      }
    },{signal:this.listeners.signal});
    on('code-view',()=>{const raw=this.el('program'),source=this.el('source-code');raw.hidden=!raw.hidden;source.hidden=!raw.hidden;setText(this.el('code-view'),()=>raw.hidden?t("查看 JSON"):t("查看 JavaScript"));});
    on('copy-code',async()=>{await navigator.clipboard.writeText(this.candidate);setText(this.el('copy-code'),()=>t("已复制"));});
    this.spells=[...this.builtinSpells];this.renderSpells();
    void this.initialize();
    void this.loadSpells();
    void this.checkConnection();
    for(const event of ['online','focus'])window.addEventListener(event,()=>{void this.checkConnection();},{signal:this.listeners.signal});
  }
  private el<T extends HTMLElement=HTMLElement>(id:string):T{return document.getElementById(id) as T;}
  private async loadSpells(){
    try{
      const result=await this.api('/spells',undefined,this.listeners.signal);
      if(this.listeners.signal.aborted)return;
      this.spells=[...this.builtinSpells,...result.spells.filter((spell:SavedSpell)=>!this.builtinSpells.some(builtin=>builtin.recordId===spell.recordId))];this.renderSpells();
    }catch(error){if(!this.listeners.signal.aborted)setText(this.el('spell-library-status'),()=>this.builtinSpells.length?t("已载入内置样例；本地生成历史暂不可用，仍可直接释放。"):t("招式列表读取失败：{0}",(error as Error).message));}
  }
  private renderSpells(){
    const list=this.el('saved-spells');list.replaceChildren();
    setText(this.el('spell-library-status'),()=>this.spells.length?t("再次释放使用当前布局和施法指向。删除可移出招式列表。"):t("生成完整代码后，招式会保存在这里；取消制作也可保留重播。"));
    for(const spell of this.spells){
      const item=document.createElement('li'),label=document.createElement('span'),name=document.createElement('strong'),note=document.createElement('small');
      setText(name,()=>spell.recordId.startsWith('builtin-')?hostText(spell.name):spell.name);
      setText(note,()=>spell.status==='cancelled'?t("已取消 · 未通过验收"):spell.status==='failed'?t("制作未完成 · 未通过验收"):
        spell.agent?.status==='failed'?t("AI评审未通过"):spell.agent?.status==='needs-review'?t("待验收"):spell.agent?.status==='verified'?t("AI评审通过"):t("已生成"));
      if(spell.model)updateText(note,previous=>`${hostText(spell.model!)} · ${previous}`);
      label.title=spell.prompt;label.append(name,note);
      const run=document.createElement('button');setText(run,()=>t("再次释放"));run.dataset.spellRun=spell.recordId;run.disabled=!!this.request;
      const remove=document.createElement('button');setText(remove,()=>t("删除"));remove.dataset.spellDelete=spell.recordId;remove.disabled=!!this.request;setAttributeText(remove,'aria-label',()=>t("删除招式 {0}",spell.recordId.startsWith('builtin-')?hostText(spell.name):spell.name));
      remove.hidden=this.builtinSpells.some(builtin=>builtin.recordId===spell.recordId);
      item.append(label,run,remove);list.append(item);
    }
  }
  private async initialize(){
    // Restoring a candidate never executes it and never makes a model request.
    const [history]=await Promise.allSettled([this.api('/last-generation',undefined,this.listeners.signal)]);
    if(this.listeners.signal.aborted)return;
    if(history.status==='fulfilled'&&!this.request&&!this.candidate&&!this.el<HTMLTextAreaElement>('intent').value){
      this.showStatistics(history.value.latestExperiment??(history.value.usage||history.value.timing?history.value:undefined));
    }
    if(history.status==='fulfilled'&&history.value.candidate&&!this.request&&!this.candidate&&!this.el<HTMLTextAreaElement>('intent').value){
      const result=history.value;this.setCandidate(result.candidate,result.recordId);this.el<HTMLTextAreaElement>('intent').value=result.prompt;
      this.lastGeneration={restored:true,recordId:result.recordId,model:result.model,latestExperiment:result.latestExperiment};
      this.showAgentReview(result.agent);
      this.message(()=>result.status==='cancelled'||result.status==='failed'?result.agent.reason:
        t("已恢复最近的招式与验收状态。可以装备施放，也可以填写新的描述继续创作。"));
    }
    this.refresh();
  }
  private checkConnection(submit=false):Promise<void>{
    if(this.connectionCheck)return this.connectionCheck;
    if(this.request||this.settingsDirty&&!submit)return Promise.resolve();
    clearTimeout(this.connectionRetry);
    this.connectionCheck=(async()=>{
      const status=this.el('model-connection');
      status.dataset.status='checking';setText(status,()=>submit?t("正在保存设置并测试图片与工具调用…"):t("正在检查模型连接与本地验证环境…"));
      try{
        if(submit){
          this.settingsDirty=true;this.modelReady=false;
          await this.api('/config',{key:this.el<HTMLInputElement>('model-key').value,reasoningEffort:this.el<HTMLSelectElement>('model-effort').value},this.listeners.signal);
          this.el<HTMLInputElement>('model-key').value='';
        }
        const info=await this.api(submit?'/connection-test':'/status',submit?{}:undefined,this.listeners.signal);
        if(this.listeners.signal.aborted)return;
        this.cloudSettings=info.service==='deepseek-cloud';
        this.root.querySelector<HTMLElement>('.model-settings')!.hidden=!this.cloudSettings;
        this.el<HTMLSelectElement>('model-effort').value=info.reasoningEffort??'high';
        setAttributeText(this.el('model-key'),'placeholder',()=>info.keyConfigured?t("已配置，留空保留当前 Key"):t("输入 DeepSeek API Key"));
        setText(this.el('model-config'),()=>`${info.model||t("模型未配置")} · ${info.reasoningEffort??'high'}`);
        this.modelReady=info.ready===true;
        if(this.modelReady)this.settingsDirty=false;
        status.dataset.status=this.modelReady?'ready':'error';
        setText(status,()=>this.modelReady?t("{0} 已连接{1} · 本地验证就绪",info.service==='deepseek-cloud'?'DeepSeek':t("模型"),info.capabilitiesVerified?t(" · 图片与工具调用通过"):''):hostText(info.error??'')||t("模型或本地验证尚未就绪"));
      }catch(error){
        if(this.listeners.signal.aborted)return;
        this.modelReady=false;status.dataset.status='error';setText(status,()=>t("连接检查失败：{0}",(error as Error).message));
      }finally{
        this.connectionCheck=undefined;
        if(!this.listeners.signal.aborted){
          this.refresh();
          if(!this.modelReady&&!this.settingsDirty){updateText(status,previous=>previous+t(" 将自动重试。"));this.connectionRetry=setTimeout(()=>{void this.checkConnection();},5000);}
        }
      }
    })();
    this.refresh();
    return this.connectionCheck;
  }
  private setCandidate(source:string,recordId=source===this.candidate?this.candidateRecordId:undefined){
    this.candidate=source;this.candidateRecordId=recordId;setText(this.el('program'),()=>source);
    try{const parsed=JSON.parse(source);setText(this.el('source-code'),()=>`// ${parsed.name??''}\n// config: ${JSON.stringify(parsed.config??{})}\n${parsed.source??source}`);}catch{setText(this.el('source-code'),()=>source);}
    this.el<HTMLButtonElement>('copy-code').disabled=!source;setText(this.el('copy-code'),()=>t("复制 JSON"));
  }
  private message(text:()=>string,error=false){setText(this.el('model-status'),text);this.el('model-status').classList.toggle('error',error);}
  private showStatistics(stats?:ExperimentDisplay){
    this.statistics=stats;
    this.el('experiment-stats').hidden=!stats;if(!stats)return;
    setText(this.el('experiment-stats-label'),()=>t("最近生成{0}",stats.prompt?` · ${stats.prompt}`:''));
    const usage=stats.usage,incomplete=!!usage&&usage.reportedCalls!==usage.calls;
    const tokens=(value:number|undefined)=>value===undefined||usage?.reportedCalls===0?t("未记录"):`${incomplete?'≥ ':''}${value.toLocaleString(locale)}`;
    setText(this.el('input-tokens'),()=>tokens(usage?.promptTokens));setText(this.el('output-tokens'),()=>tokens(usage?.completionTokens));
    const seconds=stats.timing?.elapsedMs===undefined?undefined:stats.timing.elapsedMs/1000;
    setText(this.el('experiment-elapsed'),()=>seconds===undefined?t("未记录"):seconds<60?t("{0} 秒",seconds.toFixed(1)):t("{0} 分 {1} 秒",Math.floor(seconds/60),(seconds%60).toFixed(1)));
    const state=()=>stats.status==='cancelled'?t("已取消"):stats.status==='failed'?t("未完成"):stats.status==='running'?t("制作中"):stats.timing?.finishedAt||stats.status?t("已结束"):t("历史记录");
    setText(this.el('experiment-stats-note'),()=>`${state()}${usage?t(" · {0} 次调用 · 合计 {1} token",usage.calls??t("未知"),tokens(usage.totalTokens)):''}${incomplete?t("；用量不完整（{0}/{1} 次调用已返回），其余未估算。",usage!.reportedCalls??t("未知"),usage!.calls??t("未知")):''}`);
    if(usage?.source==='codex-subagents')updateText(this.el('experiment-stats-note'),previous=>previous+t("；Codex 子 agent 实际用量（含工具上下文），{0} 次流程提交；缓存输入 {1}，推理输出 {2}（均已包含在输入/输出中）。",usage.workflowCalls??t("未知"),tokens(usage.cachedPromptTokens),tokens(usage.reasoningCompletionTokens)));
  }
  private showAgentReview(agent?:{status:string;reason:string;review?:{verdict?:string;criteria?:{id:string;status:string;evidence:string}[]}}){
    this.el('agent-review').hidden=!agent;
    setText(this.el('agent-review-text'),()=>agent?[agent.reason,...(agent.review?.criteria??[]).map(c=>`${c.id} · ${{passed:t("通过"),failed:t("未通过"),unverified:t("未验证")}[c.status]??c.status}\n${c.evidence}`)].join('\n\n'):'');
  }
  private error(error:unknown){this.lastFailure=error instanceof Error?error.message:String(error);this.message(()=>hostText(this.lastFailure??''),true);}

  // The same native source path is used for generation and replay.
  run(input:string,cast?:CastContext):string{
    const compiled=this.runtime.validate(input);
    this.runtime.stopAll();this.setCandidate(input);this.fullTrace=[];this.lastFailure=undefined;
    const id=this.runtime.start(compiled.program,cast);
    this.active=id;this.observedEnd=undefined;this.paused(false);this.refresh();return id;
  }
  replay(spell?:SavedSpell,cast?:CastContext){
    if(this.request||!(spell?.candidate??this.candidate))return;
    this.runtime.visuals.world?.setProductionMode(false);
    this.resetWorld();this.recordId=undefined;
    if(spell)this.showSavedSpell(spell);
    // A replay is not a fresh response and must not overwrite the original recording.
    try{const id=this.run(this.candidate,cast);this.sample();if(!this.lastFailure)this.message(()=>t("正在重新运行当前代码，未调用模型。"));return id;}catch(error){this.error(error);}
  }
  private showSavedSpell(spell:SavedSpell){
    this.setCandidate(spell.candidate,spell.recordId);this.el<HTMLTextAreaElement>('intent').value=spell.prompt;
    this.lastGeneration={restored:true,recordId:spell.recordId,model:spell.model};this.showAgentReview(spell.agent);
    this.showStatistics({...spell,status:spell.status??spell.agent?.status});
  }
  stop(){this.request?.abort();this.runtime.stopAll();this.sample();this.paused(true);if(this.recording){this.recording=false;void this.saveRecord();}this.refresh();}
  step(){if(this.request)return;this.paused(true);this.runtime.step();this.refresh();}
  private record(){
    return {version:3,generation:this.lastGeneration,failure:this.lastFailure,candidate:this.candidate,visuals:this.runtime.visuals.snapshots(),world:this.runtime.visuals.world?.objects(),worldStats:this.runtime.visuals.world?.stats(),impacts:this.runtime.visuals.world?.api.events(),
      runs:[...this.runtime.instances.values()].map(i=>({...i})),trace:[...this.fullTrace]};
  }
  private saveRecord(){
    if(!this.recordId)return;
    const recordId=this.recordId,metadata=structuredClone(this.record()),snapshot=this.frames.snapshot();
    const upload=async()=>{
      let token:string|undefined;
      try{
        token=(await this.api('/record-stream/start',{recordId,metadata})).token;let sequence=0;
        for await(const frame of snapshot.frames()){
          const response=await fetch(`/api/model/record-stream/chunk?token=${encodeURIComponent(token!)}&sequence=${sequence++}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(frame)});
          if(!response.ok)throw Error((await response.json()).error??t("记录块写入失败"));
        }
        await this.api('/record-stream/finish',{token});if(!this.listeners.signal.aborted)setText(this.el('record-status'),()=>t("运行记录已自动保存"));
      }catch(e){if(!this.listeners.signal.aborted)setText(this.el('record-status'),()=>t("记录保存失败：{0}",(e as Error).message));if(token)void this.api('/record-stream/abort',{token}).catch(()=>{});}
      finally{snapshot.release();}
    };
    return this.saving=this.saving.then(upload,upload);
  }
  sample(){
    const active=this.active?this.runtime.instances.get(this.active):undefined;
    if(active&&this.observedEnd!==active.id&&active.status!=='running'){
      if(!this.request)this.runtime.visuals.world?.setProductionMode(false);
      this.observedEnd=active.id;
      this.paused(true);
      if(active.error)this.error(t("模型程序执行失败：{0}",active.error));
      else if(active.status==='finished')this.message(()=>t("程序已结束，视觉效果已清理。可点击“重新运行”再次观察。"));
      else this.message(()=>t("已停止。可重新运行当前代码。"));
      this.refresh();
    }
    if(this.recording){
      this.frames.capture(active,this.runtime.visuals.snapshots());
      if(this.frames.error)setText(this.el('record-status'),()=>t("记录暂存内存：{0}",this.frames.error));
      if(active&&active.status!=='running'){this.recording=false;void this.saveRecord();}
    }
  }
  refresh(){
    const visuals=this.runtime.visuals.snapshots()??[],active=this.active?this.runtime.instances.get(this.active):undefined;
    setText(this.el('visual-status'),()=>t("系统 {0} · 粒子 {1}",visuals.reduce((n,v)=>n+v.systemCount,0),visuals.reduce((n,v)=>n+v.particleCount,0)));
    const status=this.el('run-status');status.dataset.status=active?.status??'idle';status.dataset.elapsed=String(active?.elapsed??0);
    setText(status,()=>active?.error?t("执行失败：{0}",active.error):active?
      t("{0} · {1} 秒",active.status==='finished'?t("已结束"):active.status==='cancelled'?t("已停止"):this.runtime.paused?t("已暂停"):t("运行中"),active.elapsed.toFixed(2)):t("等待生成或重新运行"));
    this.el<HTMLButtonElement>('run').disabled=!this.candidate||!!this.request;
    this.el<HTMLButtonElement>('generate').disabled=!this.modelReady||!!this.request;
    for(const id of ['model-key','model-effort','test-connection'])this.el<HTMLInputElement>(id).disabled=!!this.request||!!this.connectionCheck||!this.cloudSettings;
    for(const id of ['pause','step'])this.el<HTMLButtonElement>(id).disabled=!!this.request;
  }
  beforeReset(){this.request?.abort();if(this.recording)void this.saveRecord();this.recording=false;}
  clear(){this.active=undefined;if(!this.request)this.runtime.visuals.world?.setProductionMode(false);this.paused(true);this.refresh();}
  private async api(path:string,data?:unknown,signal?:AbortSignal){
    const response=await fetch(`/api/model${path}`,{method:data?'POST':'GET',headers:{'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{}),signal});
    if(!response.headers.get('content-type')?.includes('application/json'))throw Error(t("模型接口需要 npm run dev 开发服务。"));
    const body=await response.json();if(!response.ok){if(path==='/generate'){this.lastGeneration=body;this.recordId=body.recordId;if(body.usage||body.timing)this.showStatistics({...body,prompt:this.el<HTMLTextAreaElement>('intent').value});}throw Error(body.error??`HTTP ${response.status}`);}return body;
  }
  private async generate(spellRequest?:SpellGeneration){
    if(this.request||!this.modelReady)return;
    const prompt=this.el<HTMLTextAreaElement>('intent').value.trim();if(!prompt){this.message(()=>t("请先输入想要验证的语义。"),true);return;}
    // Each generation creates one independent native Quarks tree.
    this.stop();this.active=undefined;this.frames.retire();this.frames=new FrameArchive();this.fullTrace=[];this.recordId=undefined;this.lastFailure=undefined;this.lastGeneration=undefined;
    const controller=new AbortController();this.request=controller;
    this.runtime.visuals.world?.setProductionMode(true);
    this.usePlayerView(spellRequest?.playerView);
    this.el<HTMLButtonElement>('generate').disabled=true;this.el('cancel-generation').hidden=false;
    this.message(()=>t("Agent 正在制作…"));this.refresh();
    this.renderSpells();
    this.showAgentReview();
    const requestId=crypto.randomUUID();let generationRecordId:string|undefined,interrupted=false;
    this.showStatistics({prompt,status:'running'});
    const poll=async()=>{
      const p=await this.api('/progress',undefined,this.listeners.signal);
      if(this.request===controller&&p.requestId===requestId){
        generationRecordId=p.recordId;
        this.showStatistics({...p,prompt,status:controller.signal.aborted?'cancelled':p.busy?'running':undefined});
        if(!controller.signal.aborted){
          const retry=()=>p.retries?.map((r:{stage:string;attempt:number;nextAttemptAt:number;error:string})=>{
            const wait=Math.ceil((r.nextAttemptAt-Date.now())/1000);
            return t("{0}：{1} 第 {2} 次中断，{3}（可取消）",hostText(r.stage),hostText(r.error),r.attempt,wait>0?t("{0} 秒后自动重试",wait):t("正在自动重试"));
          }).join('；');
          this.message(()=>t("{0} · 已调用模型 {1} 次",retry()||hostText(p.stage),p.calls));
        }
      }
      return p;
    };
    const polling=setInterval(()=>{void poll().catch(()=>{});},1500);
    try{
      const request={prompt,...(!spellRequest?.isolated?{cast:this.runtime.visuals.world?.castSelection(),layout:this.runtime.visuals.world?.layout()}:{}),
        ...(spellRequest?.playerView?{playerView:spellRequest.playerView}:{}),...(spellRequest?.repair?{repair:spellRequest.repair}:{})};
      const result=await this.api('/generate',{...request,requestId},controller.signal);controller.signal.throwIfAborted();
      this.lastGeneration={response:result,request};this.recordId=result.recordId;setText(this.el('record-status'),()=>'');
      this.showStatistics({...result,prompt,status:result.agent?.status});
      this.showAgentReview(result.agent);
      if(result.candidate)this.setCandidate(result.candidate,result.recordId);
      if(spellRequest){
        this.message(()=>result.candidate?t("{0}；可以装备并亲自施放。",result.agent?.reason??t("候选已保存")):t("未获得完整程序，可保留原招式继续尝试。"),result.agent?.status!=='verified');
        return result.candidate?{candidate:result.candidate as string,status:result.agent?.status as string|undefined}:undefined;
      }
      if(result.agent?.status==='failed'||result.agent?.status==='needs-review'||!result.candidate){this.message(()=>t("Agent 未通过验收：{0}；完整候选可手动重播。",result.agent?.reason??t("未获得完整程序")),true);return;}
      if(JSON.stringify(this.runtime.visuals.world?.layout())!==JSON.stringify(request.layout)){
        this.message(()=>t("制作期间场景布局已改变；验收只对应提交时的布局。已保留当前布局和完整候选，可手动再次释放。"));return;
      }
      this.usePlayerView();this.run(result.candidate,request.cast);this.recording=true;
      this.sample();
      if(!this.lastFailure)this.message(()=>result.agent?t("{0} · {1} 次模型调用，正在展示。",result.agent.reason,result.usage?.calls??0):t("{0} 已返回原生代码，正在运行。",result.model));
    }catch(e){interrupted=true;if(this.listeners.signal.aborted)return;if(controller.signal.aborted){
      this.showStatistics({...this.statistics,prompt,status:'cancelled'});
      this.message(()=>t("正在取消并保存统计…"));
      // The aborted POST cannot deliver its final usage. Read the same job's
      // telemetry until the server finishes cleanup; never attach another job.
      try{while(!this.listeners.signal.aborted){const p=await poll();if(p.requestId!==requestId||!p.busy)break;await new Promise(resolve=>setTimeout(resolve,300));}}catch{}
      if(!this.listeners.signal.aborted)this.message(()=>t("已取消生成。"));
    }else{this.error(t("生成或校验失败：{0}",(e as Error).message));void this.checkConnection();}}
    finally{
      clearInterval(polling);
      if(interrupted||!this.active||this.runtime.instances.get(this.active)?.status!=='running')this.runtime.visuals.world?.setProductionMode(false);
      if(!this.listeners.signal.aborted){
        await this.loadSpells();
        if(!this.listeners.signal.aborted){
          const saved=interrupted?this.spells.find(s=>s.recordId===(this.recordId??generationRecordId)):undefined;
          if(saved){this.showSavedSpell(saved);this.recordId=undefined;this.message(()=>(this.lastFailure?this.lastFailure+'；':'')+t("本次完整代码已保留，可点击“再次释放”。")+(saved.agent?.reason??''));}
          this.request=undefined;this.el('cancel-generation').hidden=true;this.refresh();this.renderSpells();
        }
      }
    }
  }
  dispose(){clearTimeout(this.connectionRetry);this.frames.retire();this.runtime.onTrace=undefined;this.request?.abort();this.listeners.abort();this.root.remove();}
}
