import {referenceLibrary,referenceView,readChapters} from '../server/agent/references.ts';
import {expect,test} from 'vitest';
import {mkdir,mkdtemp,rm,readFile} from 'node:fs/promises';
import {resolve,relative,join} from 'node:path';
import {ToolDialogue,stateChanges,dialogueJournal,promptState} from '../server/agent/dialogue.ts';
import {AgentSession,ContractError} from '../server/agent/session.ts';
import {sourceHash} from '../server/agent/patch.ts';
import {OpenAICompatibleProvider,parseResponse,type ModelMessage} from '../server/provider.ts';
import {codeAction,modelAction} from '../server/agent/contracts.ts';
import {stageSchema} from '../server/agent/schema.ts';

// Handwritten protocol fixtures; no live-model reasoning or quality assertion.
const call=(id:string)=>({id,type:'function',function:{name:'submit_review_read',arguments:'{"summary":"fixture","references":["host"]}'}});
const image={label:'batch/frame-1.png',dataUrl:'data:image/png;base64,aGVsbG8='};

test('resuming a completed tool turn preserves its full prefix, source receipt and pixel ledger',()=>{
  const source='return root;',input={input:{code:{source:'',hash:sourceHash('')}}},dialogue=new ToolDialogue();
  const turn=dialogue.prepare('original system',input,[image]);
  const draft={verdict:'draft',source,pending:[],summary:'handwritten checkpoint'};
  const raw={choices:[{message:{content:null,reasoning_content:'unchanged original reasoning',tool_calls:[{id:'accepted',type:'function',function:{name:'submit_build_code_draft',arguments:JSON.stringify(draft)}}]}}]};
  dialogue.accept(turn,raw);dialogue.acknowledge(draft);
  const restored=new ToolDialogue();restored.restore(input,turn.messages,[image],raw,draft);
  const next={input:{code:{source,hash:sourceHash(source)},engineering:{frames:[{time:1,measurement:'actual'}]}}};
  expect(restored.prepare('updated agent system',next,[image])).toEqual(dialogue.prepare('updated agent system',next,[image]));
  const messages=restored.prepare('updated agent system',next,[image]).messages;
  expect(messages[0]).toEqual({role:'system',content:'updated agent system'});
  expect(messages.slice(1,turn.messages.length)).toEqual(turn.messages.slice(1));
  expect(turn.messages[0]!.content).toBe('original system'); // Archived evidence is never rewritten.
  expect(messages.at(-1)!.content).toContain('sourceReceipt');expect(messages.at(-1)!.content).toContain('"newImages":[]');
  expect(()=>restored.restore(input,[],[],raw,draft)).toThrow('覆盖');
});

test('fresh review versions retain a stable factual prefix without changing state or carrying prior reasoning',()=>{
  const stable={runtime:'native v4 contract',dependencies:{lastRead:[],results:[{text:'installed source'}],packages:[{name:'quarks.core'}]},
    details:{references:[{text:'host interface'}]},prompt:'original request'};
  const make=(version:number)=>({stage:'review',input:{currentTask:{version},code:{source:`return ${version};`},...stable,batches:[{version}]}});
  const first=make(1),second=make(2),copy=structuredClone(first),dialogue=new ToolDialogue(true);
  expect(promptState(first)).toEqual(first);expect(first).toEqual(copy);
  const initial=dialogue.prepare('system',first,[image]);
  dialogue.accept(initial,{choices:[{message:{content:null,reasoning_content:'obsolete reasoning',tool_calls:[call('first')]}}]});
  const next=dialogue.prepare('system',second,[image]);
  const content=(message:ModelMessage)=>(message.content as {type:string;text:string}[])[0]!.text;
  const a=content(initial.messages[1]!),b=content(next.messages[1]!);
  const prefix=a.slice(0,a.indexOf(',"currentTask"'));
  expect(prefix).toContain('installed source');expect(prefix).toContain('host interface');expect(b.startsWith(prefix)).toBe(true);
  expect(JSON.parse(b)).toEqual({...second,reviewHandoff:next.handoff});
  expect(next.messages.map(message=>message.role)).toEqual(['system','user']);
  expect(JSON.stringify(next.messages)).not.toContain('obsolete reasoning');
  expect(promptState(promptState(first))).toEqual(promptState(first));
});


test.each(['build-code','build-model-blade'])('maker %s accepts parallel native reads and acknowledges every call without a repair turn',async stage=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'maker-reads-'));
  const sent:{messages:ModelMessage[];tools:{function:{name:string}}[]}[]=[];
  const query={package:'quarks.core',action:'read',path:'dist/types/math/Vector3.d.ts',query:''};
  const toolName=stage==='build-code'?'submit_build_code_read':'submit_model_read';
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));
    const actions=[{summary:'read first interface',references:['craft:0'],packages:[query]},
      {summary:'read related interface',references:['craft:0','craft:2'],packages:[query],...(stage==='build-code'?{source:true}:{})}];
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:actions.map((args,i)=>({id:`lookup-${sent.length}-${i}`,type:'function',function:{name:toolName,arguments:JSON.stringify(args)}}))}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal);
  const validate=(value:unknown)=>stage==='build-code'?codeAction(value,'return {};'):modelAction(value);
  try{
    const first=await session.call(stage,'handwritten system',{input:{code:{source:'return {};'}}},validate);
    expect(first).toEqual({verdict:'read',summary:'read first interface\nread related interface',references:['craft:0','craft:2'],packages:[query],...(stage==='build-code'?{source:true}:{})});
    await session.call(stage,'handwritten system',{input:{code:{source:'return {};'},lookup:first}},validate);
    expect(session.totals.calls).toBe(2);
    expect(sent[1]!.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id)).toEqual(['lookup-1-0','lookup-1-1']);
    expect(sent[1]!.tools.some(t=>t.function.name==='repair_submission')).toBe(false);
    expect(JSON.parse(sent[1]!.messages.at(-1)!.content as string)).toEqual({batchResultsInToolCall:'lookup-1-0'});
    expect(()=>validate([])).toThrow('查询批次不能为空');
  }finally{if(!relative(root,directory).startsWith('..'))await rm(directory,{recursive:true,force:true});}
});

