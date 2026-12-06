export interface Program { version:4; name:string; source:string; config?:Record<string,unknown> }
export type EffectSpec = Omit<Program,'version'>;
export function compileEmitter(source:string):Function {
  return new Function('Q','THREE','shared','own','config','world','RAPIER','"use strict";\n'+source);
}
export function compileProgram(input:unknown):{program:Program} {
  const p=typeof input==='string'?JSON.parse(input):input;
  if(!p||typeof p!=='object'||Array.isArray(p)||p.version!==4)throw Error('只接受 version:4 原生 Quarks 程序');
  if(Object.keys(p).some(k=>!['version','name','source','config'].includes(k)))throw Error('程序只允许 version/name/source/config；旧实体、动作和集合接口已移除');
  if(typeof p.name!=='string'||!p.name.trim())throw Error('name 不能为空');
  if(typeof p.source!=='string'||!p.source.trim())throw Error('source 必须是原生 JavaScript 函数体');
  const json=(v:unknown):void=>{
    if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return;
    if(Array.isArray(v)){v.forEach(json);return;}
    if(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype){Object.values(v).forEach(json);return;}
    throw Error('config 必须是有限 JSON 数据');
  };
  if(p.config!==undefined){if(!p.config||typeof p.config!=='object'||Array.isArray(p.config))throw Error('config 需要对象');json(p.config);}
  compileEmitter(p.source);
  return {program:structuredClone(p)};
}
