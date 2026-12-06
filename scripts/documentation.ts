import {readFileSync} from 'node:fs';
import {resolve,relative,sep,posix} from 'node:path';
import {Marked,Renderer,TextRenderer} from 'marked';
import GithubSlugger from 'github-slugger';
import type {Plugin} from 'vite';
import {LOCALE_KEY,documentLanguages} from '../src/i18n/language.ts';

const pages=[
  ['README.md','项目总览','Overview'],
  ['docs/architecture.md','架构与职责','Architecture'],
  ['docs/agent-tools.md','Agent 工具','Agent tools'],
  ['docs/visual-effects.md','运行接口','Runtime interface'],
  ['docs/effect-authoring.md','制作知识','Effect authoring'],
  ['docs/recording.md','记录与证据','Recording and evidence'],
] as const;
const escape=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const pagePath=(file:string)=>file==='README.md'?'docs/index.html':`docs/${file.replace(/^docs\//,'').replace(/\.md$/,'.html')}`;
const href=(from:string,to:string)=>posix.relative(posix.dirname(from),to).split('/').map(encodeURIComponent).join('/');
const bilingual=(zh:string,en:string)=>`<span data-doc-lang="zh-CN" lang="zh-CN">${zh}</span><span data-doc-lang="en" lang="en">${en}</span>`;
// Inline so the static reader also works over file:// without module fetches.
const languageScript=`(()=>{
  const key=${JSON.stringify(LOCALE_KEY)},normalize=value=>/^zh(?:-|$)/i.test(value||'')?'zh-CN':/^en(?:-|$)/i.test(value||'')?'en':null;
  const select=document.querySelector('[data-doc-language]');let saved;try{saved=localStorage.getItem(key);}catch{}
  const query=new URLSearchParams(location.search);
  const apply=(lang,persist=false)=>{document.documentElement.lang=lang;document.documentElement.dataset.localized='true';select.value=lang;
    for(const node of document.querySelectorAll('[data-en-label]'))node.setAttribute('aria-label',node.dataset[lang==='en'?'enLabel':'zhLabel']);
    document.title=document.querySelector('article [data-doc-lang="'+lang+'"] h1')?.textContent+' · '+(lang==='en'?'Documentation':'项目文档');
    try{localStorage.setItem(key,lang);}catch{}
    if(persist){const url=new URL(location.href);url.searchParams.set('lang',lang);url.hash='';history.replaceState(null,'',url);window.scrollTo(0,0);}
  };
  apply(normalize(query.get('lang'))||normalize(saved)||navigator.languages.map(normalize).find(Boolean)||'en');
  const anchor=()=>{let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}const node=document.getElementById(id)?.closest('[data-doc-lang]');if(node)apply(node.dataset.docLang);};
  anchor();window.addEventListener('hashchange',anchor);select.addEventListener('change',()=>apply(select.value,true));select.hidden=false;
})();`;

/** Only repository-authored Markdown is rendered. Output and linked source copies
 * live in dist; README and the topic files remain the authoritative prose. */
