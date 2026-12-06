import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {AdditiveBlending} from 'three';
import {runExperiment,type ExperimentRequest,type ExperimentResult} from './experiments.ts';
import type {Observation} from './contracts.ts';

export const skillCatalog=[{
  id:'color-separation',title:'颜色与主形分离诊断',
  when:'主色变白、发光层淹没主形，或不知道颜色来自材质、粒子还是系统叠加时，优先实际 diagnose；不只阅读目录或试改 RGB。制作和完整评审均可用，修改后原条件复测。',
  use:'已知程序与系统索引时直接 diagnose；skill.program 填 {draftHash:code.hash} 或省略 program 复用当前源码。方法查询调用 read，参数 references:["skill:color-separation"]；systems:[] 先取得完整/背景和真实系统索引。',
  returns:'同次模拟同刻完整/背景/逐系统 PNG、实际批次材质、粒子颜色、像素统计及原因分流；结合图片定位，不能用数值代替视觉验收。',
  operations:['diagnose'],
}] as const;
export type SkillRequest=({
  id:'color-separation';operation:'diagnose';systems:number[];
}&ExperimentRequest);

/** Keep the package independent of contracts' runtime parser initialization. */
export function skillRequest(value:unknown,parseExperiment:(value:unknown)=>ExperimentRequest):SkillRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('skill 需要对象');
  const request=value as Record<string,unknown>;
  if(request.id!=='color-separation')throw Error('未知专业技能；请使用 catalog 中的 id');
  if(request.operation!=='diagnose')throw Error('专业技能只接受 diagnose；方法查询调用 read，参数 references:["skill:color-separation"]');
  const keys=['id','operation','purpose','observation','program','systems'];
  if(Object.keys(request).some(key=>!keys.includes(key))||keys.filter(key=>!['systems','program'].includes(key)).some(key=>!(key in request)))throw Error(`专业技能 ${request.operation} 字段为 ${keys.join(', ')}；systems/program 可省略，不加 experiment 包装`);
  const systems=request.systems===undefined?[]:request.systems;
  if(!Array.isArray(systems)||systems.some(index=>!Number.isSafeInteger(index)||index<0)||new Set(systems).size!==systems.length)throw Error('技能 systems 需要不重复的非负整数索引；未知索引时先用 [] 取得完整运行事实');
  const experiment=parseExperiment({purpose:request.purpose,observation:request.observation,...(request.program!==undefined?{program:request.program}:{})});
  if(experiment.observation.samples.some(sample=>sample.diagnostic))throw Error('技能输入 samples 使用普通视图；工具自动建立完整/背景/逐系统对照，不接受预先隔离的样本');
  return {id:request.id,operation:request.operation,...experiment,systems:systems as number[]};
}

/** Same simulation, same camera, same instant. Only visibility changes. */
export function colorIsolationObservation(observation:Observation,systems:readonly number[]):Observation{
  return {...observation,samples:observation.samples.flatMap(sample=>[
    {...sample,reason:`完整合成：${sample.reason}`},
    {...sample,reason:`宿主背景（隐藏全部招式系统）：${sample.reason}`,diagnostic:{systems:[]}},
    ...systems.map(index=>({...sample,reason:`仅系统 ${index}：${sample.reason}`,diagnostic:{systems:[index]}})),
  ])};
}

type Data=Record<string,any>;
const fields=(value:Data,keys:string[])=>Object.fromEntries(keys.filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));
const finiteRange=(values:number[])=>values.length?values.reduce((range,value)=>({min:Math.min(range.min,value),max:Math.max(range.max,value)}),{min:Infinity,max:-Infinity}):null;