test('review query batches retain prior observations and reuse pixels across alternating image reads',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'review-memory-'));
  const sent:{messages:ModelMessage[]}[]=[],other={label:'isolation/frame-1.png',dataUrl:'data:image/png;base64,b3RoZXI='};
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'handwritten retained image comparison '+sent.length,
      tool_calls:[{id:'read-'+sent.length,type:'function',function:{name:'submit_review_read',arguments:JSON.stringify({summary:'handwritten image query',images:[other.label]})}}]}}]}));
  });
  try{
    const session=new AgentSession(directory,provider,new AbortController().signal);
    for(const [index,pixels] of [[image],[other],[image]].entries())await session.call('review','handwritten system',{input:{code:{source:'return {};'},query:index}},value=>value,pixels);
    expect(sent[1]!.messages.slice(0,2)).toEqual(sent[0]!.messages);
    expect(sent[2]!.messages.slice(0,sent[1]!.messages.length)).toEqual(sent[1]!.messages);
    expect(JSON.stringify(sent[2]!.messages)).toContain('handwritten retained image comparison 1');
    const attachments=sent[2]!.messages.flatMap(message=>Array.isArray(message.content)?message.content.filter(part=>part.type==='image_url'):[]);
    expect(attachments).toHaveLength(2);
    expect(JSON.parse(sent[2]!.messages.at(-1)!.content as string)).toMatchObject({newImages:[]});
    expect(JSON.stringify(sent[2]!.messages.slice(sent[1]!.messages.length))).not.toContain('return {};');
  }finally{if(!relative(root,directory).startsWith('..'))await rm(directory,{recursive:true,force:true});}
});

test('parallel maker reads never permit a source mutation in the same batch',()=>{
  const output={name:'submit_build_code',schema:stageSchema('build-code')!};
  const raw={choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
    {id:'read',type:'function',function:{name:'submit_build_code_read',arguments:JSON.stringify({summary:'lookup',references:['craft:0'],packages:[]})}},
    {id:'draft',type:'function',function:{name:'submit_build_code_draft',arguments:JSON.stringify({summary:'draft',source:'return {};',pending:[]})}},
  ]}}]};
  expect(()=>parseResponse(raw,'handwritten',output)).toThrow('源码修改或最终通过需单独提交');
  const mixed=[{verdict:'read',summary:'lookup',references:['craft:0'],packages:[]},{verdict:'draft',summary:'draft',source:'return {};',pending:[]}];
  expect(()=>codeAction(mixed,'')).toThrow();expect(()=>modelAction(mixed)).toThrow();
});

