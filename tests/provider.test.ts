import { expect, test } from 'vitest';
import { GenerationError, UpstreamTruncationError, OpenAICompatibleProvider, parseGenerateRequest,parseResponse,reportedUsage, validateConfig } from '../server/provider.ts';
import { compileProgram } from '../src/runtime/program.ts';
import {quarksComposition} from '../src/runtime/visualExample.ts';
import { resolveConfig, publicConfig, configuration } from '../server/config.ts';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {FormData,Request as HttpRequest} from 'undici';
import {stageSchema} from '../server/agent/schema.ts';

test('lookup disables thinking without changing server allowance or later production effort',async()=>{
  const bodies:any[]=[],config=resolveConfig({},'handwritten-'+randomUUID());
  const provider=new OpenAICompatibleProvider(config,async(_url,init)=>{
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'lookup-fixture',type:'function',function:{name:'submit_build_code_read',arguments:JSON.stringify({summary:'Known fixture contracts',references:[],packages:[]})}}]}}]}));
  });
  const output={name:'submit_build_code',schema:stageSchema('lookup-build-code')!},signal=new AbortController().signal;
  await provider.complete('lookup',{},signal,[],{...output,thinking:'disabled'});
  await provider.complete('production',{},signal,[],output);
  await provider.complete('engineering',{},signal,[],{...output,reasoningEffort:'low'});
  expect(bodies[0].tool_choice).toBe('required');expect(bodies[1].tool_choice).toBe('auto');expect(bodies[2].reasoning_effort).toBe('low');
  expect(bodies[0].thinking).toEqual({type:'disabled'});expect(bodies[0]).not.toHaveProperty('reasoning_effort');
  expect(bodies[1].thinking).toEqual({type:'enabled'});expect(bodies[1].reasoning_effort).toBe('high');
  for(const body of bodies)expect(body.max_tokens).toBe(393216);
});

test('DeepSeek uploads each pixel hash once and reuses file IDs across requests and provider recovery',async()=>{
  const config={...resolveConfig({},'handwritten-'+randomUUID())},signal=new AbortController().signal;
  const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const images=[{label:'first identity',dataUrl},{label:'distinct identity, same pixels',dataUrl}];
  let uploads=0;const bodies:any[]=[];
  const fetcher:ConstructorParameters<typeof OpenAICompatibleProvider>[1]=async(url,init)=>{
    if(url.endsWith('/files')){
      uploads++;expect(init.headers).not.toHaveProperty('Content-Type');expect(init.body).toBeInstanceOf(FormData);
      const form=init.body as FormData;expect(form.get('purpose')).toBe('user_data');
      const encoded=new HttpRequest(url,{method:'POST',body:form});
      expect(encoded.headers.get('content-type')).toContain('multipart/form-data; boundary=');
      expect(await encoded.text()).toContain('name="file"');
      expect(Buffer.from(await (form.get('file') as File).arrayBuffer())).toEqual(Buffer.from(dataUrl.split(',')[1]!,'base64'));
      return new Response(JSON.stringify({id:'file-api-handwritten',expires_at:Date.now()/1000+2592000}));
    }
    const body=JSON.parse(String(init.body));bodies.push(body);
    expect(body.max_tokens).toBe(393216);expect(body.reasoning_effort).toBe('high');
    expect(body.messages[1].content.filter((part:any)=>part.type==='file')).toEqual([{type:'file',file_id:'file-api-handwritten'},{type:'file',file_id:'file-api-handwritten'}]);
    expect(JSON.stringify(body)).not.toContain('base64');
    return new Response(JSON.stringify({choices:[{message:{content:'{}'}}]}));
  };
  const provider=new OpenAICompatibleProvider(config,fetcher);
  const result=await provider.complete('handwritten','input',signal,images);
  await provider.complete('handwritten','next',signal,images);
  const restored=await new OpenAICompatibleProvider(config,fetcher).complete('handwritten','resumed',signal,images);
  expect(uploads).toBe(1);expect(bodies).toHaveLength(3);expect(result.transport!.images.filter(image=>image.uploaded)).toHaveLength(1);
  expect(restored.transport!.images.every(image=>!image.uploaded)).toBe(true);expect(result.transport!.wireBytes).toBeLessThan(result.transport!.inlineBytes);
});

