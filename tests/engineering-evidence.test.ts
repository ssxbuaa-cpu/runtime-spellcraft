import {expect,test} from 'vitest';
import {EngineeringArchive,engineeringRecipe,recipeConditions,restoreEngineeringRecords,type EngineeringRecipe} from '../server/agent/engineeringEvidence.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {basename,join,resolve,sep} from 'node:path';
import {codeAction,modelAction,review} from '../server/agent/contracts.ts';
import {stageSchema,validateSchema} from '../server/agent/schema.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {packedEvidence,unpackedEvidence,evidenceView} from '../server/agent/evidence.ts';

// Handwritten archive/protocol fixtures, never visual evaluation evidence.
test('working engineering evidence retains all frames and measurements while exact particles remain addressable',()=>{
  const particles=Array.from({length:300},(_,index)=>({position:[index,.123456789,0],color:[.1,.2,.3,1],age:index/100,life:4,size:[1,1,1]}));
  const report={passed:true,custom:{fact:'retain'},frames:[0,.5,1].map(time=>({time,measurements:{contact:time>.5,front:time*.123456789},objects:[{id:'arbitrary',position:[time,0,0]}],systems:[{index:4,count:particles.length,custom:'retain',particles}]}))};
  const raw=packedEvidence(report),copy=structuredClone(raw),receipt={id:'original',draftHash:'source',result:raw};
  expect(unpackedEvidence(raw)).toEqual(report);
  const archive=new EngineeringArchive([{receipt,images:[]}]);
  const view=unpackedEvidence(archive.snapshot('source').results[0]!.result) as typeof report;
  expect(view.frames).toHaveLength(report.frames.length);
  view.frames.forEach((frame,index)=>{
    expect(frame.measurements).toEqual(report.frames[index]!.measurements);
    expect(frame).not.toHaveProperty('objects');
    archive.inspect({id:'original',pointer:`/frames/${index}/objects`});
    expect(archive.snapshot('source').details.at(-1)?.value).toEqual(report.frames[index]!.objects);
    expect(frame.systems[0]).toMatchObject({index:4,custom:'retain',statistics:{sampleCount:300,complete:true},particleDetails:{count:300,content:'read-on-demand'}});
    expect(frame.systems[0]).not.toHaveProperty('particles');
  });
  const detail={id:'original',pointer:'/frames/2/systems/0/particles/123'};
  archive.inspect(detail);expect(archive.snapshot('source').details.at(-1)).toEqual({...detail,value:particles[123]});
  expect(()=>archive.inspect({id:'original',pointer:'/frames/0/__proto__'})).toThrow('路径不存在');
  expect(()=>archive.inspect({id:'original',pointer:'/frames/99'})).toThrow('路径不存在');
  archive.select('original');expect(archive.snapshot('source').results[0]!.result).toEqual(evidenceView(report));expect(raw).toEqual(copy);
  expect(archive.snapshot('changed').details).toEqual([]);
  for(const stage of ['build-code','review']){
    const action=stage==='build-code'?{verdict:'read',summary:'one exact particle',engineeringDetails:[detail]}:{verdict:'read',summary:'one exact particle',read:{engineeringDetails:[detail]}};
    validateSchema(action,stageSchema(stage)!);
    if(stage==='build-code'){expect(codeAction(action,quarksComposition.source)).toMatchObject(action);expect(()=>modelAction(action)).toThrow('独立模型');}
    else{expect(review(action,quarksComposition.source,[])).toMatchObject(action);expect(()=>review(action,quarksComposition.source,[],'model')).toThrow('独立模型');}
  }
});
test('retest binds exact original conditions to current source and never promotes an independent probe',()=>{
  const source=quarksComposition.source,hash=sourceHash(source),nextHash=sourceHash(source+'\n');
  const observation={samples:[{time:.5,camera:{position:[8,6,10],target:[0,1,0],relativeTo:'world'},reason:'handwritten boundary'}],scenario:{reason:'handwritten contact',placements:[{objectId:'fixture',position:[1,1,1]}]}};
  const action=codeAction({verdict:'skill',summary:'handwritten diagnosis',skill:{id:'color-separation',operation:'diagnose',purpose:'handwritten color risk',observation,systems:[0]}},source);
  expect(action).toMatchObject({skill:{program:{draftHash:hash}}});
  if(action.verdict!=='skill')throw Error('fixture action');
  const recipe=engineeringRecipe(action,{cast:{casterId:'original-caster'},playerView:{entry:'game'}})!;
  const receipt={id:'first',draftHash:hash,recipe,result:{passed:false,error:'original failure'}};
  const archive=new EngineeringArchive([{receipt,images:[]}]);
  expect(archive.snapshot(nextHash).regression).toMatchObject([{id:'first',status:'source-changed'}]);
  archive.select('first');expect(archive.snapshot(nextHash).regression[0]!.status).toBe('source-changed');
  const repeated=archive.repeat('first',nextHash);
  expect(repeated).toMatchObject({verdict:'skill',skill:{systems:[0],program:{draftHash:nextHash},observation}});
  expect(archive.conditions('first')).toMatchObject({cast:{casterId:'original-caster'},playerView:{entry:'game'}});
  expect(receipt.draftHash).toBe(hash);expect(receipt.result.error).toBe('original failure');
  expect(archive.current({...recipe,purpose:'Different wording',observation:{...recipe.observation,samples:recipe.observation.samples.map(sample=>({...sample,reason:'Different explanation'}))}},hash)).toBe('first');
  expect(archive.current(recipe,nextHash)).toBeUndefined();
  expect(archive.current({...recipe,systems:[1]},hash)).toBeUndefined();
  archive.add({receipt:{id:'second',draftHash:nextHash,recipe:engineeringRecipe(repeated,archive.conditions('first')),repeatedFrom:'first',result:{passed:true}},images:[]});
  expect(archive.snapshot(nextHash).regression).toMatchObject([{id:'second',status:'current-source'}]);
  const retest={verdict:'experiment',summary:'repeat exact conditions',experiment:{repeat:['first']}};
  for(const stage of ['build-code','review'])validateSchema(retest,stageSchema(stage)!);
  expect(codeAction(retest,source+'\n')).toEqual({verdict:'retest',summary:retest.summary,baseHash:nextHash,experiments:['first']});
  expect(codeAction(retest,source)).toMatchObject({baseHash:hash});
  expect(()=>review(retest,source+'\n',[],'model')).toThrow('独立模型');
  expect(()=>validateSchema(retest,stageSchema('review-model-fixture')!)).toThrow();
  archive.add({receipt:{id:'isolated',draftHash:hash,result:{passed:true}},images:[]});
  expect(()=>archive.repeat('isolated',nextHash)).toThrow('没有当前源码复测条件');
});
test('historical engineering evidence remains exact and readable without following every source handoff',()=>{
  const image={label:'probe / original.png',dataUrl:'data:image/png;base64,unchanged'};
  const receipt={id:'probe',draftHash:'consumer',result:{passed:false,error:'observed failure',experiment:{sourceHash:'assembled',purpose:'handwritten actual risk'},values:[1,2,3],custom:{unknownField:'preserve'}}};
  const archive=new EngineeringArchive([{receipt,images:[image]}]);
  expect(archive.snapshot('consumer').results).toMatchObject([receipt]);
  expect(archive.snapshot('assembled').results).toMatchObject([receipt]);
  expect(archive.snapshot('revised')).toMatchObject({results:[],catalog:[{id:'probe',relation:'historical',error:'observed failure',passed:false,content:'read-on-demand',imageCount:1}]});
  expect(archive.images('revised')).toEqual([]);
  expect(()=>archive.select('missing')).toThrow('工程结果不存在');
  archive.select('probe');expect(archive.snapshot('revised').results).toMatchObject([receipt]);
  expect(archive.images('revised')).toEqual([image]);
  const handoff=new EngineeringArchive(archive.records);
  expect(handoff.snapshot('revised').results).toEqual([]);
  expect(archive.snapshot('another-source').results).toEqual([]);
  archive.select('probe');expect(archive.snapshot('another-source').results[0]).toMatchObject(receipt);
  expect(()=>archive.add({receipt,images:[]})).toThrow('重复');
});

