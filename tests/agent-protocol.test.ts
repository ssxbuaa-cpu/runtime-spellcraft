import {expect,test} from 'vitest';
import {schemas,validateSchema,toolSchema,stageSchema} from '../server/agent/schema.ts';
import {CandidateFormatError,GenerationError,OpenAICompatibleProvider,parseResponse,outputTools,toolParameters,toolDefinitions,type StructuredOutput} from '../server/provider.ts';
import {resolveConfig} from '../server/config.ts';
import {applyEdits,resolveTextEdits,sourceHash} from '../server/agent/patch.ts';
import {design,designAction,review,codeAction,observation,requireReviewEvidence,ActionError} from '../server/agent/contracts.ts';
import {Submission} from '../server/agent/submission.ts';

test('analysis schema and parser reject ignored selection arguments',()=>{
  for(const analysis of [
    {operation:'values',evidence:['e'],pointer:'/frames',systems:[17]},
    {operation:'interaction',evidence:['e'],systems:[17]},
    {operation:'render',evidence:['e'],pointer:'/frames'},
  ]){
    const value={verdict:'analyze',summary:'Handwritten invalid selection',analysis};
    expect(()=>validateSchema(value,schemas.review!)).toThrow();
    expect(()=>review(value,'return {};',['quality'],'program')).toThrow();
  }
});

test('wire contracts retain every operation branch, required field and exact error pointer',()=>{
  // Handwritten reproductions of the real protocol failures, not model responses.
  const definitions=toolDefinitions({name:'submit_review',schema:schemas.review!});
  const parameters=(action:string,mode?:string)=>definitions.find(t=>t.function.name===`submit_review_${action}${mode?"_"+mode:""}`)!.function.parameters;
  const invalid=[
    ['analyze',{summary:'inspect',analysis:{operation:'values',evidence:['e'],pointer:'/frames',systems:[0]}},'/analysis/systems'],
    ['analyze',{summary:'inspect',analysis:{operation:'render',evidence:['e'],pointers:['/frames']}},'/analysis/pointers'],
    ['analyze',{summary:'inspect',analysis:{operation:'interaction',evidence:['e'],systems:[0]}},'/analysis/systems'],
    ['analyze',{summary:'inspect',analysis:{operation:'render',evidence:['e'],criterion:'quality'}},'/analysis/question'],
    ['analyze',{summary:' ',analysis:{operation:'fields',evidence:['e']}},'/summary'],
    ['read',{summary:'inspect',packages:[{package:'three',action:'search',query:'Mesh',startLine:1}]},'/packages/0/startLine'],
  ] as const;
  for(const [action,args,pointer] of invalid){
    try{validateSchema(args,parameters(action,"analysis" in args?args.analysis.operation:undefined));throw Error('invalid wire parameters were advertised');}
    catch(error){expect(error).toHaveProperty('diagnostics');expect((error as {diagnostics:{pointer:string}[]}).diagnostics.some(d=>d.pointer===pointer)).toBe(true);}
  }
  expect(()=>validateSchema({summary:'root',engineeringDetails:[{id:'e',pointer:''}]},parameters('read'))).not.toThrow();
  expect(()=>validateSchema({summary:'lookup',packages:[{package:'three',action:'files'},{package:'three',action:'search',query:'Mesh'},{package:'three',action:'read',path:'src/Three.js'}]},parameters('read'))).not.toThrow();
  expect(parameters('analyze','fields').properties!.analysis!.anyOf).toBeDefined();
});

test('repair wire arguments have the same operation-dependent shape as the applicator',()=>{
  const draft=new Submission('handwritten-contract','{"summary":"wrong","extra":true}');
  const definition=toolDefinitions(draft.output())[0]!.function.parameters;
  const args={submissionId:draft.id,baseHash:draft.hash,edits:[{op:'remove',path:'/extra',value:true}]};
  expect(()=>validateSchema({edits:args.edits},definition)).toThrow('value');
  const valid={...args,edits:[{op:'remove',path:'/extra'},{op:'replace',path:'/summary',value:'correct'}]};
  validateSchema({edits:valid.edits},definition);draft.patch(valid);
  expect(JSON.parse(draft.text)).toEqual({summary:'correct'});
});

