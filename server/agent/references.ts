import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {documentLanguages} from '../../src/i18n/language.ts';

/** Explicit document boundaries keep audits and historical experiments out of model inputs. */
export function interfaceText(markdown:string,path:string):string{
  const start='<!-- agent-reference:start -->',end='<!-- agent-reference:end -->';
  const sections=[...markdown.matchAll(/<!-- agent-reference:start -->([\s\S]*?)<!-- agent-reference:end -->/g)];
  if(!sections.length||markdown.split(start).length!==sections.length+1||markdown.split(end).length!==sections.length+1||
    sections.some(section=>!section[1]!.trim()||section[1]!.includes(start)||section[1]!.includes(end)))
    throw Error(`接口文档边界缺失、重复嵌套或正文为空: ${path}`);
  return sections.map(section=>section[1]!.trim()).join('\n\n');
}

/** Read once per run; each task receives its own available bodies and topic catalog. */
export async function loadCodeReferences():Promise<{host:string;craft:string;skill?:string}>{
  const read=async(file:string)=>interfaceText(await readFile(resolve('docs',file),'utf8'),file);
  const skill=await readFile(new URL('./skills/color-separation/SKILL.md',import.meta.url),'utf8');
  return {host:await read('visual-effects.md'),craft:await read('effect-authoring.md'),skill:documentLanguages(skill).find(section=>section.locale==='zh-CN')!.text};
}

export function referenceLibrary(references:{host:string;craft?:string;skill?:string},audience?:'design'){
  const sections=Object.entries(references).flatMap(([kind,body])=>(kind==='skill'?[body]:body.split(/(?=^#{1,4} )/m)).filter(text=>text.trim()).flatMap((raw,index)=>{
    // Keep chapter IDs stable across task-specific catalogs. Design has methods,
    // not host APIs or the implementation chapter; reads enforce the same boundary.
    if(audience==='design'&&(kind!=='craft'||raw.includes('<!-- agent-scope:implementation -->')))return [];
    const text=raw.replace(/<!-- agent-scope:implementation -->\r?\n?/g,'').replace(/<!-- agent-preload -->\r?\n?\r?\n?/g,'');
    const purpose=text.split(/\r?\n/).find(line=>line.startsWith('适用于'));
    return [{id:kind==='skill'?'skill:color-separation':`${kind}:${index}`,title:text.startsWith('#')?text.split('\n')[0]!.replace(/^#+\s*/,'').trim():`${kind} 接口导读`,hash:createHash('sha256').update(text).digest('hex'),text,...(raw.includes('<!-- agent-preload -->')?{preload:true}:{}),...(purpose?{purpose}:{})}];
  }));
  return chapterLibrary(sections);
}

export interface Chapter {id:string;title:string;hash:string;text:string;purpose?:string;preload?:boolean}
/** Design and implementation share the same chapter identity and reader. */
export function chapterLibrary(sections:readonly Chapter[]){
  return {catalog:sections.map(({id,title,hash,text,purpose})=>({id,title,hash,characters:text.length,...(purpose?{purpose}:{})})),read(ids:string[]){
    return ids.map(id=>{const section=sections.find(s=>s.id===id);if(!section)throw Error(`接口章节不存在：${id}`);return section;});
  }};
}

export type ReferenceLibrary=ReturnType<typeof referenceLibrary>;
/** Availability is derived from the actual bodies in this task's input, never a global read flag. */
export function referenceView(library:ReferenceLibrary,bodies:readonly unknown[],path:string){
  const provided=bodies.flatMap((body,index)=>{
    const chapter=body as Chapter;
    const entry=library.catalog.find(item=>item.id===chapter.id);
    return entry&&typeof chapter.text==='string'&&entry.hash===createHash('sha256').update(chapter.text).digest('hex')
      ? [{id:entry.id,title:entry.title,hash:entry.hash,at:`${path}/${index}`}]:[];
  });
  return {catalog:library.catalog.filter(entry=>!provided.some(item=>item.id===entry.id)),provided};
}
/** A mixed query still loads new chapters; duplicate bodies get an explicit receipt, not a repair turn. */
export function readChapters(library:ReferenceLibrary,ids:string[],bodies:Map<string,unknown>){
  return library.read([...new Set(ids)]).map(chapter=>{
    const previous=bodies.get(chapter.id) as Chapter|undefined;
    const status=previous?.text===chapter.text?'already-provided':'loaded';
    bodies.set(chapter.id,chapter);
    return {id:chapter.id,hash:chapter.hash,status};
  });
}
