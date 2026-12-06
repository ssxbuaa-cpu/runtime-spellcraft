import {withKnownFixtureContracts} from './fixtures/knowledge.ts';
import {test,expect} from 'vitest';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {runDesign,restoreDesign,type DesignTask} from '../server/agent/design.ts';
import type {Design} from '../server/agent/contracts.ts';
import {AgentSession} from '../server/agent/session.ts';
import {chapterLibrary,type Chapter} from '../server/agent/references.ts';
import type {JsonModel} from '../server/provider.ts';
import {LOOKUP_PROMPT} from '../server/agent/prompts.ts';

test('read-only intake collects parallel native queries before the creative design call',async()=>{
  const chapters=['craft:0','craft:1'].map(id=>({id,title:id,text:`Handwritten source ${id}`,hash:createHash('sha256').update(id).digest('hex')}));
  const task:DesignTask={system:'Handwritten creative stage',chapters,input:{prompt:'Handwritten semantic request',capabilities:'Handwritten capabilities',details:[],verification:{evidence:'Handwritten verification'}}};
  let calls=0;
  const model:JsonModel={async complete(system,input,_signal,_images,output){
    calls++;
    if(calls===1){
      expect(system).toContain(LOOKUP_PROMPT);expect(output).toMatchObject({name:'submit_design',thinking:'disabled'});
      expect(output!.schema.properties).not.toHaveProperty('implementation');
      const candidate=JSON.stringify(chapters.map(chapter=>({verdict:'read',summary:'Read required basis',references:[chapter.id]})));
      return {candidate,rawContent:candidate,thinking:'',model:'handwritten'};
    }
    expect(system).toContain(task.system);expect(output).not.toHaveProperty('thinking');
    const data=(input as any).input;expect(data.details).toEqual(chapters);expect(data.lookup.references).toEqual(['craft:0','craft:1']);
    const candidate=JSON.stringify(handwrittenDesign());return {candidate,rawContent:candidate,thinking:'',model:'handwritten'};
  }};
  await withHandwrittenDesignRecords({},async directory=>{
    const result=await runDesign(new AgentSession(directory,model,new AbortController().signal),task);
    expect(result.design).toEqual(handwrittenDesign());expect(calls).toBe(2);
  });
});

test('isolated design preserves its frozen task, reads missing art evidence and ends at design delivery',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'design-'));
  const chapter=(id:string,text:string):Chapter=>({id,title:id,text,hash:createHash('sha256').update(text).digest('hex')});
  const chapters=[chapter('craft:0','Handwritten common art fixture.'),chapter('craft:1','Handwritten shape and rhythm fixture.')];
  const task:DesignTask={system:'Frozen design instructions',chapters,input:{prompt:'Frozen original user intention',capabilities:'Frozen capabilities',details:[chapters[0]!],verification:{evidence:'Frozen evidence services'}}};
  const untouched=JSON.stringify(task);
  const design={name:'Handwritten fixture',description:'Handwritten design; no visual quality claim',lifecycle:'finite',acceptance:[{id:'shape',target:'shape',failure:'missing shape',verification:'image'}],implementation:{reason:'fixture',models:[],decisions:[{id:'shape',owner:'code',choice:'Handwritten shape relation',basis:'craft:1',adjustable:'scale'}]}};
  let calls=0;
  const provider:JsonModel={async complete(system,input,_signal,images,output){
    expect(system).toContain(task.system);expect(images).toEqual([]);expect(output!.name).toBe('submit_design');
    const data=(input as any).input;
    expect(data.prompt).toBe(task.input.prompt);expect(data.capabilities).toBe(task.input.capabilities);
    expect(data.verification).toEqual(task.input.verification);expect(data).not.toHaveProperty('runtime');
    calls++;
    if(calls===1){expect(data.references.catalog).toEqual(chapterLibrary([chapters[1]!]).catalog);}
    if(calls===2)expect((input as any).feedback.code).toBe('design-evidence-missing');
    if(calls===3){expect(data.details).toEqual(chapters);expect(data.references.catalog).toEqual([]);}
    const value=calls===2?{verdict:'read',summary:'Read the unprovided artistic basis',references:['craft:1']}:design;
    const candidate=JSON.stringify(value);return {candidate,rawContent:candidate,thinking:'',model:'handwritten'};
  }};
  try{
    const result=await runDesign(new AgentSession(directory,withKnownFixtureContracts(provider),new AbortController().signal),task);
    expect(result.design).toEqual(design);expect(calls).toBe(3);expect(JSON.stringify(task)).toBe(untouched);
    const files=await readdir(directory);
    const requests=await Promise.all(files.filter(f=>f.endsWith('-request.json')).map(async f=>JSON.parse(await readFile(join(directory,f),'utf8'))));
    expect(requests.every(r=>r.stage==='design'||r.stage==='lookup-design')).toBe(true);
    expect(requests.find(r=>r.stage==='design').system).toContain(task.system);
  }finally{if(!directory.startsWith(root+sep))throw Error('Test directory outside workspace');await rm(directory,{recursive:true,force:true});}
});

