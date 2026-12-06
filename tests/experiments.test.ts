import {expect,test} from 'vitest';
import {experimentRequest,resolveExperiment,type ExperimentRequest} from '../server/agent/experiments.ts';
import {ActionError,codeAction,review} from '../server/agent/contracts.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {stageSchema,validateSchema} from '../server/agent/schema.ts';
import {probeMeasurement,pixelStatistics} from '../src/runtime/AgentProbe.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import {parseResponse} from '../server/provider.ts';

const request:ExperimentRequest={purpose:'Handwritten native experiment contract fixture',program:quarksComposition,observation:{samples:[{time:.2,camera:{position:[3,2,4],target:[0,0,0],relativeTo:'effect'},reason:'Handwritten sample'}]}};

test('experiment requests accept native probes with diagnostic/scenario controls without committing a draft',()=>{
  const input={...request,observation:{samples:[{...request.observation.samples[0],diagnostic:{systems:[0],hideObjects:['wall']}}],scenario:{reason:'Handwritten counterfactual',placements:[{objectId:'wall',position:[0,2,10]}]}}};
  expect(experimentRequest(input)).toEqual(input);
  expect(()=>experimentRequest({...request,program:{...quarksComposition,version:3}})).toThrow(/version:4/);
  expect(()=>experimentRequest({...request,program:{...quarksComposition,source:'return missingNativeSystem;'}})).toThrow(/missingNativeSystem/);
  expect(()=>experimentRequest({...request,unexpected:true})).toThrow(/purpose/);
});

test('draft references reuse exact accepted programs and reject stale, mixed or unavailable source',()=>{
  const hash=sourceHash(quarksComposition.source),referenced={...request,program:{draftHash:hash}};
  expect(experimentRequest(referenced)).toEqual(referenced);
  for(const program of [{draftHash:'guess'},{draftHash:hash,source:quarksComposition.source},{draftHash:hash,config:{}}])expect(()=>experimentRequest({...referenced,program})).toThrow(/draftHash/);
  expect(()=>resolveExperiment(referenced)).toThrow(/draftHash/);
  expect(()=>resolveExperiment(referenced,{hash:sourceHash('stale'),program:quarksComposition})).toThrow(/draftHash/);
  const assembled={...quarksComposition,source:`// Handwritten assembly fixture\n${quarksComposition.source}`,config:{fixture:42}};
  // Consumer code.hash can differ from the full composition's source hash.
  expect(resolveExperiment(referenced,{hash,program:assembled}).program).toEqual(assembled);
  expect(resolveExperiment(request).program).toEqual(quarksComposition);
});

test('draft references accept explicit native v4 metadata without changing the referenced source',()=>{
  const hash=sourceHash(quarksComposition.source),program={version:4,draftHash:hash};
  const experiment={...request,program};
  const action={verdict:'experiment',summary:'Handwritten explicit format reference',experiment};
  for(const stage of ['build-code','review'])expect(()=>validateSchema(action,stageSchema(stage)!)).not.toThrow();
  const native=parseResponse({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'handwritten-native-reference',type:'function',function:{name:'submit_build_code_experiment',arguments:JSON.stringify({summary:action.summary,experiment})}}]}}]},'handwritten',{name:'submit_build_code',schema:stageSchema('build-code')!});
  expect(JSON.parse(native.candidate)).toEqual(action);
  expect(experimentRequest(experiment)).toEqual({...request,program:{draftHash:hash}});
  expect(resolveExperiment(experiment,{hash,program:quarksComposition}).program).toEqual(quarksComposition);
  for(const version of [3,'4',null]){
    const invalid={...action,experiment:{...experiment,program:{draftHash:hash,version}}};
    expect(()=>validateSchema(invalid,stageSchema('build-code')!)).toThrow();
    expect(()=>experimentRequest(invalid.experiment)).toThrow();
  }
});

test('construction and complete review accept engineering references only for current code while model review excludes them',()=>{
  const source=quarksComposition.source,experiment={...request,program:{draftHash:sourceHash(source)}};
  const actions=[{verdict:'experiment',summary:'Handwritten direct draft probe',experiment},
    {verdict:'skill',summary:'Handwritten direct draft skill',skill:{id:'color-separation',operation:'diagnose',...experiment,systems:[0]}}];
  for(const action of actions){
    expect(codeAction(action,source)).toEqual(action);
    expect(review(action,source,[])).toEqual(action);
    expect(()=>codeAction(action,'')).toThrow(/draftHash/);
    expect(()=>review(action,source+'\n',[])).toThrow(/draftHash/);
    expect(()=>review(action,source,[],'model')).toThrow(/独立模型/);
    expect(()=>validateSchema(action,stageSchema('build-code')!)).not.toThrow();
    expect(()=>validateSchema(action,stageSchema('review')!)).not.toThrow();
    expect(()=>validateSchema(action,stageSchema('review-model-fixture')!)).toThrow();
  }
});

test.each(['return unresolvedSystem;','const value = ;\nreturn {};'])('invalid accepted source keeps experiment recovery in the original business stage: %s',source=>{
  const experiment={...request,program:{draftHash:sourceHash(source)}};
  for(const action of [{verdict:'experiment',summary:'Handwritten invalid draft probe',experiment},
    {verdict:'skill',summary:'Handwritten invalid draft skill',skill:{id:'color-separation',operation:'diagnose',...experiment,systems:[]}}]){
    for(const parse of [()=>codeAction(action,source),()=>review(action,source,[])]){
      let failure:unknown;try{parse();}catch(error){failure=error;}
      expect(failure).toBeInstanceOf(ActionError);
      expect(failure).toMatchObject({code:'draft-not-executable',nextActions:['revise','read'],message:expect.stringContaining('实验参数和 draftHash 没有问题')});
    }
  }
});

test('draft reference validation respects the consumer scope before composition',()=>{
  const source='return assets.blade.create();',action={verdict:'experiment',summary:'Handwritten scope fixture',experiment:{...request,program:{draftHash:sourceHash(source)}}};
  expect(codeAction(action,source)).toEqual(action);
  expect(()=>review(action,source,[])).toThrow(/源码尚未可执行/);
});

test('generated probe values are frozen finite JSON and bad instrumentation remains a diagnostic',()=>{
  const input={point:[1,2,3],hit:{normal:{x:0,y:1,z:0}},flag:false};
  const result=probeMeasurement(input);input.point[0]=999;
  expect(result).toMatchObject({kind:'generated-measurement',value:{point:[1,2,3]}});
  for(const value of [undefined,NaN,Infinity,{velocity:NaN},new Date(),[1,undefined]])expect(probeMeasurement(value)).toHaveProperty('error');
  const cyclic:Record<string,unknown>={};cyclic.self=cyclic;
  expect(probeMeasurement(cyclic)).toMatchObject({error:expect.stringContaining('cyclic')});
  let invoked=false;
  const accessor={get x(){invoked=true;return 1;}};
  expect(probeMeasurement(accessor)).toMatchObject({error:expect.stringContaining('accessor')});expect(invoked).toBe(false);
  const shared={n:2};expect(probeMeasurement([shared,shared])).toMatchObject({value:[{n:2},{n:2}]});
});

test('canvas statistics describe actual display RGB and disclose white/background definitions',()=>{
  const actual=pixelStatistics(new Uint8ClampedArray([255,255,255,255,0,255,0,255,0,0,0,255,230,230,230,255]));
  expect(actual).toMatchObject({pixels:4,meanRGB:[121.25,185,121.25],meanSaturation:.25,nearWhiteFraction:.5});
  expect(actual.scope).toContain('background');expect(actual.definitions.nearWhite).toContain('230');
});