test('native tool continuation preserves the assistant turn and sends only new state and pixels',()=>{
  const dialogue=new ToolDialogue(),input={input:{code:{hash:'h',source:'return {};'},batches:[{id:'b1'}]}};
  const first=dialogue.prepare('system',input,[image]);
  expect(first.messages.map(m=>m.role)).toEqual(['system','user']);
  expect(dialogue.prepare('system',input,[image])).toEqual(first); // an uncommitted network attempt is repeatable
  const assistant={content:null,reasoning_content:'handwritten ongoing decision',tool_calls:[call('a'),call('b')]};
  dialogue.accept(first,{choices:[{message:assistant}]});
  const next=dialogue.prepare('system',{input:{...input.input,batches:[...input.input.batches,{id:'b2'}]}},[image,{...image,label:'batch/frame-2.png',dataUrl:'data:image/png;base64,bmV3'}]);
  expect(next.messages[2]).toEqual({role:'assistant',...assistant});
  expect(next.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id)).toEqual(['a','b']);
  expect(JSON.parse(next.messages[3]!.content as string).stateChanges).toEqual([{op:'add',path:'/input/batches/-',value:{id:'b2'}}]);
  expect(JSON.parse(next.messages[4]!.content as string)).toEqual({batchResultsInToolCall:'a'});
  expect(JSON.stringify(next.messages.slice(3))).not.toContain('return {};');
  expect(JSON.stringify(next.messages.slice(3))).not.toContain('frame-1.png');
  expect(JSON.stringify(dialogueJournal(next.messages))).not.toContain('aGVsbG8=');
  expect(JSON.stringify(dialogueJournal(next.messages))).toContain('sha256:');
});
test('identical pixels are attached once while every distinct observation keeps its provenance',()=>{
  const dialogue=new ToolDialogue(true),state={input:{code:{source:'return {};'}}};
  const player={...image,label:'batch/frame-1.png · player · source one · time 1'},diagnostic={...image,label:'batch/frame-2.png · diagnostic · source one · time 1'};
  const first=dialogue.prepare('system',state,[player,diagnostic,player]);
  const firstContent=first.messages[1]!.content as {type:string;text?:string}[];
  expect(firstContent.filter(p=>p.type==='image_url')).toHaveLength(1);
  expect(JSON.parse(firstContent[0]!.text!).imageAliases.items).toEqual([{label:diagnostic.label,samePixelsAs:player.label}]);
  expect(dialogue.prepare('system',state,[player,diagnostic,player])).toEqual(first);
  dialogue.accept(first,{choices:[{message:{content:null,tool_calls:[call('again')]}}]});
  const later={...player,label:'other-batch/frame-1.png · player · source one · time 2'};
  const next=dialogue.prepare('system',state,[player,diagnostic,later]);
  expect(next.messages).toHaveLength(4);
  expect(JSON.parse(next.messages[3]!.content as string)).toMatchObject({newImages:[],imageAliases:{items:[{label:later.label,samePixelsAs:player.label}]}});
  // A real source handoff cannot refer to pixels absent from the new dialogue.
  const changed=dialogue.prepare('system',{input:{code:{source:'return {changed:true};'}}},[later,player]);
  const changedContent=changed.messages[1]!.content as {type:string;text?:string}[];
  expect(changedContent.filter(p=>p.type==='image_url')).toHaveLength(1);
  expect(JSON.parse(changedContent[0]!.text!).imageAliases.items).toEqual([{label:player.label,samePixelsAs:later.label}]);
  const changedPixels=dialogue.prepare('system',state,[{...player,dataUrl:'data:image/png;base64,ZGlmZmVyZW50'}]);
  expect(changedPixels.messages.at(-1)!.content).toEqual(expect.arrayContaining([expect.objectContaining({type:'image_url'})]));
});
function applyStateChanges(before:unknown,updates:ReturnType<typeof stateChanges>){
  let state=structuredClone(before);
  for(const update of updates){
    if(!update.path){state=structuredClone(update.value);continue;}
    const keys=update.path.slice(1).split('/').map(key=>key.replaceAll('~1','/').replaceAll('~0','~'));
    const key=keys.pop()!,parent=keys.reduce<any>((value,key)=>value[key],state);
    if(Array.isArray(parent)){
      const index=key==='-'?parent.length:Number(key);
      if(update.op==='add')parent.splice(index,0,structuredClone(update.value));
      else if(update.op==='remove')parent.splice(index,1);
      else parent[index]=structuredClone(update.value);
    }else if(update.op==='remove')delete parent[key];
    else parent[key]=structuredClone(update.value);
  }
  return state;
}
test('state updates reconstruct removals, nulls, arrays and escaped object keys',()=>{
  expect(stateChanges({a:[1,2],gone:1,'a/b':false},{a:[3],nullable:null,'a/b':true})).toEqual([
    {op:'remove',path:'/gone'},{op:'replace',path:'/a/0',value:3},{op:'remove',path:'/a/1'},{op:'add',path:'/nullable',value:null},{op:'replace',path:'/a~1b',value:true},
  ]);
  expect(stateChanges([1],{value:2})).toEqual([{op:'replace',path:'',value:{value:2}}]);
  const values=[null,1,{'a/b~c':[2,3]}],arrays:unknown[][]=[[]];
  for(let length=1;length<=3;length++)for(const previous of arrays.filter(a=>a.length===length-1))for(const value of values)arrays.push([...previous,value]);
  for(const before of arrays)for(const after of arrays)expect(applyStateChanges(before,stateChanges(before,after))).toEqual(after);
});
test('inserting a sorted dependency does not resend unchanged source bodies',()=>{
  const a={path:'a.ts',text:'unchanged A source'},c={path:'c.ts',text:'unchanged C source'},b={path:'b.ts',text:'new B source'};
  const before={results:[a,c]},after={results:[a,b,c]},updates=stateChanges(before,after);
  expect(updates).toEqual([{op:'add',path:'/results/1',value:b}]);
  expect(applyStateChanges(before,updates)).toEqual(after);
  const changed={results:[{...a,startLine:2},b,c]};
  expect(stateChanges(after,changed)).toEqual([{op:'add',path:'/results/0/startLine',value:2}]);
});

test('source deltas reconstruct distant edits and trailing newlines without repeating unchanged source',()=>{
  const before='const first = 1;\n'+Array.from({length:60},(_,i)=>`// unchanged-${i}`).join('\n')+'\nconst last = 1;\n';
  const after=before.replace('first = 1','first = 2').replace('last = 1','last = 3');
  const dialogue=new ToolDialogue(),first=dialogue.prepare('system',{input:{code:{source:before,hash:sourceHash(before)}}},[]);
  dialogue.accept(first,{choices:[{message:{content:null,tool_calls:[call('edit')]}}]});
  const next=dialogue.prepare('system',{input:{code:{source:after,hash:sourceHash(after)}}},[]);
  const message=next.messages.at(-1)!.content as string,delta=JSON.parse(message).sourceChanges[0];
  expect((applyStateChanges(before.split('\n'),delta.lineChanges) as string[]).join('\n')).toBe(after);
  expect(delta).toMatchObject({baseHash:sourceHash(before),hash:sourceHash(after)});
  expect(message).not.toContain('unchanged-');expect(message.length).toBeLessThan(after.length);
});

