import {LOOKUP_PROMPT} from '../../server/agent/prompts.ts';
import type {JsonModel} from '../../server/provider.ts';

/** Handwritten orchestration fixtures already know their fixed source and ABI.
 * This records the real lookup boundary without pretending to consult a model. */
export function withKnownFixtureContracts(model:JsonModel):JsonModel{
  return {...model,async complete(...args){
    if(!args[0].startsWith(LOOKUP_PROMPT))return model.complete(...args);
    const output=args[4]!;
    if(output.thinking!=='disabled')throw Error('Lookup must disable thinking independently of production effort');
    const value={verdict:'read',summary:'Handwritten fixture uses already supplied contracts',references:[],...(output.schema.properties?.packages?{packages:[]}:{} )};
    const candidate=JSON.stringify(value);
    return {candidate,rawContent:candidate,rawResponse:{handwrittenFixture:true},thinking:'',model:'handwritten'};
  }};
}