test('equivalent engineering conditions reuse evidence despite object and set-selector ordering',()=>{
  const recipe:EngineeringRecipe={purpose:'Handwritten exact condition',skill:'color-separation',systems:[4,2],context:{cast:{casterId:'actor',point:{x:1,y:2,z:3}},playerView:{entry:'game'}},observation:{
    samples:[{time:.5,reason:'Handwritten first instant',camera:{position:[8,6,10],target:[0,1,0],relativeTo:'world'},diagnostic:{systems:[4,2],hideObjects:['wall','crate']}}],
    scenario:{reason:'Handwritten placement',placements:[{objectId:'crate',position:[1,1,1]}]},
  }};
  // Reorder every object recursively as a model commonly does when resubmitting.
  const reverse=(value:unknown):any=>Array.isArray(value)?value.map(reverse):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverse(item)])):value;
  const same:EngineeringRecipe=reverse(recipe);same.systems!.reverse();same.observation.samples[0]!.diagnostic!.systems!.reverse();same.observation.samples[0]!.diagnostic!.hideObjects!.reverse();
  const original=structuredClone(recipe),archive=new EngineeringArchive([{receipt:{id:'first',draftHash:'current',recipe,result:{passed:true}},images:[]}]);
  expect(JSON.stringify(recipeConditions(same))).toBe(JSON.stringify(recipeConditions(recipe)));
  expect(archive.current(same,'current')).toBe('first');expect(recipe).toEqual(original);
  archive.add({receipt:{id:'latest',draftHash:'current',recipe:same,result:{passed:true}},images:[]});
  expect(archive.snapshot('current').regression.map(item=>item.id)).toEqual(['latest']);
  const changed=structuredClone(same);changed.observation.samples[0]!.time=.75;
  expect(archive.current(changed,'current')).toBeUndefined();
  archive.add({receipt:{id:'different-time',draftHash:'current',recipe:changed,result:{passed:true}},images:[]});
  expect(archive.snapshot('current').regression.map(item=>item.id)).toEqual(['latest','different-time']);
  const reorderedMoves:EngineeringRecipe={...same,observation:{...same.observation,scenario:{reason:'Handwritten ordered actions',moves:[{objectId:'crate',position:[1,1,1],time:.2},{objectId:'crate',position:[2,1,1],time:.2}]}}};
  const reversedMoves=structuredClone(reorderedMoves);reversedMoves.observation.scenario!.moves!.reverse();
  expect(recipeConditions(reversedMoves)).not.toEqual(recipeConditions(reorderedMoves));
});

