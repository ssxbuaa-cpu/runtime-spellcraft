import type { ProviderConfig } from './provider.ts';

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';
// Official Chat Completions maximum, verified 2026-12-04. Independent of effort.
export const DEEPSEEK_OUTPUT_ALLOWANCE = 393216;
export const THINKING_EFFORTS = ['low','high','max'] as const;
export type ThinkingEffort = typeof THINKING_EFFORTS[number];
export function thinkingEffort(value:unknown):ThinkingEffort {
  if(!THINKING_EFFORTS.includes(value as ThinkingEffort))throw Error('思考强度只支持 low、high、max');
  return value as ThinkingEffort;
}

export function resolveConfig(env: Record<string, string | undefined>, sessionKey?: string): ProviderConfig {
  if (!env.MODEL_PROVIDER || env.MODEL_PROVIDER === 'deepseek-cloud') return {
    service: 'deepseek-cloud', baseUrl: DEEPSEEK_BASE_URL,
    model: env.DEEPSEEK_MODEL?.trim() || DEEPSEEK_DEFAULT_MODEL,
    apiKey: sessionKey || env.DEEPSEEK_API_KEY,
    reasoningEffort: thinkingEffort(env.DEEPSEEK_REASONING_EFFORT?.trim() || 'high'),
  };
  if (env.MODEL_PROVIDER && env.MODEL_PROVIDER !== 'local') throw new Error('MODEL_PROVIDER 只支持 local 或 deepseek-cloud');
  return { service: 'local', baseUrl: env.LOCAL_MODEL_BASE_URL?.trim() || '', model: env.LOCAL_MODEL_NAME?.trim() || '', apiKey: sessionKey || env.LOCAL_MODEL_API_KEY };
}

/** UI overrides live only in this server process, never in process.env or logs. */
export function configuration(env:Record<string,string|undefined>){
  let current=resolveConfig(env);
  return {
    get:()=>({...current}),
    update(value:unknown){
      if(!value||typeof value!=='object'||Array.isArray(value))throw Error('需要配置对象');
      const input=value as Record<string,unknown>;
      if(Object.keys(input).some(key=>!['key','reasoningEffort'].includes(key)))throw Error('未定义的配置字段');
      if(current.service!=='deepseek-cloud')throw Error('此配置入口仅用于 DeepSeek 云服务');
      const effort=thinkingEffort(input.reasoningEffort);
      if(input.key!==undefined&&(typeof input.key!=='string'||/[\r\n]/.test(input.key)))throw Error('请输入有效的 Key');
      current={...current,reasoningEffort:effort,...(typeof input.key==='string'&&input.key.trim()?{apiKey:input.key.trim()}:{})};
      return publicConfig(current);
    },
  };
}

// Never return the secret, its prefix, or any headers to the browser.
export function publicConfig(config: ProviderConfig) {
  const missing: string[] = [];
  if (!config.baseUrl) missing.push('服务地址 LOCAL_MODEL_BASE_URL');
  if (!config.model) missing.push('模型名 LOCAL_MODEL_NAME');
  if (config.service === 'deepseek-cloud' && !config.apiKey?.trim()) missing.push('DeepSeek API Key');
  return { service: config.service ?? 'local', label: config.service === 'deepseek-cloud' ? 'DeepSeek 官方云 API（按量计费）' : '本机模型服务', baseUrl: config.baseUrl, model: config.model, reasoningEffort:config.reasoningEffort??'high', ...(config.service==='deepseek-cloud'?{outputAllowance:DEEPSEEK_OUTPUT_ALLOWANCE}:{}), keyConfigured: !!config.apiKey?.trim(), missing };
}
