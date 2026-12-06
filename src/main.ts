import './style.css';
import './game.css';
import {Viewport} from './rendering/Viewport.ts';
import {Interface} from './ui/Interface.ts';
import {VisualEffects} from './world/VisualEffects.ts';
import {Runtime} from './runtime/Runtime.ts';
import {BehaviorPanel} from './ui/BehaviorPanel.ts';
import {Playground} from './world/Playground.ts';
import {GamePanel} from './ui/GamePanel.ts';
import {builtinSpells} from './examples/builtinSpells.ts';
import {initializeLocale} from './i18n/ui.ts';
initializeLocale();
const ui=new Interface(document.querySelector<HTMLDivElement>('#app')!);
let dispose=()=>ui.dispose();
try{
  const viewport=new Viewport(ui.viewport);
  const world=await Playground.create(viewport.scene),visuals=new VisualEffects(viewport.scene,world),runtime=new Runtime(visuals);
  const setPaused=(value:boolean)=>{runtime.paused=value;ui.setPaused(value);};
  const resetWorld=(restoreLayout=false)=>{lab.beforeReset();runtime.reset(restoreLayout);lab.clear();};
  const lab=new BehaviorPanel(runtime,resetWorld,setPaused,builtinSpells,selection=>viewport.applyPlayerView(selection));
  ui.bindWorld(world,position=>viewport.focus(position));
  const game=new GamePanel(document.querySelector<HTMLDivElement>('#app')!,world,runtime,lab,ui,viewport);
  // Picking follows visible placements even while Rapier's fixed step is paused.
  viewport.onPick=ray=>{
    if(game.pick(ray))return;
    const roots=world.objects().map(o=>world.objectMesh(o.id)!);
    let object=ray.intersectObjects(roots,true)[0]?.object;
    while(object&&!roots.some(root=>root===object))object=object.parent??undefined;
    ui.selectObject(object?.name);
  };
  viewport.onMove=(id,position)=>world.moveObject(id,position);
  ui.bind({replay:()=>lab.replay(),stop:()=>lab.stop(),step:()=>lab.step(),resetWorld,restoreLayout:()=>resetWorld(true),setMoveMode:enabled=>viewport.setMoveMode(enabled),togglePause:()=>{setPaused(!runtime.paused);lab.refresh();},resetCamera:()=>viewport.resetCamera()});
  runtime.onStep=()=>{if(game.active)game.sample();else lab.sample();};
  ui.ready();if(!game.active)setPaused(true);
  let previous:number|undefined,uiElapsed=0,fps=60;
  const visibility=()=>{previous=undefined;runtime.clearAccumulator();};
  document.addEventListener('visibilitychange',visibility);
  viewport.renderer.setAnimationLoop(time=>{
    const delta=previous===undefined?0:(time-previous)/1000;previous=time;if(document.hidden)return;
    game.update(delta);runtime.advance(delta);
    if(delta>0)fps+=(1/delta-fps)*.05;uiElapsed+=delta;
    if(uiElapsed>=.1){ui.update(fps);lab.refresh();game.refresh();uiElapsed=0;}
    viewport.editObject(!game.active&&ui.selectedObject?world.objectMesh(ui.selectedObject):undefined);viewport.render(visuals);
  });

  dispose=()=>{document.removeEventListener('visibilitychange',visibility);viewport.renderer.setAnimationLoop(null);lab.beforeReset();runtime.reset();game.dispose();lab.dispose();visuals.dispose();world.dispose();viewport.dispose();ui.dispose();};
}catch(error){console.error(error);ui.showError(error);}
if(import.meta.hot)import.meta.hot.dispose(()=>dispose());
