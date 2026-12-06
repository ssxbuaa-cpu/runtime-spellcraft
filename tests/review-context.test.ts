import {test,expect} from 'vitest';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {reviewWorkingState} from '../server/agent/reviewContext.ts';
import {AgentSession} from '../server/agent/session.ts';
import {ToolContractError} from '../server/agent/evidenceQuery.ts';
import type {JsonModel} from '../server/provider.ts';

// Handwritten arbitrary business state, never a model-quality or savings result.
const state={input:{prompt:'arbitrary original request',code:{source:'return {};',hash:'h'},currentTask:{kind:'resolve-evidence',questions:[{summary:'pending cause'}]},
  analysis:{results:[{id:'actual-query',values:[{pointer:'/frames/0/systems/0/count',value:3}]}]},revisionLedger:{pending:[{expected:'unresolved'}]},
  batches:[{id:'run',hash:'h',baseline:true,access:{root:{pointer:''}},evidence:{passed:true,cast:{casterId:'object',direction:[1,0,0]},scenario:{reason:'actual setup'},initial:[{id:'object'}],frames:[{index:0,time:.1,systems:[{index:37,count:3,statistics:{size:{mean:4}},geometryFacts:{triangles:42}}],camera:{description:'unneeded current query camera'}}]}}],
  engineering:{selected:[],catalog:[{id:'probe'}],results:[{id:'probe',draftHash:'h',result:{passed:true,frames:[{time:1,measurement:{exact:123}}]},access:{root:{pointer:''}}}],details:[]},
  details:{references:[{id:'known-interface',text:'exact interface'}]}}};

test('query working state keeps source, unresolved obligations and exact tool results while indexing full reports',()=>{
  const original=structuredClone(state),working=reviewWorkingState(state) as typeof state;
  for(const key of ['prompt','code','analysis','revisionLedger','details'] as const)expect(working.input[key]).toEqual(state.input[key]);
  expect(working.input.batches[0]).toMatchObject({id:'run',hash:'h',baseline:true,access:{root:{pointer:''}},evidence:{initial:[{id:'object'}],frames:[{index:0,time:.1,systems:[{index:37,count:3}]}]}});
  expect(working.input.batches[0]!.evidence.cast).toEqual(state.input.batches[0]!.evidence.cast);
  expect(working.input.batches[0]!.evidence.scenario).toEqual(state.input.batches[0]!.evidence.scenario);
  expect(working.input.batches[0]!.evidence.frames[0]).not.toHaveProperty('camera');
  expect(working.input.batches[0]!.evidence.frames[0]!.systems[0]).not.toHaveProperty('geometryFacts');
  expect(working.input.engineering.results[0]!.result).not.toHaveProperty('frames');expect(state).toEqual(original);
});
test('explicit engineering reads and newly completed probes retain their exact results regardless of size',()=>{
  for(const options of [{recentEngineering:['probe']},{engineering:{...state.input.engineering,selected:['probe']}}]){
    const working=reviewWorkingState({input:{...state.input,...options}}) as typeof state;
    expect(working.input.engineering.results[0]).toEqual(state.input.engineering.results[0]);
  }
});

test('changing query receipts keeps the exact stable task prefix cacheable',()=>{
  const first=JSON.stringify(reviewWorkingState(state));
  const second=JSON.stringify(reviewWorkingState({input:{...state.input,currentTask:{kind:'resolve-evidence',questions:[{summary:'new measured result'}]}}}));
  const boundary=first.indexOf('"currentTask"');
  expect(first.slice(0,boundary)).toContain('"details"');
  expect(first.slice(0,boundary)).toBe(second.slice(0,boundary));
  expect(first.slice(boundary)).not.toBe(second.slice(boundary));
});

test('unselected archived diagnoses index full measurements instead of expanding them again',()=>{
  const diagnosis={skill:'color-separation',measurements:[{time:1,foregroundPixels:{exact:123}}],materialFacts:[{system:17}],questions:['unresolved'],interpretation:'diagnostic only'};
  const engineering={...state.input.engineering,results:[{...state.input.engineering.results[0]!,result:{passed:true,diagnosis}}]};
  const working=reviewWorkingState({input:{...state.input,engineering}}) as any;
  expect(working.input.engineering.results[0].result.diagnosis).toEqual({skill:'color-separation',questions:['unresolved'],interpretation:'diagnostic only'});
  const selected=reviewWorkingState({input:{...state.input,engineering:{...engineering,selected:['probe']}}}) as any;
  expect(selected.input.engineering.results[0].result.diagnosis).toEqual(diagnosis);
});
test('actual wire uses scoped fields, the journal keeps complete evidence, and host contract errors stop immediately',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'review-context-'));let calls=0;
  const model:JsonModel={async complete(_system,input,_signal,_images,_output,messages){calls++;
    expect(input).toEqual(state);const wire=JSON.parse(messages![1]!.content as string);
    expect(wire.input.code).toEqual(state.input.code);expect(wire.input.batches[0].evidence.frames[0]).not.toHaveProperty('camera');
    return {candidate:'{"verdict":"pass","baseHash":"h","summary":"valid optional explanation"}',rawContent:'',thinking:'',model:'handwritten'};
  }};
  try{
    const session=new AgentSession(directory,model,new AbortController().signal);
    await expect(session.call('review','system',state,()=>{throw new ToolContractError('host address mismatch');})).rejects.toBeInstanceOf(ToolContractError);
    expect(calls).toBe(1);
    const journal=JSON.parse(await readFile(join(directory,'001-review-request.json'),'utf8'));
    expect(journal.input).toEqual(state);expect(journal.wireInput.input.batches[0].evidence.frames[0]).not.toHaveProperty('camera');
  }finally{if(!resolve(directory).startsWith(root+sep))throw Error('test path escaped');await rm(directory,{recursive:true,force:true});}
});