const output:StructuredOutput={name:'submit_review',schema:schemas.review!};
const pass={verdict:'pass',baseHash:'hash'};
let callSequence=0;
const call=(result:unknown,name=output.name+'_pass')=>{
  const {verdict:_,...args}=result as Record<string,unknown>;
  const {read,...outer}=args;
  return {id:`call_${++callSequence}`,type:'function',function:{name:(name.endsWith('_analyze')||name.endsWith('_skill'))?`${name}_${(result as any).analysis?.operation??(result as any).skill?.operation}`:name,
    arguments:JSON.stringify(name.endsWith('_read')&&read?{...outer,...read as object}:args)}};
};
const raw=(calls:unknown[],finish_reason='tool_calls')=>({choices:[{finish_reason,message:{content:null,tool_calls:calls}}]});

test('native review batches accept independent diagnostics and reject mutations or an invalid member atomically',()=>{
  // Handwritten protocol reproducer for the two-experiment batch rejected in a real run.
  const experiment={purpose:'check current program',program:{draftHash:'current'},observation:{samples:[{time:1,camera:{position:[6,4,7],target:[0,0,0],relativeTo:'world'},reason:'inspect'}]}};
  const actions=[{verdict:'experiment',summary:'first',experiment},{verdict:'experiment',summary:'second',experiment},
    {verdict:'skill',summary:'discover systems',skill:{id:'color-separation',operation:'diagnose',...experiment}},
    {verdict:'experiment',summary:'formal evidence',experiment:{purpose:'formal evidence',observation:experiment.observation}}];
  const calls=actions.map(action=>call(action,`submit_review_${action.verdict}`));
  expect(JSON.parse(parseResponse(raw(calls),'handwritten',output).candidate)).toEqual(actions);
  expect(()=>parseResponse(raw([...calls,call(pass)]),'handwritten',output)).toThrow('单独提交');
  const bad={...actions[2],skill:{...actions[2]!.skill,observation:{samples:[{...experiment.observation.samples[0],diagnostic:{systems:[0]}}]}}};
  try{parseResponse(raw([calls[0],call(bad,'submit_review_skill')]),'handwritten',output);throw Error('must reject');}
  catch(error){
    expect(error).toBeInstanceOf(CandidateFormatError);
    expect((error as CandidateFormatError).diagnostics?.some(d=>d.pointer==='/1/skill/observation/samples/0/diagnostic')).toBe(true);
  }
});

test('batch observation intent is valid data while model makers retain camera-only permissions',()=>{
  const sample={time:1,camera:{position:[6,4,7],target:[0,0,0],relativeTo:'world'},reason:'inspect the requested state'};
  const plan={reason:'compare motion and appearance',samples:[sample]};
  expect(observation(plan)).toEqual(plan);
  const action={verdict:'experiment',summary:'inspect',experiment:{purpose:'inspect',observation:plan}};
  expect(()=>validateSchema(action,schemas.review!)).not.toThrow();
  expect(()=>review(action,'return {};',[],'model')).not.toThrow();
  expect(()=>observation({...plan,reason:42})).toThrow();
  expect(()=>review({...action,experiment:{...action.experiment,observation:{...plan,scenario:{reason:'move',placements:[]}}}},'return {};',[],'model')).toThrow('相机和采样权限');
});

test('review samples can request explicit render isolation without changing the scene scenario',()=>{
  const sample={time:1,camera:{position:[6,4,7],target:[0,0,0],relativeTo:'world'},reason:'locate layered contribution',diagnostic:{systems:[2,0],hideObjects:['occluder']}};
  const plan={samples:[sample]},action={verdict:'experiment',summary:'inspect',experiment:{purpose:'inspect',observation:plan}};
  expect(observation(plan)).toEqual(plan);expect(()=>validateSchema(action,schemas.review!)).not.toThrow();
  expect(observation({samples:[{...sample,diagnostic:{systems:[]}}]}).samples[0]!.diagnostic).toEqual({systems:[]});
  for(const diagnostic of [{},{systems:[-1]},{systems:[1.5]},{systems:[0,0]},{hideObjects:['x','x']},{hideObjects:['']},{opacity:0}]){
    expect(()=>observation({samples:[{...sample,diagnostic}]})).toThrow();
  }
  const source='const detail=1; return {};';
  const revision={verdict:'revise',summary:'new source cannot inherit old system indices',baseHash:sourceHash(source),patches:[{oldText:'detail=1',newText:'detail=2'}],changes:[{criterion:'quality',cause:'handwritten cause',expected:'handwritten fix',preserve:[]}],observation:plan};
  expect(()=>validateSchema(revision,schemas.review!)).not.toThrow();
  expect(review(revision,source,['quality'])).toMatchObject({observation:plan});
  expect(()=>validateSchema(revision,stageSchema('review-model-piece',{input:{}})!)).toThrow();
  expect(()=>review(revision,source,['quality'],'model')).toThrow('相机和采样权限');
});

