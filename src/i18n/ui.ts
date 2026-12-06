import {LOCALE_KEY,normalizeLocale,preferredLocale,type Locale} from './language.ts';
import {translate,translateHost} from './translate.ts';

export let locale:Locale='en';
export function t(source:string,...values:unknown[]):string{
  return translate(source,locale,...values);
}
/** Only call for host-owned labels/diagnostics. User prompts, generated source,
 * names and evidence must be displayed verbatim. */
export function hostText(source:string):string{
  return translateHost(source,locale);
}
type TextValue=()=>string|number|null|undefined;
const textBindings=new WeakMap<HTMLElement,TextValue>();
const attributeBindings=new WeakMap<HTMLElement,Map<string,TextValue>>();
export function setText(element:HTMLElement,value:TextValue){
  textBindings.set(element,value);element.dataset.localizedText='';element.textContent=String(value()??'');
}
export function updateText(element:HTMLElement,update:(previous:string)=>string){
  const original=element.textContent;
  const previous=textBindings.get(element)??(()=>original??'');
  setText(element,()=>update(String(previous()??'')));
}
export function setAttributeText(element:HTMLElement,name:string,value:TextValue){
  const bindings=attributeBindings.get(element)??new Map();bindings.set(name,value);attributeBindings.set(element,bindings);
  element.dataset.localizedAttributes='';element.setAttribute(name,String(value()??''));
}
const staticRefresh=new Set<()=>void>();
/** Bind static author-owned markup once, before user content is inserted.
 * Never walk arbitrary live text or replace HTML on a language change. */
export function bindStatic(root:HTMLElement,signal:AbortSignal){
  const nodes:{node:Text;source:string;last:string}[]=[];
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const node=walker.currentNode as Text,source=node.data;
    if(/\p{Script=Han}/u.test(source))nodes.push({node,source,last:source});
  }
  for(const element of [root,...root.querySelectorAll<HTMLElement>('*')])for(const name of ['aria-label','placeholder','title']){
    const source=element.getAttribute(name);if(source&&/\p{Script=Han}/u.test(source))setAttributeText(element,name,()=>hostText(source));
  }
  const refresh=()=>{for(const binding of nodes){
    if(binding.node.data!==binding.last)continue;
    binding.last=binding.source.replace(/\S[\s\S]*\S|\S/u,text=>hostText(text));binding.node.data=binding.last;
  }};
  staticRefresh.add(refresh);signal.addEventListener('abort',()=>staticRefresh.delete(refresh),{once:true});refresh();
}
export function setLocale(next:Locale){
  locale=next;document.documentElement.lang=next;
  document.title=next==='en'?'Runtime Spellcraft · Create and test 3D spells':'Runtime Spellcraft · 创造与验证 3D 招式';
  try{localStorage.setItem(LOCALE_KEY,next);}catch{/* Storage may be disabled. */}
  const url=new URL(location.href);if(url.searchParams.has('lang')){url.searchParams.set('lang',next);history.replaceState(null,'',url);}
  for(const refresh of staticRefresh)refresh();
  for(const element of document.querySelectorAll<HTMLElement>('[data-localized-text]'))element.textContent=String(textBindings.get(element)?.()??'');
  for(const element of document.querySelectorAll<HTMLElement>('[data-localized-attributes]'))for(const [name,value] of attributeBindings.get(element)??[])element.setAttribute(name,String(value()??''));
  for(const select of document.querySelectorAll<HTMLSelectElement>('[data-language-switch]'))select.value=next;
  window.dispatchEvent(new Event('languagechange'));
}
export function initializeLocale(){
  let stored:string|null=null;try{stored=localStorage.getItem(LOCALE_KEY);}catch{}
  locale=normalizeLocale(new URLSearchParams(location.search).get('lang'))??normalizeLocale(stored)??preferredLocale(navigator.languages??[navigator.language]);
  setLocale(locale);
}
export function languageSwitch(container:HTMLElement,signal:AbortSignal){
  const select=document.createElement('select');select.dataset.languageSwitch='';select.className='language-switch';
  select.setAttribute('aria-label','语言 / Language');
  for(const [value,label] of [['zh-CN','中文'],['en','English']]){const option=document.createElement('option');option.value=value!;option.textContent=label!;select.append(option);}
  select.value=locale;select.addEventListener('change',()=>setLocale(select.value as Locale),{signal});container.append(select);
}