test('reported usage retains exact cache accounting and cumulative stream reports only once',()=>{
  const usage={prompt_tokens:100,completion_tokens:25,total_tokens:125,prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:20,completion_tokens_details:{reasoning_tokens:15}};
  expect(reportedUsage({chunks:[{usage:{...usage,prompt_tokens:90,total_tokens:115,prompt_cache_miss_tokens:10}},{usage}]}))
    .toEqual({promptTokens:100,completionTokens:25,totalTokens:125,cachedPromptTokens:80,uncachedPromptTokens:20,reasoningCompletionTokens:15});
  expect(reportedUsage({usage:{prompt_tokens:100,completion_tokens:25,total_tokens:125,prompt_tokens_details:{cached_tokens:0}}}))
    .toEqual({promptTokens:100,completionTokens:25,totalTokens:125,cachedPromptTokens:0,uncachedPromptTokens:100});
  for(const extra of [{},{prompt_cache_hit_tokens:120},{prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:30},{prompt_cache_hit_tokens:-1},{completion_tokens_details:{reasoning_tokens:30}}]){
    expect(reportedUsage({usage:{prompt_tokens:100,completion_tokens:25,total_tokens:125,...extra}}))
      .toEqual({promptTokens:100,completionTokens:25,totalTokens:125});
  }
  expect(reportedUsage({chunks:[]})).toBeUndefined();
});

