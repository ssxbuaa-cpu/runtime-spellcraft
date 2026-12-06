import {expect,test} from 'vitest';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {Submission,applyJsonEdits} from '../server/agent/submission.ts';
import {stageSchema,validateSchema,schemaDiagnostics,objectSchema,SchemaError,type Schema} from '../server/agent/schema.ts';
import {outputTools,toolParameters,parseResponse,type JsonModel} from '../server/provider.ts';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {codeAction,review,modelAction} from '../server/agent/contracts.ts';
import {sourceHash,applyEdits} from '../server/agent/patch.ts';
import {runExperiment} from '../server/agent/experiments.ts';
import type {Observation} from '../server/agent/contracts.ts';

// Handwritten protocol cases, not captured model responses.
test('JSON repair exposes decoded fields and cannot confuse them with outer serialized text',()=>{
  const original={summary:'Handwritten preserved summary',patches:[{oldText:'var px',newText:'let px'},{oldText:'var py',newText:'let py'}]};
  const draft=new Submission('fixture',JSON.stringify(original));
  const context=draft.context({name:'fixture',schema:{type:'object'}},true);
  expect(context).toMatchObject({document:original});expect(context).not.toHaveProperty('original');
  const edits=[{op:'replace',path:'/patches/0/oldText',value:'let px'},{op:'replace',path:'/patches/1/oldText',value:'let py'}];
  const action={submissionId:draft.id,baseHash:draft.hash,edits};validateSchema({edits},draft.output().schema);draft.patch(action);
  expect(JSON.parse(draft.text)).toEqual({...original,patches:[{oldText:'let px',newText:'let px'},{oldText:'let py',newText:'let py'}]});
  const nested={op:'text',path:'/patches/0/oldText',oldText:'let',newText:'const'};
  expect(()=>validateSchema({edits:[nested]},draft.output().schema)).toThrow();
  expect(()=>applyJsonEdits(original,[nested])).toThrow('op:replace');
  expect(applyJsonEdits({source:'const x=1;'},[{op:'text',path:'/source',oldText:'x=1',newText:'x=2'}])).toEqual({source:'const x=2;'});
});

test('native tool argument repairs use business paths without provider envelope reconstruction',()=>{
  const draft=new Submission('maker-1',JSON.stringify({summary:'lookup',references:['craft:0'],packages:[]}),{format:'tool-arguments',toolName:'submit_build_code_read'});
  draft.patch({submissionId:draft.id,baseHash:draft.hash,edits:[{op:'replace',path:'/references/0',value:'craft:2'}]});
  expect(draft.decode({name:'submit_build_code',schema:stageSchema('build-code')!})).toEqual({verdict:'read',summary:'lookup',references:['craft:2'],packages:[]});
  expect(draft.context({name:'submit_build_code',schema:stageSchema('build-code')!},true).contract).not.toHaveProperty('tool_calls');
});

test('independent schema errors carry precise patch paths in one diagnostic without copying source',()=>{
  const schema=outputTools({name:'submit_build_code',schema:stageSchema('build-code')!}).find(t=>t.name.endsWith('_draft'))!.schema;
  try{validateSchema({verdict:'draft',source:'unrelated long source',pending:42,extra:true},schema);throw Error('must reject');}
  catch(error){
    expect(error).toBeInstanceOf(SchemaError);
    expect((error as SchemaError).diagnostics.map(d=>[d.pointer,d.code])).toEqual([['/summary','required'],['/pending','type'],['/extra','unexpected']]);
    expect(String(error)).not.toContain('unrelated long source');
  }
});

test('submission edits preserve unrelated code, reject stale versions and apply atomically',()=>{
  const original={summary:'keep',patches:[{oldText:'const n=1;',newText:'const n=;\nreturn n;'}]};
  const draft=new Submission('review-1',JSON.stringify(original)),hash=draft.hash;
  const update={submissionId:draft.id,baseHash:hash,edits:[{op:'replace',path:'/patches/0/newText',value:'const n=2;\nreturn n;'}]};
  draft.patch(update);
  expect(JSON.parse(draft.text)).toEqual({...original,patches:[{oldText:'const n=1;',newText:'const n=2;\nreturn n;'}]});
  expect(()=>draft.patch(update)).toThrow('版本');
  const accepted=draft.text;
  expect(()=>draft.patch({submissionId:draft.id,baseHash:draft.hash,edits:[{op:'replace',path:'/summary',value:'change'},{op:'remove',path:'/missing'}]})).toThrow('路径');
  expect(draft.text).toBe(accepted);
});

