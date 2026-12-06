/** Host test fixtures, never spell requirements or generation context. Units: metres/seconds. */
export interface SceneObject {id:string;name:string;kind:string;position:readonly [number,number,number];size:readonly [number,number,number];color:number;dynamic:boolean;shape?:'post'}
export interface CastContext {casterId:string;targetId?:string;point?:{x:number;y:number;z:number}}
export interface SceneLayout {objects:SceneObject[];caster:[number,number,number]}
/** One set of dimensions for the visible post and all three physical shapes. */
export function postDimensions(size:SceneObject['size']){
  const height=size[1],radius=Math.min(size[0],size[2])/2;
  return {baseHeight:height*.08,baseRadius:radius,rodHeight:height*.30,rodRadius:radius*.125,
    targetHeight:height*.62,targetRadius:radius*.78,pivotY:-height*.42};
}
/** Untrusted editor snapshot; data only, never executable model instructions. */
export function parseSceneLayout(input:unknown):SceneLayout{
  const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
  const tuple=(value:unknown):value is [number,number,number]=>Array.isArray(value)&&value.length===3&&value.every(n=>typeof n==='number'&&Number.isFinite(n));
  if(!record(input)||Object.keys(input).some(key=>!['objects','caster'].includes(key))||!tuple(input.caster)||!Array.isArray(input.objects))throw Error('无效场景布局');
  const ids=new Set(['caster']);
  for(const object of input.objects){
    if(!record(object)||Object.keys(object).some(key=>!['id','name','kind','position','size','color','dynamic','shape'].includes(key))||
      !['id','name','kind'].every(key=>typeof object[key]==='string'&&(object[key] as string).trim())||
      !tuple(object.position)||!tuple(object.size)||object.size.some(n=>n<=0)||
      typeof object.color!=='number'||!Number.isInteger(object.color)||object.color<0||object.color>0xffffff||typeof object.dynamic!=='boolean'||
      (object.shape!==undefined&&object.shape!=='post')||ids.has(object.id as string))throw Error('无效场景物体');
    ids.add(object.id as string);
  }
  return structuredClone(input) as unknown as SceneLayout;
}
export function parseCastContext(input:unknown):CastContext{
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('施法上下文需要对象');
  const value=input as Record<string,unknown>;
  if(Object.keys(value).some(key=>!['casterId','targetId','point'].includes(key))||typeof value.casterId!=='string'||!value.casterId.trim())throw Error('无效施法主体或多余场景任务字段');
  if(value.targetId!==undefined&&(typeof value.targetId!=='string'||!value.targetId.trim()))throw Error('无效指向对象');
  if(value.point!==undefined){
    const point=value.point as Record<string,unknown>;
    if(!point||typeof point!=='object'||Array.isArray(point)||Object.keys(point).some(key=>!['x','y','z'].includes(key))||!['x','y','z'].every(key=>typeof point[key]==='number'&&Number.isFinite(point[key])))throw Error('施法空间点需要有限三维坐标');
  }
  if(value.point!==undefined&&value.targetId!==undefined)throw Error('请选择对象或空间点之一');
  return structuredClone(value) as unknown as CastContext;
}
export const SCENE = [
  {id:'ground',name:'地面',kind:'environment',position:[0,-.25,0],size:[28,.5,28],color:0x142032,dynamic:false},
  {id:'wall',name:'障碍墙',kind:'environment',position:[0,2,0],size:[.35,4,5],color:0x38506b,dynamic:false},
  {id:'target',name:'训练木桩',kind:'target',position:[4,1,0],size:[1.2,2,1.2],color:0xe39b46,dynamic:true,shape:'post'},
  {id:'crate',name:'可推动方块',kind:'target',position:[3,.6,3.5],size:[1.2,1.2,1.2],color:0x57b8b0,dynamic:true},
] as const satisfies readonly SceneObject[];
export const WORLD_REFERENCE = `
宿主世界接口（向量V={x,y,z}，米/秒，Y向上；运行时读取当前真实场景）
接口描述不包含当前场景布置；对象身份/位置可变，快照不是碰撞证据。
world.cast: {casterId:string,targetId?:string,point?:V}，本次施法的主体身份和可选指向（对象或世界空间点）。身份和点在运行开始时快照，输入改变在下次施放生效；宿主不自动选择或施加作用。指向不是发射点、生成区域或自动命中，也不要求所有招式使用目标。未提供的字段省略，不能假定同名场景 ID。接口不提供关卡目标、任务对象或通关答案；程序只执行用户创作的能力规则。宿主预览可提供默认指向，程序仍按设计选择空间参照。
world.objects(): {id,name,kind,position:V,forward:V,bounds:{min:V,max:V},size:[x,y,z],dynamic,collidable,health?}[]；world.get(id):同类快照|null。包含人物与环境；position 是对象根节点位置（不保证几何中心），forward 是单位前向，bounds 是当前世界轴对齐包围盒，size 是局部尺寸。dynamic 表示对象含受力刚体，约束可能限制平移；同一对象可有多个碰撞体，具体接触部件以 Hit.colliderHandle 对应的刚体为准。快照反映当前状态，可自行在施法时保存或更新时重查。字段是空间事实，不规定招式从哪个位置发出。
collidable=false 的对象仍可作空间参照，但不参与碰撞查询。模型根据设计从主体、目标、指定点或场景查询计算生成位置、朝向、范围；宿主不注入或覆盖 config.origin/direction 等效果参数。
world.camera.frame({center:V,radius:number,direction?:V}):void。招式的真实玩家镜头，实时游戏、实验台、制作采样和正式验收共用；不是 observation.camera 诊断机位。center 是要展示的主体/交互范围的世界坐标球心，radius 是该范围的正有限球半径；direction 是从球心指向相机的非零有限向量，省略时用入口的斜视方向。宿主按实际视场角和画面宽高比计算距离，留 15% 构图边距，保持透视投影。在构造阶段设置；运动招式可在共享控制 Behavior.frameUpdate 中按真实运动更新 center/radius/direction，获得跟踪、转向和变焦。每次调用复制参数，修改原对象不会自动改变镜头。应覆盖当前要读懂的主形、运动路径及必要的施法/命中参照，不用缩小镜头掩盖主形薄弱。world.camera.reset():void 释放镜头，回到入口视图；结束、停止、失败和下一次施放自动清理。没有自行调用的相机 step，也不暴露渲染器或任意窗口。接口只接收这些字段，position/target/fov 等不是 frame 参数。
Filter={ids?:string[],kinds?:string[],exclude?:string[]}，条件取交集，省略查询全部。
Hit={objectId,colliderHandle,fraction,point:V,normal:V,center:V}：fraction在0..1，point为障碍表面接触点，normal为外法线，center为接触时球心，均世界坐标。
world.sweepSphere(from:V,to:V,radius>0,filter?:Filter):Hit|null；world.raycast(from:V,to:V,filter?:Filter):Hit|null（center=point）；world.overlapSphere(center:V,radius>0,filter?:Filter):string[]。
world.impact(hit:Hit,{tag?:string,damage?:非负数,impulse?:V}):事件。显式报告，可选扣目标health或向动态刚体施加冲量；health归零不删除目标。重复伤害的去重/间隔由程序定义。
world.time:当前世界累计模拟秒数，连续游戏中跨施放递增；招式自己的经过时间应以施放时记录的起点相减，不能假定从零开始。world.events():最近128条{sequence,time,objectId,point,normal,tag,damage}；world.stats():{hits,queries,bodies,colliders}。
world.engineering.dynamicGeometry(geometry,{normals?:'compute'|'preserve'}) -> {commit()}：动态顶点使用固定缓冲布局时的默认工具，直接依赖本契约，无需查内部源码。在源码构造阶段、返回系统给宿主注册前创建一次。默认compute先用Three.computeVertexNormals建立法线；随后Behavior中原地修改position并调用commit()，标记position上传、重算法线和几何包围盒/球。preserve保留自定义法线（需要改法线时自行needsUpdate）。UV、自定义属性、index的原地数值修改仍自行needsUpdate；commit不上传未变通道。全部attributes与index的对象、数组和布局必须保持，增删/替换或改变长度会明确报错，避免源几何已变而Quarks批次仍引用旧数据。允许零顶点；不创建形态、不改材质、不重启粒子、不管理资源；可变geometry用own登记，不修改shared共享资源。此工具不扩展Quarks对自定义着色通道或morphAttributes的支持；需要换缓冲布局时按原生系统生命周期处理。
查询只返回结果，运动与响应由程序决定；通常物理规律默认遵循，用户指定时可忽略重力、过滤墙、穿透或反弹。按设计选择共享主体或独立粒子的查询粒度。扫掠只覆盖当前障碍位姿的一条直线，曲线需分段；起始穿入时法线可能不可靠。
world.physics是原生RAPIER.World：按需创建原生刚体/碰撞体，在Quarks Behavior中同步外观，避免二次积分。宿主负责step、事件队列与结束回收，禁止自行step/free或删除宿主设施。力/冲量/运动学目标在下一物理步生效；新建/移动碰撞体的场景查询等下一物理步。world.contacts():上一物理步的{a,b,started,time}[]，a/b为collider handle，须对碰撞体启用RAPIER.ActiveEvents.COLLISION_EVENTS。
`;
