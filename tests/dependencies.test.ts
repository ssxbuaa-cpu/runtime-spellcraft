import {expect,test,vi} from 'vitest';
import {readFile,mkdir,mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {dependencyLibrary,dependencyContext,dependencyRequests,dependencySourceIndex,nativeFoundation} from '../server/agent/dependencies.ts';
import {schemas,validateSchema,toolSchema} from '../server/agent/schema.ts';
import {codeAction,modelAction} from '../server/agent/contracts.ts';
import {outputTools} from '../server/provider.ts';
import {ToolDialogue} from '../server/agent/dialogue.ts';
import {applyJsonEdits} from '../server/agent/submission.ts';

const installed=dependencyLibrary();

test('symbol batches locate installed definitions without guessed paths and retain exact source',async()=>{
  const library=await installed,request={package:'quarks.core',action:'symbols' as const,symbols:['ConstantValue','PointEmitter','NotAnInstalledFixtureSymbol']};
  const result=await library.query(request);
  if(!('symbols' in result))throw Error('Expected symbol lookup result');
  expect(result.missing).toEqual(['NotAnInstalledFixtureSymbol']);
  expect(result.symbols.find(item=>item.name==='PointEmitter')!.files).toContain('src/shape/PointEmitter.ts');
  for(const source of result.sources)expect(source.text).toBe(await readFile('node_modules/quarks.core/'+source.path,'utf8'));
  const action={verdict:'read',summary:'Resolve related contracts together',packages:[request]};
  validateSchema(action,schemas.code!);expect(codeAction(action,'')).toMatchObject(action);
  expect(()=>dependencyRequests([{...request,path:'guessed'}])).toThrow('不填');
  expect(()=>dependencyRequests([{...request,symbols:['../secret']}])).toThrow('标识符');
});

test('symbol lookup finds EmitterShape across files when its same-named module only registers shapes',async()=>{
  const library=await installed,result=await library.query({package:'quarks.core',action:'symbols',symbols:['EmitterShape','IParticleSystem','EmitterShape']});
  if(!('symbols' in result))throw Error('Expected symbol lookup result');
  expect(result.missing).toEqual([]);
  expect(result.symbols.map(item=>item.name)).toEqual(['EmitterShape','IParticleSystem']);
  expect(result.symbols[0]!.files).toEqual(['dist/types/shape/EmitterUtil.d.ts','src/shape/EmitterUtil.ts']);
  expect(result.symbols[1]!.files).toEqual(['dist/types/IParticleSystem.d.ts','src/IParticleSystem.ts']);
  expect(new Set(result.sources.map(source=>source.path)).size).toBe(result.sources.length);
  for(const source of result.sources){
    expect(source.text).toBe(await readFile('node_modules/quarks.core/'+source.path,'utf8'));
    expect(source.endOfFile).toBe(true);
  }
});

test('symbol discovery and explicit file reads share exact bodies across foundation and task handoffs',async()=>{
  const library=await installed,query=vi.fn(library.query);
  const request={package:'quarks.core',action:'symbols' as const,symbols:['ConstantValue']};
  const preload=await library.query({package:'quarks.core',action:'read',path:'dist/types/functions/ConstantValue.d.ts'});
  const context=dependencyContext({...library,query},new AbortController().signal,[],{results:[preload],path:'/input/dependencies/foundation/results'});
  await context.read([request]);
  const snapshot=context.snapshot(),index=snapshot.results.find(result=>'sourceIndex' in result);
  expect(index).toBeDefined();expect(index).not.toHaveProperty('sources');
  expect(snapshot.results.filter(result=>'text' in result&&result.path==='dist/types/functions/ConstantValue.d.ts')).toEqual([]);
  const body=snapshot.results.find(result=>'text' in result&&result.path==='src/functions/ConstantValue.ts');
  expect(body).toMatchObject({text:await readFile('node_modules/quarks.core/src/functions/ConstantValue.ts','utf8')});
  await context.read([{package:'quarks.core',action:'read',path:'src/functions/ConstantValue.ts'}]);
  expect(query).toHaveBeenCalledTimes(1);expect(context.snapshot().results).toEqual(snapshot.results);
  expect(context.snapshot().lastRead[0]).toMatchObject({status:'already-provided'});
  const inherited=context.inheritedResults();
  expect(inherited.filter(result=>'text' in result)).toHaveLength(2);
  const next=dependencyContext({...library,query},new AbortController().signal,inherited);
  await next.read([request,{package:'quarks.core',action:'read',path:'dist/types/functions/ConstantValue.d.ts'}]);
  expect(query).toHaveBeenCalledTimes(1);expect(next.snapshot().lastRead.every(result=>result.status==='already-provided')).toBe(true);
  expect(next.snapshot().results.filter(result=>'text' in result)).toHaveLength(2);
});

test('concurrent native reads share in-flight queries and retain every receipt in submission order',async()=>{
  const library=await installed;
  let release!:()=>void,started!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const allStarted=new Promise<void>(resolve=>{started=resolve;});
  let calls=0;
  const query=vi.fn(async(...args:Parameters<typeof library.query>)=>{
    if(++calls===3)started();
    await gate;
    return library.query(...args);
  });
  const context=dependencyContext({...library,query},new AbortController().signal);
  const a={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const b={package:'three.quarks',action:'read' as const,path:'package.json'};
  const shared={package:'three',action:'files' as const,query:'Material'};
  const first=context.read([a,shared]),second=context.read([b,shared]);
  await allStarted;release();await Promise.all([first,second]);
  expect(query).toHaveBeenCalledTimes(3);
  expect(context.snapshot().lastRead.map(receipt=>receipt.request)).toEqual([a,shared,b,shared]);
  expect(context.snapshot().lastRead.map(receipt=>receipt.status)).toEqual(['loaded','loaded','loaded','already-provided']);
  expect(context.snapshot().lastRead.every(receipt=>!!receipt.at)).toBe(true);
  await context.read([a]);
  expect(context.snapshot().lastRead).toHaveLength(1);
  expect(context.snapshot().lastRead[0]).toMatchObject({status:'already-provided'});
});
type DependencySnapshot=ReturnType<ReturnType<typeof dependencyContext>['snapshot']>;
function referencedText(snapshot:DependencySnapshot,index=0){
  const receipt=snapshot.lastRead[index]!,locations=Array.isArray(receipt.at)?receipt.at:[receipt.at];
  const lines=new Map<number,string>();
  for(const location of locations){
    expect(location).toMatch(/^\/input\/dependencies\/results\/\d+$/);
    const body=snapshot.results[Number(location!.split('/').at(-1))]!;
    if(!('text' in body))throw Error('receipt did not resolve to source');
    body.text.split('\n').forEach((line,offset)=>{
      const number=body.startLine+offset;
      if(number>=(receipt.request.startLine??1)&&number<=(receipt.request.endLine??Infinity))lines.set(number,line);
    });
  }
  const ordered=[...lines].sort(([a],[b])=>a-b);
  expect(ordered.map(([line])=>line)).toEqual(Array.from({length:ordered.length},(_,i)=>(receipt.request.startLine??1)+i));
  return ordered.map(([,line])=>line).join('\n');
}
test('native foundation supplies installed contracts and exact complete execution members, not authored examples',async()=>{
  const foundation=await nativeFoundation(await installed,new AbortController().signal);
  expect(foundation.results.every(result=>'text' in result&&'sha256' in result)).toBe(true);
  const sources=dependencySourceIndex(foundation.results);
  expect(sources).toHaveLength(foundation.results.length);
  for(const source of sources){
    expect(Object.keys(source).sort()).toEqual(['endLine','package','path','sha256','startLine','version']);
    expect(foundation.results).toContainEqual(expect.objectContaining(source));
  }
  for(const result of foundation.results){
    if(!('text' in result))throw Error('missing definition');
    const original=await readFile(`node_modules/${result.package}/${result.path}`,'utf8');
    expect(result.text).toBe(original.split('\n').slice(result.startLine-1,result.endLine).join('\n'));
  }
  const execution=foundation.results.filter(r=>'path' in r&&r.path==='src/ParticleSystem.ts').map(r=>'text' in r?r.text:'').join('\n');
  expect(execution).toContain('this.behaviors[j].initialize');expect(execution).toContain('this.behaviors[j].frameUpdate');
  expect(execution).toContain('endEmit()');expect(execution).not.toContain('toJSON(meta:');
  expect(foundation.results.some(r=>'path' in r&&r.path==='src/SpriteBatch.ts')).toBe(true);
  const text=foundation.results.map(r=>'text' in r?r.text:'').join('\n');
  for(const [packageName,path] of [
    ['quarks.core','dist/types/functions/IntervalValue.d.ts'],['quarks.core','dist/types/functions/RandomQuatGenerator.d.ts'],
    ['three','src/textures/DataTexture.js'],['@types/three','src/core/BufferGeometry.d.ts'],
  ])expect(foundation.results).toContainEqual(expect.objectContaining({package:packageName,path,endOfFile:true}));
  for(const fact of ['class Quaternion','setFromAxisAngle','class Vector3','class Vector4','class SpriteParticle',
    'getCollider(', 'parent()', 'mass()', 'applyImpulseAtPoint(', 'tile_fragment', 'texture2D( map', 'p.position.setScalar(0)'])expect(text).toContain(fact);
  expect(foundation.results.filter(r=>'path' in r&&r.path.startsWith('src/shaders/')).length).toBeGreaterThan(4);
  expect(text).toContain("this.settings.instancingGeometry.getAttribute('position')");
  expect(text).toContain('this.frustumCulled = false');
});

test('foundation covers emitter exports and basic contact dynamics without another dependency read',async()=>{
  const library=await installed,foundation=await nativeFoundation(library,new AbortController().signal);
  const exports={package:'quarks.core',action:'read' as const,path:'dist/types/shape/index.d.ts'};
  expect(foundation.results.find(r=>'path' in r&&r.package===exports.package&&r.path===exports.path)).toMatchObject({request:exports,text:expect.stringContaining("export * from './PointEmitter.js';")});
  const declarations=['friction(): number;','isDynamic(): boolean;'].map(signature=>{
    const result=foundation.results.find(r=>'text' in r&&r.package==='@dimforge/rapier3d-compat'&&r.text.includes(signature));
    if(!result||!('text' in result))throw Error(`missing ${signature}`);
    expect(result.text.trim().endsWith(signature)).toBe(true);
    expect(result.text.trim().startsWith('/**')).toBe(true);
    return {package:result.package,action:'read' as const,path:result.path,startLine:result.startLine,endLine:result.endLine};
  });
  const query=vi.fn(library.query),context=dependencyContext({...library,query},new AbortController().signal,[],{results:foundation.results,path:'/input/dependencies/foundation/results'});
  await context.read([exports,...declarations]);
  expect(query).not.toHaveBeenCalled();expect(context.snapshot().results).toEqual([]);
  expect(context.snapshot().lastRead).toHaveLength(3);
  for(const receipt of context.snapshot().lastRead){expect(receipt.status).toBe('already-provided');expect(receipt.at).toMatch(/^\/input\/dependencies\/foundation\/results\/\d+$/);}
});
test('installed declarations and implementations share a stable source lifetime',async()=>{
  const context=dependencyContext(await installed,new AbortController().signal);
  await context.read([{package:'quarks.core',action:'read',path:'dist/types/Particle.d.ts'},{package:'quarks.core',action:'read',path:'src/Particle.ts'}]);
  expect(context.snapshot().results).toHaveLength(2);
  expect(context.snapshot().results[0]).toMatchObject({path:'dist/types/Particle.d.ts',text:expect.stringContaining('memory:')});
  expect(context.snapshot().results[1]).toMatchObject({path:'src/Particle.ts',text:expect.stringContaining('memory:')});
});

test('overlapping reads retain immutable fragments while handoffs merge every original line once',async()=>{
  const library=await installed,context=dependencyContext(library,new AbortController().signal);
  const request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const first=await context.read([{...request,startLine:10,endLine:30}]);
  const published=context.snapshot().results[0];
  await context.read([{...request,startLine:20,endLine:45},{...request,startLine:15,endLine:25}]);
  const result=context.snapshot().results;
  expect(result).toHaveLength(2);expect(result[0]).toBe(published);
  expect(result.map(r=>'text' in r?[r.startLine,r.endLine]:null)).toEqual([[10,30],[31,45]]);
  const original=await library.query({...request,startLine:10,endLine:45});
  expect(context.inheritedResults()[0]).toMatchObject({startLine:10,endLine:45,text:'text' in original?original.text:undefined});
  expect((await context.read([{...request,startLine:10,endLine:30}]))[0]).toBe(first[0]);
  expect((await context.read([{...request,startLine:10,endLine:30}]))[0]).toBe(first[0]);
  expect(context.snapshot().results).toEqual(result);
});

test('preloaded bodies acknowledge covered reads without copying them; a task without those bodies must fetch them',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'dist/types/Particle.d.ts'};
  const body=await library.query(request),query=vi.fn(library.query);
  const provided={results:[body],path:'/input/dependencies/foundation/results'};
  const context=dependencyContext({...library,query},new AbortController().signal,[],provided);
  await context.read([{...request,startLine:55,endLine:86},request]);
  expect(query).not.toHaveBeenCalled();expect(context.snapshot().results).toEqual([]);
  expect(context.snapshot().lastRead).toEqual([
    {request:{...request,startLine:55,endLine:86},status:'already-provided',at:provided.path+'/0'},
    {request,status:'already-provided',at:provided.path+'/0'},
  ]);
  const separate=dependencyContext({...library,query},new AbortController().signal,context.snapshot().results);
  await separate.read([request]);expect(query).toHaveBeenCalledTimes(1);
  expect(separate.snapshot().results).toContainEqual(body);expect(separate.snapshot().lastRead[0]).toMatchObject({status:'loaded',at:'/input/dependencies/results/0'});
  expect((await context.read([{...request,endLine:0}]))[0]).toHaveProperty('error');
  expect(context.snapshot().lastRead[0]).toMatchObject({status:'error',at:'/input/dependencies/results/0'});
});