test('JSON repair rejects semantic no-ops without normalizing whitespace, changing hashes or recording edits',()=>{
  const text='{\n  "summary": "keep",\n  "payload": {"a": 1, "b": 2}\n}';
  const draft=new Submission('semantic-no-op',text),hash=draft.hash;
  for(const edits of [
    [{op:'replace',path:'/summary',value:'keep'}],
    [{op:'add',path:'/summary',value:'keep'}],
    [{op:'replace',path:'/payload',value:{b:2,a:1}}],
    [{op:'remove',path:'/payload'},{op:'add',path:'/payload',value:{b:2,a:1}}],
  ]){
    expect(()=>draft.patch({submissionId:draft.id,baseHash:hash,edits})).toThrow('未改变提交的 JSON 值');
    expect(draft.text).toBe(text);expect(draft.hash).toBe(hash);expect(draft.receipt().changes).toEqual([]);
  }
});

test('repair tool definitions stay stable across submission IDs and hashes, with identity checked locally',()=>{
  const one=new Submission('first','{"value":1}'),two=new Submission('second','{"value":2}');
  const schema=one.output();expect(two.output()).toEqual(schema);
  one.patch({submissionId:one.id,baseHash:one.hash,edits:[{op:'replace',path:'/value',value:3}]});
  expect(one.output()).toEqual(schema);
  expect(()=>one.patch({submissionId:two.id,baseHash:two.hash,edits:[{op:'replace',path:'/value',value:4}]})).toThrow('版本不符');
});

test('JSON edits distinguish object fields, array insertion/removal, escaped names and unsafe paths',()=>{
  const original={'a/b~c':[1,2],source:'one one'};
  expect(applyJsonEdits(original,[{op:'add',path:'/a~1b~0c/1',value:3},{op:'remove',path:'/a~1b~0c/0'}])).toEqual({'a/b~c':[3,2],source:'one one'});
  for(const path of ['', '/__proto__/polluted','/constructor/prototype','/a~2b','/a~1b~0c/01','/a~1b~0c/4'])expect(()=>applyJsonEdits(original,[{op:'replace',path,value:1}])).toThrow();
  expect(()=>applyJsonEdits(original,[{op:'text',path:'/source',oldText:'one',newText:'two'}])).toThrow('唯一');
  expect(original).toEqual({'a/b~c':[1,2],source:'one one'});
  expect(({} as any).polluted).toBeUndefined();
});

test.each(['','null','42','[]'])('malformed tool argument roots remain repairable by text edits (%s)',text=>{
  const draft=new Submission('broken',text,{format:'tool-arguments',toolName:'submit_review_pass'});
  expect(draft.format).toBe('text');
  draft.patch({submissionId:draft.id,baseHash:draft.hash,edits:[{start:0,deleteCount:text.length,text:'{"baseHash":"current"}'}]});
  expect(draft.format).toBe('json');expect(JSON.parse(draft.text)).toEqual({baseHash:'current'});
});

test('malformed JSON repairs use immutable UTF-16 offsets, preserve repeated strings and expose EOF',()=>{
  const text='{"label":"🌙重复", "copies":["重复","重复"], "n":1';
  const draft=new Submission('broken',text),hash=draft.hash;
  expect(draft.context({name:'sample',schema:{type:'object'}},true)).toMatchObject({original:text,syntax:{offset:text.length,length:text.length,unit:'UTF-16'}});
  const update={submissionId:draft.id,baseHash:hash,edits:[
    {start:text.indexOf('1'),deleteCount:1,text:'123'},
    {start:text.length,deleteCount:0,text:'}'},
  ]};
  draft.patch(update);
  expect(draft.text).toBe(text.slice(0,-1)+'123}');
  expect(JSON.parse(draft.text)).toEqual({label:'🌙重复',copies:['重复','重复'],n:123});
  expect(()=>draft.patch(update)).toThrow('版本');
  expect(draft.receipt().changes[0]!.edits).toEqual(update.edits);
});