test('tool parameters use ordinary optional properties and locally validate action contracts',()=>{
  const tools=outputTools(output);
  expect(tools.map(t=>t.name)).toEqual(['submit_review_analyze_geometry','submit_review_analyze_motion','submit_review_analyze_render','submit_review_analyze_interaction','submit_review_analyze_values','submit_review_analyze_fields','submit_review_experiment','submit_review_skill_diagnose','submit_review_pass','submit_review_insufficient','submit_review_revise','submit_review_read']);
  const read=tools.find(t=>t.name==='submit_review_read')!;
  const value={verdict:'read',summary:'inspect',read:{packages:[{package:'quarks.core',action:'read',path:'src/Particle.ts',query:''}],evidence:[{batch:'b',frame:0,system:1}]}};
  expect(()=>validateSchema(value,toolSchema(read.schema))).not.toThrow();
  expect(()=>validateSchema(value,read.schema)).not.toThrow();
  expect(()=>validateSchema({...value,read:{source:true}},read.schema)).toThrow();
  expect(()=>review({...value,read:{source:true}},'return {};',[])).toThrow();
  expect(()=>validateSchema({...value,criteria:[{id:'quality',status:'passed',evidence:'batch/frame'}]},read.schema)).toThrow();
  expect(()=>validateSchema({...pass,verdict:'observe'},schemas.review!)).toThrow();
  expect(()=>design({name:'x',description:'x',lifecycle:'finite',acceptance:[],implementation:{}})).toThrow('验收项');
});

test('maker actions preserve incomplete drafts but require a checked current source to finish',()=>{
  const maker={name:'submit_build_code',schema:schemas.code!};
  expect(outputTools(maker).map(t=>t.name)).toEqual(['submit_build_code_analyze_geometry','submit_build_code_analyze_motion','submit_build_code_analyze_render','submit_build_code_analyze_interaction','submit_build_code_analyze_values','submit_build_code_analyze_fields','submit_build_code_experiment','submit_build_code_skill_diagnose','submit_build_code_draft','submit_build_code_revise','submit_build_code_read','submit_build_code_finish']);
  const draft={verdict:'draft',summary:'handwritten partial code',source:'const value = missing;',pending:['declare missing']};
  expect(()=>validateSchema(draft,schemas.code!)).not.toThrow();
  expect(codeAction(draft,'')).toEqual(draft);
  expect(()=>codeAction(draft,draft.source)).toThrow('已有草稿');
  const observation={samples:[{time:1,camera:{position:[1,2,3],target:[0,0,0],relativeTo:'world'},reason:'handwritten sample'}]};
  const finish={verdict:'finish',summary:'handwritten complete',baseHash:sourceHash(draft.source),observation};
  expect(()=>codeAction(finish,'')).toThrow('先用 draft');
  expect(()=>codeAction(finish,draft.source)).toThrow(/missing.*not defined/);
  expect(()=>codeAction({...finish,baseHash:'stale'},draft.source)).toThrow('baseHash');
  const source='return new Q.ParticleSystem({});';
  expect(codeAction({...finish,baseHash:sourceHash(source)},source)).toMatchObject({verdict:'finish'});
  expect(()=>codeAction({...finish,baseHash:sourceHash(source),observation:{...observation,scenario:{reason:'forbidden'}}},source)).toThrow('仅开放');
  expect(()=>codeAction({verdict:'read',summary:'empty read',references:[],packages:[]},source)).toThrow('不能为空');
  expect(()=>codeAction({verdict:'revise',summary:'no edits',baseHash:sourceHash(source),patches:[],pending:[]},source)).toThrow('非空补丁');
  expect(()=>validateSchema({source,observation},schemas.code!)).toThrow();
});

