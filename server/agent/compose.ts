import type {Program} from '../../src/runtime/program.ts';
import type {Artifact,ModelTask,Plan,Observation} from './contracts.ts';

/** The shared data ABI is distinct from each producer/consumer entry point. */
const MODEL_PARTS_CONTRACT=`模型部件数据约定：
create() 无参数，每次返回 {parts:[{name,geometry,material,color}]}。
name 与 task.contract.parts 完全一致且唯一；geometry 为有 position/normal 的非空 BufferGeometry；material 为单个 THREE.Material；color 为 [r,g,b,a]，RGB非负有限数，alpha在0..1。建议材质基础色白、opacity=1，颜色/淡出统一由粒子RGBA驱动，需要透明时设置 transparent=true。
单位米，右手坐标，+Y上、+Z前；部件几何已烘焙到同一模型局部坐标，contract.origin 描述原点，contract.size 为整体 XYZ 包围盒尺寸（运行校验容差2%或1毫米）。parts 数据不含 Mesh/Group 或私有更新方法。
所有部件几何/材质/纹理创建即 own，或以模型id限定 shared key 缓存不可变资源；消费者不得原地修改共享几何/材质。`;

export const MODEL_CONTRACT=`独立模型生产者入口：
模型 source 是同步函数体，参数 Q,THREE,shared,own；最外层 return {create}。
Q 为 three.quarks 0.17.1，THREE 为注入的 Three.js 命名空间。own(resource) 登记并返回可 dispose 的资源；shared(key,factory) 按非空 key 创建或复用资源并登记引用，普通状态对象不传给它们。
只负责实体形状/表面，不创建粒子系统、不访问 world、不写运动/碰撞/时间逻辑。
${MODEL_PARTS_CONTRACT}
模型工厂没有 begin/update/stop，宿主也不会自动调用此类方法。资源由宿主释放；刚体/碰撞、触发和生命周期归非建模代码。`;

/** Consumer instructions are appended only where effect code is planned, built or revised. */
export const MODEL_CONSUMER_CONTRACT=`完整招式的代码入口：
source 是同步函数体，参数 Q,THREE,shared,own,config,world,RAPIER,assets；直接返回独立 Q.ParticleSystem 或包含全部发射器的 THREE.Object3D 树。
assets 由集成器注入，源码直接使用，不自行声明或包装入口。没有独立模型时，自行构造所需几何与全部粒子系统；有模型时只消费对应 assets[id].create() 的部件数据。
${MODEL_PARTS_CONTRACT}
调用 assets[id].create() 后为每个 part 创建 Quarks Mesh 系统（instancingGeometry:part.geometry,material:part.material,startColor:new Q.ConstantColor(new Q.Vector4(...part.color))），把 system.emitter 加入返回树。
运动、朝向、缩放、淡入淡出由消费者的粒子 position/rotation/size/color 及 Behavior 驱动；同一刚性对象各部件变换一致。材质 color/opacity 不能代替粒子 RGBA。`;