test.each(['start','deleteCount'])('native text repair rejects negative %s exactly as the applicator does',field=>{
  const draft=new Submission('negative-range','{"n":1'),hash=draft.hash;
  const edit={start:0,deleteCount:0,text:'', [field]:-1};
  const raw={choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'handwritten-negative-range',type:'function',function:{name:'repair_submission',arguments:JSON.stringify({edits:[edit]})}}]}}]};
  expect(()=>parseResponse(raw,'handwritten',draft.output())).toThrow(`$.edits[0].${field}: 需要 >= 0`);
  expect(()=>draft.patch({submissionId:draft.id,baseHash:hash,edits:[edit]})).toThrow('原文范围内');
  expect(draft.hash).toBe(hash);expect(draft.receipt().changes).toEqual([]);
});

test('offset repairs reject invalid, overlapping and ambiguous spans without mutating the draft',()=>{
  const draft=new Submission('broken','{"n":1');
  const insertion={start:6,deleteCount:0,text:'}'};
  for(const edits of [
    [insertion,{start:-1,deleteCount:0,text:'x'}],
    [{start:6,deleteCount:1,text:''}],
    [{start:1.5,deleteCount:0,text:''}],
    [{start:1,deleteCount:2,text:''},{start:2,deleteCount:0,text:'x'}],
    [insertion,insertion],
    [{start:0,deleteCount:0,text:''}],
  ]){
    expect(()=>draft.patch({submissionId:draft.id,baseHash:draft.hash,edits})).toThrow();
    expect(draft.text).toBe('{"n":1');
  }
});

test('malformed JSON can repair unique literal fragments without counting escaped or Unicode offsets',()=>{
  const text='{"label":"🌙保留", "reason":"先卷起再"舒展开"，其余原样", "tail":1';
  const draft=new Submission('broken-literals',text),hash=draft.hash;
  const update={submissionId:draft.id,baseHash:hash,edits:[
    {oldText:'"舒展开"',newText:'\\"舒展开\\"'},
    {oldText:'"tail":1',newText:'"tail":12}'},
  ]};
  validateSchema({edits:update.edits},draft.output().schema);draft.patch(update);
  expect(JSON.parse(draft.text)).toEqual({label:'🌙保留',reason:'先卷起再"舒展开"，其余原样',tail:12});
  expect(draft.text).toBe(text.replace('"舒展开"','\\"舒展开\\"').replace('"tail":1','"tail":12}'));
  expect(draft.receipt().changes[0]!.edits).toEqual(update.edits);
  expect(()=>draft.patch(update)).toThrow('版本');
});

test('literal and offset repairs resolve together against the original immutable draft',()=>{
  const text='{"label":"🌙", "a":"x", "b":"y"';
  const draft=new Submission('mixed-spans',text);
  // The first replacement introduces another copy of the second match. It must
  // not make the original second match ambiguous or move its coordinates.
  const update={submissionId:draft.id,baseHash:draft.hash,edits:[
    {oldText:'"a":"x"',newText:'"a":"longer", "b":"y"'},
    {oldText:'"b":"y"',newText:'"c":"z"'},
    {start:text.length,deleteCount:0,text:'}'},
  ]};
  validateSchema({edits:update.edits},draft.output().schema);draft.patch(update);
  expect(JSON.parse(draft.text)).toEqual({label:'🌙',a:'longer',b:'y',c:'z'});
});

test('literal repairs reject ambiguous, missing, empty, overlapping, mixed-field and no-op edits atomically',()=>{
  const text='{"copies":["same","same"], "n":1';
  const draft=new Submission('invalid-literals',text),hash=draft.hash;
  const valid={oldText:'"n":1',newText:'"n":2}'};
  for(const edits of [
    [valid,{oldText:'same',newText:'different'}],
    [valid,{oldText:'missing',newText:'x'}],
    [valid,{oldText:'',newText:'}'}],
    [valid,{oldText:'"n"',newText:'"m"'}],
    [valid,{start:text.indexOf('"n"'),deleteCount:1,text:'x'}],
    [valid,{oldText:'same',newText:'x',start:0,deleteCount:1,text:'x'}],
    [valid,{oldText:'"copies"',newText:'"copies"'}],
    [valid,{oldText:'"copies"',newText:3}],
  ]){
    expect(()=>draft.patch({submissionId:draft.id,baseHash:hash,edits})).toThrow();
    expect(draft.text).toBe(text);expect(draft.hash).toBe(hash);expect(draft.receipt().changes).toEqual([]);
  }
  expect(()=>validateSchema({edits:[{...valid,start:0}]},draft.output().schema)).toThrow();
});

