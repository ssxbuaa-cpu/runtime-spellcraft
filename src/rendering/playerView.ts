/** Player rendering is shared by the live UI and evidence capture. Authored
 * framing is part of the spell; observation cameras remain diagnostic only. */
export const PLAYER_VIEW_PROTOCOL='player-view-v3';
export type PlayerViewSelection={entry:'workbench'}|{entry:'game'};
type Vec={x:number;y:number;z:number};
export interface SpellFraming {center:Vec;radius:number;direction?:Vec}
/** Copy at the API boundary: later mutations must use another explicit frame(). */
export function parseSpellFraming(value:unknown):SpellFraming{
  const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
  const vector=(v:unknown):v is Vec=>record(v)&&Object.keys(v).every(key=>['x','y','z'].includes(key))&&['x','y','z'].every(key=>typeof v[key]==='number'&&Number.isFinite(v[key]));
  if(!record(value)||Object.keys(value).some(key=>!['center','radius','direction'].includes(key))||!vector(value.center)||typeof value.radius!=='number'||!Number.isFinite(value.radius)||value.radius<=0||
    value.direction!==undefined&&(!vector(value.direction)||Math.hypot(value.direction.x,value.direction.y,value.direction.z)===0))
    throw Error('world.camera.frame 需要 {center:{x,y,z},radius:正有限数,direction?:非零{x,y,z}}；不接受其他字段');
  return structuredClone(value) as unknown as SpellFraming;
}
export const PLAYER_FRAME={width:960,height:540,aspect:16/9};
export const PLAYER_RENDERING={
  pixelRatio:{maximum:1.75,evidence:1},
  projection:{type:'perspective' as const,fov:42,near:.1,far:150},
  background:'#090f1b',fog:{color:'#090f1b',near:24,far:65},
  hemisphere:{sky:'#9cb8df',ground:'#182030',intensity:1.1},
  sun:{color:'#e5eeff',intensity:2,position:[-6,12,7] as [number,number,number],shadow:{size:1024,left:-12,right:12,top:12,bottom:-12,near:.5,far:40,normalBias:.035,bias:-.0002}},
  grid:{size:28,divisions:28,center:'#3c5269',lines:'#253548',height:.012},
  toneMapping:'ACESFilmicToneMapping' as const,exposure:1,
  bloom:{strength:.35,radius:.4,threshold:1},
};

export function playerView(selection:PlayerViewSelection={entry:'workbench'}){
  if(!selection||!['workbench','game'].includes(selection.entry)||Object.keys(selection).some(key=>key!=='entry'))throw Error('未知玩家视角入口');
  const game=selection.entry==='game';
  const position:[number,number,number]=game?[9,12,13]:[11,9,13];
  const target:[number,number,number]=game?[0,0,0]:[0,2.6,0];
  return {protocol:PLAYER_VIEW_PROTOCOL,id:`${PLAYER_VIEW_PROTOCOL}/${selection.entry}`,entry:selection.entry,
    frame:{...PLAYER_FRAME},
    camera:{position,target,relativeTo:'world' as const},projection:{...PLAYER_RENDERING.projection},rendering:PLAYER_RENDERING,
    framing:{source:'world.camera.frame' as const,scope:'live-and-evidence' as const,margin:1.15}};
}

/** Deterministic sphere fitting. It depends on simulation state, never capture
 * requests or render count, so a tracking spell is framed identically in play. */
export function resolveSpellCamera(framing:SpellFraming,selection:PlayerViewSelection={entry:'workbench'},aspect=PLAYER_FRAME.aspect){
  if(!Number.isFinite(aspect)||aspect<=0)throw Error('玩家画面宽高比必须为正有限数');
  const frame=parseSpellFraming(framing),view=playerView(selection);
  const center:[number,number,number]=[frame.center.x,frame.center.y,frame.center.z];
  const direction=frame.direction?[frame.direction.x,frame.direction.y,frame.direction.z]:view.camera.position.map((value,index)=>value-view.camera.target[index]!);
  const length=Math.hypot(...direction),vertical=view.projection.fov*Math.PI/360,horizontal=Math.atan(Math.tan(vertical)*aspect);
  const distance=frame.radius*view.framing.margin/Math.sin(Math.min(vertical,horizontal));
  const position=direction.map((value,index)=>center[index]!+value/length*distance) as [number,number,number];
  if(![...position,distance].every(Number.isFinite))throw Error('world.camera.frame 构图范围超出有限相机坐标');
  return {camera:{position,target:center,relativeTo:'world' as const},
    projection:{...view.projection,near:Math.min(view.projection.near,frame.radius*.1),far:Math.max(view.projection.far,distance+frame.radius*2)},
    fog:{near:Math.max(view.rendering.fog.near,distance-frame.radius*1.5),far:Math.max(view.rendering.fog.far,distance+frame.radius*2)},framing:frame};
}