test('action-specific usage guidance reaches each native tool without changing its arguments',()=>{
  const maker={name:'submit_build_code',schema:structuredClone(schemas.code!)};
  const branches=maker.schema.anyOf!;
  const described=branches.filter(branch=>['experiment','skill','draft','read'].includes(String(branch.properties?.verdict?.enum?.[0])));
  for(const branch of described)expect(branch.description?.trim()).toBeTruthy();
  // Transport uses the authoritative schema description, including new tools,
  // rather than a provider-side list of known action names.
  for(const [index,branch] of described.entries())branch.description=`Handwritten capability ${index}: purpose and result.`;
  const definitions=toolDefinitions(maker),tools=outputTools(maker);
  for(const branch of described){
    const name=`submit_build_code_${branch.properties!.verdict!.enum![0]}`;
    const definition=definitions.find(item=>item.function.name===name||item.function.name.startsWith(name+"_"))!.function;
    expect(definition.description).toContain(branch.description);
    expect(definition.parameters).toEqual(toolParameters(tools.find(tool=>tool.name===name||tool.name.startsWith(name+"_"))!.schema));
    expect(definition.parameters).not.toHaveProperty('description');
    expect(definition.parameters.required).not.toContain('verdict');
  }
});

test('plain arguments preserve ordinary arrays and optional camera fields without encoding',()=>{
  const schema=outputTools({name:'submit_build_code',schema:schemas.code!}).find(t=>t.name.endsWith('_finish'))!.schema;
  const value={verdict:'finish',summary:'fixture',baseHash:'hash',observation:{samples:[{time:1,camera:{position:[1,2,3],target:[0,0,0],relativeTo:'world'},reason:'fixture'}]}};
  expect(()=>validateSchema(value,toolSchema(schema))).not.toThrow();
  expect(()=>validateSchema(value,schema)).not.toThrow();
  expect(()=>validateSchema({...value,baseHash:['hash']},schema)).toThrow();
});

test('independent review tools are accepted together, while edits cannot race with other operations',()=>{
  const first={verdict:'read',summary:'interfaces',read:{references:['host:0']}};
  const second={verdict:'read',summary:'particles',read:{evidence:[{batch:'b',frame:0,system:2}]}};
  const result=parseResponse(raw([call(first,'submit_review_read'),call(second,'submit_review_read')]),'handwritten',output);
  expect(JSON.parse(result.candidate)).toEqual([first,second]);
  expect(()=>parseResponse(raw([call(first,'submit_review_read'),call(pass)]),'handwritten',output)).toThrow('独立查询');
});

test('native read uses one flat envelope and batch repair addresses decoded business fields',()=>{
  const output={name:'submit_review',schema:stageSchema('review')!};
  const make=(id:string,args:unknown)=>({id,type:'function',function:{name:'submit_review_read',arguments:JSON.stringify(args)}});
  const args={summary:'read current facts',references:['host:0'],packages:[{package:'three',action:'symbols',symbols:['Vector3']}],images:['batch/frame.png']};
  expect(JSON.parse(parseResponse(raw([make('flat',args)]),'handwritten',output).candidate)).toEqual({verdict:'read',summary:args.summary,read:{references:args.references,packages:args.packages,images:args.images}});
  expect(()=>parseResponse(raw([make('nested',{summary:args.summary,read:{images:args.images}})]),'handwritten',output)).toThrow('未定义字段');
  try{parseResponse(raw([make('first',args),make('second',{summary:'invalid evidence',evidence:[{batch:3}]})]),'handwritten',output);throw Error('must reject');}
  catch(error){expect((error as CandidateFormatError).diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({pointer:'/1/read/evidence/0/batch'})]));}
});

test('tool responses preserve arguments and reject prose, wrong or conflicting tools and truncation',()=>{
  const response=raw([call(pass)]),result=parseResponse(response,'fixture',output);
  expect(JSON.parse(result.candidate)).toEqual(pass);expect(result.rawResponse).toBe(response);
  expect(result.rawContent).toBe(call(pass).function.arguments);
  for(const bad of [raw([]),raw([{type:'function'}]),raw([call(pass,'wrong')]),raw([call(pass),call(pass)]),raw([call(pass)],'stop'),{choices:[{finish_reason:'stop',message:{content:JSON.stringify(pass)}}]}]){
    expect(()=>parseResponse(bad,'fixture',output)).toThrow(CandidateFormatError);
    try{parseResponse(bad,'fixture',output);}catch(error){expect((error as CandidateFormatError).representation.format).toBe('assistant-message');}
  }
  for(const finish of ['length','content_filter','unknown'])try{parseResponse(raw([call(pass)],finish),'fixture',output);throw Error('must reject incomplete output');}
  catch(error){expect(error).toBeInstanceOf(GenerationError);expect(error).not.toBeInstanceOf(CandidateFormatError);}
});