test('accepted source receipts reconstruct exact draft and revise text while unrelated changes still use deltas',()=>{
  const dialogue=new ToolDialogue(),source='const value = 1;\nreturn value;\n';
  const first=dialogue.prepare('system',{input:{code:{source:'',hash:sourceHash('')}}},[]);
  dialogue.accept(first,{choices:[{message:{content:null,tool_calls:[{...call('draft'),function:{name:'submit_build_code_draft',arguments:JSON.stringify({summary:'draft',source,pending:[]})}}]}}]});
  dialogue.acknowledge({verdict:'draft',source,pending:[]});
  const next=dialogue.prepare('system',{input:{code:{source,hash:sourceHash(source)}}},[]);
  const update=JSON.parse(next.messages.at(-1)!.content as string);
  expect(update.sourceReceipt).toMatchObject({operation:'draft',baseHash:sourceHash(''),hash:sourceHash(source),from:{toolCallId:'draft'}});
  expect(JSON.stringify(update)).not.toContain(source);expect(update.sourceChanges).toBeUndefined();
  const args=JSON.parse(next.messages[2]!.tool_calls![0]!.function.arguments);
  expect(sourceHash(args.source)).toBe(update.sourceReceipt.hash);
  const patches=[{oldText:'const value = 1;',newText:'const value = 2;'}];
  dialogue.accept(next,{choices:[{message:{content:null,tool_calls:[{...call('revise'),function:{name:'submit_build_code_revise',arguments:JSON.stringify({baseHash:sourceHash(source),patches,pending:[]})}}]}}]});
  dialogue.acknowledge({verdict:'revise',baseHash:sourceHash(source),patches});
  const changed=source.replace(patches[0]!.oldText,patches[0]!.newText);
  const accepted=dialogue.prepare('system',{input:{code:{source:changed,hash:sourceHash(changed)},sourceRead:changed}},[]);
  const result=JSON.parse(accepted.messages.at(-1)!.content as string);
  expect(result.sourceReceipt).toMatchObject({operation:'revise',baseHash:sourceHash(source),hash:sourceHash(changed),from:{toolCallId:'revise'}});
  expect(result.stateChanges).toContainEqual({op:'add',path:'/input/sourceRead',value:changed});
  const external=dialogue.prepare('system',{input:{code:{source:changed+'// external',hash:sourceHash(changed+'// external')}}},[]);
  expect(JSON.parse(external.messages.at(-1)!.content as string)).not.toHaveProperty('sourceReceipt');
  expect(JSON.parse(external.messages.at(-1)!.content as string).sourceChanges).toHaveLength(1);
});