test('generation API accepts ability requests and explicitly rejects host game goals',()=>{
  const prompt='向前发射，真实碰撞后爆开';
  expect(parseGenerateRequest({prompt,requestId:'handwritten-request',cast:{casterId:'caster',point:{x:1,y:0,z:2}}})).toEqual({prompt,cast:{casterId:'caster',point:{x:1,y:0,z:2}}});
  for(const entry of ['game','workbench'])expect(parseGenerateRequest({prompt,playerView:{entry}}).playerView).toEqual({entry});
  for(const playerView of [{entry:'trial'},{entry:'game',goal:[1,0,2]},{entry:'game',level:2},null])expect(()=>parseGenerateRequest({prompt,playerView})).toThrow('玩家视角入口');
  for(const field of ['trial','objective','game','goal','previousAttempt'])expect(()=>parseGenerateRequest({prompt,[field]:{status:'failed'}})).toThrow('不接受关卡目标');
  const repair={candidate:JSON.stringify(quarksComposition),originalPrompt:prompt,feedback:'让爆开的火星更明亮'};
  expect(parseGenerateRequest({prompt,repair}).repair).toEqual(repair);
  expect(()=>parseGenerateRequest({prompt,repair:{...repair,feedback:''}})).toThrow('明确的修改意见');
  expect(()=>parseGenerateRequest({prompt,repair:{...repair,originalPrompt:'另一个能力'}})).toThrow('保留原始招式需求');
  expect(()=>parseGenerateRequest({prompt,repair:{...repair,previousAttempt:{status:'failed'}}})).toThrow('明确的修改意见');
});
test('provider isolates reasoning and fenced JSON without treating thought as a program', () => {
  const json=JSON.stringify(quarksComposition);
  const r=parseResponse({choices:[{message:{content:`<think>private</think>\n\`\`\`json\n${json}\n\`\`\``,reasoning_content:'reason'}}]},'test');
  expect(r.thinking).toBe('reasonprivate'); expect(compileProgram(r.candidate).program.version).toBe(4);
  expect(()=>parseResponse({choices:[{message:{content:'<think>unfinished'}}]},'test')).toThrow();
  expect(()=>parseResponse({choices:[{message:{content:'text {}'}}]},'test')).toThrow();
  expect(()=>compileProgram(parseResponse({choices:[{message:{content:'{"eval":"window"}'}}]},'test').candidate)).toThrow();
});
test('local config denies cloud, credentials, redirects and arbitrary URL forwarding', () => {
  for(const baseUrl of ['https://api.deepseek.com/v1','http://example.com','http://127.0.0.1.evil.com','http://user:pass@127.0.0.1/v1']) expect(()=>validateConfig({baseUrl,model:'test'})).toThrow();
});
test('request uses configured model and protocol, carries cancellation, handles status and errors (stub, not live model)', async () => {
  let received: Parameters<NonNullable<ConstructorParameters<typeof OpenAICompatibleProvider>[1]>>[1]|undefined;
  const fetcher: NonNullable<ConstructorParameters<typeof OpenAICompatibleProvider>[1]>=async (url,init)=>{received=init; expect(String(url)).toBe('http://127.0.0.1:1234/v1/chat/completions'); return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(quarksComposition)}}]}));};
  const provider=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234/v1',model:'local-deepseek',apiKey:'test-key'},fetcher);
  const c=new AbortController(); await provider.generate({prompt:'螺旋',cast:{casterId:'private-scene-caster',point:{x:7,y:8,z:9}},layout:{objects:[],caster:[123,456,789]},playerView:{entry:'game'}},c.signal);
  expect(JSON.parse(JSON.parse(received!.body as string).messages[1].content)).toEqual({prompt:'螺旋'});
  for(const key of ['max_tokens','max_completion_tokens','max_output_tokens'])expect(JSON.parse(received!.body as string)).not.toHaveProperty(key);
  expect(received!.signal).toBe(c.signal); expect(received!.redirect).toBe('error'); expect(JSON.parse(received!.body as string).model).toBe('local-deepseek');
  const failing=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234/v1',model:'test'},async()=>new Response('',{status:503}));
  await expect(failing.status(c.signal)).rejects.toThrow('503');
});
test('provider propagates cancellation, preserves large output and rejects upstream truncation', async()=>{
  const cfg={baseUrl:'http://127.0.0.1:1234/v1',model:'test'};
  const c=new AbortController();c.abort();
  const cancelled=new OpenAICompatibleProvider(cfg,async(_url,init)=>{init!.signal!.throwIfAborted();return new Response('{}');});
  await expect(cancelled.status(c.signal)).rejects.toThrow();
  const raw={choices:[{message:{content:JSON.stringify({padding:'x'.repeat(300000)}),reasoning_content:'r'.repeat(30000)}}]};
  const oversized=new OpenAICompatibleProvider(cfg,async()=>new Response(JSON.stringify(raw)));
  const result=await oversized.generate({prompt:'large'},new AbortController().signal);
  expect(result.candidate.length).toBeGreaterThan(300000); expect(result.thinking.length).toBe(30000); expect(result.rawResponse).toEqual(raw);
  expect(()=>parseResponse({choices:[{finish_reason:'length',message:{content:'{}'}}]},'test')).toThrow(/不完整/);
});

