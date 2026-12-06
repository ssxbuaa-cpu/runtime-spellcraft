import type {SavedSpell} from '../../server/generationHistory.ts';
import {demoSpells} from './demoSpells.ts';

/** Offline teaching abilities, explicitly handwritten and never sent as agent examples. */
export const builtinSpells:readonly SavedSpell[]=demoSpells.map(({id,program,prompt})=>({
  recordId:`builtin-${id}`,name:program.name,prompt,candidate:JSON.stringify(program),
  model:'手写试玩示范',
  agent:{status:'needs-review',reason:'手写试玩示范，用于体验施法与物理交互；不是模型生成结果，也不代表 agent 的生成质量。'},
}));