/** Measured facts and questions, never an aesthetic pass from RGB thresholds. */
export function colorSeparationDiagnosis(evidence:Record<string,unknown>,systems:readonly number[]){
  const frames=Array.isArray(evidence.frames)?evidence.frames as Data[]:[];
  const resources=evidence.renderResources as Data|undefined;
  const materials=new Map<string,Data>((resources?.materials??[]).map((material:Data)=>[material.id,material]));
  const images=Array.isArray(evidence.images)?evidence.images as Data[]:[];
  const measurements=frames.flatMap((frame,index)=>{
    // Player frames accompany construction captures, but interventions use
    // the requested diagnostic camera. Do not mix two camera scopes in a pair.
    if(frame.role==='player')return [];
    const selection=frame.diagnostic?.systems;
    const condition=selection===undefined?'composite':selection.length?'isolated':'background';
    return [{frame:index,image:images[index]?.file,condition,...(selection?{systems:selection}:{}),
      ...fields(frame,['time','requestedTime','sourceHash','sceneId','status','pixelStatistics','foregroundPixels']),
      camera:frame.resolvedCamera??frame.camera,
    }];
  });
  // Full captures report actual values before visibility intervention. Material
  // references resolve to render resources, not to guessed source properties.
  const materialFacts=frames.flatMap((frame,frameIndex)=>frame.diagnostic||frame.role==='player'?[]:(frame.systems??[]).filter((system:Data)=>!systems.length||systems.includes(system.index)).map((system:Data)=>{
    const rendering=system.rendering??{},requested=materials.get(rendering.requestedMaterial);
    const effective=(rendering.effectiveMaterials??[]).map((id:string)=>materials.get(id)).filter(Boolean) as Data[];
    const particles=system.particles as Data[]|undefined;
    const alpha=(particles??[]).map(p=>p.color?.[3]).filter(Number.isFinite) as number[];
    const rgb=(particles??[]).flatMap(p=>Array.isArray(p.color)?p.color.slice(0,3):[]).filter(Number.isFinite) as number[];
    return {frame:frameIndex,time:frame.time,system:system.index,...fields(system,['name','count','renderOrder','mode','worldSpace']),
      requestedMaterial:requested?.id??null,effectiveMaterials:effective.map(material=>material.id),batch:rendering.batch??null,
      particleColor:{sampleCount:particles?.length??0,alpha:finiteRange(alpha),linearRGBChannelRange:finiteRange(rgb)},
      facts:[...(effective.some(material=>material.properties?.blending===AdditiveBlending)?['实际批次使用 AdditiveBlending；这是叠加机制事实，不是颜色不合格结论。']:[]),
        ...(effective.length?[]:['该帧没有实际批次材质，不能从请求材质断言渲染行为。']),
        ...(rgb.some(value=>value>1)?['实际粒子线性 RGB 有通道大于 1；结合曝光、色调映射和隔离图判断高亮是否符合目标。']:[])],
    };
  }));
  return {skill:'color-separation',sourceHash:evidence.sourceHash,experiment:evidence.experiment,measurements,materialFacts,
    materialReferences:'materialFacts.requestedMaterial/effectiveMaterials 为同一结果 renderResources.materials 中的 id。按 id 读取该唯一材质记录（properties/textures/uniforms）；null 或空数组表示没有实际记录。',
    questions:[
      '先看 composite 与 background 的实际图片：目标颜色/主形是否确实来自招式？宿主亮物不能当成粒子叠白。',
      '同一时刻孤立层仍偏白：检查该层实际粒子 RGB/alpha、effectiveMaterials、纹理及曝光；不要只改源码中的 color。',
      '孤立层颜色清楚但 composite 消失：检查其他层的覆盖、混合方式、粒子数/alpha 和深度；用最小改动检验一个原因。',
      '修改后重新确认系统索引，以同一相机、采样时间和场景执行 diagnose；比较完整图、主形、动态及物理事实，恶化则回退。',
    ],
    interpretation:'像素统计是含背景的显示空间诊断值，不是色彩/可读性验收。隔离只改变可见性，不推进模拟；跨源码版本为独立重跑，随机轨迹可能不同。截图与实际材质共同支撑判断，诊断不能替代玩家验收。',
  };
}

export async function runSkill(request:SkillRequest,directory:string,signal:AbortSignal,context?:Parameters<typeof runExperiment>[3],execute:typeof runExperiment=runExperiment):Promise<ExperimentResult>{
  signal.throwIfAborted();
  const experiment={purpose:request.purpose,program:request.program,observation:colorIsolationObservation(request.observation,request.systems)};
  const response=await execute(experiment,directory,signal,context);
  const diagnosis=colorSeparationDiagnosis(response.result,request.systems);
  await writeFile(join(directory,'skill-diagnosis.json'),JSON.stringify(diagnosis,null,2),{flag:'wx'});
  return {...response,result:{...response.result,diagnosis}};
}
