import type {Evidence} from './verify.ts';
import {playerView,type PlayerViewSelection} from '../../src/rendering/playerView.ts';

/** Eligibility is not a visual-quality verdict. Only host-authored current
 * player pixels may support one; diagnostic/historical images cannot. */
export function hasCurrentPlayerEvidence(evidence:Evidence,hash:string,selection?:PlayerViewSelection){
  if(evidence.sourceHash!==hash||evidence.artifactHash!==hash)return false;
  // Construction captures now include real player framing for author feedback,
  // but the engineering result still cannot stand in for formal acceptance.
  if((evidence.experiment as {evidenceUse?:string}|undefined)?.evidenceUse==='diagnostic-only')return false;
  const scene=evidence.scene as {id?:string}|undefined;
  const expected=playerView(selection);
  return Array.isArray(evidence.images)&&evidence.images.some(image=>
    image&&image.role==='player'&&!image.diagnostic&&image.sourceHash===hash&&image.artifactHash===hash&&
    typeof scene?.id==='string'&&image.sceneId===scene.id&&
    JSON.stringify(image.view)===JSON.stringify(expected)&&
    Number.isFinite(image.time)&&image.time>=0&&Number.isFinite(image.requestedTime)&&image.requestedTime>=0);
}