export function renderDocumentation(root:string):Map<string,string>{
  const template=readFileSync(resolve(root,'docs/index.html'),'utf8');
  const output=new Map<string,string>(),pending=new Set<string>(pages.map(([file])=>file));
  const read=(file:string)=>{
    const local=relative(root,resolve(root,file)).split(sep).join('/');
    if(local.startsWith('../')||local==='..'||local!==file||
      local.split('/').some(part=>['node_modules','dist','.local','.git','.codex','.agents','.aws'].includes(part))||
      local.split('/').some(part=>part.startsWith('.env')&&part!=='.env.example'))throw Error(`Invalid documentation source: ${file}`);
    return readFileSync(resolve(root,file),'utf8');
  };
  const sourcePath=(file:string)=>{
    const target=`docs/source/${file}.txt`;
    if(!output.has(target))output.set(target,read(file));
    return target;
  };
  for(const file of pending){
    const destination=pagePath(file),slugger=new GithubSlugger(),headings:{id:string;text:string;locale:string}[]=[];
    const renderer=new Renderer(),plain=new TextRenderer();
    let title='Runtime Spellcraft',currentLocale='zh-CN';
    renderer.heading=function({tokens,depth}){
      const text=this.parser.parseInline(tokens,plain),id=slugger.slug(text);
      if(depth===1)title=text;
      if(depth===2&&text!=='目录')headings.push({id,text,locale:currentLocale});
      return `<h${depth} id="${escape(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    };
    renderer.table=function(token){return `<div class="table-scroll" tabindex="0" role="region" aria-label="${currentLocale==='en'?'Table, scroll horizontally':'表格，可横向滚动'}">${Renderer.prototype.table.call(this,token)}</div>\n`;};
    renderer.code=function(token){return Renderer.prototype.code.call(this,token).replace('<pre>','<pre tabindex="0">');};
    const markdown=new Marked({gfm:true,renderer,walkTokens(token){
      if(token.type!=='link'&&token.type!=='image')return;
      if(/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(token.href))return;
      const [pathname,suffix='']=token.href.split(/(?=[?#])/s,2);
      if(!pathname)return;
      const target=posix.normalize(posix.join(posix.dirname(file),decodeURIComponent(pathname)));
      if(token.type==='image'||target.startsWith('public/')){
        if(!target.startsWith('public/')||!/^public\/.+\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(target))throw Error(`Documentation images must use public assets: ${target}`);
        readFileSync(resolve(root,target)); // Validate the canonical asset; Vite copies public/ into dist/.
        token.href=href(destination,target.slice('public/'.length))+suffix;
      }else if(target.endsWith('.md')){
        pending.add(target);token.href=href(destination,pagePath(target))+suffix;
      }else if(target==='docs/index.html')token.href=href(destination,target)+suffix;
      else token.href=href(destination,sourcePath(target))+suffix;
    }});
    const content=documentLanguages(read(file)).map(section=>{currentLocale=section.locale;return `<section data-doc-lang="${section.locale}" lang="${section.locale}">${markdown.parse(section.text,{async:false})}</section>`;}).join('\n');
    const navigation=pages.map(([path,label,en])=>`<a href="${href(destination,pagePath(path))}"${path===file?' aria-current="page"':''}>${bilingual(label,en)}</a>`).join('');
    const toc=headings.map(({id,text,locale})=>`<a data-doc-lang="${locale}" href="#${escape(id)}">${escape(text)}</a>`).join('');
    output.set(destination,template
      .replace('<title>Runtime Spellcraft · 项目文档</title>',`<title>${escape(title)} · 项目文档</title>`)
      .replace('<!-- DOC_HEADER -->',`<a class="brand" href="${href(destination,'docs/index.html')}">Runtime Spellcraft</a><nav class="header-links" aria-label="项目入口" data-zh-label="项目入口" data-en-label="Project links"><a href="${href(destination,'index.html')}?mode=lab">${bilingual('工作台','Workbench')}</a><a href="${href(destination,'index.html')}">${bilingual('小游戏','Game')}</a><a href="${href(destination,sourcePath(file))}">${bilingual('Markdown 原文','Markdown source')}</a><select data-doc-language hidden aria-label="语言 / Language"><option value="zh-CN">中文</option><option value="en">English</option></select></nav>`)
      .replace('<!-- DOC_NAV -->',`<nav class="page-nav" aria-label="文档导航" data-zh-label="文档导航" data-en-label="Documentation navigation"><p class="nav-title">${bilingual('项目文档','Documentation')}</p>${navigation}</nav><nav class="toc" aria-label="本页目录" data-zh-label="本页目录" data-en-label="On this page"><p class="nav-title">${bilingual('本页内容','On this page')}</p>${toc}</nav>`)
      .replace('<!-- DOC_META -->',`<p class="file-label">${escape(file)}</p>`)
      .replace(/<!-- DOC_CONTENT -->[\s\S]*?<!-- DOC_CONTENT_END -->/,()=>content)
      .replace('<!-- DOC_LANGUAGE -->',`<script>${languageScript}</script>`));
  }
  return output;
}

export function documentation():Plugin{
  let root:string;
  let cached:Map<string,string>|undefined;
  return {
    name:'repository-documentation',
    configResolved(config){root=config.root;},
    configureServer(server){
      server.watcher.on('all',()=>{cached=undefined;});
      server.middlewares.use((request,response,next)=>{
        const pathname=new URL(request.url??'/', 'http://localhost').pathname;
        if(!pathname.startsWith('/docs/')&&pathname!=='/docs'){next();return;}
        if(pathname==='/docs'){response.statusCode=308;response.setHeader('Location','/docs/');response.end();return;}
        try{
          const key=decodeURIComponent(pathname==='/docs'||pathname==='/docs/'?'docs/index.html':pathname.slice(1));
          cached??=renderDocumentation(root);
          const body=cached.get(key);
          if(body===undefined){next();return;}
          response.setHeader('Content-Type',key.endsWith('.html')?'text/html; charset=utf-8':'text/plain; charset=utf-8');
          response.setHeader('Cache-Control','no-cache');response.end(body);
        }catch(error){next(error);}
      });
    },
    generateBundle(){
      for(const [fileName,source] of renderDocumentation(root))this.emitFile({type:'asset',fileName,source});
    },
  };
}
