import {expect,test} from 'vitest';
import {schemaDiagnostics,stageSchema,objectSchema,choice,type Schema} from '../server/agent/schema.ts';
import {parseResponse,toolDefinitions,type JsonModel,type StructuredOutput} from '../server/provider.ts';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {codeAction} from '../server/agent/contracts.ts';

// Handwritten minimal reproductions of the observed 011/014 missing-time
// failures. Historical model responses remain in ignored experiment records.
const output:StructuredOutput={name:'submit_build_code',schema:stageSchema('build-code')!};
const parameters=toolDefinitions(output).find(tool=>tool.function.name==='submit_build_code_experiment')!.function.parameters;
const camera={position:[3.2,2.2,4],target:[0,-.2,0],relativeTo:'effect'};
const intent=(count=4)=>({summary:'Handwritten wall-contact experiment',experiment:{purpose:'Preserve wall placement while checking contact and folds',
  observation:{reason:'Compare the same geometry at several moments',samples:Array.from({length:count},(_,index)=>({camera,reason:`Handwritten phase ${index}`})),
    scenario:{reason:'Place the wall in the path',placements:[{objectId:'wall',position:[-4.4,2,0]}]}}}});
const wire=(name:string,args:unknown,id='handwritten')=>({id,type:'function',function:{name,arguments:typeof args==='string'?args:JSON.stringify(args)}});
const raw=(...calls:unknown[])=>({choices:[{finish_reason:'tool_calls',message:{tool_calls:calls}}]});

test.each([4,7])('normal experiments with %i missing times keep their operation and all precise field diagnostics',count=>{
  const value=intent(count),before=structuredClone(value);
  const diagnostics=schemaDiagnostics(value,parameters);
  expect(diagnostics.map(({pointer,code})=>({pointer,code}))).toEqual(Array.from({length:count},(_,index)=>({pointer:`/experiment/observation/samples/${index}/time`,code:'required'})));
  expect(value).toEqual(before);
  try{parseResponse(raw(wire('submit_build_code_experiment',value)),'handwritten',output);throw Error('expected native schema rejection');}
  catch(error){expect(error).toHaveProperty('diagnostics',diagnostics);expect(error).toHaveProperty('representation',{format:'tool-arguments',toolName:'submit_build_code_experiment'});}
});

test.each([[],[11,12,13,14,15,16],'wrong-type'])('repeat requests report repeat errors without inventing a new experiment (%j)',repeat=>{
  const diagnostics=schemaDiagnostics({summary:'Handwritten repeat',experiment:{repeat}},parameters);
  expect(diagnostics.length).toBeGreaterThan(0);
  expect(diagnostics.every(item=>item.pointer==='/experiment/repeat'||item.pointer.startsWith('/experiment/repeat/'))).toBe(true);
  expect(diagnostics.some(item=>item.pointer.includes('observation')||item.pointer.includes('purpose'))).toBe(false);
});

test('empty and mixed operation shapes report ambiguity instead of prescribing a different operation',()=>{
  const complete=intent();complete.experiment.observation.samples=complete.experiment.observation.samples.map((sample,index)=>({...sample,time:index+1}));
  for(const experiment of [{},{...complete.experiment,repeat:['construction-1']}]){
    const diagnostics=schemaDiagnostics({summary:'Handwritten ambiguous intent',experiment},parameters);
    expect(diagnostics).toEqual([{path:'$.experiment',pointer:'/experiment',code:'ambiguous',message:expect.stringContaining('无法唯一确定'),expected:expect.any(Array)}]);
    expect(diagnostics[0]!.expected).toEqual([{required:['purpose','observation'],fields:['purpose','observation','program']},{required:['repeat'],fields:['repeat']}]);
  }
  expect(schemaDiagnostics(null,parameters)).toEqual([{path:'$',pointer:'',code:'type',message:'需要对象',expected:'object'}]);
  expect(schemaDiagnostics({summary:'Unknown field',experiment:{unrecognized:true}},parameters)).toEqual([{path:'$.experiment.unrecognized',pointer:'/experiment/unrecognized',code:'unexpected',message:'未定义字段'}]);
});

test('explicit enum intent wins over repeated nested failures and invalid shared enum values stay local',()=>{
  const value={verdict:'revise',summary:'Handwritten revision',baseHash:'current',pending:[],patches:Array.from({length:5},()=>({oldText:'original'}))};
  expect(schemaDiagnostics(value,output.schema).map(item=>item.pointer)).toEqual(Array.from({length:5},(_,index)=>`/patches/${index}/newText`));
  const union:Schema={anyOf:[objectSchema({kind:choice('first'),payload:{type:'string'}}),objectSchema({kind:choice('second'),payload:{type:'array',items:{type:'number'}}})]};
  expect(schemaDiagnostics({kind:'unknown',payload:false},union)).toEqual([{path:'$.kind',pointer:'/kind',code:'enum',message:'需要 first / second',expected:['first','second']}]);
});

