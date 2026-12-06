import {t,setText,bindStatic,hostText,languageSwitch} from '../i18n/ui.ts';
import * as THREE from 'three';
import {Expedition} from '../game/Expedition.ts';
import type {Playground} from '../world/Playground.ts';
import type {Runtime} from '../runtime/Runtime.ts';
import type {BehaviorPanel} from './BehaviorPanel.ts';
import type {Interface} from './Interface.ts';
import type {Viewport} from '../rendering/Viewport.ts';
import type {SavedSpell} from '../../server/generationHistory.ts';

const glyph=`<svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M20 3 35 12v16L20 37 5 28V12L20 3Z" stroke="currentColor"/><path d="m20 9 8 11-8 11-8-11 8-11Z" fill="currentColor"/><path d="M20 3v6m0 22v6M5 12l7 8m16 0 7-8" stroke="currentColor"/></svg>`;
const icons=['◈','◎','✧'];

/** Player UI owns goals and controls. Only the player's spell description enters creation. */
export class GamePanel {
  readonly game:Expedition;
  private readonly shell=document.createElement('section');
  private readonly events=new AbortController();
  private readonly keys=new Set<string>();
  private selected='';
  private renderedSpells?:readonly SavedSpell[];
  private renderedCandidate?:string;
  private renderedCandidateId?:string;
  private welcome=true;
  private forge=false;
  private help=false;
  private repair?:SavedSpell;
  private notice=()=>'';
  private reportedError?:string;
  private previousView?:{position:THREE.Vector3;target:THREE.Vector3};
  private pointer?:{x:number;y:number};
  get active(){return this.game.active;}