test('a repaired native draft returns a reconstructable source receipt without echoing its full source',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const source='const value = 1;\nreturn value;\n',args=JSON.stringify({summary:'draft',source}),sent:any[]=[];
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));
    const name=sent.length===1?'submit_build_code_draft':sent.length===2?'repair_submission':'submit_build_code_read';
    const argument=sent.length===1?args:JSON.stringify(sent.length===2?{edits:[{op:'add',path:'/pending',value:[]}]}:{summary:'inspect',source:true,references:[],packages:[]});
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'handwritten',tool_calls:[{id:'call-'+sent.length,type:'function',function:{name,arguments:argument}}]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal),input={input:{code:{source:'',hash:sourceHash('')}}};
  try{
    await expect(session.call('build-code','system',input,v=>codeAction(v,''))).rejects.toBeInstanceOf(ContractError);
    const accepted=await session.call('build-code','system',input,v=>codeAction(v,''));
    expect(accepted).toMatchObject({verdict:'draft',source,pending:[]});
    await session.call('build-code','system',{input:{code:{source,hash:sourceHash(source)}}},v=>codeAction(v,source));
    const result=JSON.parse(sent[2].messages.at(-1).content),receipt=result.stateChanges.find((u:any)=>u.path==='/submissionRepair').value;
    const original=JSON.parse(sent[2].messages[2].tool_calls[0].function.arguments);
    const repaired=applyStateChanges(original,receipt.changes[0].edits) as {source:string;pending:unknown[]};
    expect(repaired).toEqual({summary:'draft',source,pending:[]});
    expect(result.sourceReceipt).toMatchObject({from:{submissionId:'001-build-code'},hash:sourceHash(repaired.source)});
    expect(result.sourceChanges).toBeUndefined();expect(JSON.stringify(result)).not.toContain('const value');
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('a new review version receives full authoritative state and selected comparison pixels without obsolete reasoning',()=>{
  const before='const value = 1;\nreturn value;\n',after=before.replace('1','2');
  const design={acceptance:[{id:'motion',target:'observable motion',failure:'stationary',verification:'compare frames'}]};
  const changes=[{criterion:'motion',cause:'fixture causal basis',expected:'visible movement',preserve:['silhouette']}];
  const dialogue=new ToolDialogue(true),state={input:{code:{hash:sourceHash(before),source:before},design,facts:{text:'verified API'}}};
  const obsolete={...image,label:'obsolete-angle/frame-1.png'},current={...image,label:'new-version/frame-1.png',dataUrl:'data:image/png;base64,bmV3'};
  const first=dialogue.prepare('system',state,[image,obsolete]);
  const assistant={content:null,reasoning_content:'handwritten causal basis',tool_calls:[call('revision')]};
  dialogue.accept(first,{choices:[{message:assistant}]});
  dialogue.acknowledge({verdict:'revise',baseHash:sourceHash(before),patches:[{oldText:'const value = 1;',newText:'const value = 2;'}]});
  const nextState={input:{...state.input,code:{hash:sourceHash(after),source:after},revisionChanges:changes,
    revisions:{version:2,changes:[{version:2,reason:'fixture accepted revision',changes}]},
    comparison:{before:image.label,after:current.label},images:[{batch:'batch',frames:[image.label]},{batch:'new-version',frames:[current.label]}]}};
  const next=dialogue.prepare('system',nextState,[image,current]);
  expect(dialogue.prepare('system',nextState,[image,current])).toEqual(next); // preparing or retrying cannot discard the active task
  expect(next.messages.map(m=>m.role)).toEqual(['system','user']);
  expect(next.handoff).toMatchObject({reason:'source-version-changed',baseHash:sourceHash(before),hash:sourceHash(after)});
  const content=next.messages[1]!.content as Exclude<ModelMessage['content'],string|null>;
  expect(JSON.parse((content[0] as {text:string}).text)).toEqual({...nextState,reviewHandoff:next.handoff});
  expect(content.filter(part=>part.type==='image_url')).toHaveLength(2); // even the already-seen comparison image must be sent again
  expect(JSON.stringify(next.messages)).not.toContain('handwritten causal basis');
  expect(JSON.stringify(next.messages)).not.toContain(obsolete.label);
  dialogue.accept(next,{choices:[{message:{content:null,reasoning_content:'new version evidence decision',tool_calls:[call('current-read')]}}]});
  const continued=dialogue.prepare('system',{input:{...nextState.input,answer:'resolved'}},[image,current]);
  expect(continued.handoff).toBeUndefined();
  expect(continued.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
  expect(continued.messages[2]!.reasoning_content).toBe('new version evidence decision');
  expect(JSON.parse(continued.messages[3]!.content as string)).toMatchObject({stateChanges:[{op:'add',path:'/input/answer',value:'resolved'}],newImages:[]});
  expect(JSON.parse(continued.messages[3]!.content as string).sourceReceipt).toBeUndefined();
});
test('review lookups retain same-source reasoning and start fresh after a source change',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const sent:{messages:ModelMessage[]}[]=[];
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    const request=JSON.parse(String(init.body));sent.push(request);
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,reasoning_content:'handwritten state '+sent.length,tool_calls:[call(String(sent.length))]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal);
  try{
    const first={input:{code:{hash:'one',source:'return {};'},details:[],batches:[{version:1,hash:'one',status:'finished'}]}};
    await session.call('review','system',first,v=>v,[image]);
    expect(session.continues('review')).toBe(true);
    await session.call('review','system',{input:{...first.input,details:[{answer:'host'}]}},v=>v,[image]);
    expect(sent[1]!.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
    expect(JSON.stringify(sent[1]!.messages)).toContain('handwritten state 1');
    const current={input:{code:{hash:'two',source:'return {changed:true};'},details:[],batches:[{version:2,hash:'two',status:'running'}]}};
    await session.call('review','system',current,v=>v,[{...image,label:'new-version/frame-1.png'}]);
    expect(sent[2]!.messages.map(m=>m.role)).toEqual(['system','user']);
    expect(JSON.stringify(sent[2]!.messages)).not.toContain('handwritten state');
    expect(JSON.parse((sent[2]!.messages[1]!.content as {text:string}[])[0]!.text).input).toEqual(current.input);
    await session.call('review','system',current,v=>v,[{...image,label:'new-version/frame-1.png'}]);
    expect(sent[3]!.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
    expect(JSON.stringify(sent[3]!.messages)).toContain('handwritten state 3');
    const journal=JSON.parse(await readFile(join(directory,'002-review-request.json'),'utf8'));
    expect(journal.conversation.hash).toBe('one');expect(journal.conversation.messages).toHaveLength(4);
    const nextJournal=JSON.parse(await readFile(join(directory,'003-review-request.json'),'utf8'));
    expect(nextJournal.conversation.handoff).toMatchObject({reason:'source-version-changed',baseHash:sourceHash(first.input.code.source),hash:sourceHash(current.input.code.source)});
    expect(nextJournal.conversation.messages).toHaveLength(2);
    const raw=JSON.parse(await readFile(join(directory,'002-review-response.json'),'utf8'));
    expect(raw.rawResponse.choices[0].message.reasoning_content).toBe('handwritten state 2');
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test.each(['review','review-model-blade'])('a repaired %s revision hands off accepted code without dangling repair receipts',async stage=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const before='const value = 1;\nreturn value;',after=before.replace('1','2'),sent:{messages:ModelMessage[]}[]=[];
  const original=JSON.stringify({baseHash:sourceHash(before),patches:[{oldText:'const value = 1;',newText:'const value = 2;'}],
    changes:[{criterion:'quality',cause:'fixture cause',expected:'fixture change',preserve:['fixture property']}]});
  const toolPrefix=stage==='review'?'submit_review':'submit_model_review';
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));const ordinal=sent.length;
    const name=ordinal===1?toolPrefix+'_revise':ordinal===2?'repair_submission':toolPrefix+'_read';
    const args=ordinal===1?original:JSON.stringify(ordinal===2?
      {edits:[{op:'add',path:'/summary',value:'accepted fixture revision'}]}:
      {summary:'inspect current interface',references:['host']});
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'handwritten step '+ordinal,
      tool_calls:[{id:'call-'+ordinal,type:'function',function:{name,arguments:args}}]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal);
  const first={input:{code:{source:before,hash:sourceHash(before)},details:{references:[{id:'host',text:'verified interface'}]}}};
  try{
    await expect(session.call(stage,'system',first,v=>v,[image])).rejects.toBeInstanceOf(ContractError);
    expect(await session.call(stage,'system',first,v=>v,[image])).toMatchObject({verdict:'revise',summary:'accepted fixture revision'});
    const current={input:{...first.input,code:{source:after,hash:sourceHash(after)},revisionChanges:JSON.parse(original).changes}};
    await session.call(stage,'system',current,v=>v,[image]);
    const messages=sent[2]!.messages;
    expect(messages.map(m=>m.role)).toEqual(['system','user']);
    const snapshot=JSON.parse((messages[1]!.content as {text:string}[])[0]!.text);
    expect(snapshot.input).toEqual(current.input);expect(snapshot.submissionRepair).toBeUndefined();
    expect(snapshot.reviewHandoff).toMatchObject({baseHash:sourceHash(before),hash:sourceHash(after)});
    expect(JSON.stringify(messages)).not.toContain('handwritten step');
    await session.call(stage,'system',current,v=>v,[image]);
    expect(sent[3]!.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
    expect(JSON.parse(sent[3]!.messages[3]!.content as string).sourceReceipt).toBeUndefined();
    expect(sent[3]!.messages[2]!.reasoning_content).toBe('handwritten step 3');
    const journal=JSON.parse(await readFile(join(directory,`003-${stage}-request.json`),'utf8'));
    expect(journal.input.submissionRepair.submissionId).toBe('001-'+stage); // exact provenance remains recorded
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('a repaired query starts from authoritative state instead of conditioning the next call on malformed arguments',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const sent:{messages:ModelMessage[]}[]=[],malformed='{"summary":"fixture","references":["host"]}}';
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));
    const tool=sent.length===1?{...call('broken'),function:{name:'submit_review_read',arguments:malformed}}
      :sent.length===2?{id:'corrected',type:'function',function:{name:'repair_submission',arguments:JSON.stringify({edits:[{start:malformed.length-1,deleteCount:1,text:''}]})}}:call('next');
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,reasoning_content:sent.length===2?'isolated repair reasoning':'handwritten decision before format failure',tool_calls:[tool]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal),input={input:{code:{hash:'one',source:'return {};'}}};
  try{
    await expect(session.call('review','system',input,v=>v,[image])).rejects.toBeInstanceOf(ContractError);
    expect(session.continues('review')).toBe(true);
    await session.call('review','system',input,v=>v,[image]);
    const messages=sent[1]!.messages;
    expect(messages.map(m=>m.role)).toEqual(['system','user']);
    const correction=JSON.parse(messages[1]!.content as string).correction;
    expect(correction).toMatchObject({submissionId:'001-review',format:'text',original:malformed});expect(correction).not.toHaveProperty('previous');
    expect(JSON.stringify(messages)).not.toContain('handwritten decision before format failure');expect(JSON.stringify(messages)).not.toContain('image_url');expect(JSON.stringify(messages)).not.toContain('return {};');
    await session.call('review','system',input,v=>v,[image]);
    const resumed=sent[2]!.messages;
    expect(resumed.map(m=>m.role)).toEqual(['system','user']);
    const state=JSON.parse((resumed[1]!.content as {text:string}[])[0]!.text);
    expect(state.input).toEqual(input.input);expect(state.reviewHandoff.reason).toBe('submission-repaired');
    expect(JSON.stringify(resumed)).not.toContain(malformed);expect(JSON.stringify(resumed)).not.toContain('handwritten decision before format failure');
    const receipt=JSON.parse(await readFile(join(directory,'003-review-request.json'),'utf8')).input.submissionRepair;
    expect(receipt).toMatchObject({submissionId:'001-review',originalHash:sourceHash(malformed),changes:[{baseHash:sourceHash(malformed),edits:[{start:malformed.length-1,deleteCount:1,text:''}]}]});
    expect(JSON.stringify(resumed)).toContain('image_url');expect(JSON.stringify(resumed)).not.toContain('isolated repair reasoning');
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test.each(['unexpected-identity','unavailable-tool'])('a rejected %s repair keeps the original draft and successful correction executes exactly once',async failure=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const wire='{"images":["batch/frame-1.png"]}',requests:any[]=[];let executions=0;
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    const request=JSON.parse(String(init.body));requests.push(request);
    const args=requests.length===1?wire:JSON.stringify({...(requests.length===2&&failure==='unexpected-identity'?{submissionId:'guessed-submission',baseHash:'stale'}:{}),edits:[{op:'add',path:'/summary',value:'inspect current frame'}]});
    const name=requests.length===1||requests.length===2&&failure==='unavailable-tool'?'submit_review_read':'repair_submission';
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'attempt-'+requests.length,type:'function',function:{name,arguments:args}}]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal),input={input:{code:{source:'return new THREE.Group();',hash:'fixture'}}};
  const execute=(v:unknown)=>{executions++;return v;};
  try{
    await expect(session.call('review','system',input,execute)).rejects.toBeInstanceOf(ContractError);
    await expect(session.call('review','system',input,execute)).rejects.toBeInstanceOf(ContractError);
    expect(executions).toBe(0);
    expect(await session.call('review','system',input,execute)).toMatchObject({verdict:'read',summary:'inspect current frame',read:{images:['batch/frame-1.png']}});
    expect(executions).toBe(1);
    const correction=JSON.parse(requests[1].messages.at(-1).content).correction;
    expect(correction.allowedTools).toEqual(['repair_submission']);
    const last=JSON.parse(requests[2].messages.at(-1).content);
    if(failure==='unavailable-tool'){
      expect(requests[2].messages.map((message:any)=>message.role)).toEqual(['system','user']);
      expect(last.correction).toMatchObject({submissionId:correction.submissionId,document:JSON.parse(wire),errorTarget:'repair',
        error:correction.error,diagnostics:correction.diagnostics,lastRepairError:{error:expect.stringContaining('当前允许工具：repair_submission')},representation:{format:'tool-arguments',toolName:'submit_review_read'}});
      expect(JSON.stringify(requests[2].messages)).not.toContain('attempt-2');
    }else{
      expect(last.stateChanges).toContainEqual({op:'replace',path:'/correction/errorTarget',value:'repair'});
      expect(last.stateChanges).toContainEqual({op:'add',path:'/correction/lastRepairError',value:expect.objectContaining({error:expect.stringContaining('$.baseHash: 未定义字段')})});
      expect(last.stateChanges.some((edit:any)=>['/correction/error','/correction/diagnostics'].includes(edit.path))).toBe(false);
      expect(JSON.stringify(requests[2].messages.at(-1))).not.toContain(wire);
    }
    expect(correction).not.toHaveProperty('baseHash');
    const rejectedJournal=JSON.parse(await readFile(join(directory,'002-review-request.json'),'utf8'));
    const acceptedJournal=JSON.parse(await readFile(join(directory,'003-review-request.json'),'utf8'));
    expect(rejectedJournal.repairBinding).toEqual({submissionId:'001-review',baseHash:sourceHash(wire)});
    expect(acceptedJournal.repairBinding).toEqual(rejectedJournal.repairBinding);
    const raw=JSON.parse(await readFile(join(directory,'001-review-response.json'),'utf8'));expect(raw.rawContent).toBe(wire);
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('an unmatched patch returns source evidence before the corrected exact action is accepted',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const source='const size = 1; // current comment\nreturn size;',sent:{messages:ModelMessage[]}[]=[];
  const original=JSON.stringify({summary:'change size',baseHash:sourceHash(source),patches:[{oldText:'const size = 1; // stale comment',newText:'const size = 2; // current comment'}],pending:[]});
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));const first=sent.length===1;
    const args=first?original:JSON.stringify({edits:[
      {op:'replace',path:'/patches/0/oldText',value:'const size = 1; // current comment'},
    ]});
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
      {id:'patch-'+sent.length,type:'function',function:{name:first?'submit_build_code_revise':'repair_submission',arguments:args}},
    ]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal),input={input:{code:{source,hash:sourceHash(source)}}};let accepted=0;
  const validate=(value:unknown)=>{const action=codeAction(value,source);accepted++;return action;};
  try{
    await expect(session.call('build-code','system',input,validate)).rejects.toBeInstanceOf(ContractError);expect(accepted).toBe(0);
    expect(await session.call('build-code','system',input,validate)).toMatchObject({verdict:'revise',patches:[{oldText:'const size = 1; // current comment',newText:'const size = 2; // current comment'}]});
    expect(accepted).toBe(1);
    const correction=JSON.parse(sent[1]!.messages[1]!.content as string).correction;
    expect(correction.diagnostics).toEqual([{pointer:'/patches/0/oldText',code:'not-found',message:expect.any(String),candidates:expect.arrayContaining([
      expect.objectContaining({anchor:'prefix',source:{startLine:1,endLine:1,text:'const size = 1; // current comment'}}),
    ])}]);
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('a maker retains lookup and source-edit continuity while product review stays independent',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const sent:{messages:ModelMessage[]}[]=[];
  const operations=[
    ['submit_build_code_read',{summary:'confirm update contract',references:['host'],packages:[]}],
    ['submit_build_code_draft',{summary:'complete shared mechanism',source:'const value = 1;\nreturn value;',pending:[]}],
    ['submit_build_code_revise',{summary:'coordinate shared value',baseHash:'one',patches:[{oldText:'const value = 1;',newText:'const value = 2;'}],pending:[]}],
    ['submit_build_code_finish',{summary:'complete',baseHash:'two',observation:{samples:[{time:1,camera:{position:[1,1,1],target:[0,0,0],relativeTo:'world'},reason:'fixture'}]}}],
    ['submit_review_pass',{baseHash:'two'}],
  ] as const;
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));const [name,args]=operations[sent.length-1]!;
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'handwritten mechanism '+sent.length,
      tool_calls:[{id:'call-'+sent.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal);
  try{
    const first={input:{prompt:'handwritten task',code:{hash:'empty',source:'',version:0},details:[]}};
    await session.call('build-code','maker system',first,v=>v);
    const details=[{id:'host',text:'handwritten native interface fact'}];
    await session.call('build-code','maker system',{input:{...first.input,details}},v=>v);
    await session.call('build-code','maker system',{input:{...first.input,details,code:{hash:'one',source:'const value = 1;\nreturn value;',version:1}}},v=>v);
    const complete={input:{...first.input,details,code:{hash:'two',source:'const value = 2;\nreturn value;',version:2}}};
    await session.call('build-code','maker system',complete,v=>v);
    expect(sent.slice(0,4).map(r=>r.messages.length)).toEqual([2,4,6,8]);
    expect(sent[3]!.messages.filter(m=>m.role==='assistant').map(m=>m.reasoning_content)).toEqual(['handwritten mechanism 1','handwritten mechanism 2','handwritten mechanism 3']);
    expect(sent[3]!.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id)).toEqual(['call-1','call-2','call-3']);
    expect(JSON.stringify(sent[3])).toContain('handwritten native interface fact');
    expect(JSON.stringify(sent[3]!.messages.at(-1))).not.toContain('handwritten native interface fact');
    await session.call('review','review system',complete,v=>v,[image]);
    expect(sent[4]!.messages.map(m=>m.role)).toEqual(['system','user']);
    expect(JSON.stringify(sent[4])).not.toContain('handwritten mechanism');
    const journal=JSON.parse(await readFile(join(directory,'004-build-code-request.json'),'utf8'));
    expect(journal.conversation.hash).toBe('two');expect(journal.conversation.messages).toHaveLength(8);
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});

