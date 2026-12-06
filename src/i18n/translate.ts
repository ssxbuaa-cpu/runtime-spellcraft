import {messages} from './messages.ts';
import type {Locale} from './language.ts';
export function translate(source:string,locale:Locale,...values:unknown[]):string{
  return (locale==='en'?messages[source]??source:source).replace(/\{(\d+)\}/g,(match,index)=>Number(index)<values.length?String(values[Number(index)]):match);
}
const reverse=Object.fromEntries(Object.entries(messages).map(([zh,en])=>[en,zh]));
const patternsFor=(dictionary:Record<string,string>)=>Object.keys(dictionary).filter(key=>/\{\d+\}/.test(key))
  .sort((a,b)=>b.replace(/\{\d+\}/g,'').length-a.replace(/\{\d+\}/g,'').length)
  .map(key=>({key,pattern:new RegExp('^'+key.split(/(\{\d+\})/).map(part=>/^\{\d+\}$/.test(part)?'([\\s\\S]*?)':part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('')+'$')}));
const patterns={en:patternsFor(messages),'zh-CN':patternsFor(reverse)};
/** Display adapter for application-owned diagnostics and built-in content only.
 * Keep original evidence, arbitrary model output and user text unchanged. */
export function translateHost(source:string,locale:Locale):string{
  const dictionary=locale==='en'?messages:reverse;
  if(Object.hasOwn(dictionary,source))return dictionary[source]!;
  for(const {key,pattern} of patterns[locale]){const match=pattern.exec(source);if(match){
    const values=match.slice(1).map(value=>translateHost(value,locale));
    return dictionary[key]!.replace(/\{(\d+)\}/g,(_,index)=>values[Number(index)]!);
  }}
  return source;
}