  constructor(private readonly root:HTMLElement,private readonly world:Playground,private readonly runtime:Runtime,
    private readonly lab:BehaviorPanel,private readonly ui:Interface,private readonly viewport:Viewport){
    this.game=new Expedition(world,runtime,viewport.scene);
    this.shell.className='game-shell';this.shell.setAttribute('aria-label','遗迹回响');
    this.shell.innerHTML=`
      <header class="game-header"><a class="game-brand" href="/" aria-label="遗迹回响首页">${glyph}<span>遗迹回响<small>RUNTIME SPELLCRAFT</small></span></a>
        <div class="region-track" aria-label="探索进度"><span id="game-region-index">01 / 03</span><span id="game-region-name"></span></div>
        <nav><button id="game-help" class="quiet-button" aria-label="操作说明">玩法</button><button id="game-lab" class="quiet-button">实验台</button><button id="game-forge" class="forge-button">✧ 创造招式</button></nav>
      </header>
      <section class="mission-panel"><p class="eyebrow">当前委托 · 遗迹回收</p><h1 id="game-title"></h1><p id="game-mission"></p>
        <div class="mission-progress"><span>灵石归位</span><strong id="game-progress">0 / 1</strong></div><div class="progress-track"><i id="game-progress-bar"></i></div><p class="relic-health">保护遗迹核心 <span id="game-health">100%</span></p>
        <p id="game-hint"></p><button id="game-restart" class="text-button">重新开始本区</button>
      </section>
      <div class="arena-label"><i></i> LIVE PHYSICS <span>你的招式，真实的作用。</span></div>
      <div class="game-toast" id="game-notice" role="status"></div>
      <section class="spell-dock" aria-label="装备招式"><div class="dock-heading"><span>携带的招式</span><button id="game-library" class="text-button">查看全部</button></div>
        <div id="game-spells" class="game-spells"></div>
        <div class="cast-row"><p id="game-spell-description"></p><button id="game-cast" class="cast-button">施放 <kbd>空格</kbd></button><button id="game-stop" hidden>结束当前招式</button></div>
      </section>
      <footer class="game-footer"><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动 <b>·</b> 鼠标瞄准 <b>·</b> 点击 / 空格施法 <b>·</b> <kbd>1</kbd><kbd>2</kbd> 换招</span><span id="game-cast-count">0 次施法</span></footer>
      <div class="touch-controls" aria-label="触屏移动"><button data-move="up" aria-label="向前移动">W</button><div><button data-move="left" aria-label="向左移动">A</button><button data-move="down" aria-label="向后移动">S</button><button data-move="right" aria-label="向右移动">D</button></div></div>
      <div class="game-modal welcome-modal" id="game-welcome"><div class="welcome-art">${glyph}<span>THE ECHOES OF YOUR IMAGINATION</span></div><div class="welcome-copy"><p class="eyebrow">一场关于创造的探索</p><h2>想象一种力量。<br><em>亲手试试它。</em></h2><p>走进遗迹，移动、瞄准、施法。让散落的核心回到光环中，探索你的能力能做到什么。</p><div class="welcome-steps"><span><b>01</b> 描述你的招式</span><span><b>02</b> 让它成为能力</span><span><b>03</b> 在世界中使用</span></div><button id="game-start" class="large-primary">进入遗迹</button><small>可先用两种示范招式试玩，也可随时创造自己的能力。</small></div></div>
      <div class="game-modal result-modal" id="game-result" hidden role="dialog" aria-modal="true" aria-labelledby="game-result-title"><p class="eyebrow" id="game-result-kicker"></p><h2 id="game-result-title"></h2><p id="game-result-copy"></p><div><button id="game-next" class="large-primary">探索下一区域</button><button id="game-result-retry">再试一次</button></div></div>
      <div class="sheet-backdrop" id="forge-backdrop" hidden></div><aside id="forge-sheet" class="forge-sheet" hidden role="dialog" aria-modal="true" aria-labelledby="forge-title"><header><div><p class="eyebrow">SPELL STUDIO</p><h2 id="forge-title">把想法变成招式</h2></div><button id="forge-close" aria-label="关闭招式工坊">关闭</button></header><p class="forge-intro">写下它的形态、运动和作用。招式会先在独立试验场检查，再由你带回遗迹使用。</p><div class="forge-tabs"><button id="forge-create-tab" aria-pressed="true">创造</button><button id="forge-library-tab" aria-pressed="false">招式册</button></div><div id="forge-create"><div id="forge-repair" hidden><label for="spell-feedback">想怎样修改这招？</label><textarea id="spell-feedback" rows="3" placeholder="例如：扩大作用范围，让脉冲更清楚；保留原来的运动方式。"></textarea><p>仅依据你的修改意见调整能力。</p></div><div id="forge-editor"></div></div><div id="forge-library" hidden><p class="library-intro">选择一招，带回遗迹。示范招式为手写程序；你的新招式由 Agent 创作。</p><div id="forge-spells"></div></div><footer><p id="forge-notice" role="status"></p><button id="forge-equip" class="large-primary">装备当前招式并返回</button></footer></aside>
      <div id="game-help-panel" class="game-modal help-modal" hidden role="dialog" aria-modal="true" aria-labelledby="help-title"><p class="eyebrow">探索指南</p><h2 id="help-title">改变站位，改变结果。</h2><p>用 WASD 或方向键移动。鼠标指向地面或物体，点击场景或按空格施法。触屏点击场景瞄准，再按“施放”。</p><p>推动脉冲沿你的指向前进；引力旋涡在指向点附近牵引物体。墙会阻挡作用，物体也会保留运动惯性。</p><p>同一招式可以重复使用。每次施法都保留场景结果，靠近目标并调整角度，往往比反复原地施放更有效。</p><button id="game-help-close" class="large-primary">继续探索</button></div>`;
    bindStatic(this.shell,this.events.signal);languageSwitch(this.shell.querySelector('.game-header nav')!,this.events.signal);
    const helpActions=document.createElement('div');helpActions.className='help-actions';
    const restart=document.createElement('button');restart.id='help-restart';setText(restart,()=>t("重开本区"));
    const laboratory=document.createElement('button');laboratory.id='help-lab';setText(laboratory,()=>t("打开实验台"));helpActions.append(restart,laboratory);
    this.shell.querySelector('#game-help-panel')!.append(helpActions);
    root.append(this.shell);
    const labBack=document.createElement('button');labBack.id='mode-game';setText(labBack,()=>t("返回遗迹"));labBack.className='lab-back-button';root.querySelector('.app-header')!.append(labBack);
    const on=(id:string,fn:()=>void)=>this.el(id).addEventListener('click',fn,{signal:this.events.signal});
    on('mode-game',()=>this.setMode(true));on('game-lab',()=>this.setMode(false));
    on('game-start',()=>{this.welcome=false;this.syncPause();this.refresh();});
    on('game-help',()=>{this.help=true;this.syncPause();this.refresh();});on('game-help-close',()=>{this.help=false;this.syncPause();this.refresh();});
    on('help-restart',()=>{this.help=false;this.restart();});on('help-lab',()=>{this.help=false;this.setMode(false);});
    on('game-forge',()=>this.openForge());on('game-library',()=>this.openForge(true));
    on('forge-close',()=>this.closeForge());on('forge-backdrop',()=>this.closeForge());
    on('forge-create-tab',()=>this.forgeTab(false));on('forge-library-tab',()=>this.forgeTab(true));
    on('forge-equip',()=>{if(lab.currentCandidate)this.selected=lab.currentSpellRecordId??this.spells().find(spell=>spell.candidate===lab.currentCandidate)?.recordId??'current';this.closeForge();});
    on('game-restart',()=>this.restart());on('game-result-retry',()=>this.restart());on('game-next',()=>{if(this.game.roomIndex===2)this.game.restart(0);else this.game.next();this.notice=()=>'';this.syncPause();this.refresh();});
    on('game-cast',()=>this.cast());on('game-stop',()=>{runtime.stopAll();this.notice=()=>t("已结束当前招式，可以重新施放。");this.refresh();});
    this.el('game-spells').addEventListener('click',event=>{const id=(event.target as HTMLElement).closest<HTMLElement>('[data-equip]')?.dataset.equip;if(id){this.selected=id;this.refresh();}},{signal:this.events.signal});
    this.el('forge-spells').addEventListener('click',event=>{const button=(event.target as HTMLElement).closest<HTMLElement>('[data-equip],[data-repair]');if(!button)return;const id=button.dataset.equip??button.dataset.repair;const spell=this.spells().find(s=>s.recordId===id);if(!spell)return;this.selected=spell.recordId;lab.selectSpell(spell);if(button.dataset.repair){this.repair=spell;this.el<HTMLTextAreaElement>('spell-feedback').value='';this.forgeTab(false);}else this.closeForge();this.refresh();},{signal:this.events.signal});
    for(const button of this.shell.querySelectorAll<HTMLButtonElement>('[data-move]')){
      const key={up:'KeyW',left:'KeyA',down:'KeyS',right:'KeyD'}[button.dataset.move!]!;
      button.addEventListener('pointerdown',event=>{event.preventDefault();button.setPointerCapture(event.pointerId);this.keys.add(key);},{signal:this.events.signal});
      for(const name of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(name,()=>this.keys.delete(key),{signal:this.events.signal});
    }
    window.addEventListener('keydown',event=>{
      if(!this.active||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement||event.target instanceof HTMLSelectElement)return;
      if(event.code==='Escape'){if(this.forge)this.closeForge();else{this.help=!this.help;this.syncPause();this.refresh();}return;}
      if(this.forge||this.welcome||this.help)return;
      if(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(event.code)){event.preventDefault();this.keys.add(event.code);}
      if(event.code==='Space'&&!event.repeat)this.cast();
      if(/^Digit[1-9]$/.test(event.code)){const spell=this.spells()[Number(event.code.slice(-1))-1];if(spell){this.selected=spell.recordId;this.refresh();}}
    },{signal:this.events.signal});
    window.addEventListener('keyup',event=>this.keys.delete(event.code),{signal:this.events.signal});
    window.addEventListener('blur',()=>this.keys.clear(),{signal:this.events.signal});
    viewport.renderer.domElement.addEventListener('pointermove',event=>{if(event.pointerType!=='touch')this.pointer={x:event.clientX,y:event.clientY};},{signal:this.events.signal});
    document.addEventListener('visibilitychange',()=>{this.keys.clear();},{signal:this.events.signal});
    if(new URLSearchParams(location.search).get('mode')!=='lab')this.setMode(true);
    else{this.shell.hidden=true;ui.setMode('lab');}
  }
  private el<T extends HTMLElement=HTMLElement>(id:string){return document.getElementById(id) as T;}
  private spells():SavedSpell[]{
    const spells=[...this.lab.availableSpells];
    if(this.lab.currentCandidate&&!spells.some(s=>this.lab.currentSpellRecordId?s.recordId===this.lab.currentSpellRecordId:s.candidate===this.lab.currentCandidate)){
      let name=t("新招式");try{name=JSON.parse(this.lab.currentCandidate).name??name;}catch{}
      spells.push({recordId:this.lab.currentSpellRecordId??'current',name,prompt:this.lab.currentPrompt,candidate:this.lab.currentCandidate});
    }
    return spells;
  }
  private chosen(){const spells=this.spells();return spells.find(s=>s.recordId===this.selected)??spells[0];}
  private syncPause(){this.keys.clear();this.runtime.paused=this.welcome||this.forge||this.help||this.game.status!=='playing';}
  setMode(active:boolean){
    if(active===this.active||this.lab.generating)return;
    this.lab.stop();this.lab.clear();this.viewport.setMoveMode(false);this.ui.selectObject();
    if(active){this.previousView={position:this.viewport.camera.position.clone(),target:this.viewport.controls.target.clone()};this.game.enter();}
    else{this.closeForge();this.game.leave();}
    this.ui.setMode(active?'game':'lab');this.shell.hidden=!active;this.viewport.grid.visible=!active;
    this.viewport.applyPlayerView(active?{entry:'game'}:{entry:'workbench'});this.viewport.controls.enabled=!active;
    if(!active&&this.previousView){this.viewport.camera.position.copy(this.previousView.position);this.viewport.controls.target.copy(this.previousView.target);this.viewport.controls.update();}
    this.lab.onCreate=active?()=>{void this.create();}:undefined;
    if(active){this.syncPause();this.refresh();}
  }
  private restart(){if(this.lab.generating)return;this.game.restart();this.notice=()=>'';this.syncPause();this.refresh();}
  private openForge(library=false){this.forge=true;this.repair=undefined;this.el('forge-editor').append(this.lab.element);const settings=this.lab.element.querySelector<HTMLDetailsElement>('.model-settings');if(settings&&this.lab.generationReady)settings.open=false;this.forgeTab(library);this.syncPause();this.refresh();this.el('forge-sheet').scrollTop=0;}
  private closeForge(){if(this.lab.generating)return;this.forge=false;this.repair=undefined;this.root.querySelector('.sidebar')!.append(this.lab.element);this.syncPause();this.refresh();}
  private forgeTab(library:boolean){this.el('forge-create').hidden=library;this.el('forge-library').hidden=!library;this.el('forge-create-tab').setAttribute('aria-pressed',String(!library));this.el('forge-library-tab').setAttribute('aria-pressed',String(library));this.refresh();}
  private async create(){
    const feedback=this.el<HTMLTextAreaElement>('spell-feedback').value.trim();
    if(this.repair&&!feedback){setText(this.el('forge-notice'),()=>t("请先写下你希望改变的招式行为或外观。"));return;}
    const original=this.repair;
    try{
      await this.lab.generateSpell({prompt:original?.prompt??this.lab.currentPrompt,playerView:{entry:'game'},isolated:true,
        ...(original?{repair:{candidate:original.candidate,originalPrompt:original.prompt,feedback}}:{})});
      this.repair=undefined;this.refresh();
    }catch(error){setText(this.el('forge-notice'),()=>(error as Error).message);}
  }
  private cast(){
    if(!this.active||this.welcome||this.forge||this.help||this.lab.generating)return;
    const spell=this.chosen();if(!spell)return;
    try{const id=this.game.cast(spell.candidate);this.notice=()=>id?'': t("当前招式仍在运行，可以等待结束或主动收招。");}
    catch(error){this.notice=()=>t("这次施放未能完成：{0}",(error as Error).message);}
    this.refresh();
  }
  private aim(ray:THREE.Raycaster){
    const point=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),new THREE.Vector3());
    if(!point)return;
    point.x=THREE.MathUtils.clamp(point.x,-11,11);point.z=THREE.MathUtils.clamp(point.z,-9,9);
    const roots:THREE.Object3D[]=this.world.objects().filter(o=>o.id!=='ground'&&o.id!=='caster').map(o=>this.world.objectMesh(o.id)!).filter(Boolean);
    let object:THREE.Object3D|undefined=ray.intersectObjects(roots,true)[0]?.object;
    while(object&&!roots.includes(object))object=object.parent??undefined;
    this.game.aim(point,object?.name);
  }
  pick(ray:THREE.Raycaster){if(!this.active)return false;if(this.welcome||this.forge||this.help)return true;this.aim(ray);if(!matchMedia('(pointer:coarse)').matches)this.cast();return true;}
  update(delta:number){
    if(!this.active||this.welcome||this.forge||this.help||this.lab.generating||this.game.status!=='playing')return;
    const has=(...keys:string[])=>keys.some(key=>this.keys.has(key));
    const horizontal=Number(has('KeyD','ArrowRight'))-Number(has('KeyA','ArrowLeft'));
    const vertical=Number(has('KeyS','ArrowDown'))-Number(has('KeyW','ArrowUp'));
    const forward=this.viewport.controls.target.clone().sub(this.viewport.camera.position);forward.y=0;forward.normalize();
    const right=new THREE.Vector3(-forward.z,0,forward.x);
    const movement=right.multiplyScalar(horizontal).addScaledVector(forward,-vertical);
    this.game.updateMovement(delta,{x:movement.x,z:movement.z});
    if(this.pointer){const rect=this.viewport.renderer.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((this.pointer.x-rect.left)/rect.width*2-1,1-(this.pointer.y-rect.top)/rect.height*2),this.viewport.camera);this.aim(ray);}
  }
  sample(){if(this.active){this.game.sample();this.showRunError();}}
  private showRunError(){
    const run=[...this.runtime.instances.values()].find(run=>run.status==='error');
    if(run&&this.reportedError!==run.id){this.reportedError=run.id;this.notice=()=>t("招式运行出错：{0}。可以换一招，或在招式册中提出修改意见。",run.error);}
  }
  refresh(){
    if(!this.active)return;
    this.showRunError();
    const game=this.game,spells=this.spells(),selected=this.chosen();if(selected)this.selected=selected.recordId;
    if(this.renderedSpells!==this.lab.availableSpells||this.renderedCandidate!==this.lab.currentCandidate||this.renderedCandidateId!==this.lab.currentSpellRecordId){
      this.renderedSpells=this.lab.availableSpells;this.renderedCandidate=this.lab.currentCandidate;this.renderedCandidateId=this.lab.currentSpellRecordId;
      this.el('game-spells').replaceChildren();this.el('forge-spells').replaceChildren();
      spells.forEach((spell,index)=>{
        const button=document.createElement('button');button.className='spell-slot';button.dataset.equip=spell.recordId;
        const icon=document.createElement('span');icon.className='spell-glyph';setText(icon,()=>icons[index%icons.length])!;
        const label=document.createElement('span'),name=document.createElement('strong'),note=document.createElement('small');setText(name,()=>spell.recordId.startsWith('builtin-')?hostText(spell.name):spell.name);setText(note,()=>spell.recordId.startsWith('builtin-')?t("示范招式 · 手写"):spell.agent?.status==='verified'?t("Agent 创作"):t("待验收 · 可试放"));label.append(name,note);
        const key=document.createElement('kbd');setText(key,()=>String(index+1));button.append(icon,label,key);this.el('game-spells').append(button);
        const card=document.createElement('article');card.className='library-spell';const title=document.createElement('h3');setText(title,()=>spell.recordId.startsWith('builtin-')?hostText(spell.name):spell.name);
        const desc=document.createElement('p');setText(desc,()=>spell.recordId.startsWith('builtin-')?hostText(spell.prompt):spell.prompt);const source=document.createElement('small');setText(source,()=>note.textContent);
        const equip=document.createElement('button');equip.dataset.equip=spell.recordId;setText(equip,()=>t("装备"));const repair=document.createElement('button');repair.dataset.repair=spell.recordId;setText(repair,()=>t("修改这招"));card.append(title,source,desc,equip,repair);this.el('forge-spells').append(card);
      });
    }
    for(const button of this.el('game-spells').querySelectorAll<HTMLElement>('[data-equip]'))button.setAttribute('aria-pressed',String(button.dataset.equip===this.selected));
    setText(this.el('game-region-index'),()=>`${String(game.roomIndex+1).padStart(2,'0')} / 03`);
    setText(this.el('game-region-name'),()=>hostText(game.room.name));setText(this.el('game-title'),()=>hostText(game.room.name));
    setText(this.el('game-mission'),()=>t("将灵石送入青色回收环，停稳后回收。"));setText(this.el('game-hint'),()=>hostText(game.room.hint));
    setText(this.el('game-progress'),()=>`${game.collected} / ${game.total}`);this.el('game-progress-bar').style.width=`${game.total?game.collected/game.total*100:0}%`;
    setText(this.el('game-health'),()=>`${Math.max(0,Math.round(game.health))}%`);
    setText(this.el('game-cast-count'),()=>t("{0} 次施法",game.casts));
    setText(this.el('game-spell-description'),()=>(selected?.recordId.startsWith('builtin-')?hostText(selected.prompt):selected?.prompt)??t("打开招式工坊，创造你的第一种能力。"));
    setText(this.el('game-notice'),()=>this.notice());this.el('game-notice').hidden=!this.notice();
    const running=[...this.runtime.instances.values()].some(r=>r.status==='running');
    this.el<HTMLButtonElement>('game-cast').disabled=running||!selected||game.status!=='playing';this.el('game-stop').hidden=!running;
    this.el('game-welcome').hidden=!this.welcome;this.el('game-help-panel').hidden=!this.help;
    this.el('forge-sheet').hidden=!this.forge;this.el('forge-backdrop').hidden=!this.forge;
    this.el('forge-repair').hidden=!this.repair;setText(this.el('forge-title'),()=>this.repair?t("修改 · {0}",this.repair.name):t("把想法变成招式"));
    this.el<HTMLTextAreaElement>('intent').readOnly=!!this.repair;this.el<HTMLTextAreaElement>('intent').setAttribute('aria-label',this.repair?t("原始招式需求"):t("招式描述"));
    for(const id of ['forge-close','forge-equip','game-lab','game-restart'])this.el<HTMLButtonElement>(id).disabled=this.lab.generating;
    this.el<HTMLButtonElement>('forge-equip').disabled=this.lab.generating||!this.lab.currentCandidate;
    if(this.forge)setText(this.el('forge-notice'),()=>this.lab.generationMessage);
    const result=game.status==='success'||game.status==='failed';this.el('game-result').hidden=!result||this.forge;this.el('game-result').dataset.status=game.status;
    setText(this.el('game-result-kicker'),()=>game.status==='success'?'EXPEDITION COMPLETE':t("尝试另一种用法"));
    setText(this.el('game-result-title'),()=>game.status==='success'?(game.roomIndex===2?t("遗迹已重新点亮"):t("核心已归位")):t("这次探索结束了"));
    setText(this.el('game-result-copy'),()=>hostText(game.reason));this.el('game-next').hidden=game.status!=='success';
    setText(this.el('game-next'),()=>game.roomIndex===2?t("再次探索"):t("探索下一区域"));
    if(result)this.runtime.paused=true;
  }
  dispose(){this.events.abort();this.game.dispose();this.shell.remove();this.el('mode-game')?.remove();}
}
