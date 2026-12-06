import {expect,test} from 'vitest';
import {mkdir,mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {normalizeLocale,preferredLocale,responseLocale,outputLanguageInstruction} from '../src/i18n/language.ts';
import {messages} from '../src/i18n/messages.ts';
import {translate,translateHost} from '../src/i18n/translate.ts';
import {AgentSession} from '../server/agent/session.ts';
import type {JsonModel} from '../server/provider.ts';

test('language choice separates browser locale, explicit response requests and mixed-language prose',()=>{
  expect(normalizeLocale('zh-TW')).toBe('zh-CN');expect(normalizeLocale('en-GB')).toBe('en');
  expect(preferredLocale(['fr-FR','zh-CN'])).toBe('zh-CN');expect(preferredLocale(['de'])).toBe('en');
  for(const [text,expected] of [
    ['创建光球，用 Three.js 制作。','zh-CN'],['Create a cyan orb named 青龙. It must end within six seconds.','en'],
    ['Create a ring. Respond in Chinese.','zh-CN'],['生成一个光环，用英文回答。','en'],
    ['Make an orb. ```js\n// 中文源码\n```','en'],['123','en'],
  ])expect(responseLocale(text!),text).toBe(expected);
  expect(responseLocale('123','zh-CN')).toBe('zh-CN');
  expect(outputLanguageInstruction('en')).toContain('Preserve JSON keys');
});

test('translations retain all interpolation slots and leave unknown raw data untouched',()=>{
  const slots=(text:string)=>[...text.matchAll(/\{\d+\}/g)].map(match=>match[0]).sort();
  for(const [zh,en] of Object.entries(messages)){expect(en.trim(),zh).not.toBe('');expect(slots(en),zh).toEqual(slots(zh));}
  expect(translate('系统 {0} · 粒子 {1}','en',3,42)).toBe('Systems 3 · Particles 42');
  expect(translateHost('尚缺 DeepSeek API Key；请填写 Key 并测试连接。','en')).toBe('Missing DeepSeek API Key; enter an API key and test the connection.');
  expect(translateHost('Building code (draft 2, static-check fixes pending)','zh-CN')).toBe('持续制作代码（草稿第 2 版，待修正静态检查问题）');
  expect(translateHost('用户自定义原文','en')).toBe('用户自定义原文');
  expect(translate('系统 {0} · 粒子 {1}','zh-CN',3,42)).toBe('系统 3 · 粒子 42');
});

test('all explicit UI translation keys have an English entry',async()=>{
  for(const name of ['Interface','GamePanel','BehaviorPanel']){
    const source=await readFile(`src/ui/${name}.ts`,'utf8');
    for(const match of source.matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g))expect(messages[JSON.parse(match[1]!)],`${name}: ${match[1]}`).toBeDefined();
  }
});

test('model calls and archived requests carry the selected output language without rewriting input',async()=>{
  // Handwritten protocol probe, not a claim about actual model output quality.
  await mkdir('.local/tests',{recursive:true});const directory=await mkdtemp('.local/tests/language-');
  const original={input:{prompt:'Create a cyan orb.',evidence:{quote:'原始证据'}}};
  const model:JsonModel={async complete(system,input,_signal,_images,_output,conversation){
    expect(system).toContain('Output language: English');expect(input).toEqual(original);
    expect(JSON.stringify(conversation)).toContain('原始证据');
    const candidate='{"verdict":"read","summary":"Handwritten lookup","references":[]}';return {candidate,rawContent:candidate,thinking:'',model:'handwritten'};
  }};
  const session=new AgentSession(directory,model,new AbortController().signal);
  await session.call('lookup-design','Handwritten system',original,value=>value);
  const saved=JSON.parse(await readFile(join(directory,'001-lookup-design-request.json'),'utf8'));
  expect(saved.system).toContain('Output language: English');expect(saved.input).toEqual(original);
});