test('review tool schemas expose only real criterion IDs and concise field errors',()=>{
  const schema=stageSchema('review',{input:{design:{acceptance:[{id:'impact'}]}}})!;
  const tool=outputTools({name:'submit_review',schema}).find(t=>t.name.endsWith('_revise'))!;
  const params=toolParameters(tool.schema),criterion=params.properties!.changes!.items!.properties!.criterion!;
  expect(criterion.enum).toEqual(['requirements','quality','contracts','lifecycle','impact']);
  expect(()=>validateSchema({verdict:'revise',summary:'x',baseHash:'h',patches:[],changes:[{criterion:'撞击目标',cause:'x',expected:'x',preserve:[]}]},schema)).toThrow('$.changes[0].criterion');
  expect(()=>validateSchema({verdict:'experiment',experiment:{purpose:'Handwritten sampling',observation:{}}},schema)).toThrow('$.summary');
  const model=stageSchema('review-model-blade',{input:{design:{acceptance:[{id:'impact'}]}}})!;
  expect(model.anyOf!.find(s=>s.properties?.verdict?.enum?.[0]==='revise')!.properties!.changes!.items!.properties!.criterion!.enum).toEqual(['requirements','quality','contracts']);
});

test('native repair only supplies edits while the host retains identity and stale-version checks',()=>{
  const draft=new Submission('bound','{"value":1}'),identity={submissionId:draft.id,baseHash:draft.hash};
  const repair={edits:[{op:'replace',path:'/value',value:2}]};
  expect(draft.output().schema.required).toEqual(['edits']);
  expect(draft.output().schema.properties!.edits!.items!.anyOf!.flatMap(item=>item.properties!.op!.enum!)).not.toContain('move');
  expect(draft.context({name:'fixture',schema:{type:'object'}},true)).not.toHaveProperty('baseHash');
  validateSchema(repair,draft.output().schema);
  for(const extra of [{submissionId:'guessed'},{baseHash:'stale'}])expect(()=>validateSchema({...repair,...extra},draft.output().schema)).toThrow('未定义字段');
  draft.patch({...repair,...identity});
  expect(draft.receipt()).toMatchObject({submissionId:'bound',changes:[{baseHash:identity.baseHash,edits:repair.edits}]});
  expect(()=>draft.patch({...repair,...identity})).toThrow('版本不符');
});

test('a schema repair cannot change an unrelated correct source patch or erase the batch',()=>{
  const original={baseHash:'source-hash',patches:[{oldText:'const brightness=0.85;',newText:'const brightness=0.60;'}],pending:[]};
  const draft=new Submission('missing-summary',JSON.stringify(original));draft.allowedPaths=['/summary'];
  const identity={submissionId:draft.id,baseHash:draft.hash};
  expect(()=>draft.patch({...identity,edits:[{op:'add',path:'/summary',value:'adjust brightness'},{op:'replace',path:'/patches/0/newText',value:'const brightness=0.85;'}]})).toThrow('超出出错字段');
  expect(JSON.parse(draft.text)).toEqual(original);expect(draft.receipt().changes).toEqual([]);
  draft.patch({...identity,edits:[{op:'add',path:'/summary',value:'adjust brightness'}]});
  expect(JSON.parse(draft.text)).toEqual({...original,summary:'adjust brightness'});
  const batch=new Submission('batch','[{"verdict":"read","summary":"keep","references":["host:0"]}]');
  expect(batch.context({name:'lookup',schema:stageSchema('lookup-design')!},true).contract).toMatchObject({type:'array',minItems:1});
  expect(()=>batch.patch({submissionId:batch.id,baseHash:batch.hash,edits:[{op:'remove',path:'/0'}]})).toThrow('至少保留一项');
  expect(JSON.parse(batch.text)).toHaveLength(1);
});

const misplacedScenarioFixture=()=>({
  summary:'Handwritten placement regression: preserve the intended contact conditions',
  experiment:{purpose:'Move both objects into the corridor before measuring push and wall contact',
    observation:{samples:[{time:1,camera:{position:[-4.4,2.4,-6],target:[-4.4,1,0],relativeTo:'world'},reason:'Handwritten contact sample'}]},
    scenario:{reason:'Handwritten exact-value relocation fixture',placements:[{objectId:'target',position:[-3.9,1,0]},{objectId:'wall',position:[-3,2,0]}]},
  },
});

