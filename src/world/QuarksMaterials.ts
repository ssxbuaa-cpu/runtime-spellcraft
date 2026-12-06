import {ShaderLib,ShaderChunk} from 'three';
import type {Material} from 'three';
import {BatchedRenderer,ParticleMeshStandardMaterial,ParticleMeshPhysicsMaterial} from 'three.quarks';
const patched=new WeakSet<Material>();
/** Quarks 0.17.1 embeds an older Three physical shader. Keep its particle transforms,
 * use the installed Three lighting shader, and repair the native transmission UV typo.
 * No global ShaderChunk mutation and no edits to installed dependencies. */
export function adaptQuarksMaterial(material:Material){
  if(patched.has(material)||!(material instanceof ParticleMeshStandardMaterial||material instanceof ParticleMeshPhysicsMaterial))return;
  patched.add(material);const before=material.onBeforeCompile;
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    shader.fragmentShader=ShaderLib.physical.fragmentShader;
    const chunks=ShaderChunk as unknown as Record<string,string>;
    shader.vertexShader=shader.vertexShader
      .replace('#include <tile_vertex>',chunks.tile_vertex!.replaceAll('tileTransform * transmissionMapTransform * vec3( TRANSMISSIONMAP_UV, 1 ) ))','tileTransform * (transmissionMapTransform * vec3( TRANSMISSIONMAP_UV, 1 ) ))').replaceAll('tileTransform * thicknessMapTransform * vec3( THICKNESSMAP_UV, 1 ) ))','tileTransform * (thicknessMapTransform * vec3( THICKNESSMAP_UV, 1 ) ))'))
      .replace('#include <worldpos_vertex>',ShaderChunk.worldpos_vertex.replace('vec4( transformed, 1.0 )','particleMatrix * vec4( transformed, 1.0 )'));
  };
  material.customProgramCacheKey=()=> 'quarks-0.17.1-three-187';material.needsUpdate=true;
}

export class QuarksRenderer extends BatchedRenderer {
  override addSystem(system:import('three.quarks').IParticleSystem){
    super.addSystem(system);
    const batch=this.batches[this.systemToBatchIndex.get(system)!]!;
    for(const material of [batch.material].flat())adaptQuarksMaterial(material);
  }
}
