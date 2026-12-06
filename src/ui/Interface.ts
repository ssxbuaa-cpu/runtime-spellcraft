import {t,setText,bindStatic,hostText,languageSwitch} from '../i18n/ui.ts';
import type {Playground} from '../world/Playground.ts';
import {Vector3} from 'three';
interface Actions {
  replay: () => void; stop: () => void; step: () => void;
  resetWorld: () => void; togglePause: () => void; resetCamera: () => void;
  restoreLayout:()=>void; setMoveMode:(enabled:boolean)=>void;
}

export class Interface {
  private world?:Playground;
  private selected?:string;
  private moveMode=false;
  get selectedObject(){return this.selected;}
  readonly viewport: HTMLElement;
  private readonly events = new AbortController();
  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <header class="app-header">
        <div class="brand"><img src="/favicon.svg" alt="" width="32" height="32"><div><h1>Runtime Spellcraft</h1><span>语义 → 程序 → 实验</span></div></div>
        <span class="status"><i></i><span id="simulation-state">正在初始化</span></span>
      </header>
      <main class="workspace">
        <section class="stage" aria-label="3D 测试场">
          <div class="stage-toolbar"><h2>测试场</h2><div class="toolbar-actions">
            <button id="run" class="primary" disabled>重新运行</button><button id="pause" disabled>继续</button>
            <button id="step" disabled>单步</button><button id="stop" disabled>停止</button><button id="reset-world" disabled>重置实验</button>
          </div></div>
          <section class="spell-library" aria-label="已生成招式">
            <div class="world-heading"><h2>已生成招式</h2><span>直接释放已有代码</span></div>
            <p id="spell-library-status" role="status">正在读取招式…</p><ul id="saved-spells"></ul>
          </section>
          <div id="viewport">
            <div class="scene-label">透视视图 · 1 格 = 1 米</div><button id="reset-camera" class="view-reset" disabled>视角复位</button>
            <div id="loading" role="status"><div class="loading-mark"></div><strong>正在准备实验环境</strong><span>初始化 Quarks 与渲染器…</span></div>
            <div class="scene-status"><p id="run-status" role="status" data-status="idle">等待生成或重新运行</p><span id="visual-status">系统 0 · 粒子 0</span></div>
          </div>
          <section class="world-panel" aria-label="场景与命中反馈">
            <details class="scene-settings"><summary>设置</summary>
              <label><input id="hit-feedback" type="checkbox"> 场景命中发光</label>
              <p class="layout-hint">默认关闭。Agent 制作与自动展示时关闭场景反馈；碰撞、受力和命中记录照常工作。</p>
            </details>
            <div class="world-heading"><strong>场景对象</strong><span id="world-stats">等待世界初始化</span></div>
            <div class="layout-actions"><button id="add-crate" disabled>添加可推动方块</button><button id="add-wall" disabled>添加墙</button></div>
            <div id="world-objects" class="object-list"></div><p id="object-info">选中对象后可移动；双击对象按钮聚焦。</p>
            <div class="layout-actions"><button id="move-object" aria-pressed="false" disabled>移动手柄</button><button id="remove-object" disabled>删除新增物体</button><button id="restore-layout" disabled>恢复默认布局</button></div>
            <fieldset id="object-position" hidden><legend>位置（米）</legend><div class="position-fields">
              ${['x','y','z'].map(axis=>`<label>${axis.toUpperCase()} <input id="object-${axis}" aria-label="对象 ${axis.toUpperCase()} 坐标" type="number" step="0.1" inputmode="decimal"></label>`).join('')}
            </div></fieldset>
            <p id="layout-hint" class="layout-hint">选中对象后拖动移动手柄，或修改坐标。运行中可调整；重跑和重置保留布局。</p><p id="layout-error" role="alert" hidden></p>
            <details class="cast-context"><summary>施法指向 <span id="cast-selection"></span></summary>
              <p class="layout-hint">为下一次运行指定对象或空间点；招式如何使用这个指向，由其设计决定。</p>
              <div class="layout-actions"><button id="cast-object" disabled>指向选中对象</button><button id="cast-clear">清除指向</button></div>
              <fieldset class="cast-point"><legend>空间点（米）</legend><div class="position-fields">
                ${['x','y','z'].map(axis=>`<label>${axis.toUpperCase()} <input id="cast-${axis}" aria-label="施法空间点 ${axis.toUpperCase()}" type="number" step="0.1" value="0"></label>`).join('')}
              </div><button id="cast-point">使用空间点</button></fieldset><p id="cast-error" role="alert" hidden></p>
            </details>
            <details class="hit-history"><summary>命中记录 <span id="hit-count">0</span></summary><ol id="hit-events"><li>尚无命中报告</li></ol></details>
          </section>
          <footer class="stage-footer"><span>拖动旋转 · 滚轮缩放 · 右键平移 · 点击选中</span><span id="fps">— FPS</span></footer>
        </section>
        <aside class="sidebar" aria-label="语义与生成代码"></aside>
      </main>`;
    bindStatic(root,this.events.signal);languageSwitch(root.querySelector('.app-header')!,this.events.signal);
    this.viewport = this.element('viewport');
  }
  private element<T extends HTMLElement = HTMLElement>(id: string): T { return this.root.querySelector<T>(`#${id}`)!; }
  bind(actions: Actions) {
    const options = { signal: this.events.signal };
    const buttons: Record<string, () => void> = {run:actions.replay,stop:actions.stop,step:actions.step,'reset-world':actions.resetWorld,pause:actions.togglePause,'reset-camera':actions.resetCamera,'restore-layout':()=>{actions.restoreLayout();this.refreshWorld();},'move-object':()=>{
      this.moveMode=!this.moveMode;actions.setMoveMode(this.moveMode);this.element('move-object').setAttribute('aria-pressed',String(this.moveMode));
      this.refreshWorld();
    }};
    for (const [id, action] of Object.entries(buttons)) this.element(id).addEventListener('click', () => action(), options);
    for(const axis of ['x','y','z'] as const){
      const input=this.element<HTMLInputElement>(`object-${axis}`);
      input.addEventListener('change',()=>{
        const object=this.selected?this.world?.api.get(this.selected):undefined;if(!object)return;
        try{
          this.world!.moveObject(object.id,{...object.position,[axis]:input.valueAsNumber});this.element('layout-error').hidden=true;
          input.value=this.world!.api.get(object.id)!.position[axis].toFixed(2);
        }catch(error){setText(this.element('layout-error'),()=>hostText((error as Error).message));this.element('layout-error').hidden=false;input.value=object.position[axis].toFixed(2);}
        this.refreshWorld();
      },options);
      input.addEventListener('keydown',event=>{if(event.key==='Enter')input.blur();},options);
    }
    window.addEventListener('keydown', event => {
      if (this.root.dataset.mode!=='game' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && event.code==='Space' &&
          (event.target===document.body || event.target instanceof HTMLCanvasElement) && !this.element<HTMLButtonElement>('pause').disabled) {
        event.preventDefault(); actions.togglePause();
      }
    },options);
  }
  ready() {
    this.element('loading').hidden = true;
    for (const id of ['reset-world','pause','step','stop','reset-camera','restore-layout','add-crate','add-wall']) this.element<HTMLButtonElement>(id).disabled = false;
  }
  showError(error: unknown) {
    const loading = this.element('loading'); loading.hidden = false; loading.replaceChildren();
    const heading=document.createElement('strong');setText(heading,()=>t("实验环境未能启动"));
    const message=document.createElement('p');setText(message,()=>error instanceof Error?error.message:String(error));
    loading.append(heading,message);setText(this.element('simulation-state'),()=>t("初始化失败"));
  }
  bindWorld(world:Playground,focus:(position:Vector3)=>void){
    this.world=world;
    this.element('hit-feedback').addEventListener('change',()=>world.setFeedback(this.element<HTMLInputElement>('hit-feedback').checked),{signal:this.events.signal});
    const select=(action:()=>void)=>{
      try{action();this.element('cast-error').hidden=true;this.refreshWorld();}
      catch(error){setText(this.element('cast-error'),()=>hostText((error as Error).message));this.element('cast-error').hidden=false;}
    };
    this.element('cast-object').addEventListener('click',()=>select(()=>world.selectCastTarget(this.selected)),{signal:this.events.signal});
    this.element('cast-clear').addEventListener('click',()=>select(()=>world.selectCastTarget()),{signal:this.events.signal});
    this.element('cast-point').addEventListener('click',()=>select(()=>world.selectCastTarget(undefined,{
      x:this.element<HTMLInputElement>('cast-x').valueAsNumber,y:this.element<HTMLInputElement>('cast-y').valueAsNumber,z:this.element<HTMLInputElement>('cast-z').valueAsNumber,
    })),{signal:this.events.signal});
    const options={signal:this.events.signal};
    for(const type of ['crate','wall'] as const)this.element(`add-${type}`).addEventListener('click',()=>{
      this.selectObject(world.addObject(type));
    },options);
    this.element('remove-object').addEventListener('click',()=>{
      if(this.selected&&world.canRemoveObject(this.selected)){world.removeObject(this.selected);this.selectObject();}
    },options);
    const objectId=(event:Event)=>event.target instanceof Element?(event.target.closest<HTMLButtonElement>('button[data-object]')?.dataset.object):undefined;
    this.element('world-objects').addEventListener('click',event=>{const id=objectId(event);if(id)this.selectObject(id);},options);
    this.element('world-objects').addEventListener('dblclick',event=>{
      const id=objectId(event),current=id?world.api.get(id):null;if(current)focus(new Vector3().copy(current.position));
    },options);
    this.refreshWorld();
  }
  selectObject(id?:string){this.selected=id;this.element('layout-error').hidden=true;this.refreshWorld(true);}
  setMode(mode:'lab'|'game'){
    this.root.dataset.mode=mode;this.moveMode=false;this.element('move-object').setAttribute('aria-pressed','false');
    setText(this.root.querySelector<HTMLElement>('.stage-toolbar h2')!,()=>t("测试场"));
  }
  private refreshWorld(forceInputs=false){
    if(!this.world)return;
    const objects=this.world.objects(),listObjects=this.element('world-objects');
    const buttons=new Map([...listObjects.querySelectorAll<HTMLButtonElement>('button')].map(button=>[button.dataset.object!,button]));
    for(const object of objects){
      if(buttons.has(object.id)){buttons.delete(object.id);continue;}
      const button=document.createElement('button');setText(button,()=>hostText(object.name));button.dataset.object=object.id;listObjects.append(button);
    }
    for(const button of buttons.values())button.remove();
    if(this.selected&&!objects.some(object=>object.id===this.selected))this.selected=undefined;
    const feedback=this.world.feedback,input=this.element<HTMLInputElement>('hit-feedback');
    input.checked=feedback.hitFlash&&!feedback.locked;input.disabled=feedback.locked;
    const stats=this.world.stats();setText(this.element('world-stats'),()=>t("查询 {0} · 刚体 {1}",stats.queries,stats.bodies));
    setText(this.element('hit-count'),()=>String(stats.hits));
    for(const button of this.element('world-objects').querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.object===this.selected));
    const object=this.selected?this.world.api.get(this.selected):null;
    const cast=this.world.castSelection();
    setText(this.element('cast-selection'),()=>cast.targetId?`· ${hostText(this.world!.api.get(cast.targetId)?.name??cast.targetId)}`:cast.point?t("· 空间点 ({0})",Object.values(cast.point).join(', ')):t("· 未指定"));
    this.element<HTMLButtonElement>('cast-object').disabled=!object;
    this.element<HTMLButtonElement>('remove-object').disabled=!object||!this.world.canRemoveObject(object.id);
    setText(this.element('object-info'),()=>object?t("{0} ({1}) · 位置 {2} · {3}{4}",hostText(object.name),object.id,Object.values(object.position).map(n=>n.toFixed(2)).join(', '),object.kind==='caster'?t("静态木偶 · 朝向 +X"):object.dynamic?t("受力刚体"):t("固定碰撞体"),object.kind==='target'?t(" · 生命 {0}",object.health):''):t("选中对象后可移动；双击对象按钮聚焦。"));
    setText(this.element('layout-hint'),()=>object?.kind==='caster'?t("木偶提供人物的位置、朝向和边界；效果出现在哪里、是否跟随人物，由招式决定。"):this.moveMode?t("拖动彩色箭头沿轴移动，拖动平面手柄沿平面移动。碰撞体同步移动；重跑保留布局。"):t("新增物体自动选中，可用手柄或坐标移动。重跑和重置保留布局；恢复默认布局会清除新增物体。"));
    this.element('object-position').hidden=!object;this.element<HTMLButtonElement>('move-object').disabled=!object;
    if(object)for(const axis of ['x','y','z'] as const){const input=this.element<HTMLInputElement>(`object-${axis}`);if(forceInputs||document.activeElement!==input)input.value=object.position[axis].toFixed(2);}
    const entries=this.world.api.events().slice(-6),list=this.element('hit-events');list.replaceChildren();
    for(const e of entries){const item=document.createElement('li');setText(item,()=>t("{0}s · {1} → {2} · 伤害 {3} · 命中点 ({4})",e.time.toFixed(2),e.tag,e.objectId,e.damage,Object.values(e.point).map(n=>n.toFixed(2)).join(', ')));list.append(item);}
    if(!entries.length){const item=document.createElement('li');setText(item,()=>t("尚无命中报告"));list.append(item);}
  }
  update(fps: number) { setText(this.element('fps'),()=>`${Math.round(fps)} FPS`);this.refreshWorld(); }
  setPaused(paused: boolean) {
    setText(this.element('simulation-state'),()=>paused?t("模拟已暂停"):t("模拟运行中"));
    this.element('simulation-state').parentElement!.classList.toggle('paused',paused);
    setText(this.element('pause'),()=>paused?t("继续"):t("暂停"));this.element('pause').setAttribute('aria-pressed',String(paused));
  }
  dispose() { this.events.abort(); this.root.replaceChildren(); }
}
