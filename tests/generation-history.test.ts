import {expect,test} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {lastGeneration,savedSpells,removeSavedSpell} from '../server/generationHistory.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {revised} from '../server/agent/revisions.ts';
// Handwritten native programs test history behavior, not model quality.
const program=(n:number)=>JSON.stringify({version:4,name:`spell ${n}`,config:{n},source:'return new THREE.Group();'});

test('retired trial requests stay out of the library and restoration without changing raw historical evidence',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'retired-trial-'));
  try{
    const originalFiles=new Map<string,string>();
    for(const [n,outcome] of [[2,'response'],[3,'failure'],[4,'failure']] as const){
      const id=`experiment-${n}-abc`;
      const request=JSON.stringify({request:{prompt:'handwritten historical ability',trial:n===4?null:{room:'handwritten old room',previousAttempt:{status:'failed'}}}});
      const response=JSON.stringify(outcome==='response'?{candidate:program(n),agent:{status:'verified',reason:'old trial result'}}:{status:'cancelled'});
      for(const [name,raw] of [[id+'-request.json',request],[id+'-'+outcome+'.json',response]]){await writeFile(join(dir,name!),raw!);originalFiles.set(name!,raw!);}
      if(n===3){const journal=join(dir,id+'-agent');await mkdir(journal);await writeFile(join(journal,'assembled-candidate.json'),program(n));}
    }
    expect(await savedSpells(dir)).toEqual([]);expect(await lastGeneration(dir)).toEqual({});
    // Keyword coincidence is not provenance: this current native program stays available.
    const current=JSON.stringify({version:4,name:'trial objective destination',source:'const trial = "objective destination"; return new THREE.Group();'});
    await writeFile(join(dir,'experiment-1-abc-request.json'),JSON.stringify({request:{prompt:'trial objective destination are user words'}}));
    await writeFile(join(dir,'experiment-1-abc-response.json'),JSON.stringify({candidate:current,agent:{status:'verified',reason:'current ability verification'}}));
    expect((await savedSpells(dir)).map(spell=>spell.recordId)).toEqual(['experiment-1-abc']);
    expect(await lastGeneration(dir)).toMatchObject({recordId:'experiment-1-abc',candidate:current,latestExperiment:{recordId:'experiment-1-abc'}});
    for(const [name,raw] of originalFiles)expect(await readFile(join(dir,name),'utf8')).toBe(raw);
    expect(await readFile(join(dir,'experiment-3-abc-agent/assembled-candidate.json'),'utf8')).toBe(program(3));
  }finally{if(!resolve(dir).startsWith(root+sep))throw Error('Unexpected test directory');await rm(dir,{recursive:true,force:true});}
});

test('cancelled native products restore from one base and line-only revision files',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'revisions-'));
  try{
    const id='experiment-40-abc',journal=join(dir,id+'-agent'),source='const height=1;\nreturn new THREE.Group();';await mkdir(journal);
    await writeFile(join(dir,id+'-request.json'),JSON.stringify({request:{prompt:'handwritten version recovery'}}));
    await writeFile(join(dir,id+'-failure.json'),JSON.stringify({status:'cancelled'}));
    await writeFile(join(journal,'product-version-1.json'),JSON.stringify({version:1,hash:sourceHash(source),source,name:'version fixture'}));
    const change=revised(source,2,'调整高度',[{op:'replace',startLine:1,endLine:1,oldText:'const height=1;',newText:'const height=2;'}]);
    await writeFile(join(journal,'product-version-2.json'),JSON.stringify(change));
    await writeFile(join(journal,'product-version-3.json'),'{incomplete');
    const restored=await lastGeneration(dir);
    expect(restored).toMatchObject({recordId:id,agent:{status:'needs-review',rounds:2}});
    expect(JSON.parse((restored as any).candidate).source).toBe('const height=2;\nreturn new THREE.Group();');
    expect(await readFile(join(journal,'product-version-2.json'),'utf8')).toBe(JSON.stringify(change));
  }finally{if(!resolve(dir).startsWith(root+sep))throw Error('Unexpected test directory');await rm(dir,{recursive:true,force:true});}
});

test('restore returns only the latest complete candidate, without raw thoughts, system prompt or credentials',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'history-'));
  try{
    expect(await lastGeneration(dir)).toEqual({});expect(await lastGeneration(join(dir,'missing'))).toEqual({});
    for(const n of [2,10]){
      await writeFile(join(dir,`experiment-${n}-abc-request.json`),JSON.stringify({request:{prompt:`intent ${n}`},systemPrompt:'not public'}));
      await writeFile(join(dir,`experiment-${n}-abc-response.json`),JSON.stringify({candidate:program(n),model:'stub',thinking:'not public',rawResponse:{secret:'not public'}}));
    }
    await writeFile(join(dir,'experiment-11-abc-response.json'),'{incomplete');
    await writeFile(join(dir,'experiment-12-abc-response.json'),'{}');
    expect(await lastGeneration(dir)).toMatchObject({recordId:'experiment-10-abc',prompt:'intent 10',candidate:program(10),model:'stub',latestExperiment:{recordId:'experiment-10-abc',prompt:'intent 10',status:undefined}});
    const stats={usage:{calls:3,reportedCalls:2,promptTokens:1000,completionTokens:2000,totalTokens:3000},timing:{startedAt:1000,finishedAt:6000,elapsedMs:5000}};
    await writeFile(join(dir,'experiment-13-abc-request.json'),JSON.stringify({request:{prompt:'cancelled experiment'}}));
    await writeFile(join(dir,'experiment-13-abc-failure.json'),JSON.stringify({...stats,status:'cancelled',rawResponse:{secret:'not public'},error:'cancelled'}));
    const restored=await lastGeneration(dir);
    expect(restored).toMatchObject({candidate:program(10),latestExperiment:{...stats,prompt:'cancelled experiment',status:'cancelled'}});
    expect(JSON.stringify(restored)).not.toContain('not public');
  }finally{if(!resolve(dir).startsWith(root+sep))throw Error('Unexpected test directory');await rm(dir,{recursive:true,force:true});}
});