test('official mode supplies endpoint and model; submitting only a key no longer needs local fields', () => {
  const config = resolveConfig({ MODEL_PROVIDER: 'deepseek-cloud' }, 'session-secret');
  expect(config.baseUrl).toBe('https://api.deepseek.com'); expect(config.model).toBe('deepseek-flash');
  expect(() => validateConfig(config)).not.toThrow();
  const info=publicConfig(config); expect(info.keyConfigured).toBe(true); expect(info.missing).toEqual([]);
  expect(JSON.stringify(info)).not.toContain('session-secret'); expect(info).not.toHaveProperty('apiKey');
  expect(publicConfig(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'})).missing).toEqual(['DeepSeek API Key']);
});
test('local mode reports missing address/model even with key and never switches to cloud implicitly', () => {
  const config=resolveConfig({MODEL_PROVIDER:'local'},'session-secret');expect(config.service).toBe('local');
  expect(publicConfig(config).missing).toEqual(['服务地址 LOCAL_MODEL_BASE_URL','模型名 LOCAL_MODEL_NAME']);
  expect(()=>resolveConfig({MODEL_PROVIDER:'arbitrary'})).toThrow();
  expect(()=>validateConfig({service:'deepseek-cloud',imageTransport:'inline',baseUrl:'https://example.com',model:'test',apiKey:'secret'})).toThrow(/固定/);
});
test('official generation requests the verified service allowance independently of high thinking', async()=>{
  let sent: Record<string,unknown>={};
  const config=resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'test-key');
  const p=new OpenAICompatibleProvider(config, async(url,init)=>{
    expect(String(url)).toBe('https://api.deepseek.com/chat/completions'); sent=JSON.parse(init!.body as string);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(quarksComposition)}}],usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}}));
  });
  const r=await p.generate({prompt:'up'},new AbortController().signal);
  expect(sent.response_format).toEqual({type:'json_object'});expect(sent.thinking).toEqual({type:'enabled'});expect(sent.reasoning_effort).toBe('high');
  expect(sent.max_tokens).toBe(393216);
  for(const key of ['max_completion_tokens','max_output_tokens'])expect(sent).not.toHaveProperty(key);
  expect(sent).not.toHaveProperty('temperature');expect(sent).not.toHaveProperty('tools');
  expect(r.usage).toEqual({promptTokens:10,completionTokens:20,totalTokens:30});
  expect(sent.stream).toBe(true);expect(sent.stream_options).toEqual({include_usage:true});
});

test('DeepSeek settings validate atomically, keep blank keys and freeze an existing run configuration',()=>{
  const store=configuration({DEEPSEEK_API_KEY:'server-secret'}),original=store.get();
  expect(original).toMatchObject({service:'deepseek-cloud',reasoningEffort:'high'});
  const saved=store.update({key:'  session-secret  ',reasoningEffort:'max'});
  expect(saved).toMatchObject({reasoningEffort:'max',keyConfigured:true});expect(JSON.stringify(saved)).not.toContain('secret');
  expect(store.get().apiKey).toBe('session-secret');expect(original.apiKey).toBe('server-secret');expect(original.reasoningEffort).toBe('high');
  store.update({key:'',reasoningEffort:'low'});expect(store.get().apiKey).toBe('session-secret');
  for(const bad of [{key:'changed',reasoningEffort:'xhigh'},{key:'bad\nkey',reasoningEffort:'max'},{reasoningEffort:'high',baseUrl:'https://elsewhere.invalid'}])expect(()=>store.update(bad)).toThrow();
  expect(store.get()).toMatchObject({apiKey:'session-secret',reasoningEffort:'low'});
});

test('explicit connection test preserves selected effort and the same server allowance through tool continuation',async()=>{
  const sent:any[]=[];
  const provider=new OpenAICompatibleProvider({...resolveConfig({},'fixture'),imageTransport:'inline',reasoningEffort:'max'},async(_url,init)=>{
    const body=JSON.parse(String(init.body));sent.push(body);
    const nonce=body.tools[0].function.parameters.properties.nonce.enum[0];
    return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,reasoning_content:'handwritten continuity',tool_calls:[{id:`probe-${sent.length}`,type:'function',function:{name:'connection_probe',arguments:JSON.stringify({nonce})}}]}}]}));
  });
  await provider.testConnection(new AbortController().signal);
  expect(sent).toHaveLength(2);
  for(const body of sent){expect(body.reasoning_effort).toBe('max');expect(body.max_tokens).toBe(393216);for(const field of ['max_completion_tokens','max_output_tokens'])expect(body).not.toHaveProperty(field);}
  expect(sent[0].messages[1].content.some((part:any)=>part.type==='image_url')).toBe(true);
  expect(sent[1].messages.map((m:any)=>m.role)).toEqual(['system','user','assistant','tool']);
  expect(sent[1].messages[2].reasoning_content).toBe('handwritten continuity');
  expect(sent[1].messages[3].tool_call_id).toBe('probe-1');
});