test('independent model makers retain their own lookup dialogue without mixing task decisions',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'dialogue-'));
  const sent:{messages:ModelMessage[]}[]=[];
  const provider=new OpenAICompatibleProvider({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://api.deepseek.com',model:'handwritten',apiKey:'fixture'},async(_url,init)=>{
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'model decision '+sent.length,
      tool_calls:[{id:'model-'+sent.length,type:'function',function:{name:'submit_model_read',arguments:JSON.stringify({summary:'interface lookup',references:['host'],packages:[]})}}]}}]}));
  });
  const session=new AgentSession(directory,provider,new AbortController().signal);
  try{
    await session.call('build-model-a','model system',{input:{task:{id:'a'}}},v=>v);
    await session.call('build-model-b','model system',{input:{task:{id:'b'}}},v=>v);
    await session.call('build-model-a','model system',{input:{task:{id:'a'},details:['answer']}},v=>v);
    expect(sent[1]!.messages.map(m=>m.role)).toEqual(['system','user']);
    expect(sent[2]!.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
    expect(JSON.stringify(sent[2])).toContain('model decision 1');expect(JSON.stringify(sent[2])).not.toContain('model decision 2');
  }finally{if(!relative(root,directory).startsWith('dialogue-'))throw Error('test directory escaped');await rm(directory,{recursive:true,force:true});}
});