test('crossing reads send only new source lines and inherit the complete queried body without the preload',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const provided={results:await Promise.all([{startLine:10,endLine:20},{startLine:30,endLine:40}].map(range=>library.query({...request,...range}))),path:'/input/dependencies/foundation/results'};
  const context=dependencyContext(library,new AbortController().signal,[],provided);
  const crossing={...request,startLine:5,endLine:45};
  const [queried]=await context.read([crossing]);
  const snapshot=context.snapshot();
  expect(snapshot.results.map(r=>'text' in r?[r.startLine,r.endLine]:null)).toEqual([[5,9],[21,29],[41,45]]);
  expect(snapshot.lastRead).toEqual([{request:crossing,status:'loaded',at:[
    '/input/dependencies/results/0',provided.path+'/0','/input/dependencies/results/1',provided.path+'/1','/input/dependencies/results/2',
  ]}]);
  const fragments=[...provided.results,...snapshot.results].filter(r=>'text' in r).sort((a,b)=>a.startLine-b.startLine);
  expect(fragments.map(r=>r.text).join('\n')).toBe(queried&&'text' in queried?queried.text:undefined);
  expect(context.inheritedResults()).toEqual([queried]);
  const inherited=dependencyContext(library,new AbortController().signal,context.inheritedResults());
  expect(inherited.snapshot().results).toEqual([queried]);
  await inherited.read([crossing]);
  expect(inherited.snapshot().lastRead).toEqual([{request:crossing,status:'already-provided',at:'/input/dependencies/results/0'}]);
  await context.read([crossing]);
  expect(context.snapshot().results).toEqual(snapshot.results);
  expect(context.snapshot().lastRead[0]?.status).toBe('already-provided');
});