test('misplaced native fields can only move unchanged to their unique schema-proven destination',()=>{
  const original=misplacedScenarioFixture(),output={name:'submit_build_code',schema:stageSchema('build-code')!};
  const draft=new Submission('misplaced-scenario',JSON.stringify(original),{format:'tool-arguments',toolName:'submit_build_code_experiment'});
  const contract=draft.context(output).contract;
  draft.setSchemaScope(schemaDiagnostics(original,contract),output);
  const move={op:'move',from:'/experiment/scenario',path:'/experiment/observation/scenario'};
  expect(draft.context(output,true)).toMatchObject({allowedPaths:['/experiment/scenario'],relocations:[{from:move.from,path:move.path}],document:original});
  expect(draft.context(output,true).repairHints).toContainEqual(expect.objectContaining({edit:move}));
  const identity={submissionId:draft.id,baseHash:draft.hash};
  for(const edits of [
    [{op:'remove',path:move.from}],
    [{op:'replace',path:move.from,value:{reason:'changed condition',placements:[]}}],
    [{op:'add',path:move.path,value:original.experiment.scenario},{op:'remove',path:move.from}],
    [{...move,path:'/summary'}],
    [move,{op:'add',path:'/unrelated',value:true}],
    [move,{op:'replace',path:move.path+'/placements/0/position/0',value:99}],
  ]){
    expect(()=>draft.patch({...identity,edits})).toThrow();
    expect(JSON.parse(draft.text)).toEqual(original);expect(draft.receipt().changes).toEqual([]);
  }
  expect(()=>validateSchema({edits:[{...move,value:original.experiment.scenario}]},draft.output().schema)).toThrow('未定义字段');
  validateSchema({edits:[move]},draft.output().schema);draft.patch({...identity,edits:[move]});
  const decoded=draft.decode(output) as any;
  expect(decoded.experiment.observation.scenario).toEqual(original.experiment.scenario);
  expect(decoded.experiment).not.toHaveProperty('scenario');expect(decoded.summary).toBe(original.summary);
  const correctlyPlaced=new Submission('correct-scenario',draft.text,{format:'tool-arguments',toolName:'submit_build_code_experiment'});
  correctlyPlaced.setSchemaScope(schemaDiagnostics(JSON.parse(correctlyPlaced.text),contract),output);
  expect(correctlyPlaced.allowedPaths).toEqual([]);expect(correctlyPlaced.relocations).toEqual([]);
});

test('relocation discovery refuses ambiguous, occupied, invalid and inactive schema destinations',()=>{
  const text:Schema={type:'string'},container:Schema={...objectSchema({condition:text}),required:[]};
  const schema=objectSchema({first:container,second:container});
  const scope=(value:unknown,contract:Schema)=>{
    const draft=new Submission('relocation-boundary',JSON.stringify(value));
    draft.setSchemaScope(schemaDiagnostics(value,contract),{name:'fixture',schema:contract});return draft;
  };
  expect(scope({condition:'keep',first:{},second:{}},schema).relocations).toEqual([]);
  const ambiguous=scope({condition:'keep',first:{},second:{}},schema).context({name:'fixture',schema});
  expect(ambiguous.repairHints![0]).not.toHaveProperty('edit');
  expect(ambiguous.repairHints![0]!.instruction).toContain('不能为通过结构校验丢弃必要条件');
  expect(scope({condition:'keep',first:{condition:'existing'},second:{condition:'existing'}},schema).relocations).toEqual([]);
  expect(scope({condition:42,first:{},second:{}},schema).relocations).toEqual([]);
  const union:Schema={type:'object',anyOf:[
    objectSchema({kind:{enum:['first']},first:container,second:objectSchema({})}),
    objectSchema({kind:{enum:['second']},first:objectSchema({}),second:container}),
  ]};
  expect(scope({kind:'first',condition:'keep',first:{},second:{}},union).relocations).toEqual([{from:'/condition',path:'/first/condition'}]);
  const escaped=objectSchema({target:{...objectSchema({'a/b~c':text}),required:[]}});
  expect(scope({'a/b~c':'keep',target:{}},escaped).relocations).toEqual([{from:'/a~1b~0c',path:'/target/a~1b~0c'}]);
  expect(()=>applyJsonEdits({condition:'keep',target:{condition:'existing'}},[{op:'move',from:'/condition',path:'/target/condition'}])).toThrow('不能覆盖');
  const valid=new Submission('no-error','{"summary":"keep","nested":{}}');
  expect(()=>valid.patch({submissionId:valid.id,baseHash:valid.hash,edits:[{op:'move',from:'/summary',path:'/nested/summary'}]})).toThrow('correction.relocations');
});