test('tool rejection identifies the exact call and current tool names without returning the payload',()=>{
  const repair=new Submission('handwritten-rejection','{}').output();
  const wrong=call({baseHash:'payload-must-not-be-echoed'},'submit_build_code_read');
  try{parseResponse(raw([wrong]),'handwritten',repair);throw Error('must reject unavailable tool');}
  catch(error){
    expect(error).toBeInstanceOf(CandidateFormatError);
    expect((error as Error).message).toContain('$.tool_calls[0].function.name');
    expect((error as Error).message).toContain('未声明的工具 "submit_build_code_read"');
    expect((error as Error).message).toContain('当前允许工具：repair_submission');
    expect((error as Error).message).not.toContain('payload-must-not-be-echoed');
  }
  expect(()=>parseResponse(raw([{...call(pass),type:'wrong'}]),'handwritten',output)).toThrow('$.tool_calls[0].type');
  expect(()=>parseResponse(raw([{...call(pass),function:{name:'submit_review_pass',arguments:{baseHash:'hash'}}}]),'handwritten',output)).toThrow('$.tool_calls[0].function.arguments');
  expect(()=>parseResponse(raw([],'stop'),'handwritten',repair)).toThrow('当前允许工具：repair_submission');
});

test('a malformed read in a batch identifies its argument string for local correction',()=>{
  const maker={name:'submit_build_code',schema:schemas.code!};
  const read={summary:'handwritten lookup',references:['host:0'],packages:[]};
  expect(()=>parseResponse(raw([call(read,maker.name+'_read'),call({...read,packages:'wrong'},maker.name+'_read')]),'handwritten',maker)).toThrow('/tool_calls/1/function/arguments 内');
  try{parseResponse(raw([call({...read,packages:'wrong'},maker.name+'_read'),call({...read,references:42},maker.name+'_read')]),'handwritten',maker);throw Error('must reject');}
  catch(error){
    const rejected=error as CandidateFormatError;
    expect(rejected.representation).toEqual({format:'candidate'});
    expect(rejected.diagnostics?.map(d=>d.pointer)).toEqual(['/0/packages','/1/references']);
    const draft=new Submission('handwritten-batch',rejected.generation.candidate);
    draft.patch({submissionId:draft.id,baseHash:draft.hash,edits:[{op:'replace',path:'/0/packages',value:[]},{op:'replace',path:'/1/references',value:['host:0']}]});
    expect(draft.decode(maker)).toEqual([{verdict:'read',...read},{verdict:'read',...read}]);
  }
});

test('batch syntax errors preserve raw arguments and reject the envelope without executing a sibling',()=>{
  const first=call({verdict:'read',summary:'preserve',read:{references:['host:0']}},'submit_review_read');
  const broken={...call(pass,'submit_review_read'),function:{name:'submit_review_read',arguments:'{"summary":'}};
  const response=raw([first,broken]);
  try{parseResponse(response,'handwritten',output);throw Error('must reject');}
  catch(error){
    const rejected=error as CandidateFormatError;
    expect(rejected.representation.format).toBe('assistant-message');
    expect(rejected.rawResponse).toBe(response);
    expect(rejected.generation.rawContent).toContain('preserve');
    expect(rejected.generation.rawContent).toContain(JSON.stringify(broken.function.arguments));
  }
});

test('native tool envelopes require nonempty unique call IDs before accepting business arguments',()=>{
  const read=call({verdict:'read',summary:'lookup',read:{references:['host:0']}},'submit_review_read');
  for(const calls of [[{...read,id:''}],[{...read,id:null}],[read,{...read}]]){
    try{parseResponse(raw(calls),'handwritten',output);throw Error('must reject');}
    catch(error){expect(error).toBeInstanceOf(CandidateFormatError);expect((error as CandidateFormatError).representation.format).toBe('assistant-message');expect(String(error)).toContain('.id');}
  }
});