test('external source deduplication respects content identity and leaves disjoint reads intact',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const body=await library.query({...request,startLine:10,endLine:20});
  if(!('text' in body))throw Error('missing source');
  const provided={results:[{...body,sha256:'different revision'}],path:'/input/dependencies/foundation/results'};
  const context=dependencyContext(library,new AbortController().signal,[],provided);
  await context.read([{...request,startLine:5,endLine:25}]);
  expect(context.snapshot().results).toHaveLength(1);
  expect(context.snapshot().results[0]).toMatchObject({startLine:5,endLine:25});
  const disjoint=dependencyContext(library,new AbortController().signal,[],{...provided,results:[body]});
  await disjoint.read([{...request,startLine:30,endLine:40}]);
  expect(disjoint.snapshot().results).toHaveLength(1);
  expect(disjoint.snapshot().results[0]).toMatchObject({startLine:30,endLine:40});
});

test('covered line ranges use current retained bodies while gaps and new queries are still fetched',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const initial=await Promise.all([{startLine:10,endLine:20},{startLine:30,endLine:40}].map(range=>library.query({...request,...range})));
  const query=vi.fn(library.query),context=dependencyContext({...library,query},new AbortController().signal,initial);
  const original=context.snapshot().results;
  await context.read([{...request,startLine:12,endLine:18}]);expect(query).not.toHaveBeenCalled();
  const gap={...request,startLine:15,endLine:35};await context.read([gap,gap]);
  expect(query).toHaveBeenCalledTimes(1);expect(context.snapshot().results).toHaveLength(3);
  expect(context.snapshot().results.slice(0,2)).toEqual(original);
  expect(context.snapshot().results[2]).toMatchObject({startLine:21,endLine:29});
  expect(context.inheritedResults()[0]).toMatchObject({startLine:10,endLine:40});
  expect(context.snapshot().lastRead.map(r=>r.status)).toEqual(['loaded','already-provided']);
  await context.read([{...request,startLine:10,endLine:40},{...request,path:'missing.ts'}]);
  expect(query).toHaveBeenCalledTimes(2);expect(context.snapshot().lastRead.map(r=>r.status)).toEqual(['already-provided','error']);
  expect(context.snapshot().lastRead[0]?.at).toEqual(['/input/dependencies/results/1','/input/dependencies/results/3','/input/dependencies/results/2']);
  const complete=await library.query({...request,startLine:10,endLine:40});
  expect(referencedText(context.snapshot())).toBe('text' in complete?complete.text:undefined);
});