test('native session repair preserves misplaced experiment conditions all the way to the Verifier',async()=>{
  const original=misplacedScenarioFixture(),move={op:'move',from:'/experiment/scenario',path:'/experiment/observation/scenario'};
  const source='return {systems:[],update(){},dispose(){}};',hash=sourceHash(source),records=new Map<string,any>();
  let calls=0,executions=0;const observed:Observation[]=[];
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'submission-relocation-'));
  const model:JsonModel={async complete(_system,input,_signal,_images,output){
    calls++;const correction=(input as any).correction;
    if(calls>1)expect(correction.relocations).toEqual([{from:move.from,path:move.path}]);
    if(calls===3){expect(correction.errorTarget).toBe('repair');expect(correction.document).toEqual(original);}
    const args=calls===1?original:{edits:calls===2?[{op:'remove',path:move.from}]:[move]};
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'call-'+calls,type:'function',function:{name:calls===1?'submit_build_code_experiment':'repair_submission',arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  const session=new AgentSession(directory,model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
  const validate=async(value:unknown)=>{
    executions++;const action=codeAction(value,source);if(action.verdict!=='experiment')throw Error('expected experiment');
    await runExperiment(action.experiment,directory,session.signal,{draft:{hash,program:{version:4,name:'Handwritten relocation fixture',source}},verify:async(_program,observation)=>{
      observed.push(structuredClone(observation));return {passed:true,status:'finished',elapsed:1,images:[]};
    }});return action;
  };
  try{
    await expect(session.call('build-code','fixture',{input:{code:{source,hash}}},validate)).rejects.toThrow('未定义字段');
    await expect(session.call('build-code','fixture',{input:{code:{source,hash}}},validate)).rejects.toThrow('op:move');
    expect(executions).toBe(0);expect(observed).toEqual([]);
    await session.call('build-code','fixture',{input:{code:{source,hash}}},validate);
    expect(executions).toBe(1);expect(observed).toHaveLength(1);expect(observed[0]!.scenario).toEqual(original.experiment.scenario);
    const archive=JSON.parse(await readFile(join(directory,'experiment.json'),'utf8'));
    expect(archive.observation.scenario).toEqual(original.experiment.scenario);expect(archive.purpose).toBe(original.experiment.purpose);
    expect(records.get('002-build-code-request').repairBinding).toEqual(records.get('003-build-code-request').repairBinding);
  }finally{if(!resolve(directory).startsWith(root+sep))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('batched native repairs retain item scope and cannot move a condition into another experiment',async()=>{
  const original=misplacedScenarioFixture(),first={summary:'independent experiment',experiment:{purpose:'independent',observation:original.experiment.observation}};
  let calls=0;const model:JsonModel={async complete(_system,input,_signal,_images,output){
    calls++;const tool=(name:string,args:unknown,index=0)=>({id:`call-${calls}-${index}`,type:'function',function:{name,arguments:JSON.stringify(args)}});
    if(calls===1)return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[tool('submit_build_code_experiment',first),tool('submit_build_code_experiment',original,1)]}}]},'handwritten',output);
    expect((input as any).correction.relocations).toEqual([{from:'/1/experiment/scenario',path:'/1/experiment/observation/scenario'}]);
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[tool('repair_submission',{edits:[{op:'move',from:'/1/experiment/scenario',path:`/${calls===2?0:1}/experiment/observation/scenario`}]})]}}]},'handwritten',output);
  }};
  const session=new AgentSession('unused-memory-relocation-batch',model,new AbortController().signal);session.save=async()=>{};
  const validate=(value:unknown)=>(value as unknown[]).map(item=>codeAction(item,'return {};'));
  await expect(session.call('build-code','fixture',{},validate)).rejects.toThrow('未定义字段');
  await expect(session.call('build-code','fixture',{},validate)).rejects.toThrow('correction.relocations');
  const accepted=await session.call('build-code','fixture',{},validate);
  expect((accepted[0] as any).experiment.observation).not.toHaveProperty('scenario');
  expect((accepted[1] as any).experiment.observation.scenario).toEqual(original.experiment.scenario);
});