test.each(['missing','type','json'])('completed invalid %s arguments retain the exact payload for correction',kind=>{
  const maker={name:'submit_build_code',schema:schemas.code!};
  const value:any={verdict:'revise',summary:'handwritten revision',baseHash:'hash',patches:[{oldText:'a',newText:'b'}]};
  if(kind==='type')value.pending=1;
  const args=kind==='json'?'{"verdict":':JSON.stringify(Object.fromEntries(Object.entries(value).filter(([key])=>key!=='verdict')));
  const result=raw([{...call(value,maker.name+'_revise'),function:{name:maker.name+'_revise',arguments:args}}]);
  try{parseResponse(result,'fixture',maker);throw Error('must reject invalid arguments');}
  catch(error){
    expect(error).toBeInstanceOf(CandidateFormatError);const failure=error as CandidateFormatError;
    expect(failure.generation.candidate).toBe(args);expect(failure.generation.rawContent).toBe(args);expect(failure.rawResponse).toBe(result);
    expect(failure.representation).toEqual({format:'tool-arguments',toolName:'submit_build_code_revise'});
    if(kind!=='json')expect(failure.message).toContain('pending');
  }
});

test('cloud requests use ordinary tools with auto selection and exact local validation',async()=>{
  let sent:any;
  const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'fixture-secret'),async(url,init)=>{
    expect(url).toBe('https://api.deepseek.com/chat/completions');sent=JSON.parse(String(init.body));return new Response(JSON.stringify(raw([call(pass)])));
  });
  const result=await provider.complete('instructions',{fixture:true},new AbortController().signal,[],output);
  expect(sent.tools.find((tool:any)=>tool.function.name===output.name+'_pass').function).toEqual({name:output.name+'_pass',description:expect.any(String),parameters:toolParameters(outputTools(output).find(tool=>tool.name===output.name+'_pass')!.schema)});
  expect(sent.tool_choice).toBe('auto');expect(sent.thinking.type).toBe('enabled');expect(sent).not.toHaveProperty('response_format');
  expect(sent.max_tokens).toBe(393216);
  for(const key of ['max_completion_tokens','max_output_tokens'])expect(sent).not.toHaveProperty(key);
  expect(JSON.parse(result.candidate)).toEqual(pass);
});

test('tool SSE joins fragmented tool arguments and UTF-8 while retaining reported usage',async()=>{
  const {verdict:_,...argumentsValue}=pass;const args=JSON.stringify({...argumentsValue,baseHash:'中文检查'});
  const events=[
    {choices:[{index:0,delta:{tool_calls:[{index:0,id:'call_1',type:'function',function:{name:output.name+'_pass',arguments:args.slice(0,11)}}]}}]},
    {choices:[{index:0,delta:{tool_calls:[{index:0,function:{arguments:args.slice(11)}}]},finish_reason:'tool_calls'}]},
    {choices:[],usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}},
  ];
  const bytes=new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n');
  const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'fixture'),async()=>new Response(new ReadableStream({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}}),{headers:{'content-type':'text/event-stream'}}));
  const result=await provider.complete('instructions',{},new AbortController().signal,[],output);
  expect(JSON.parse(result.candidate).baseHash).toBe('中文检查');expect(result.usage?.totalTokens).toBe(30);
  expect((result.rawResponse as any).chunks).toEqual(events);
});

test('unique text edits permit arbitrary new lengths and derive coordinates without guessing',()=>{
  const source='before\nif (ready) {\n  run();\n}\nafter',hash=sourceHash(source);
  const edits=resolveTextEdits(source,hash,[{oldText:'if (ready) {\n  run();\n}',newText:'run();'}]);
  expect(edits[0]).toMatchObject({startLine:2,endLine:4});expect(applyEdits(source,hash,edits)).toBe('before\nrun();\nafter');
  const insert=resolveTextEdits(source,hash,[{oldText:'before',newText:'before\nnew line'}]);expect(applyEdits(source,hash,insert)).toContain('before\nnew line');
  expect(()=>resolveTextEdits(source,hash,[{oldText:'  run();',newText:'x'},{oldText:'if (ready) {\n  run();\n}',newText:'y'}])).toThrow('重叠');
  expect(()=>resolveTextEdits('a\na',sourceHash('a\na'),[{oldText:'a',newText:'b'}])).toThrow('多处');
  expect(()=>resolveTextEdits(source,'stale',[])).toThrow('baseHash');
  expect(()=>resolveTextEdits(source,hash,[{oldText:'wrong',newText:'b'}])).toThrow('patches[0]');
});