test('real installed overlapping and adjacent reads send only new source through tool continuation',async()=>{
  const context=dependencyContext(await installed,new AbortController().signal),dialogue=new ToolDialogue();
  const request={package:'three.quarks',action:'read' as const,path:'src/SpriteBatch.ts'};
  await context.read([{...request,startLine:20,endLine:200}]);
  let state=JSON.parse(JSON.stringify({input:{dependencies:context.snapshot()}})) as {input:{dependencies:DependencySnapshot}};
  let turn=dialogue.prepare('handwritten lookup task',state,[]);
  const original=context.snapshot().results[0];
  for(const [index,range] of [{startLine:180,endLine:250},{startLine:251,endLine:260},{startLine:10,endLine:25}].entries()){
    // Handwritten tool envelopes exercise the real dialogue, not a model response.
    dialogue.accept(turn,{choices:[{message:{content:null,tool_calls:[{id:`read-${index}`,type:'function',function:{name:'submit_review_read',arguments:JSON.stringify({summary:'inspect installed source',read:{packages:[{...request,...range}]}})}}]}}]});
    const [queried]=await context.read([{...request,...range}]);
    const snapshot=context.snapshot();
    expect(snapshot.results[0]).toBe(original);
    turn=dialogue.prepare('handwritten lookup task',{input:{dependencies:snapshot}},[]);
    const update=JSON.parse(turn.messages.at(-1)!.content as string);
    const sourceUpdates=update.stateChanges.filter((change:{path:string})=>change.path.startsWith('/input/dependencies/results/'));
    expect(sourceUpdates).toHaveLength(1);expect(sourceUpdates[0]).toMatchObject({op:'add',path:'/input/dependencies/results/-'});
    const fragment=snapshot.results.at(-1)!;
    expect(sourceUpdates[0].value).toEqual(fragment);
    expect(JSON.stringify(update)).not.toContain(original&&'text' in original?original.text:'missing original');
    state=applyJsonEdits(state,update.stateChanges) as typeof state;
    expect(state).toEqual({input:{dependencies:snapshot}});
    expect(referencedText(state.input.dependencies)).toBe(queried&&'text' in queried?queried.text:undefined);
  }
  expect(context.snapshot().results.map(result=>'text' in result?[result.startLine,result.endLine]:null)).toEqual([[20,200],[201,250],[251,260],[10,19]]);
  expect(context.inheritedResults()).toHaveLength(1);
  expect(context.inheritedResults()[0]).toMatchObject({startLine:10,endLine:260});
});

