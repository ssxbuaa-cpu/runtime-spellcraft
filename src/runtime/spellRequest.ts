import {compileProgram} from './program.ts';

/** A repair changes the user's ability, never a level's solution. */
export interface SpellRepairRequest {candidate:string;originalPrompt:string;feedback:string}
export function parseSpellRepairRequest(value:unknown):SpellRepairRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('无效招式修复请求');
  const request=value as Record<string,unknown>;
  if(Object.keys(request).some(key=>!['candidate','originalPrompt','feedback'].includes(key))||
    typeof request.candidate!=='string'||typeof request.originalPrompt!=='string'||!request.originalPrompt.trim()||
    typeof request.feedback!=='string'||!request.feedback.trim())throw Error('修复需要原招式、原始需求和明确的修改意见');
  compileProgram(request.candidate);
  return structuredClone(request) as unknown as SpellRepairRequest;
}