test('pass confirms the current source without a conclusion, and edits explain an existing criterion',()=>{
  const source='return {};',baseHash=sourceHash(source);
  const current={...pass,baseHash};
  expect(review(current,source,['quality','appearance'])).toEqual(current);
  expect(()=>review({...current,baseHash:'stale'},source,['quality'])).toThrow('baseHash');
  expect(review({...current,summary:'optional completion explanation'},source,['quality'])).toMatchObject({summary:'optional completion explanation'});
  validateSchema({...current,summary:'optional completion explanation'},schemas.review!);
  for(const extra of [{criteria:[]},{source},{patches:[]},{observation:null}]){
    expect(()=>review({...current,...extra},source,['quality'])).toThrow('未定义');
    expect(()=>validateSchema({...current,...extra},schemas.review!)).toThrow();
  }
  const revision={...pass,baseHash,verdict:'revise',summary:'fixture',patches:[{oldText:source,newText:'return {value:1};'}],changes:[{criterion:'unknown',cause:'fixture',expected:'fixture',preserve:[]}]};
  expect(()=>review(revision,source,['quality'])).toThrow('关联');
});

test('insufficient is a standalone current-source review outcome in both scopes',()=>{
  const source='return {};',baseHash=sourceHash(source);
  const value={verdict:'insufficient',baseHash,summary:'Handwritten fixture: the current images do not resolve the surface motion.'};
  for(const [scope,stage] of [['program','review'],['model','review-model-fixture']] as const){
    const schema=stageSchema(stage,{input:{design:{acceptance:[{id:'motion'}]}}})!;
    expect(()=>validateSchema(value,schema)).not.toThrow();
    expect(review(value,source,['quality'],scope)).toEqual(value);
    expect(()=>review({...value,baseHash:'stale'},source,['quality'],scope)).toThrow('baseHash');
    for(const extra of [{patches:[]},{observation:null},{source},{read:{}},{changes:[]}]){
      expect(()=>validateSchema({...value,...extra},schema)).toThrow();
      expect(()=>review({...value,...extra},source,['quality'],scope)).toThrow('未定义');
    }
    expect(()=>review({...value,summary:''},source,['quality'],scope)).toThrow('非空字符串');
  }
  const tool='submit_review_insufficient';
  expect(JSON.parse(parseResponse(raw([call(value,tool)]),'handwritten',output).candidate)).toEqual(value);
  expect(()=>parseResponse(raw([call(value,tool),call({verdict:'read',summary:'query',read:{images:['b']}},'submit_review_read')]),'handwritten',output)).toThrow('独立查询');
});

test('review outcome schema stays stable as evidence changes and distinguishes results from change plans',()=>{
  const output={name:'submit_review',schema:stageSchema('review',{input:{revisionLedger:{currentEvidence:[{id:'current-frame'},{id:'current-analysis'}]}}})!};
  const outcome={version:3,change:0,status:'improved',evidence:['current-frame'],reason:'Handwritten fixture: expected result and protected properties checked.'};
  const value={...pass,outcomes:[outcome]};
  expect(JSON.parse(parseResponse(raw([call(value,'submit_review_pass')]),'handwritten',output).candidate)).toEqual(value);
  expect(output.schema).toEqual(stageSchema('review',{input:{revisionLedger:{currentEvidence:[{id:'next-frame'}]}}}));
  for(const invalid of [{...outcome,preserve:[]},{...outcome,evidence:[]}]){
    expect(()=>parseResponse(raw([call({...value,outcomes:[invalid]},'submit_review_pass')]),'handwritten',output)).toThrow('outcomes');
  }
});