test('source fragments and read receipts keep different content hashes separate',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  const old=await library.query({...request,startLine:10,endLine:20});
  if(!('text' in old))throw Error('missing installed source');
  const context=dependencyContext(library,new AbortController().signal,[{...old,sha256:'historical-content-hash'}]);
  const [first]=await context.read([{...request,startLine:5,endLine:25}]);
  expect(context.snapshot().results).toHaveLength(2);
  expect(context.snapshot().lastRead[0]?.at).toBe('/input/dependencies/results/1');
  expect(referencedText(context.snapshot())).toBe(first&&'text' in first?first.text:undefined);
  const [extension]=await context.read([{...request,startLine:20,endLine:30}]);
  expect(context.snapshot().results.at(-1)).toMatchObject({startLine:26,endLine:30,sha256:old.sha256});
  expect(referencedText(context.snapshot())).toBe(extension&&'text' in extension?extension.text:undefined);
  expect(context.inheritedResults()).toHaveLength(2);
  expect(context.inheritedResults()).toContainEqual(expect.objectContaining({startLine:5,endLine:30,sha256:old.sha256}));
  expect(context.inheritedResults()).toContainEqual(expect.objectContaining({startLine:10,endLine:20,sha256:'historical-content-hash'}));
});

test('a recovered read removes its stale error without resending earlier source fragments',async()=>{
  const library=await installed,request={package:'quarks.core',action:'read' as const,path:'src/Particle.ts'};
  let failed=false;
  const query=vi.fn(async(...args:Parameters<typeof library.query>)=>{
    if(args[0].startLine===20&&!failed){failed=true;throw Error('handwritten transient read failure');}
    return library.query(...args);
  });
  const context=dependencyContext({...library,query},new AbortController().signal);
  await context.read([{...request,startLine:10,endLine:15}]);const original=context.snapshot().results[0];
  await context.read([{...request,startLine:20,endLine:25}]);
  expect(context.snapshot().lastRead[0]).toMatchObject({status:'error',at:'/input/dependencies/results/0'});
  const [recovered]=await context.read([{...request,startLine:20,endLine:25}]);
  expect(context.snapshot().results[0]).toBe(original);
  expect(context.snapshot().results.some(result=>'error' in result)).toBe(false);
  expect(context.snapshot().lastRead[0]).toMatchObject({status:'loaded',at:'/input/dependencies/results/1'});
  expect(referencedText(context.snapshot())).toBe(recovered&&'text' in recovered?recovered.text:undefined);
});
test('dependency discovery uses installed versions and locates real declarations and implementations',async()=>{
  const library=await installed;
  expect(library.catalog.find(p=>p.name==='quarks.core')).toMatchObject({version:'0.17.1',source:'src/',types:'dist/types/index.d.ts',documentation:[]});
  const files=await library.query({package:'quarks.core',action:'files',query:'RandomQuatGenerator'});
  expect(files).toMatchObject({files:['dist/types/functions/RandomQuatGenerator.d.ts','src/functions/RandomQuatGenerator.ts']});
  const path='dist/types/functions/RandomQuatGenerator.d.ts';
  const search=await library.query({package:'quarks.core',action:'search',path,query:'constructor('});
  expect(search).toMatchObject({matches:[{path,line:7,text:expect.stringMatching(/^\s+constructor\(\);\r?$/)}]});
  const read=await library.query({package:'quarks.core',action:'read',path,startLine:5,endLine:8});
  const original=await readFile(`node_modules/quarks.core/${path}`,'utf8');
  expect(read).toMatchObject({startLine:5,endLine:8,text:original.split('\n').slice(4,8).join('\n')});
  expect('sha256' in read&&read.sha256).toMatch(/^[a-f0-9]{64}$/);
  const throughEnd=await library.query({package:'quarks.core',action:'read',path,startLine:5,endLine:10000});
  expect(throughEnd).toMatchObject({endOfFile:true,endLine:original.split('\n').length,text:original.split('\n').slice(4).join('\n')});
  const source=await library.query({package:'three.quarks',action:'search',path:'src/ParticleSystem.ts',query:'setFromAxisAngle('});
  expect('matches' in source&&source.matches.some(m=>m.line>800)).toBe(true);
});