test('chapter availability follows actual message bodies through reads, edits and a new task',()=>{
  const library=referenceLibrary({host:'## Interface\nfixture interface',craft:'## Motion\nfixture motion'});
  const bodies=new Map<string,unknown>(),dialogue=new ToolDialogue();
  const state=(source:string)=>({input:{code:{source},references:referenceView(library,[...bodies.values()],'/input/details'),details:[...bodies.values()]}});
  const first=dialogue.prepare('system',state(''),[]);
  dialogue.accept(first,{choices:[{message:{content:null,tool_calls:[call('first')]}}]});
  expect(readChapters(library,['craft:0'],bodies)[0]!.status).toBe('loaded');
  const second=dialogue.prepare('system',state(''),[]);
  const initial=JSON.parse(first.messages[1]!.content as string);
  const restored=applyStateChanges(initial,JSON.parse(second.messages.at(-1)!.content as string).stateChanges) as any;
  expect(restored.input.details[0].text).toBe(library.read(['craft:0'])[0]!.text);
  expect(restored.input.references.provided[0].at).toBe('/input/details/0');
  expect(restored.input.references.catalog.map((c:any)=>c.id)).toEqual(['host:0']);
  dialogue.accept(second,{choices:[{message:{content:null,tool_calls:[call('second')]}}]});
  expect(readChapters(library,['craft:0','host:0'],bodies).map(r=>r.status)).toEqual(['already-provided','loaded']);
  const third=dialogue.prepare('system',state('return {};'),[]);
  const patches=JSON.parse(third.messages.at(-1)!.content as string).stateChanges;
  expect(JSON.stringify(patches)).not.toContain('fixture motion');
  expect(JSON.stringify(third.messages)).toContain('fixture motion');
  const nextState=applyStateChanges(restored,patches) as any;
  expect(nextState.input.details.map((c:any)=>c.id)).toEqual(['craft:0','host:0']);
  const recipient=new ToolDialogue().prepare('new task',state('return {};'),[]);
  expect(JSON.parse(recipient.messages[1]!.content as string).input.details).toEqual(nextState.input.details);
  expect(referenceView(library,[],'/input/details').provided).toEqual([]);
  const changed=referenceLibrary({host:'## Interface\nfixture interface',craft:'## Motion\nchanged motion'});
  expect(referenceView(changed,[...bodies.values()],'/input/details').catalog.map(c=>c.id)).toEqual(['craft:0']);
  expect(readChapters(changed,['craft:0'],bodies)[0]!.status).toBe('loaded');
});
