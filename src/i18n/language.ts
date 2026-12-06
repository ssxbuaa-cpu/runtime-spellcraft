/** UI locale and response language are independent. No schema or source is translated. */
export type Locale='zh-CN'|'en';
export const LOCALE_KEY='runtime-spellcraft.locale';
/** Read same-file translations without duplicating authoritative documents. */
export function documentLanguages(markdown:string){
  const markers=[...markdown.matchAll(/^<!-- lang:(zh-CN|en) -->\s*$/gm)];
  if(!markers.length)return [{locale:'zh-CN',text:markdown}];
  if(new Set(markers.map(match=>match[1])).size!==markers.length)throw Error('Duplicate documentation language section');
  return markers.map((match,index)=>({locale:match[1]!,text:markdown.slice(match.index!+match[0].length,markers[index+1]?.index).trim()}));
}
export function normalizeLocale(value:string|undefined|null):Locale|undefined{
  if(/^zh(?:-|$)/i.test(value??''))return 'zh-CN';
  if(/^en(?:-|$)/i.test(value??''))return 'en';
}
export function preferredLocale(values:readonly string[]):Locale{
  return values.map(normalizeLocale).find(Boolean)??'en';
}
/** Ignore code and URLs when detecting prose. Short mixed requests with Chinese
 * prose use Chinese; explicit language requests take precedence. */
export function responseLocale(input:string,fallback:Locale='en'):Locale{
  const prose=input.replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+/g,'');
  const requests=[...prose.matchAll(/(?:请\s*)?(?:用|使用|以)\s*(中文|英文|英语)(?:\s*(?:回答|回复|输出|命名|说明|生成))|(?:respond|reply|answer|write|output)\s+(?:to\s+me\s+)?in\s+(English|Chinese)|(?:response|output)\s+language\s*:\s*(English|Chinese)/gi)];
  const requested=requests.at(-1);
  if(requested)return /英文|英语|English/i.test(requested[1]??requested[2]??requested[3]!)?'en':'zh-CN';
  const chinese=prose.match(/\p{Script=Han}/gu)?.length??0;
  const english=prose.match(/[a-z]+/gi)?.length??0;
  if(chinese&&chinese>=english)return 'zh-CN';
  if(/[a-z]/i.test(prose))return 'en';
  return fallback;
}
export function outputLanguageInstruction(locale:Locale):string{
  return `Output language: ${locale==='en'?'English':'简体中文 (Simplified Chinese)'}. Follow this language for user-facing names, descriptions, summaries, reasons, review explanations and new source comments in every stage, including lookups and submission repairs. The language of reference documents and system instructions does not change this choice. Preserve JSON keys, tool names, IDs, API identifiers, existing source, exact user quotations and evidence verbatim. Do not translate or rewrite raw evidence.`;
}