test('dependency queries cannot read workspace secrets, escape a package or silently truncate requested lines',async()=>{
  const library=await installed;
  for(const path of ['../.env.local','/etc/passwd','C:/secret','src/../../.env.local','src\\..\\.env','src/file.ts:secret','src/.hidden.ts'])
    await expect(library.query({package:'quarks.core',action:'read',path})).rejects.toThrow();
  await expect(library.query({package:'runtime-spellcraft',action:'read',path:'.env.local'})).rejects.toThrow('未提供');
  await expect(library.query({package:'quarks.core',action:'read',path:'dist/quarks.core.esm.js'})).rejects.toThrow('不存在');
  await expect(library.query({package:'quarks.core',action:'read',path:'src'})).rejects.toThrow('不能读取目录');
  await expect(library.query({package:'quarks.core',action:'read',path:'src/functions/RandomQuatGenerator.ts',startLine:100000})).rejects.toThrow('文件只有');
  expect(()=>dependencyRequests([{package:'quarks.core',action:'read',path:'package.json',startLine:5,endLine:1}])).toThrow('endLine');
  expect(()=>dependencyRequests([{package:'quarks.core',action:'search',query:''}])).toThrow('非空');
  expect(()=>dependencyRequests([{package:'quarks.core',action:'files',command:'npm install'}])).toThrow('未知字段');
});

