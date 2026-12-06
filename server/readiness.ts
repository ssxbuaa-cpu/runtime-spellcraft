import {mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {publicConfig} from './config.ts';
import {OpenAICompatibleProvider,type ProviderConfig} from './provider.ts';
import {verifyEnvironment,type Evidence} from './agent/verify.ts';

/** Only a successful local probe is reused, for this server's lifetime. */
export function modelReadiness(config:()=>ProviderConfig,lifetime:AbortSignal,dependencies={
  connect:(value:ProviderConfig,signal:AbortSignal)=>new OpenAICompatibleProvider(value).status(signal),
  environment:async()=>{
    const root='.local/readiness';await mkdir(root,{recursive:true});
    return verifyEnvironment(await mkdtemp(join(root,'startup-')),lifetime);
  },
}){
  let environment:Promise<Evidence>|undefined;
  const probe=()=>{
    if(!environment){
      environment=Promise.resolve().then(()=>dependencies.environment()).catch(error=>({passed:false,error:String(error)})).then(result=>{
        if(!result.passed)environment=undefined;
        return result;
      });
    }
    return environment;
  };
  return async(signal:AbortSignal)=>{
    lifetime.throwIfAborted();signal.throwIfAborted();
    const current=config(),info=publicConfig(current);
    if(info.missing.length)return {...info,connected:false,environmentReady:false,ready:false,error:`尚缺 ${info.missing.join('、')}；${info.service==='deepseek-cloud'?'请填写 Key 并测试连接':'请在 .env.local 配置'}。`};
    const [connection,local]=await Promise.allSettled([Promise.resolve().then(()=>dependencies.connect(current,signal)),probe()]);
    signal.throwIfAborted();lifetime.throwIfAborted();
    const connected=connection.status==='fulfilled';
    const environmentReady=local.status==='fulfilled'&&local.value.passed;
    const errors=[...(!connected?[`模型连接失败：${String(connection.reason instanceof Error?connection.reason.message:connection.reason)}`]:[]),
      ...(!environmentReady?[`本地验证不可用：${local.status==='fulfilled'?local.value.error:String(local.reason)}`]:[])];
    return {...info,connected,environmentReady,ready:connected&&environmentReady,...(errors.length?{error:errors.join('；')}:{})};
  };
}
