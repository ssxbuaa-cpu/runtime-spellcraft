import { mkdir, writeFile } from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import { AgentSession } from './server/agent/session.ts';
import { runAgent } from './server/agent/agent.ts';
import { GenerationError } from './server/provider.ts';
import { defineConfig, loadEnv } from 'vite';
import { OpenAICompatibleProvider,parseGenerateRequest } from './server/provider.ts';
import { configuration, publicConfig } from './server/config.ts';
import {RecordUploads} from './server/recordStream.ts';
import {lastGeneration,savedSpells,removeSavedSpell} from './server/generationHistory.ts';
import {modelReadiness} from './server/readiness.ts';
import {documentation} from './scripts/documentation.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['MODEL_PROVIDER', 'LOCAL_MODEL_', 'DEEPSEEK_']);
  const settings=configuration(env),config=settings.get;
  let busy = false;
  let progress={stage:'空闲',calls:0};
  let currentExperiment:{session:AgentSession;recordId:string;requestId?:string}|undefined;
  return { build:{target:'esnext',rolldownOptions:{input:{app:fileURLToPath(new URL('./index.html',import.meta.url))}}}, server: { host: '127.0.0.1', strictPort: true, hmr:mode!=='test',watch:{ignored:['**/.local/**']} }, preview: { host: '127.0.0.1' }, plugins: [documentation(),{ name: 'local-model-verification', configureServer(server) {
    const lifetime=new AbortController(),readiness=modelReadiness(config,lifetime.signal);
    server.httpServer?.once('close',()=>lifetime.abort());
    // Disable Node's request/header deadlines before the middleware sees a request.
    if(server.httpServer){
      if('requestTimeout' in server.httpServer)server.httpServer.requestTimeout=0;
      if('headersTimeout' in server.httpServer)server.httpServer.headersTimeout=0;
      server.httpServer.setTimeout(0);
    }
    const uploads=new RecordUploads('.local/experiments');server.httpServer?.once('close',()=>void uploads.dispose());
    server.middlewares.use('/api/model', async (req, res) => {
      req.setTimeout(0);res.setTimeout(0);
      res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
      const reply = (code: number, data: unknown) => { res.statusCode = code; res.end(JSON.stringify(data)); };
      const host = req.headers.host ?? '';
      if (!/^127\.0\.0\.1:\d+$/.test(host) || (req.headers.origin && req.headers.origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') { reply(403, { error: '只接受本机同源请求' }); return; }
      const controller = new AbortController();
      res.on('close', () => { if (!res.writableEnded) controller.abort(new Error('请求已取消')); });
      let acquired = false;
      let session:AgentSession|undefined;
      let recordId: string | undefined; let generationRequest: unknown;
      const save = async (suffix: string, data: unknown) => { await mkdir('.local/experiments', {recursive:true}); await writeFile(`.local/experiments/${recordId}-${suffix}.json`, JSON.stringify(data,null,2)); };
      try {
        if (req.method === 'GET' && req.url === '/config') { reply(200, publicConfig(config())); return; }
        if (req.method === 'GET' && req.url === '/last-generation') { reply(200, await lastGeneration('.local/experiments')); return; }
        if (req.method === 'GET' && req.url === '/spells') { reply(200,{spells:await savedSpells('.local/experiments')});return; }
        if (req.method === 'GET' && req.url === '/progress') { reply(200,{busy,...progress,...(currentExperiment?{recordId:currentExperiment.recordId,requestId:currentExperiment.requestId,...currentExperiment.session.snapshot(),retries:[...currentExperiment.session.retries.values()],calls:currentExperiment.session.totals.calls}:{})});return; }
        if (req.method === 'GET' && req.url === '/status') {
          reply(200,await readiness(controller.signal));return;
        }
        const route=new URL(req.url??'/',`http://${host}`);
        if (req.method !== 'POST' || !['/generate', '/config', '/connection-test', '/record','/spells/remove','/record-stream/start','/record-stream/chunk','/record-stream/finish','/record-stream/abort'].includes(route.pathname)) { reply(404, { error: '模型接口仅在 npm run dev 可用' }); return; }
        if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('需要 JSON 请求');
        let body = ''; for await (const chunk of req) body += chunk.toString();
        const input = JSON.parse(body);
        if(route.pathname==='/spells/remove'){await removeSavedSpell('.local/experiments',input.recordId);reply(200,{removed:true});return;}
        if(route.pathname==='/record-stream/start'){reply(200,{token:await uploads.start(input.recordId,input.metadata)});return;}
        if(route.pathname==='/record-stream/chunk'){await uploads.append(route.searchParams.get('token')??'',Number(route.searchParams.get('sequence')),input);reply(200,{saved:true});return;}
        if(route.pathname==='/record-stream/finish'){await uploads.finish(input.token);reply(200,{saved:true});return;}
        if(route.pathname==='/record-stream/abort'){await uploads.abort(input.token);reply(200,{aborted:true});return;}
        if (req.url === '/record') {
          if (!/^experiment-[0-9]+-[a-z0-9]+$/.test(input.recordId)) throw new Error('无效记录 ID');
          recordId = input.recordId; await save('execution',input.record); reply(200,{saved:true}); return;
        }
        if (busy) { reply(429, { error: '已有模型请求，请等待或取消' }); return; }
        if(req.url==='/config'){reply(200,settings.update(input));return;}
        if(req.url==='/connection-test'){
          const current=config();busy=true;acquired=true;
          const status=await readiness(controller.signal);
          if(!status.ready){reply(200,status);return;}
          await new OpenAICompatibleProvider(current).testConnection(controller.signal);
          reply(200,{...status,capabilitiesVerified:true});return;
        }
        const request=parseGenerateRequest(input);
        const current=config(),provider = new OpenAICompatibleProvider(current); busy = true; acquired = true;
        recordId = `experiment-${Date.now()}-${Math.random().toString(36).slice(2,8)}`; generationRequest = request;
        session=new AgentSession(`.local/experiments/${recordId}-agent`,provider,controller.signal);
        currentExperiment={session,recordId,requestId:input.requestId};progress={stage:'开始制作',calls:0};
        const modelSettings={service:current.service,model:current.model,reasoningEffort:current.reasoningEffort};
        await save('request',{request,workflow:'agent',modelSettings});
        const result = await runAgent(session,request.prompt,current.model,{cast:request.cast,layout:request.layout,playerView:request.playerView,repair:request.repair,progress:stage=>{progress={stage,calls:session!.totals.calls};}});
        await save('response',{...result,modelSettings}); reply(200, {...result,modelSettings,recordId});
      } catch (e) {
        const failure={recordId,...(session?session.finish():{}),status:controller.signal.aborted?'cancelled':'failed',error:controller.signal.aborted?String(controller.signal.reason):(e as Error).message};
        // Raw provider streams stay in the journal; the UI needs the outcome and statistics.
        if (recordId && generationRequest) await save('failure',{request:generationRequest,...failure,...(e instanceof GenerationError?{rawResponse:e.rawResponse}:{})});
        if(acquired&&recordId)progress={...progress,stage:controller.signal.aborted?'已取消':'制作失败'};
        if(!res.destroyed)reply(400,failure); }
      finally { if (acquired) {busy = false;if(recordId)progress={...progress,stage:controller.signal.aborted?'已取消':progress.stage};} }
    });
  } }] };
});