test('the product pass gate requires current player evidence and all applicable runtime facts',()=>{
  const ready={runtimeErrors:false,baselineImages:true,requiresCompletion:true,baselineComplete:true};
  // Omitting the product-specific fields preserves independent model behavior.
  expect(()=>requireReviewEvidence(ready)).not.toThrow();
  expect(()=>requireReviewEvidence({...ready,playerViewImages:true,requirementFailures:[],requirementUnknowns:[]})).not.toThrow();
  const failure=(state:Parameters<typeof requireReviewEvidence>[0])=>{
    try{requireReviewEvidence(state);throw Error('must reject unsupported pass');}
    catch(error){expect(error).toBeInstanceOf(ActionError);return error as ActionError;}
  };
  // Missing and stale source images are both represented by the producer's
  // validated current-player-image predicate, never by screenshot counts.
  const missing=failure({...ready,playerViewImages:false});
  expect(missing.code).toBe('missing-evidence');expect(missing.message).toContain('当前源码版本');
  expect(missing.nextActions).toContain('insufficient');
  const unknown=failure({...ready,playerViewImages:true,requirementUnknowns:['Handwritten: natural completion not yet observed at the requested time.']});
  expect(unknown.code).toBe('missing-evidence');expect(unknown.message).toContain('not yet observed');
  const explicit=failure({...ready,playerViewImages:false,requirementFailures:['Handwritten: finished at 6.033s, allowed 6.0167s.'],requirementUnknowns:['other evidence missing']});
  expect(explicit.code).toBe('requirement-failure');expect(explicit.message).toContain('6.033s');
  expect(explicit.nextActions).not.toContain('pass');
  expect(failure({...ready,runtimeErrors:true,requirementFailures:['duration']}).code).toBe('runtime-failure');
  const regression=failure({...ready,engineeringFailures:['formal-probe: handwritten actual runtime exception']});
  expect(regression.code).toBe('engineering-failure');expect(regression.message).toContain('formal-probe');expect(regression.nextActions).not.toContain('pass');
  expect(()=>requireReviewEvidence({...ready,playerViewImages:true})).not.toThrow();
});


test('design lookup need not invent decisions; final design still requires implementation and ownership',()=>{
  const output={name:'submit_design',schema:schemas.design!};
  const query={summary:'inspect before choosing',references:['craft:0']};
  const result=parseResponse(raw([call(query,'submit_design_read')]),'handwritten',output);
  expect(designAction(JSON.parse(result.candidate))).toEqual({verdict:'read',...query,decisions:[]});
  expect(()=>parseResponse(raw([call({...query,packages:[]},'submit_design_read')]),'handwritten',output)).toThrow('packages');
  expect(()=>designAction({verdict:'read',...query,packages:[]})).toThrow('packages');
  const decision={id:'construction',owner:'shared',choice:'Explicit handwritten construction.',basis:'Handwritten verified contract.',adjustable:'Color only.'};
  const value={name:'fixture',description:'fixture',lifecycle:'finite',acceptance:[{id:'appearance',target:'shape',failure:'missing',verification:'image'}],implementation:{reason:'no asset',models:[],decisions:[decision]}};
  expect(designAction(value)).toEqual(value);
  expect(()=>designAction({...value,implementation:{...value.implementation,decisions:[]}})).toThrow('非空');
  expect(()=>designAction({...value,implementation:{...value.implementation,decisions:[{...decision,owner:'nonexistent'}]}})).toThrow('owner');
});

test('a completed draft can carry sampling but cannot carry unfinished work or scene controls',()=>{
  const observation={samples:[{time:1,camera:{position:[6,4,7],target:[0,0,0],relativeTo:'effect'},reason:'handwritten initial observation'}]};
  const value={verdict:'draft',summary:'handwritten completion',source:'return new THREE.Group();',pending:[],observation};
  expect(codeAction(value,'')).toEqual(value);
  expect(()=>codeAction({...value,pending:['unfinished']},'')).toThrow('pending');
  expect(()=>codeAction({...value,observation:{...observation,scenario:{reason:'forbidden maker scene',placements:[{objectId:'caster',position:[0,0,0]}]}}},'')).toThrow('场景操作');
});

// Removed stages must not retain callable native schemas or impose a hidden pass gate.
test('only direct review owns visual acceptance and removed roles expose no tools',()=>{
  expect(stageSchema('observe-player-1')).toBeUndefined();
  expect(stageSchema('assess-player-1')).toBeUndefined();
  expect(Object.keys(schemas).sort()).toEqual(['code','design','model','review']);
  const tools=toolDefinitions({name:'submit_review',schema:stageSchema('review')!});
  expect(tools.map(tool=>tool.function.name)).toContain('submit_review_pass');
  expect(tools.some(tool=>/player_observation|player_visual/.test(tool.function.name))).toBe(false);
});