test('spell library restores native candidates, persists independent removals and preserves original evidence',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'library-'));
  try{
    expect(await savedSpells(join(dir,'missing'))).toEqual([]);
    // Handwritten records cover persistence and filtering, not model quality.
    for(const n of [1,2,3,4]){
      await writeFile(join(dir,`experiment-${n}-abc-request.json`),JSON.stringify({request:{prompt:`intent ${n}`}}));
      await writeFile(join(dir,`experiment-${n}-abc-response.json`),JSON.stringify({candidate:JSON.stringify({version:n===4?3:4,name:`spell ${n}`,source:'return new THREE.Group();'}),agent:{status:n===3?'failed':'needs-review',reason:'fixture'},thinking:'private reasoning',rawResponse:{secret:'private data'}}));
    }
    await writeFile(join(dir,'experiment-5-abc-response.json'),'{incomplete');
    const spells=await savedSpells(dir);
    expect(spells.map(s=>s.recordId)).toEqual(['experiment-3-abc','experiment-2-abc','experiment-1-abc']);
    expect(spells[0]).toMatchObject({name:'spell 3',agent:{status:'failed'}});
    expect(spells[1]).toMatchObject({name:'spell 2',prompt:'intent 2',agent:{status:'needs-review'}});
    expect(JSON.stringify(spells)).not.toContain('private');
    const original=await readFile(join(dir,'experiment-2-abc-response.json'),'utf8');
    await expect(removeSavedSpell(dir,'../experiment-2-abc')).rejects.toThrow('无效招式 ID');
    await Promise.all([1,2,3].map(n=>removeSavedSpell(dir,`experiment-${n}-abc`)));
    await removeSavedSpell(dir,'experiment-2-abc');
    expect(await savedSpells(dir)).toEqual([]);
    expect(await readFile(join(dir,'experiment-2-abc-response.json'),'utf8')).toBe(original);
  }finally{if(!resolve(dir).startsWith(root+sep))throw Error('Unexpected test directory');await rm(dir,{recursive:true,force:true});}
});

test('interrupted production restores its latest complete native product without rewriting journals or claiming acceptance',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'interrupted-'));
  try{
    const stats={usage:{calls:4,reportedCalls:3,promptTokens:100,completionTokens:200,totalTokens:300},timing:{startedAt:1,finishedAt:501,elapsedMs:500}};
    for(const [n,status] of [[20,'cancelled'],[10,'failed'],[30,'cancelled']] as const){
      const id=`experiment-${n}-abc`,journal=join(dir,`${id}-agent`);await mkdir(journal);
      await writeFile(join(dir,`${id}-request.json`),JSON.stringify({request:{prompt:`intent ${n}`}}));
      await writeFile(join(dir,`${id}-failure.json`),JSON.stringify({status,...stats,rawResponse:{secret:'private'}}));
      // Even a complete model preview is not a complete product.
      await writeFile(join(journal,'model-sphere-round-99-observation-1-candidate.json'),program(99));
      if(n===30)continue;
      await writeFile(join(journal,'assembled-candidate.json'),program(1));
      if(n===10)continue;
      for(const round of [2,10])await writeFile(join(journal,`product-round-${round}-observation-1-candidate.json`),program(round));
      await writeFile(join(journal,'product-round-10-observation-2-candidate.json'),program(102));
      await writeFile(join(journal,'product-round-11-observation-1-candidate.json'),'{incomplete');
      await writeFile(join(journal,'product-round-12-observation-1-candidate.json'),JSON.stringify({version:3,name:'legacy'}));
      await writeFile(join(journal,'product-round-13-observation-1-candidate.json'),JSON.stringify({version:4,name:'invalid syntax',source:'return ('}));
    }
    const spells=await savedSpells(dir);
    expect(spells.map(s=>s.recordId)).toEqual(['experiment-20-abc','experiment-10-abc']);
    expect(spells[0]).toMatchObject({candidate:program(102),status:'cancelled',...stats,agent:{status:'needs-review',rounds:10}});
    expect(spells[0]!.agent!.reason).toContain('has not passed acceptance');
    expect(spells[0]!.agent).not.toHaveProperty('review');
    expect(spells[1]).toMatchObject({candidate:program(1),status:'failed',agent:{status:'needs-review',rounds:0}});
    const restored=await lastGeneration(dir);
    expect(restored).toMatchObject({recordId:'experiment-20-abc',candidate:program(102),latestExperiment:{recordId:'experiment-30-abc',status:'cancelled',...stats}});
    expect(JSON.stringify(restored)).not.toContain('private');
    await removeSavedSpell(dir,'experiment-20-abc');await removeSavedSpell(dir,'experiment-20-abc');
    expect((await savedSpells(dir)).map(s=>s.recordId)).toEqual(['experiment-10-abc']);
    expect(await lastGeneration(dir)).toMatchObject({recordId:'experiment-10-abc'});
    expect(await readFile(join(dir,'experiment-20-abc-agent/product-round-10-observation-2-candidate.json'),'utf8')).toBe(program(102));
    await expect(readFile(join(dir,'experiment-20-abc-response.json'))).rejects.toMatchObject({code:'ENOENT'});
  }finally{if(!resolve(dir).startsWith(root+sep))throw Error('Unexpected test directory');await rm(dir,{recursive:true,force:true});}
});
