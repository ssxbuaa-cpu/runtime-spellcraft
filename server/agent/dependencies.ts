import {readFile,readdir,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';

const PACKAGES=['three.quarks','quarks.core','three','@types/three','@dimforge/rapier3d-compat'];
export interface DependencyRequest {
  package:string;action:'files'|'search'|'read'|'symbols';path?:string;query?:string;startLine?:number;endLine?:number;symbols?:string[];
}
export function dependencyRequests(value:unknown):DependencyRequest[]{
  if(!Array.isArray(value))throw Error('packages 需要查询数组');
  for(const item of value){
    if(!item||typeof item!=='object'||Array.isArray(item))throw Error('依赖查询需要对象');
    if(Object.keys(item).some(k=>!['package','action','path','query','startLine','endLine','symbols'].includes(k)))throw Error('依赖查询含未知字段');
    if(typeof item.package!=='string'||!item.package.trim()||!['files','search','read','symbols'].includes(item.action))throw Error('依赖查询需要 package 和 files/search/read/symbols action');
    if(item.action==='symbols'){
      if(!Array.isArray(item.symbols)||!item.symbols.length||item.symbols.some((name:unknown)=>typeof name!=='string'||!/^[$A-Z_a-z][$\w]*$/.test(name)))throw Error('symbols 为非空 JavaScript 标识符数组');
      if(['path','query','startLine','endLine'].some(key=>item[key]!==undefined))throw Error('symbols 自动定位定义，不填 path/query/行号');
    }else if(item.symbols!==undefined)throw Error('symbols 字段仅用于 symbols 查询');
    for(const key of ['path','query'])if(item[key]!==undefined&&typeof item[key]!=='string')throw Error(`${key} 需要字符串`);
    for(const key of ['startLine','endLine'])if(item[key]!==undefined&&(!Number.isSafeInteger(item[key])||item[key]<1))throw Error(`${key} 需要从 1 开始的行号`);
    if(item.action==='read'&&!item.path?.trim())throw Error('read 需要文件 path');
    if(item.action==='search'&&!item.query?.trim())throw Error('search 需要非空的字面文本 query');
    if(item.action!=='read'&&(item.startLine!==undefined||item.endLine!==undefined))throw Error('行号只适用于 read');
    if(item.action==='read'&&item.query)throw Error('read 的 query 应为空字符串；先 search 定位行号');
    if(item.endLine!==undefined&&item.endLine<(item.startLine??1))throw Error('endLine 不能小于 startLine');
  }
  return value;
}
function safePath(path=''){
  if(path.includes('\\')||path.includes(':')||path.includes('\0')||isAbsolute(path)||path.split('/').some(p=>p==='..'||p==='.'||p.startsWith('.')))throw Error('依赖 path 必须是包内相对路径，不能越界');
  return path.replace(/\/$/,'');
}
function readable(path:string){
  return path==='package.json'||/\.(?:md|txt)$/i.test(path)||/(?:^|\/)(?:readme|license)(?:\.|$)/i.test(path)||/\.d\.(?:ts|mts|cts)$/.test(path)||path.startsWith('src/')&&/\.(?:ts|tsx|js|mjs|glsl|wgsl)$/.test(path);
}
/** Read the installed, lockfile-managed packages. No network, installs, shell or writes. */
export async function dependencyLibrary(workspace=process.cwd(),names=PACKAGES){
  const packages=await Promise.all(names.map(async name=>{
    const root=await realpath(resolve(workspace,'node_modules',name));
    const manifest=JSON.parse(await readFile(resolve(root,'package.json'),'utf8'));
    const files:string[]=[];
    async function walk(directory:string){
      for(const entry of await readdir(resolve(root,directory),{withFileTypes:true})){
        if(entry.name.startsWith('.')||entry.name==='node_modules'||entry.isSymbolicLink())continue;
        const path=directory?`${directory}/${entry.name}`:entry.name;
        if(entry.isDirectory())await walk(path);else if(entry.isFile()&&readable(path))files.push(path);
      }
    }
    await walk('');files.sort();
    return {root,files,name,version:String(manifest.version),types:(manifest.types??manifest.typings)?.replace(/^\.\//,''),description:String(manifest.description??'')};
  }));
  const catalog=packages.map(({name,version,types,description,files})=>({name,version,description,types,
    source:files.some(p=>p.startsWith('src/'))?'src/':null,documentation:files.filter(p=>!p.includes('/')&&/readme/i.test(p)),fileCount:files.length}));
  async function query(request:DependencyRequest,signal?:AbortSignal){
    dependencyRequests([request]);signal?.throwIfAborted();
    const pkg=packages.find(p=>p.name===request.package);if(!pkg)throw Error(`未提供依赖包：${request.package}`);
    const path=safePath(request.path);
    const candidates=pkg.files.filter(file=>!path||file===path||file.startsWith(path+'/'));
    if(path&&!candidates.length){
      const matches=pkg.files.filter(file=>file.toLowerCase()===path.toLowerCase()||file.startsWith(path+'.'));
      throw Error(`依赖文件或目录不存在：${pkg.name}/${path}${matches.length?'；实际可读路径：'+matches.join(', '):''}`);
    }
    const base={request,package:pkg.name,version:pkg.version};
    if(request.action==='files')return {...base,files:candidates.filter(file=>!request.query||file.toLowerCase().includes(request.query.toLowerCase()))};
    async function load(file:string){
      signal?.throwIfAborted();
      const absolute=await realpath(resolve(pkg!.root,file)),within=relative(pkg!.root,absolute);
      if(isAbsolute(within)||within==='..'||within.startsWith('..\\')||within.startsWith('../'))throw Error('依赖文件链接越界');
      const bytes=await readFile(absolute);signal?.throwIfAborted();
      return {text:bytes.toString('utf8'),sha256:createHash('sha256').update(bytes).digest('hex')};
    }
    if(request.action==='symbols'){
      const symbols=[...new Set(request.symbols!)];
      const files=pkg.files.filter(file=>/\.(?:ts|tsx|js|mjs|mts|cts)$/.test(file));
      const loaded=new Map<string,Awaited<ReturnType<typeof load>>>();
      const get=async(file:string)=>{let data=loaded.get(file);if(!data){data=await load(file);loaded.set(file,data);}return data;};
      const matches=[];
      for(const name of symbols){
        const declaration=new RegExp('\\b(?:class|interface|type|enum|function|const)\\s+'+name.replace(/\$/g,'\\$')+'(?![$\\w])');
        const named=files.filter(file=>file.split('/').at(-1)!.replace(/(?:\.d)?\.(?:ts|tsx|js|mjs|mts|cts)$/,'')===name);
        const found:string[]=[];
        for(const file of named)if(declaration.test((await get(file)).text))found.push(file);
        // A same-named file can be a registry or re-export; only an actual
        // declaration can end the fast path, not the filename alone.
        if(!found.length)for(const file of files.filter(file=>!named.includes(file)))if(declaration.test((await get(file)).text))found.push(file);
        matches.push({name,files:found});
      }
      const selected=[...new Set(matches.flatMap(match=>match.files))];
      const sources=await Promise.all(selected.map(async path=>{const data=await get(path),totalLines=data.text.split('\n').length;return {path,...data,totalLines,startLine:1,endLine:totalLines,endOfFile:true};}));
      return {...base,symbols:matches,sources,missing:matches.filter(match=>!match.files.length).map(match=>match.name),note:'真实安装文件中的声明及完整正文；名字匹配不证明宿主暴露或注册该能力，仍以 runtime 和导出入口为准。缺失不猜替代签名。'};
    }
    if(request.action==='read'){
      if(!pkg.files.includes(path))throw Error('read 需要文件，不能读取目录');
      const {text,sha256}=await load(path),lines=text.split('\n'),start=request.startLine??1,end=Math.min(request.endLine??lines.length,lines.length);
      if(start>lines.length)throw Error(`文件只有 ${lines.length} 行，请在范围内读取`);
      return {...base,path,sha256,totalLines:lines.length,startLine:start,endLine:end,endOfFile:end===lines.length,text:lines.slice(start-1,end).join('\n')};
    }
    const matches:{path:string;line:number;text:string}[]=[];
    for(const file of candidates){const {text}=await load(file);text.split('\n').forEach((line,index)=>{if(line.includes(request.query!))matches.push({path:file,line:index+1,text:line});});}
    return {...base,matches};
  }
  return {catalog,query};
}
export type DependencyLibrary=Awaited<ReturnType<typeof dependencyLibrary>>;
type QueriedDependency=Awaited<ReturnType<DependencyLibrary['query']>>;
type SymbolResult=Extract<QueriedDependency,{sources:unknown}>;
type SourceIndex={package:string;version:string;path:string;startLine:number;endLine:number;sha256:string};
export type DependencyResult=QueriedDependency|Omit<SymbolResult,'sources'>&{sourceIndex:SourceIndex[]}|{request:DependencyRequest;error:string};
export interface DependencySnapshot {packages:DependencyLibrary['catalog'];results:DependencyResult[];lastRead:{request:DependencyRequest;status:'loaded'|'already-provided'|'error';at?:string|string[]}[]}
/** A symbol lookup is a file discovery plus ordinary source reads. Publish its
 * bodies through the same cache as explicit reads, including foundation overlap,
 * so switching lookup forms cannot re-send the entire installation. */
function expandedSources(result:DependencyResult):DependencyResult[]{
  if(!('sources' in result))return [result];
  const {sources,...metadata}=result;
  const bodies=sources.map(source=>({...source,package:result.package,version:result.version,
    request:{package:result.package,action:'read' as const,path:source.path}}));
  return [{...metadata,sourceIndex:dependencySourceIndex(bodies)},...bodies];
}
/** Discoverable installed source locations, not bodies already provided to a task. */
export function dependencySourceIndex(results:readonly DependencyResult[]):SourceIndex[]{
  return results.flatMap(result=>'sources' in result?dependencySourceIndex(expandedSources(result).slice(1)):'text' in result?[{
    package:result.package,version:result.version,path:result.path,
    startLine:result.startLine,endLine:result.endLine,sha256:result.sha256,
  }]:[]);
}
/** Environment facts shared by every native program, extracted from the actual
 * installation. These are API definitions, never an effect or a generated plan. */
export async function nativeFoundation(library:DependencyLibrary,signal:AbortSignal){
  signal.throwIfAborted();
  const generators=await library.query({package:'quarks.core',action:'files',path:'dist/types/functions'},signal);
  if(!('files' in generators))throw Error('原生生成器目录缺失');
  const requests:DependencyRequest[]=[
    ...['dist/types/index.d.ts','dist/types/ParticleSystem.d.ts','dist/types/ParticleEmitter.d.ts','dist/types/VFXBatch.d.ts',
      'src/shaders/particle_vert.glsl.ts','src/shaders/local_particle_vert.glsl.ts','src/shaders/stretched_bb_particle_vert.glsl.ts','src/shaders/particle_frag.glsl.ts',
      'src/materials/ParticleMaterials.ts','src/shaders/local_particle_physics_vert.glsl.ts','src/shaders/particle_physics_frag.glsl.ts',
      'src/shaders/chunks/tile_vertex.glsl.ts','src/shaders/chunks/tile_pars_vertex.glsl.ts','src/shaders/chunks/tile_fragment.glsl.ts','src/shaders/chunks/tile_pars_fragment.glsl.ts',
    ].map(path=>({package:'three.quarks',action:'read' as const,path})),
    ...['dist/types/index.d.ts','src/Particle.ts','dist/types/behaviors/Behavior.d.ts','dist/types/shape/index.d.ts','dist/types/shape/EmitterUtil.d.ts',
      'dist/types/math/Vector3.d.ts','dist/types/math/Vector4.d.ts','dist/types/math/Quaternion.d.ts',
      ...generators.files,'src/functions/IntervalValue.ts','src/functions/ColorGenerator.ts',
    ].map(path=>({package:'quarks.core',action:'read' as const,path})),
    ...['src/textures/DataTexture.d.ts','src/textures/Texture.d.ts','src/core/BufferGeometry.d.ts','src/core/BufferAttribute.d.ts',
      'src/materials/MeshBasicMaterial.d.ts','src/materials/MeshStandardMaterial.d.ts',
    ].map(path=>({package:'@types/three',action:'read' as const,path})),
    {package:'three',action:'read',path:'src/textures/DataTexture.js'},
  ];
  const members=[
    ['three.quarks','src/ParticleSystem.ts','ParticleSystem',['constructor','pause','play','stop','spawn','endEmit','dispose','restart','update','emit']],
    ['three.quarks','src/SpriteBatch.ts','SpriteBatch',['constructor','setupBuffers','rebuildMaterial','update']],
    ['three.quarks','src/VFXBatch.ts','VFXBatch',['constructor']],
    ['three.quarks','src/BatchedRenderer.ts','BatchedRenderer',['equals','addSystem','update']],
    ['quarks.core','src/shape/PointEmitter.ts','PointEmitter',['constructor','initialize','update']],
    ['@dimforge/rapier3d-compat','dist/pipeline/world.d.ts','World',['getCollider']],
    ['@dimforge/rapier3d-compat','dist/geometry/collider.d.ts','Collider',['parent','friction']],
    ['@dimforge/rapier3d-compat','dist/dynamics/rigid_body.d.ts','RigidBody',['mass','linvel','isDynamic','applyImpulse','applyImpulseAtPoint']],
  ] as const;
  const {API}=await import('typescript/unstable/async');
  const {SyntaxKind}=await import('typescript/unstable/ast');
  const api=new API({cwd:process.cwd()});
  try{
  const snapshot=await api.updateSnapshot({openFiles:members.map(([pkg,path])=>resolve('node_modules',pkg,path))});
  try{
  for(const [pkg,path,type,names] of members){
    const file=await library.query({package:pkg,action:'read',path},signal);
    if(!('text' in file))throw Error('原生基础契约缺少源码');
    signal.throwIfAborted();
    const absolute=resolve('node_modules',pkg,path),project=await snapshot.getDefaultProjectForFile(absolute);
    const source=project?await project.program.getSourceFile(absolute):undefined;
    if(!source||source.text!==file.text)throw Error(`原生基础源码已改变或解析不可用：${path}`);
    type Named=import('typescript/unstable/ast').Node&{name?:import('typescript/unstable/ast').Node;members?:readonly import('typescript/unstable/ast').Node[]};
    const declaration=source.statements.find(node=>node.kind===SyntaxKind.ClassDeclaration&&(node as Named).name?.getText(source)===type) as Named|undefined;
    if(!declaration?.members)throw Error(`原生基础类不存在：${type}`);
    for(const name of names){
      const member=declaration.members.find(node=>name==='constructor'?node.kind===SyntaxKind.Constructor:(node as Named).name?.getText(source)===name);
      if(!member)throw Error(`原生基础成员不存在：${type}.${name}`);
      requests.push({package:pkg,action:'read',path,startLine:source.text.slice(0,member.getStart(source,true)).split('\n').length,endLine:source.text.slice(0,member.end).split('\n').length});
    }
  }
  }finally{await snapshot.dispose();}
  }finally{await api.close();}
  const context=dependencyContext(library,signal);await context.read(requests);
  return {purpose:'制作任务的原生基础事实：粒子/数学类型、发射形状导出与默认形状、构造/注册/更新/回收、公告板与 Mesh 的顶点及贴图合成通路，以及宿主接触句柄、动态状态、质量、摩擦与冲量的公开接口。直接使用带路径与哈希的安装库原文；不规定当前效果的组件、参数或算法，设计阶段不接收。',results:context.inheritedResults()};
}
/** Keep one copy of each source line in the model's working context. Raw queries stay in the journal. */
function compactReads(results:DependencyResult[]):DependencyResult[]{
  const other=results.filter(r=>!('text' in r));
  const reads=results.filter(r=>'text' in r);
  const merged:typeof reads=[];
  for(const item of reads.sort((a,b)=>a.package.localeCompare(b.package)||a.path.localeCompare(b.path)||a.sha256.localeCompare(b.sha256)||a.startLine-b.startLine)){
    const previous=merged.at(-1);
    if(previous&&previous.package===item.package&&previous.path===item.path&&previous.sha256===item.sha256&&item.startLine<=previous.endLine+1){
      if(item.endLine>previous.endLine){
        const extra=item.text.split('\n').slice(previous.endLine-item.startLine+1);
        previous.text+='\n'+extra.join('\n');previous.endLine=item.endLine;previous.endOfFile=item.endOfFile;
      }
      previous.request={package:previous.package,action:'read',path:previous.path,query:'',startLine:previous.startLine,endLine:previous.endLine};
    }else merged.push({...item,request:{...item.request}});
  }
  return [...other,...merged];
}
/** External preloads already have a stable location in this task's input. Keep
 * only the uncovered portions of an explicit read in the wire state; retain the
 * complete queried body internally for a downstream task without that preload. */
function uncoveredReads(results:DependencyResult[],provided:readonly DependencyResult[]):DependencyResult[]{
  return results.flatMap<DependencyResult>(result=>{
    if(!('text' in result))return [result];
    let ranges=[{start:result.startLine,end:result.endLine}];
    for(const existing of provided){
      if(!('text' in existing)||existing.package!==result.package||existing.path!==result.path||existing.sha256!==result.sha256)continue;
      ranges=ranges.flatMap(range=>existing.endLine<range.start||existing.startLine>range.end?[range]:[
        ...(existing.startLine>range.start?[{start:range.start,end:existing.startLine-1}]:[]),
        ...(existing.endLine<range.end?[{start:existing.endLine+1,end:range.end}]:[]),
      ]);
    }
    if(ranges.length===1&&ranges[0]!.start===result.startLine&&ranges[0]!.end===result.endLine)return [result];
    const lines=result.text.split('\n');
    return ranges.map(({start,end})=>({...result,startLine:start,endLine:end,endOfFile:end===result.totalLines,
      request:{package:result.package,action:'read' as const,path:result.path,startLine:start,endLine:end},
      text:lines.slice(start-result.startLine,end-result.startLine+1).join('\n')}));
  });
}
/** Keep only requested evidence, deduplicate repeated reads, and preserve it across edits. */
export function dependencyContext(library:DependencyLibrary,signal:AbortSignal,initial:readonly DependencyResult[]=[],provided?:{results:readonly DependencyResult[];path:string},resume?:DependencySnapshot){
  const keyOf=(request:DependencyRequest)=>JSON.stringify([request.package,request.action,request.path??'',request.query??'',request.startLine??null,request.endLine??null,request.symbols??null]);
  const results=new Map<string,DependencyResult>(initial.flatMap(expandedSources).map(result=>[keyOf(result.request),result]));
  const covers=(result:DependencyResult,request:DependencyRequest)=>!('error' in result)&&(request.action==='read'&&'text' in result
    ? result.package===request.package&&result.path===request.path&&(request.startLine??1)>=result.startLine&&(request.startLine??1)<=result.endLine&&
      (request.endLine===undefined?result.endOfFile:request.endLine<=result.endLine||result.endOfFile)
    :keyOf(result.request)===keyOf(request));
  let lastRead:{request:DependencyRequest;status:'loaded'|'already-provided'|'error';result:DependencyResult}[]=[];
  const inFlight=new Map<string,Promise<DependencyResult>>();
  let readers=0;
  let readBatch:typeof lastRead[]=[];
  // Installed package facts have a run lifetime, independent of effect revisions.
  // `provided` must point to bodies actually included in this task (e.g. foundation),
  // not to another task's cache. Keep those bodies in their existing location only.
  const inheritedResults=()=>compactReads([...results.values()]);
  // A growing merged text would be sent again in a string-replacement patch.
  // Keep transmitted source fragments immutable; only handoffs merge them.
  const fragments:DependencyResult[]=[];
  const publish=(result:DependencyResult)=>{
    if('text' in result)fragments.push(...uncoveredReads([result],[...(provided?.results??[]),...fragments]));
  };
  for(const result of inheritedResults())publish(result);
  const sameSource=(candidate:DependencyResult,result:DependencyResult)=>!('text' in result)||
    'text' in candidate&&candidate.package===result.package&&candidate.path===result.path&&candidate.sha256===result.sha256;
  return {inheritedResults,snapshot:()=>{
    if(resume)return resume;
    const retained=[...[...results.values()].filter(result=>!('text' in result)),...fragments];
    return {packages:library.catalog,results:retained,lastRead:lastRead.map(({request,status,result})=>{
      const external=status==='error'?-1:provided?.results.findIndex(item=>sameSource(item,result)&&covers(item,request))??-1;
      const index=retained.findIndex(item=>status==='error'?'error' in item&&keyOf(item.request)===keyOf(request):sameSource(item,result)&&covers(item,request));
      if('sourceIndex' in result){
        const locations=[...(external>=0?[`${provided!.path}/${external}`]:index>=0?[`/input/dependencies/results/${index}`]:[]),
          ...[
            ...(provided?.results??[]).map((body,index)=>({body,at:`${provided!.path}/${index}`})),
            ...retained.map((body,index)=>({body,at:`/input/dependencies/results/${index}`})),
          ].filter(({body})=>'text' in body&&result.sourceIndex.some(source=>source.package===body.package&&source.path===body.path&&source.sha256===body.sha256&&source.startLine<=body.endLine&&source.endLine>=body.startLine)).map(({at})=>at),
        ];
        return {request,status,...(locations.length?{at:locations.length===1?locations[0]:locations}:{})};
      }
      if(external>=0)return {request,status,at:`${provided!.path}/${external}`};
      if(index>=0)return {request,status,at:`/input/dependencies/results/${index}`};
      // A crossing read can now reside in several complete, original fragments.
      // These pointers describe where the requested lines already are; no source
      // text or semantic summary is repeated in the receipt.
      const locations='text' in result?[
        ...(provided?.results??[]).map((body,index)=>({body,at:`${provided!.path}/${index}`})),
        ...retained.map((body,index)=>({body,at:`/input/dependencies/results/${index}`})),
      ].filter(({body})=>'text' in body&&body.package===result.package&&body.path===result.path&&body.sha256===result.sha256&&
        body.endLine>=(request.startLine??1)&&body.startLine<=Math.min(request.endLine??result.totalLines,result.totalLines))
        .sort((a,b)=>('startLine' in a.body?a.body.startLine:0)-('startLine' in b.body?b.body.startLine:0)).map(({at})=>at):[];
      return {request,status,...(locations.length?{at:locations.length===1?locations[0]:locations}:{})};
    })};
  },async read(requests:DependencyRequest[]){
    resume=undefined;
    if(!requests.length)return [];
    if(readers++===0){readBatch=[];lastRead=[];}
    const slot=readBatch.length;readBatch.push([]);
    try{
    const records=await Promise.all(requests.map(async request=>{
      signal.throwIfAborted();
      const key=keyOf(request);
      try{dependencyRequests([request]);}catch(error){const result={request,error:String(error)};results.set(key,result);return {request,status:'error' as const,result};}
      const exact=results.get(key),cached=exact&&covers(exact,request)?exact:
        [...(provided?.results??[]),...compactReads([...results.values()])].find(result=>covers(result,request));
      if(cached)return {request,status:'already-provided' as const,result:cached};
      const pending=inFlight.get(key);
      if(pending){const result=await pending;return {request,status:'error' in result?'error' as const:'already-provided' as const,result};}
      const query=(async()=>{
        try{
          const loaded=expandedSources(await library.query(request,signal));
          for(const result of loaded)results.set(keyOf(result.request),result);
          return loaded[0]!;
        }
        catch(error){signal.throwIfAborted();const result={request,error:String(error)};results.set(key,result);return result;}
      })();
      inFlight.set(key,query);const result=await query;
      return {request,status:'error' in result?'error' as const:'loaded' as const,result};
    }));
    for(const record of records){
      publish(record.result);
      if('sourceIndex' in record.result)for(const source of record.result.sourceIndex){
        const body=[...results.values()].find(result=>'text' in result&&result.package===source.package&&result.path===source.path&&result.sha256===source.sha256&&result.startLine===source.startLine&&result.endLine===source.endLine);
        if(!body)throw Error(`符号查询正文未保留：${source.package}/${source.path}`);
        publish(body);
      }
    }
    readBatch[slot]=records;lastRead=readBatch.flat();return records.map(record=>record.result);
    }finally{if(--readers===0)inFlight.clear();}
  }};
}
