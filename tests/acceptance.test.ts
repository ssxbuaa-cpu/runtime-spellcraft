import {expect,test} from 'vitest';
import {hasCurrentPlayerEvidence} from '../server/agent/acceptance.ts';
import {playerView,type PlayerViewSelection} from '../src/rendering/playerView.ts';

// Handwritten metadata fixtures verify evidence eligibility only. Actual PNG
// validation and browser rendering are tested separately; this is not a visual
// quality classifier and these objects are not model response artifacts.
const fixture=(selection?:PlayerViewSelection)=>({passed:true,sourceHash:'current-source',artifactHash:'current-source',scene:{id:'current-scene'},images:[{
  file:'frame-1.png',role:'player',sourceHash:'current-source',artifactHash:'current-source',sceneId:'current-scene',view:playerView(selection),time:1,requestedTime:1,
}]});

test('eligible player evidence binds the source, artifact, scene, view protocol and actual sample time',()=>{
  const evidence=fixture();
  expect(hasCurrentPlayerEvidence(evidence,'current-source')).toBe(true);
  expect(hasCurrentPlayerEvidence(evidence,'different-source')).toBe(false);
  for(const change of [
    {sourceHash:'old-source'},
    {artifactHash:'old-artifact'},
    {scene:{id:'different-scene'}},
    {scene:undefined},
    {images:[]},
    {images:[null]},
    {experiment:{evidenceUse:'diagnostic-only'}},
  ])expect(hasCurrentPlayerEvidence({...evidence,...change},'current-source')).toBe(false);
  for(const change of [
    {role:'diagnostic'},
    {diagnostic:{systems:[0]}},
    {sourceHash:'old-source'},
    {artifactHash:'old-artifact'},
    {sceneId:'other-scene'},
    {time:NaN},
    {time:-1},
    {requestedTime:Infinity},
    {requestedTime:-1},
    {view:{...playerView(),protocol:'old-protocol'}},
    {view:{...playerView(),projection:{...playerView().projection,fov:10}}},
    {view:undefined},
  ])expect(hasCurrentPlayerEvidence({...evidence,images:[{...evidence.images[0]!,...change}]},'current-source')).toBe(false);
});

test('game and workbench views cannot validate each other',()=>{
  const selection:PlayerViewSelection={entry:'game'};
  const evidence=fixture(selection);
  expect(hasCurrentPlayerEvidence(evidence,'current-source',selection)).toBe(true);
  expect(hasCurrentPlayerEvidence(evidence,'current-source')).toBe(false);
  expect(hasCurrentPlayerEvidence(fixture(),'current-source',selection)).toBe(false);
});