test('an auxiliary single-branch enum cannot override an explicit package action',()=>{
  const read=toolDefinitions(output).find(tool=>tool.function.name==='submit_build_code_read')!.function.parameters;
  const value={summary:'Handwritten symbol lookup',packages:[{package:'three',action:'symbols',symbols:['Mesh'],query:''}]};
  expect(schemaDiagnostics(value,read)).toEqual([{path:'$.packages[0].query',pointer:'/packages/0/query',code:'unexpected',message:'未定义字段'}]);
});

test.each([
  {package:'three',action:'unknown',symbols:['Mesh'],query:''},
  {package:'three',action:'unknown',path:'handwritten',query:'handwritten',startLine:1,endLine:1},
])('an unknown package action stays an enum error despite mixed or read-shaped auxiliary fields (%j)',request=>{
  const read=toolDefinitions(output).find(tool=>tool.function.name==='submit_build_code_read')!.function.parameters;
  const diagnostics=schemaDiagnostics({summary:'Handwritten ambiguous lookup',packages:[request]},read);
  expect(diagnostics).toEqual([{path:'$.packages[0].action',pointer:'/packages/0/action',code:'enum',message:expect.any(String),expected:expect.arrayContaining(['symbols','files','search','read'])}]);
  expect(diagnostics[0]!.expected).toHaveLength(4);
});

test('conflicting known discriminants require the original role to resolve their combined intent',()=>{
  const schema:Schema={anyOf:[objectSchema({action:choice('first'),mode:choice('one')}),objectSchema({action:choice('second'),mode:choice('two')})]};
  expect(schemaDiagnostics({action:'first',mode:'two'},schema)).toEqual([{path:'$',pointer:'',code:'ambiguous',message:expect.stringContaining('枚举判别互相冲突')}]);
});

test('nested camera union errors preserve orthographic intent across repeated samples',()=>{
  const value=intent();
  const samples=value.experiment.observation.samples.map((sample,index)=>({...sample,time:index+1,camera:{...camera,relativeTo:'wrong',projection:'orthographic',span:-1}}));
  const diagnostics=schemaDiagnostics({...value,experiment:{...value.experiment,observation:{...value.experiment.observation,samples}}},parameters);
  expect(diagnostics.map(item=>item.pointer)).toEqual(samples.flatMap((_,index)=>[`/experiment/observation/samples/${index}/camera/relativeTo`,`/experiment/observation/samples/${index}/camera/span`]));
  expect(diagnostics.some(item=>item.code==='unexpected')).toBe(false);
});