test('the observed repeated-summary repair chain retains root diagnostics and offers one exact local correction',async()=>{
  const fixture=misplacedScenarioFixture();
  const original={summary:fixture.summary,experiment:{purpose:fixture.experiment.purpose,
    observation:{...fixture.experiment.observation,scenario:fixture.experiment.scenario},summary:'extra non-executable note'}};
  // Handwritten reconstruction of the failed 013–020 operation sequence;
  // raw historical responses stay in ignored experiment records.
  const attempts=[
    [{op:'move',from:'/summary',path:'/experiment/summary'}],
    [{op:'remove',path:'/summary'},{op:'add',path:'/experiment/summary',value:'extra non-executable note'}],
    [{op:'move',from:'/experiment/summary',path:'/summary'}],
    [{op:'replace',path:'/experiment/summary',value:'extra non-executable note'}],
    [{op:'replace',path:'/summary',value:'unrelated mutation'}],
    [{op:'replace',path:'/experiment/summary',value:'extra non-executable note.'}],
    [{op:'add',path:'/experiment/summary',value:'extra non-executable note.'}],
    [{op:'remove',path:'/experiment/summary'}],
  ];
  const diagnostic={path:'$.experiment.summary',pointer:'/experiment/summary',code:'unexpected',message:'未定义字段'};
  let calls=0,executions=0,rootError='';const records=new Map<string,any>();
  const model:JsonModel={async complete(_system,input,_signal,_images,output){
    calls++;const correction=(input as any).correction;
    if(calls>1){
      if(calls===2)rootError=correction.error;
      expect(correction.error).toBe(rootError);expect(correction.diagnostics).toEqual([diagnostic]);
      expect(correction.allowedPaths).toEqual(['/experiment/summary']);expect(correction).not.toHaveProperty('relocations');
      expect(output!.schema.properties!.edits!.items!.anyOf!.flatMap(item=>item.properties!.op!.enum!)).not.toContain('move');
      expect(correction.repairHints).toEqual([{path:'/experiment/summary',edit:{op:'remove',path:'/experiment/summary'},preservePaths:['/summary'],instruction:expect.stringContaining('合法 /summary 已存在')}]);
      expect(correction.document.summary).toBe(original.summary);expect(correction.document.experiment.observation).toEqual(original.experiment.observation);
      if(calls>2&&calls!==8)expect(correction.lastRepairError.error).toBeTruthy();
      if(calls===8)expect(correction).not.toHaveProperty('lastRepairError');
    }
    const name=calls===1?'submit_build_code_experiment':'repair_submission';
    const args=calls===1?JSON.stringify(original,null,2):JSON.stringify({edits:attempts[calls-2]});
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'observed-chain-'+calls,type:'function',function:{name,arguments:args}}]}}]},'handwritten',output);
  }};
  const session=new AgentSession('unused-observed-repair-chain',model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
  const validate=(value:unknown)=>{executions++;return codeAction(value,'return {};');};
  for(let i=0;i<8;i++)await expect(session.call('build-code','fixture',{},validate)).rejects.toBeInstanceOf(ContractError);
  expect(executions).toBe(0);expect(records.has('005-build-code-repaired-submission')).toBe(false);
  const result=await session.call('build-code','fixture',{},validate);
  expect(executions).toBe(1);if(result.verdict!=='experiment')throw Error('expected experiment');
  expect(result.summary).toBe(original.summary);expect(result.experiment.observation).toEqual(original.experiment.observation);expect(result.experiment).not.toHaveProperty('summary');
  for(let i=3;i<=9;i++){
    const request=records.get(`${String(i).padStart(3,'0')}-build-code-request`);
    const last=JSON.parse(request.conversation.messages.at(-1).content);
    expect(last.stateChanges?.some((edit:any)=>edit.path==='/correction/diagnostics'&&edit.op==='remove')??false).toBe(false);
  }
});