test('a missing dependency extension returns an exact installed path without guessing its contents',async()=>{
  const library=await installed;
  await expect(library.query({package:'quarks.core',action:'read',path:'src/Particle'})).rejects.toThrow('实际可读路径：src/Particle.ts');
  await expect(library.query({package:'quarks.core',action:'read',path:'src/NotInstalled'})).rejects.not.toThrow('实际可读路径');
});

test('batched queries preserve successes and report per-query errors without losing context',async()=>{
  const context=dependencyContext(await installed,new AbortController().signal);
  const first={package:'quarks.core',action:'read' as const,path:'src/functions/RandomQuatGenerator.ts'};
  await context.read([first]);await context.read([first]);
  const before=context.snapshot();expect(before.results).toHaveLength(1);
  const batch=await context.read([{package:'three.quarks',action:'read',path:'package.json'},{...first,path:'missing.ts'}]);
  expect(batch[0]).toHaveProperty('text');expect(batch[1]).toHaveProperty('error');
  expect(context.snapshot().results).toContainEqual(before.results[0]);
  await context.read([{package:'quarks.core',action:'read',path:'dist/types/functions/EulerGenerator.d.ts'}]);
  expect(context.snapshot().results).toHaveLength(4);
  const controller=new AbortController();controller.abort(new Error('manual cancellation'));
  await expect(dependencyContext(await installed,controller.signal).read([first])).rejects.toThrow('manual cancellation');
});