// Handwritten archive fixtures, not captured model responses.
const handwrittenDesign=():Design=>({
  name:'Handwritten restoration fixture',description:'Handwritten complete design with preserved production choices.',lifecycle:'finite',
  acceptance:[
    {id:'shape',target:'Handwritten continuous surface',failure:'Disconnected pieces',verification:'Compare the rendered silhouette'},
    {id:'motion',target:'Handwritten local bending',failure:'Only rigid motion',verification:'Compare successive rendered frames'},
  ],
  implementation:{reason:'Preserve the handwritten maker plan',
    models:[{id:'band',prompt:'Handwritten native surface fixture',contract:{parts:['surface'],size:[2,1,2],origin:'Handwritten fixed centre'}}],
    decisions:[
      {id:'animation',owner:'code',choice:'Deform the shared surface',basis:'Handwritten animation contract',adjustable:'Bending amplitude'},
      {id:'surface',owner:'band',choice:'One connected band',basis:'Handwritten model contract',adjustable:'Surface colour'},
    ]},
});
const handwrittenSummary=(value:Design)=>({name:value.name,lifecycle:value.lifecycle,acceptance:value.acceptance,authority:'Handwritten review authority reminder'});
const handwrittenRead={verdict:'read',summary:'Handwritten design reference lookup',references:['craft:1'],decisions:[]};
async function withHandwrittenDesignRecords(records:Record<string,unknown>,run:(directory:string)=>Promise<void>){
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'design-restore-'));
  try{
    await Promise.all(Object.entries(records).map(([file,value])=>writeFile(join(directory,file),JSON.stringify(value))));
    await run(directory);
  }finally{if(!directory.startsWith(root+sep))throw Error('Test directory outside workspace');await rm(directory,{recursive:true,force:true});}
}

test('restores a fresh-generation design from the numerically latest complete delivery, skipping later design reads',async()=>{
  const expected=handwrittenDesign(),older={...expected,description:'Handwritten superseded design',implementation:{...expected.implementation,reason:'Handwritten old plan'}};
  await withHandwrittenDesignRecords({
    '9-design-validated.json':older,'10-design-validated.json':expected,'100-design-validated.json':handwrittenRead,
    '101-build-code-validated.json':older,'102-design-request.json':older,
  },async directory=>{
    const restored=await restoreDesign(directory,handwrittenSummary(expected));
    expect(restored).toEqual(expected);expect(restored.implementation.models).toHaveLength(1);expect(restored.implementation.decisions).toHaveLength(2);
  });
});

test('review-only restoration prefers its local review-start design and can resume again without following origin',async()=>{
  const expected=handwrittenDesign(),other={...expected,description:'Handwritten unrelated local delivery',implementation:{...expected.implementation,reason:'Handwritten different plan'}};
  await withHandwrittenDesignRecords({
    'review-start.json':{origin:'handwritten-unavailable-origin',hash:'handwritten-source-hash',design:expected},
    '999-design-validated.json':other,
  },async directory=>{
    const restored=await restoreDesign(directory,handwrittenSummary(expected));expect(restored).toEqual(expected);
    await withHandwrittenDesignRecords({'review-start.json':{origin:'another-handwritten-unavailable-origin',hash:'handwritten-next-hash',design:restored}},async next=>{
      expect(await restoreDesign(next,handwrittenSummary(restored))).toEqual(expected);
    });
  });
});

