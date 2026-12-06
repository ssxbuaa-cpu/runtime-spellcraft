import {expect,test,vi} from 'vitest';
import {modelReadiness} from '../server/readiness.ts';
import {resolveConfig} from '../server/config.ts';

const config=()=>resolveConfig({MODEL_PROVIDER:'deepseek-cloud',DEEPSEEK_API_KEY:'test-secret'});
test('opening pages verifies the saved model and shares a successful local probe without exposing credentials',async()=>{
  const connect=vi.fn(async()=> 'deepseek-flash'),environment=vi.fn(async()=>({passed:true}));
  const signal=new AbortController().signal,check=modelReadiness(config,signal,{connect,environment});
  const results=await Promise.all([check(signal),check(signal)]);
  expect(results.every(result=>result.ready&&result.connected&&result.environmentReady)).toBe(true);
  expect(environment).toHaveBeenCalledTimes(1);expect(connect).toHaveBeenCalledTimes(2);
  expect(connect.mock.calls[0]).toEqual([config(),signal]);
  expect(JSON.stringify(results)).not.toContain('test-secret');
  await check(signal);expect(environment).toHaveBeenCalledTimes(1);
});
test('a connected model cannot hide a denied local process and failed probes are retried',async()=>{
  const environment=vi.fn().mockResolvedValueOnce({passed:false,error:'spawn EPERM'}).mockResolvedValue({passed:true});
  const signal=new AbortController().signal,check=modelReadiness(config,signal,{connect:async()=> 'deepseek-flash',environment});
  expect(await check(signal)).toMatchObject({connected:true,environmentReady:false,ready:false,error:expect.stringContaining('spawn EPERM')});
  expect(await check(signal)).toMatchObject({connected:true,environmentReady:true,ready:true});
  expect(environment).toHaveBeenCalledTimes(2);
});
test('connection failures recover without rerunning a healthy local environment',async()=>{
  const connect=vi.fn().mockRejectedValueOnce(new Error('HTTP 401')).mockResolvedValue('deepseek-flash');
  const environment=vi.fn(async()=>({passed:true})),signal=new AbortController().signal;
  const check=modelReadiness(config,signal,{connect,environment});
  expect(await check(signal)).toMatchObject({ready:false,connected:false,environmentReady:true,error:expect.stringContaining('HTTP 401')});
  expect(await check(signal)).toMatchObject({ready:true});expect(environment).toHaveBeenCalledTimes(1);
});
test('missing saved configuration starts neither network nor browser work, and shutdown cancels checks',async()=>{
  const connect=vi.fn(),environment=vi.fn(),controller=new AbortController();
  const check=modelReadiness(()=>resolveConfig({MODEL_PROVIDER:'deepseek-cloud'}),controller.signal,{connect,environment});
  expect(await check(controller.signal)).toMatchObject({ready:false,connected:false,missing:['DeepSeek API Key']});
  expect(connect).not.toHaveBeenCalled();expect(environment).not.toHaveBeenCalled();
  controller.abort();await expect(check(new AbortController().signal)).rejects.toThrow();
});