test('a new task inherits actual dependency bodies but no previous task lookup receipt',async()=>{
  const context=dependencyContext(await installed,new AbortController().signal);
  const first={package:'quarks.core',action:'read' as const,path:'src/functions/RandomQuatGenerator.ts'};
  const second={package:'three.quarks',action:'read' as const,path:'package.json'};
  await context.read([first]);await context.read([second]);
  const saved=context.snapshot(),resumed=dependencyContext(await installed,new AbortController().signal,saved.results);
  expect(resumed.snapshot().results).toEqual(saved.results);
  expect(resumed.snapshot().lastRead).toEqual([]);
  await resumed.read([first]);expect(resumed.snapshot().lastRead[0]).toMatchObject({request:first,status:'already-provided'});
  expect(resumed.snapshot().lastRead[0]!.at).toMatch(/^\/input\/dependencies\/results\//);
});

test('a dependency file replaced by a directory link cannot expose files outside the package',async()=>{
  const tests=resolve('.local/tests');await mkdir(tests,{recursive:true});
  const workspace=await mkdtemp(resolve(tests,'dependency-links-'));
  const root=resolve(workspace,'node_modules/fixture'),source=resolve(root,'src'),outside=resolve(workspace,'outside');
  try{
    await mkdir(source,{recursive:true});await mkdir(outside);
    await writeFile(resolve(root,'package.json'),JSON.stringify({name:'fixture',version:'1.0.0'}));
    await writeFile(resolve(source,'entry.ts'),'export const value = 1;');
    await writeFile(resolve(outside,'entry.ts'),'private fixture content');
    const library=await dependencyLibrary(workspace,['fixture']);
    // Both deletion targets were created in this fixture, inside .local/tests.
    expect(relative(workspace,source)).toBe('node_modules/fixture/src'.replaceAll('/',process.platform==='win32'?'\\':'/'));
    await rm(source,{recursive:true});await symlink(outside,source,process.platform==='win32'?'junction':'dir');
    await expect(library.query({package:'fixture',action:'read',path:'src/entry.ts'})).rejects.toThrow('链接越界');
  }finally{
    if(!relative(tests,workspace).startsWith('dependency-links-'))throw Error('fixture cleanup escaped test directory');
    await rm(workspace,{recursive:true,force:true});
  }
});

test('native reads travel through strict wire schemas for maker, model and review',()=>{
  const request={package:'quarks.core',action:'read',path:'src/functions/RandomQuatGenerator.ts',query:'',startLine:6,endLine:20};
  const action={verdict:'read',summary:'inspect actual constructor',references:[],packages:[request]};
  expect(codeAction(action,'')).toEqual(action);expect(modelAction(action)).toEqual(action);
  for(const schema of [schemas.code!,schemas.model!])expect(()=>validateSchema(action,schema)).not.toThrow();
  const value={verdict:'read',summary:'read',read:{packages:[request]}};
  expect(()=>validateSchema(value,schemas.review!)).not.toThrow();
  for(const kind of ['code','model']){
    const tool=outputTools({name:kind,schema:schemas[kind]!}).find(t=>t.name===kind+'_read')!;
    expect(()=>validateSchema(action,toolSchema(tool.schema))).not.toThrow();
  }
  expect(outputTools({name:'submit_model',schema:schemas.model!}).map(t=>t.name)).toEqual(['submit_model','submit_model_read']);
});