test('summary comparison ignores object key order and accepts an omitted authority reminder',async()=>{
  const expected=handwrittenDesign();
  const reordered={acceptance:expected.acceptance.map(({id,target,failure,verification})=>({verification,failure,target,id})),lifecycle:expected.lifecycle,name:expected.name};
  await withHandwrittenDesignRecords({'1-design-validated.json':expected},async directory=>{
    expect(await restoreDesign(directory,reordered)).toEqual(expected);
  });
});

test('restores current id-only review labels from the authoritative full design without inventing choices',async()=>{
  const expected=handwrittenDesign(),summary={...handwrittenSummary(expected),acceptance:expected.acceptance.map(({id})=>({id}))};
  await withHandwrittenDesignRecords({'1-design-validated.json':expected},async directory=>{
    expect(await restoreDesign(directory,summary)).toEqual(expected);
    for(const acceptance of [
      [{id:'different'},...summary.acceptance.slice(1)],
      [...summary.acceptance].reverse(),
      [summary.acceptance[0],expected.acceptance[1]],
      summary.acceptance.map(item=>({...item,extra:true})),
    ])await expect(restoreDesign(directory,{...summary,acceptance})).rejects.toThrow();
  });
  await withHandwrittenDesignRecords({'review-start.json':{design:expected}},async directory=>{
    expect(await restoreDesign(directory,summary)).toEqual(expected);
  });
});

test.each(['name','lifecycle','id','target','failure','verification','acceptance-order'] as const)('rejects a restored design whose %s differs from the wire summary',async field=>{
  const expected=handwrittenDesign(),summary=handwrittenSummary(structuredClone(expected));
  if(field==='name')summary.name='Handwritten mismatched name';
  else if(field==='lifecycle')summary.lifecycle='continuous';
  else if(field==='acceptance-order')summary.acceptance.reverse();
  else summary.acceptance[0]![field]='Handwritten mismatched acceptance value';
  await withHandwrittenDesignRecords({'1-design-validated.json':expected},async directory=>{
    await expect(restoreDesign(directory,summary)).rejects.toThrow();
  });
});

test('does not conceal a mismatching latest delivery by selecting an older matching design',async()=>{
  const expected=handwrittenDesign();
  await withHandwrittenDesignRecords({'9-design-validated.json':expected,'10-design-validated.json':{...expected,name:'Handwritten later different design'}},async directory=>{
    await expect(restoreDesign(directory,handwrittenSummary(expected))).rejects.toThrow();
  });
});

test.each(['missing','read-only'] as const)('rejects %s design archives instead of inventing an empty implementation',async kind=>{
  await withHandwrittenDesignRecords(kind==='missing'?{}:{'1-design-validated.json':handwrittenRead},async directory=>{
    await expect(restoreDesign(directory,handwrittenSummary(handwrittenDesign()))).rejects.toThrow();
  });
});

test.each(['invalid','mismatched'] as const)('rejects an %s review-start design even when a matching delivery exists',async kind=>{
  const expected=handwrittenDesign();
  const saved=kind==='invalid'?{...expected,implementation:{reason:'Handwritten invalid empty plan',models:[],decisions:[]}}:{...expected,name:'Handwritten different saved design'};
  await withHandwrittenDesignRecords({'review-start.json':{origin:'handwritten-unavailable-origin',design:saved},'1-design-validated.json':expected},async directory=>{
    await expect(restoreDesign(directory,handwrittenSummary(expected))).rejects.toThrow();
  });
});

test.each(['missing-name','missing-lifecycle','missing-acceptance','damaged-full-design'] as const)('rejects a %s summary instead of silently filling omitted fields',async kind=>{
  const expected=handwrittenDesign(),summary:Record<string,unknown>=handwrittenSummary(expected);
  if(kind==='damaged-full-design')summary.description=expected.description;
  else delete summary[kind.slice('missing-'.length)];
  await withHandwrittenDesignRecords({'1-design-validated.json':expected},async directory=>{
    await expect(restoreDesign(directory,summary)).rejects.toThrow();
  });
});

test('accepts a complete historical wire design directly without requiring its old archive',async()=>{
  const expected=handwrittenDesign();
  await withHandwrittenDesignRecords({},async directory=>{
    expect(await restoreDesign(join(directory,'absent-history'),expected)).toEqual(expected);
    await expect(restoreDesign(join(directory,'absent-history'),{...expected,description:''})).rejects.toThrow();
  });
});