test('production repair scope preserves intended edits and binds each new submission version without copying hashes',async()=>{
  const source='const brightness=0.85; return new THREE.Group();';
  const original={baseHash:sourceHash(source),patches:[{oldText:'brightness=0.85',newText:'brightness=0.60'}],pending:[]};
  let calls=0,executions=0;const records=new Map<string,any>();
  const model:JsonModel={async complete(_system,input,_signal,_images,output){
    calls++;const correction=(input as any).correction;
    if(calls>1){expect(correction.allowedPaths).toEqual(['/summary']);expect(correction).not.toHaveProperty('baseHash');}
    if(calls===3){expect(correction.errorTarget).toBe('repair');expect(correction.document).toEqual(original);}
    const args=calls===1?original:{edits:[{op:'add',path:'/summary',value:'keep the intended brightness change'},...(calls===2?[{op:'replace',path:'/patches/0/newText',value:'brightness=0.85'}]:[])]};
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'call-'+calls,type:'function',function:{name:calls===1?'submit_build_code_revise':'repair_submission',arguments:JSON.stringify(args)}}]}}]},'handwritten',output);
  }};
  const session=new AgentSession('unused-memory-fixture',model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
  const input={input:{code:{source,hash:sourceHash(source)}}},validate=(value:unknown)=>{executions++;return codeAction(value,source);};
  await expect(session.call('build-code','fixture',input,validate)).rejects.toBeInstanceOf(ContractError);
  await expect(session.call('build-code','fixture',input,validate)).rejects.toThrow('超出出错字段');
  expect(executions).toBe(0);
  const accepted=await session.call('build-code','fixture',input,validate);
  expect(accepted.verdict).toBe('revise');if(accepted.verdict!=='revise')throw Error('expected revision');
  expect(applyEdits(source,accepted.baseHash,accepted.patches)).toBe(source.replace('0.85','0.60'));
  expect(executions).toBe(1);expect(records.get('002-build-code-request').repairBinding).toEqual(records.get('003-build-code-request').repairBinding);
  expect(records.get('003-build-code-repaired-submission').hash).not.toBe(records.get('003-build-code-request').repairBinding.baseHash);
});

test('repaired batches retain indexed diagnostics through a second schema failure and reject empty input before execution',async()=>{
  let calls=0,executions=0;const records=new Map<string,any>();
  const model:JsonModel={async complete(_system,input,_signal,_images,output){
    calls++;const correction=(input as any).correction;
    const tool=(name:string,args:unknown,index=0)=>({id:`call-${calls}-${index}`,type:'function',function:{name,arguments:JSON.stringify(args)}});
    if(calls===1)return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[tool('submit_review_read',{summary:'preserve',references:['host:0']}),tool('submit_review_read',{summary:'repair image id',images:42},1)]}}]},'handwritten',output);
    const path=calls===2?'/1/read/images':'/1/read/images/0';
    expect(correction.diagnostics[0].pointer).toBe(path);expect(correction.allowedPaths).toEqual([path]);
    return parseResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[tool('repair_submission',{edits:[{op:'replace',path,value:calls===2?[17]:'batch/frame.png'}]})]}}]},'handwritten',output);
  }};
  const session=new AgentSession('unused-memory-batch-fixture',model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
  const validate=(value:unknown)=>{executions++;return (value as unknown[]).map(item=>review(item,'return {};',['quality']));};
  for(let i=0;i<2;i++)await expect(session.call('review','fixture',{},validate)).rejects.toBeInstanceOf(ContractError);
  expect(executions).toBe(0);
  expect(await session.call('review','fixture',{},validate)).toHaveLength(2);expect(executions).toBe(1);
  expect(records.get('003-review-request').repairBinding.baseHash).toBe(records.get('002-review-repaired-submission').hash);
  expect(records.get('003-review-request').repairBinding.baseHash).not.toBe(records.get('002-review-request').repairBinding.baseHash);
  const empty=new AgentSession('unused-empty-fixture',{async complete(){return {candidate:'[]',rawContent:'[]',model:'handwritten',thinking:''};}},new AbortController().signal);empty.save=async()=>{};
  await expect(empty.call('build-code','fixture',{},()=>{throw Error('must not execute empty batch');})).rejects.toThrow('至少需要 1 项');
});

test('model artifact wire and business contracts retain optional summary without changing executable source',()=>{
  const source='return {create(){return {parts:[]};}};',summary='Handwritten delivery note.';
  const output={name:'submit_model',schema:stageSchema('build-model-fixture')!};
  const raw={choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'model',type:'function',function:{name:'submit_model',arguments:JSON.stringify({source,summary})}}]}}]};
  expect(modelAction(JSON.parse(parseResponse(raw,'handwritten',output).candidate))).toEqual({source,summary});
  expect(()=>validateSchema({source,summary:''},output.schema)).toThrow();
});