test.each([false,true])('native/session missing-time repair keeps original conditions in a %s batch',batch=>{
  return (async()=>{
    const original=intent(),untouched={summary:'Independent repeat',experiment:{repeat:['construction-1']}};
    let calls=0,executions=0;const records=new Map<string,any>();
    const model:JsonModel={async complete(_system,input,_signal,_images,currentOutput){
      if(++calls===1)return parseResponse(raw(wire('submit_build_code_experiment',original,'first'),...(batch?[wire('submit_build_code_experiment',untouched,'second')]:[])),'handwritten',currentOutput);
      const correction=(input as any).correction,prefix=batch?'/0':'';
      expect(correction.diagnostics.map((item:any)=>item.pointer)).toEqual(original.experiment.observation.samples.map((_,index)=>`${prefix}/experiment/observation/samples/${index}/time`));
      expect(correction.allowedPaths).toEqual(correction.diagnostics.map((item:any)=>item.pointer));
      expect(correction.allowedPaths).not.toContain(prefix+'/experiment');expect(correction).not.toHaveProperty('relocations');
      const document=batch?correction.document[0]:correction.document;
      expect(document.experiment).toEqual(original.experiment);
      if(batch)expect(correction.document[1]).toMatchObject(untouched);
      return parseResponse(raw(wire('repair_submission',{edits:original.experiment.observation.samples.map((_,index)=>({op:'add',path:`${prefix}/experiment/observation/samples/${index}/time`,value:index+1}))})),'handwritten',currentOutput);
    }};
    const session=new AgentSession('unused-union-time-fixture',model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
    const validate=(value:unknown)=>{executions++;return (Array.isArray(value)?value:[value]).map(item=>codeAction(item,'return {};'));};
    await expect(session.call('build-code','handwritten maker',{},validate)).rejects.toBeInstanceOf(ContractError);expect(executions).toBe(0);
    const accepted=await session.call('build-code','handwritten maker',{},validate),experiment=accepted[0];
    expect(executions).toBe(1);if(experiment?.verdict!=='experiment')throw Error('expected original experiment');
    expect(experiment.summary).toBe(original.summary);expect(experiment.experiment.purpose).toBe(original.experiment.purpose);
    expect(experiment.experiment.observation).toEqual({...original.experiment.observation,samples:original.experiment.observation.samples.map((sample,index)=>({...sample,time:index+1}))});
    expect(experiment.experiment).not.toHaveProperty('repeat');
    if(batch)expect(accepted[1]).toMatchObject({verdict:'retest',experiments:untouched.experiment.repeat});
    expect(records.get('002-build-code-repaired-submission')).toBeTruthy();
  })();
});

test.each(['empty','mixed'])('ambiguous %s native arguments return to the original role with complete intent instead of broad repair scope',kind=>{
  return (async()=>{
    const original=intent(),samples=original.experiment.observation.samples.map((sample,index)=>({...sample,time:index+1}));
    const valid={...original,experiment:{...original.experiment,observation:{...original.experiment.observation,samples}}};
    const invalid={...valid,experiment:kind==='empty'?{}:{...valid.experiment,repeat:['construction-1']}};
    const input={input:{prompt:'Keep the intended wall test',code:{source:'return {};',hash:'known'},currentTask:{kind:'implement'},contextMarker:'complete-role-context'}};
    let calls=0,executions=0;const records=new Map<string,any>();
    const model:JsonModel={async complete(system,wrapper,_signal,_images,currentOutput,messages){
      calls++;expect(system).toContain('handwritten maker');expect(system).toContain('Output language: English');expect(currentOutput!.name).toBe(output.name);expect(wrapper).not.toHaveProperty('correction');
      expect((wrapper as any).input).toEqual(input.input);
      if(calls===2){
        const feedback=(wrapper as any).feedback;
        expect(feedback.code).toBe('ambiguous-tool-contract');expect(feedback.details.diagnostics[0]).toMatchObject({code:'ambiguous',pointer:'/experiment'});
        expect(feedback.details.rejectedSubmission).toEqual({representation:{format:'tool-arguments',toolName:'submit_build_code_experiment'},document:invalid});
        expect(JSON.stringify(messages)).toContain('complete-role-context');expect(feedback.instruction).toContain('不靠删除有效条件');
      }
      return parseResponse(raw(wire('submit_build_code_experiment',calls===1?invalid:valid,'ambiguity-'+calls)),'handwritten',currentOutput);
    }};
    const session=new AgentSession('unused-ambiguous-business',model,new AbortController().signal);session.save=async(name,value)=>{records.set(name,value);};
    const validate=(value:unknown)=>{executions++;return codeAction(value,'return {};');};
    await expect(session.call('build-code','handwritten maker',input,validate)).rejects.toBeInstanceOf(ContractError);expect(executions).toBe(0);
    const accepted=await session.call('build-code','handwritten maker',input,validate);
    if(accepted.verdict!=='experiment')throw Error('expected experiment');expect(accepted.experiment.observation).toEqual(valid.experiment.observation);
    expect(records.get('002-build-code-request')).not.toHaveProperty('repairBinding');
    expect([...records.keys()].some(name=>name.endsWith('repaired-submission'))).toBe(false);
  })();
});

test('an ambiguous repair operation remains lastRepairError and cannot escape the bound business draft',async()=>{
  const malformed='{"references":[',fixed={summary:'Handwritten repaired lookup',references:['host:0']};
  let calls=0,originalError='';const model:JsonModel={async complete(_system,input,_signal,_images,currentOutput){
    calls++;
    if(calls===1)return parseResponse(raw(wire('submit_build_code_read',malformed)),'handwritten',currentOutput);
    expect(currentOutput!.name).toBe('repair_submission');const correction=(input as any).correction;
    if(calls===2)originalError=correction.error;
    else {expect(correction.error).toBe(originalError);expect(correction.lastRepairError.diagnostics).toEqual([expect.objectContaining({code:'ambiguous',pointer:'/edits/0'})]);}
    const edits=calls===2?[{}]:[{oldText:malformed,newText:JSON.stringify(fixed)}];
    return parseResponse(raw(wire('repair_submission',{edits})),'handwritten',currentOutput);
  }};
  const session=new AgentSession('unused-ambiguous-repair',model,new AbortController().signal);session.save=async()=>{};
  for(let i=0;i<2;i++)await expect(session.call('build-code','handwritten maker',{},value=>codeAction(value,''))).rejects.toBeInstanceOf(ContractError);
  expect(await session.call('build-code','handwritten maker',{},value=>codeAction(value,''))).toMatchObject({verdict:'read',...fixed});
});