test('engineering reads are exposed only to complete-effect makers/reviewers and preserve batch selectors',()=>{
  const source=quarksComposition.source;
  const maker={verdict:'read',summary:'read archived cause',engineering:['probe']};
  const reviewer={verdict:'read',summary:'read archived cause',read:{engineering:['probe']}};
  validateSchema(maker,stageSchema('build-code')!);validateSchema(reviewer,stageSchema('review')!);
  expect(codeAction([maker,{...maker,engineering:['second']}],source)).toMatchObject({engineering:['probe','second']});
  expect(review(reviewer,source,[])).toMatchObject(reviewer);
  expect(()=>modelAction(maker)).toThrow('独立模型');
  expect(()=>review(reviewer,source,[],'model')).toThrow('独立模型');
  expect(()=>validateSchema(reviewer,stageSchema('review-model-fixture')!)).toThrow();
  expect(()=>codeAction({...maker,engineering:[4]},source)).toThrow();
});

test('resumed archives restore original pixels and nested imports with stable, distinct identities',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'engineering-'));
  const origin=join(directory,'original'),resumed=join(directory,'resumed');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const frame={file:'frame-1.png',time:1,requestedTime:1,role:'diagnostic',camera:{position:[1,2,3],target:[0,0,0],relativeTo:'world'},reason:'handwritten archived image'};
  const receipt={id:'product-engineering-1',draftHash:'prior-source',result:{passed:false,error:'preserved failure',images:[frame],values:[1,2,3]}};
  try{
    await mkdir(join(origin,receipt.id),{recursive:true});await mkdir(resumed);
    const raw=JSON.stringify(receipt);await writeFile(join(origin,receipt.id+'-receipt.json'),raw);
    await writeFile(join(origin,receipt.id,frame.file),png);
    await writeFile(join(resumed,'engineering-imports.json'),JSON.stringify({directories:[origin,origin]}));
    await writeFile(join(resumed,receipt.id+'-receipt.json'),JSON.stringify({...receipt,result:{passed:true,images:[]}}));
    const records=await restoreEngineeringRecords(resumed);
    expect(records).toHaveLength(2);
    expect(records[0]!.receipt).toEqual({...receipt,id:`history/${basename(origin)}/${receipt.id}`});
    expect(records[0]!.images[0]!.dataUrl).toBe('data:image/png;base64,'+png.toString('base64'));
    expect(records[0]!.images[0]!.label).toContain(records[0]!.receipt.id);
    expect(new Set(records.map(record=>record.receipt.id)).size).toBe(2);
    expect(await readFile(join(origin,receipt.id+'-receipt.json'),'utf8')).toBe(raw);
  }finally{
    if(!resolve(directory).startsWith(root+sep))throw Error('测试目录越界');
    await rm(directory,{recursive:true,force:true});
  }
});