test('multimodal review sends source text and labeled image bytes in one high-thinking request',async()=>{
  const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  let sent:any;
  const provider=new OpenAICompatibleProvider({...resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'stub'),imageTransport:'inline'},async(_url,init)=>{
    sent=JSON.parse(String(init.body));return new Response(JSON.stringify({choices:[{message:{content:'{}'}}]}));
  });
  const input={program:quarksComposition,evidence:{images:[{file:'frame-1-0.png',time:1.25,view:0}]}};
  await provider.complete('review',input,new AbortController().signal,[{label:'frame-1-0.png · 1.25s · view 0',dataUrl}]);
  expect(sent.messages[1].content).toEqual([{type:'text',text:JSON.stringify(input)},{type:'text',text:'frame-1-0.png · 1.25s · view 0'},{type:'image_url',image_url:{url:dataUrl,detail:'high'}}]);
  expect(sent.reasoning_effort).toBe('high');expect(sent.thinking.type).toBe('enabled');expect(sent.max_tokens).toBe(393216);
});

test('stream assembles split UTF-8, reasoning, content and usage without altering generated code',async()=>{
  const candidate=JSON.stringify(quarksComposition);
  const chunks=[{choices:[{index:0,delta:{reasoning_content:'分析'}}]},
    {choices:[{index:0,delta:{content:candidate.slice(0,21)}}]},
    {choices:[{index:0,delta:{content:candidate.slice(21)},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:2,total_tokens:3}}];
  const bytes=new TextEncoder().encode(': heartbeat\r\n\r\n'+chunks.map(c=>'data: '+JSON.stringify(c)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n');
  const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'test'),async()=>new Response(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(new Uint8Array([byte]));c.close();}}),{headers:{'Content-Type':'text/event-stream'}}));
  const result=await provider.generate({prompt:'test'},new AbortController().signal);
  expect(result.candidate).toBe(candidate);expect(result.thinking).toBe('分析');expect(result.usage?.totalTokens).toBe(3);
  expect((result.rawResponse as {chunks:unknown[]}).chunks).toEqual(chunks);
});

test.each(['','data: [DONE]\n\n'])('stream refuses a candidate without a finish reason even with terminator %s',async ending=>{
  const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'test'),async()=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'{}'}}]})+'\n\n'+ending,{headers:{'Content-Type':'text/event-stream'}}));
  await expect(provider.generate({prompt:'test'},new AbortController().signal)).rejects.toThrow('未完整结束');
});

test.each(['stop','length'])('stream requires DONE after finish %s and rejects truncation',async finish=>{
  const event='data: '+JSON.stringify({choices:[{index:0,delta:{content:'{}'},finish_reason:finish}]})+'\n\n';
  for(const ending of ['', 'data: [DONE]\n\n']){
    const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'test'),async()=>new Response(event+ending,{headers:{'Content-Type':'text/event-stream'}}));
    const pending=provider.generate({prompt:'test'},new AbortController().signal);
    if(finish==='length')await expect(pending).rejects.toBeInstanceOf(UpstreamTruncationError);
    else if(!ending)await expect(pending).rejects.toThrow('未完整结束');
    else expect((await pending).candidate).toBe('{}');
  }
});