// Generated glue is identical in model previews and final programs. It validates actual returns.
function modelBinding(task:ModelTask,artifact:Artifact):string{
  return `assets[${JSON.stringify(task.id)}] = (() => {
const factory = (function(Q,THREE,shared,own){
"use strict";
${artifact.source}
})(Q,THREE,shared,own);
if (!factory || typeof factory.create !== 'function') throw Error(${JSON.stringify(`模型 ${task.id} 必须 return {create}`)});
return {create() {
const result = factory.create(), expected = ${JSON.stringify(task.contract.parts)};
if (!result || !Array.isArray(result.parts) || result.parts.length !== expected.length) throw Error('模型 parts 数量不符合契约');
const names = new Set(), bounds = new THREE.Box3();
for (const part of result.parts) {
if (!part || !expected.includes(part.name) || names.has(part.name)) throw Error('模型部件名不符合契约');
names.add(part.name);
if (!part.geometry?.isBufferGeometry || !part.geometry.attributes.position?.count || !part.geometry.attributes.normal || !part.material?.isMaterial) throw Error('模型必须返回有法线的 BufferGeometry 和单个 Material');
for (const key of ['position','normal']) {
const attribute = part.geometry.attributes[key];
if (attribute.itemSize < 3 || attribute.count !== part.geometry.attributes.position.count) throw Error('模型顶点/法线结构不符');
for (let i=0;i<attribute.count;i++) if (![attribute.getX(i),attribute.getY(i),attribute.getZ(i)].every(Number.isFinite)) throw Error('模型几何含非有限数');
}
if (!Array.isArray(part.color) || part.color.length !== 4 || !part.color.every(n => Number.isFinite(n) && n >= 0) || part.color[3] > 1) throw Error('模型必须提供粒子 RGBA');
part.geometry.computeBoundingBox();bounds.union(part.geometry.boundingBox);
}
const size = bounds.getSize(new THREE.Vector3()).toArray(), declared = ${JSON.stringify(task.contract.size)};
if (size.some((n,i) => Math.abs(n-declared[i]) > Math.max(.001,declared[i]*.02))) throw Error('模型实际 XYZ 尺寸 '+JSON.stringify(size)+' 与契约 '+JSON.stringify(declared)+' 不符（容差2%或1毫米）');
return result;
}};
})();`;
}
export function compose(plan:Plan,artifacts:ReadonlyMap<string,Artifact>,code:Artifact,name:string):Program{
  const lines=['const assets = Object.create(null);'];
  for(const task of plan.models){const artifact=artifacts.get(task.id);if(!artifact)throw Error(`缺少模型 ${task.id}`);lines.push(modelBinding(task,artifact));}
  lines.push(`return (function(Q,THREE,shared,own,config,world,RAPIER,assets){\n"use strict";\n${code.source}\n})(Q,THREE,shared,own,config,world,RAPIER,assets);`);
  return {version:4,name,config:{},source:lines.join('\n')};
}
export function modelPreview(task:ModelTask,artifact:Artifact):Program{
  return compose({reason:'模型验收',models:[task]},new Map([[task.id,artifact]]),{source:`
const root = new THREE.Group();
for (const part of assets[${JSON.stringify(task.id)}].create().parts) {
const system = new Q.ParticleSystem({
duration:1,looping:false,autoDestroy:true,worldSpace:false,
renderMode:Q.RenderMode.Mesh,instancingGeometry:part.geometry,material:part.material,
shape:new Q.SphereEmitter({radius:0}),startLife:new Q.ConstantValue(2),startSpeed:new Q.ConstantValue(0),startSize:new Q.ConstantValue(1),
startRotation:new Q.AxisAngleGenerator(new Q.Vector3(0,1,0),new Q.ConstantValue(0)),
startColor:new Q.ConstantColor(new Q.Vector4(...part.color)),emissionOverTime:new Q.ConstantValue(0),
emissionBursts:[{time:0,count:new Q.ConstantValue(1),cycle:1,interval:0,probability:1}]
});
root.add(system.emitter);
}
return root;`},`模型预览 ${task.id}`);
}
export function modelObservation(task:ModelTask):Observation{
  const size=Math.hypot(...task.contract.size),distance=Math.max(1,size*2),span=Math.max(.1,size*1.25);
  return {samples:[
    {position:[0,0,distance],reason:'正视图：轮廓、比例与表面'},
    {position:[distance,0,0],reason:'侧视图：厚度与侧面结构'},
    {position:[0,distance,0],reason:'俯视图：前后结构与对称性'},
    {position:[distance/2,distance/Math.SQRT2,distance/2],reason:'45度斜视图：体积、部件衔接与材质'},
  ].map(view=>({time:.25,reason:view.reason,camera:{position:view.position as [number,number,number],target:[0,0,0],relativeTo:'effect',projection:'orthographic',span}}))};
}