test('an explicit upstream length remains truncation when transport breaks before DONE, with its reported usage retained',async()=>{
  const usage={prompt_tokens:10,completion_tokens:20,total_tokens:30};let sent=false;
  const event='data: '+JSON.stringify({choices:[{index:0,delta:{reasoning_content:'handwritten partial thought'},finish_reason:'length'}],usage})+'\n\n';
  const body=new ReadableStream({pull(controller){if(!sent){sent=true;controller.enqueue(new TextEncoder().encode(event));}else controller.error(new Error('handwritten connection closed'));}});
  const provider=new OpenAICompatibleProvider(resolveConfig({MODEL_PROVIDER:'deepseek-cloud'},'test'),async()=>new Response(body,{headers:{'Content-Type':'text/event-stream'}}));
  const error=await provider.generate({prompt:'handwritten'},new AbortController().signal).catch(error=>error);
  expect(error).toBeInstanceOf(UpstreamTruncationError);expect(error.retryable).toBe(false);
  expect(reportedUsage(error.rawResponse)).toEqual({promptTokens:10,completionTokens:20,totalTokens:30});
});

test('a terminated response is a transport failure, never a candidate or an automatic retry',async()=>{
  let calls=0;
  const provider=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234',model:'stub'},async()=>{
    calls++;
    return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"choices":'));controller.error(new TypeError('terminated'));}}));
  });
  const error=await provider.generate({prompt:'test'},new AbortController().signal).catch(e=>e);
  expect(error).toBeInstanceOf(GenerationError);expect(error.message).toContain('传输中断');
  expect(error.rawResponse).toEqual({stage:'transport',phase:'response-body',message:'terminated'});expect(calls).toBe(1);
  expect(error.retryable).toBe(true); // The journaled session owns retries, not the transport.
});

test.each([400,401,402,403,408,429,500,502,503,504])('HTTP %s is classified for session retries and honors Retry-After',async status=>{
  const provider=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234',model:'stub'},async()=>new Response('failure',{status,headers:{'retry-after':'45'}}));
  const error=await provider.complete('system',{},new AbortController().signal).catch(e=>e);
  expect(error.retryable).toBe([408,429,500,502,503,504].includes(status));expect(error.retryAfterMs).toBe(45000);
});

test('upstream context rejection is actionable without exposing the raw response in the UI',async()=>{
  const body=JSON.stringify({error:{message:"This model's maximum context length is 1048576 tokens. However, your messages resulted in 1092113 tokens.",detail:'private-provider-detail'}});
  const provider=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234',model:'stub'},async()=>new Response(body,{status:400}));
  const error=await provider.complete('system',{},new AbortController().signal).catch(e=>e);
  expect(error.message).toContain('服务端上下文容量超限');expect(error.message).not.toContain('private-provider-detail');
  expect(error.retryable).toBe(false);expect(error.rawResponse.body).toBe(body);
});

test('malformed service JSON is distinguished from a valid service response containing invalid generated code',async()=>{
  const provider=new OpenAICompatibleProvider({baseUrl:'http://127.0.0.1:1234',model:'stub'},async()=>new Response('{'));
  const error=await provider.generate({prompt:'test'},new AbortController().signal).catch(e=>e);
  expect(error.rawResponse.stage).toBe('protocol');expect(error.message).toContain('未获得候选代码');
  expect(()=>parseResponse({choices:[{message:{content:'not JSON'}}]},'stub')).toThrow('最终回答不是单个有效 JSON 程序');
});

test('actual HTTP transport works with its dispatcher and cancellation aborts an open response',async()=>{
  let streaming=false,ready:()=>void=()=>{};
  const server=createServer((_req,res)=>{
    res.setHeader('content-type','application/json');
    if(streaming){res.write('{');ready();}else res.end(JSON.stringify({data:[{id:'fixture'}]}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address||typeof address==='string')throw Error('missing address');
  const provider=new OpenAICompatibleProvider({baseUrl:`http://127.0.0.1:${address.port}`,model:'fixture'});
  try{
    expect(await provider.status(new AbortController().signal)).toBe('fixture');streaming=true;
    const controller=new AbortController(),started=new Promise<void>(resolve=>{ready=resolve;});
    const pending=provider.status(controller.signal);const rejection=expect(pending).rejects.toThrow();
    await started;controller.abort(new Error('manual HTTP cancellation'));await rejection;
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
