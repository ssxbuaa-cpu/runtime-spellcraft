import {Box3,Vector3,Matrix4,Quaternion,OrthographicCamera,Texture,Color} from 'three';
import type {Material,Object3D} from 'three';
import type {ParticleSystem,Particle,BatchedRenderer} from 'three.quarks';
import {Viewport} from '../rendering/Viewport.ts';
import {PLAYER_FRAME,PLAYER_RENDERING,playerView,type PlayerViewSelection} from '../rendering/playerView.ts';
import {Playground} from '../world/Playground.ts';
import {VisualEffects} from '../world/VisualEffects.ts';
import {Runtime,FIXED_STEP} from './Runtime.ts';
import {geometryFacts} from './geometryFacts.ts';
import type {Program} from './program.ts';
import {parseSceneLayout,type CastContext,type SceneLayout} from '../world/scene.ts';
import type {Camera,Scenario,Diagnostic} from '../../server/agent/contracts.ts';

interface InvalidValue {field:string;particle?:number;value:(number|string)[]}
/** A native emitter's optional instrumentation remains distinct from host facts.
 * Reject non-JSON data without invoking getters/toJSON or losing NaN to null. */
export function probeMeasurement(value:unknown){
  const ancestors=new Set<object>();
  function copy(value:unknown,path:string):unknown{
    if(value===null||typeof value==='string'||typeof value==='boolean')return value;
    if(typeof value==='number'&&Number.isFinite(value))return value;
    if(!value||typeof value!=='object')throw Error(`${path}: expected finite JSON, received ${String(value)}`);
    if(ancestors.has(value))throw Error(`${path}: cyclic measurement`);
    if(!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error(`${path}: expected a plain JSON object`);
    ancestors.add(value);
    try{
      const fields=Object.getOwnPropertyDescriptors(value),keys=Array.isArray(value)?Array.from({length:value.length},(_,index)=>String(index)):Object.keys(value);
      const entries=keys.map(key=>{
        const descriptor=fields[key];if(!descriptor||!('value' in descriptor))throw Error(`${path}.${key}: missing value or accessor`);
        return [key,copy(descriptor.value,`${path}.${key}`)] as const;
      });
      return Array.isArray(value)?entries.map(([,item])=>item):Object.fromEntries(entries);
    }finally{ancestors.delete(value);}
  }
  try{return {kind:'generated-measurement' as const,value:copy(value,'probe')};}
  catch(error){return {kind:'generated-measurement' as const,error:error instanceof Error?error.message:String(error)};}
}

/** Display-referred pixels, including the background; descriptive, never a gate. */
export function pixelStatistics(data:Uint8ClampedArray){
  const pixels=data.length/4,meanRGB=[0,0,0];let saturation=0,nearWhite=0;
  for(let offset=0;offset<data.length;offset+=4){
    const r=data[offset]!,g=data[offset+1]!,b=data[offset+2]!,max=Math.max(r,g,b),min=Math.min(r,g,b);
    meanRGB[0]!+=r;meanRGB[1]!+=g;meanRGB[2]!+=b;
    saturation+=max?(max-min)/max:0;
    if(min>=230)nearWhite++;
  }
  return {space:'display sRGB, 8-bit canvas RGB after rendering',scope:'whole raster including scene/background; diagnostic only',pixels,
    meanRGB:meanRGB.map(value=>pixels?value/pixels:0),meanSaturation:pixels?saturation/pixels:0,nearWhiteFraction:pixels?nearWhite/pixels:0,
    definitions:{saturation:'HSV (max(R,G,B)-min(R,G,B))/max(R,G,B); black=0',nearWhite:'R>=230 && G>=230 && B>=230'}};
}
/** Exact 8-bit differences of two renders at the same simulation instant.
 * This measures a rendering contribution, not a semantic object segmentation. */
export function foregroundPixelStatistics(composite:Uint8ClampedArray,background:Uint8ClampedArray,width:number,height:number){
  if(composite.length!==background.length||composite.length!==width*height*4)throw Error('paired raster dimensions differ');
  let changedPixels=0,saturation=0,achromaticPixels=0,left=width,top=height,right=-1,bottom=-1;
  const meanRGB=[0,0,0],backgroundRGB=[0,0,0],hueBins=Array<number>(12).fill(0);
  for(let offset=0;offset<composite.length;offset+=4){
    if([0,1,2].every(channel=>composite[offset+channel]===background[offset+channel]))continue;
    changedPixels++;const index=offset/4,x=index%width,y=Math.floor(index/width);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    const r=composite[offset]!,g=composite[offset+1]!,b=composite[offset+2]!,max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
    for(let channel=0;channel<3;channel++){meanRGB[channel]!+=composite[offset+channel]!;backgroundRGB[channel]!+=background[offset+channel]!;}
    saturation+=max?delta/max:0;
    if(!delta)achromaticPixels++;else{
      const hue=((max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4)*60+360)%360;
      hueBins[Math.floor(hue/30)]!++;
    }
  }
  return {space:'display sRGB, 8-bit canvas RGB',scope:'pixels changed by hiding the currently visible spell systems at the same simulation instant',
    raster:{width,height},changedPixels,coverage:changedPixels/(width*height),
    bounds:changedPixels?{left,top,right,bottom,width:right-left+1,height:bottom-top+1}:null,
    meanRGB:changedPixels?meanRGB.map(value=>value/changedPixels):null,backgroundMeanRGB:changedPixels?backgroundRGB.map(value=>value/changedPixels):null,
    meanSaturation:changedPixels?saturation/changedPixels:null,hueBins,achromaticPixels,
    definitions:{mask:'any RGB channel differs; no semantic/quality threshold',hueBins:'HSV counts in [0,30), [30,60), … [330,360) degrees; achromatic separate'},
    note:'Includes blending, occlusion and sparse particles; not a material color, main-shape mask, world size or aesthetic verdict. Zero difference does not prove that no world interaction occurred.'};
}
const particlePosition=(system:ParticleSystem,particle:Particle)=>{
  const position=new Vector3().copy(particle.position);
  return system.worldSpace?position:position.applyMatrix4((particle.parentMatrix??system.emitter.matrixWorld) as Matrix4);
};
/** Match native SpriteBatch's independent position, rotation and size channels.
 * A subparticle parentMatrix does not also scale the particle's mesh size. */
function particleMeshMatrix(system:ParticleSystem,particle:Particle){
  const rotation=particle.rotation&&typeof particle.rotation!=='number'?new Quaternion().copy(particle.rotation):new Quaternion();
  const size=new Vector3().copy(particle.size);
  if(!system.worldSpace){
    const parentRotation=new Quaternion();
    if(particle.parentMatrix)parentRotation.setFromRotationMatrix(particle.parentMatrix as unknown as Matrix4);
    else{
      const scale=new Vector3();system.emitter.matrixWorld.decompose(new Vector3(),parentRotation,scale);
      size.multiply(new Vector3(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z)));
    }
    rotation.premultiply(parentRotation);
  }
  return new Matrix4().compose(particlePosition(system,particle),rotation,size);
}

/** Deduplicated measured resources. System references identify the actual shared
 * batch, not an assumption that a requested material survived native batching. */
export function renderEvidenceSampler(renderer:BatchedRenderer){
  type State=Record<string,unknown>;
  const resources={materials:[] as State[],textures:[] as State[],environments:[] as State[]};
  const registries={materials:new Map<object,Map<string,string>>(),textures:new Map<object,Map<string,string>>(),environments:new Map<object,Map<string,string>>()};
  const batches=new Map<object,string>(),textureVersions=new Map<string,number>();
  function intern(kind:keyof typeof resources,identity:object,state:State){
    const registry=registries[kind];let states=registry.get(identity);if(!states){states=new Map();registry.set(identity,states);}
    const key=JSON.stringify(state),existing=states.get(key);if(existing)return existing;
    const id=`${kind}-${resources[kind].length+1}`,objectId=`${kind}-object-${[...registry.keys()].indexOf(identity)+1}`;
    states.set(key,id);resources[kind].push({id,identity:objectId,...JSON.parse(key)});return id;
  }
  const finite=(value:number)=>Number.isFinite(value)?value:String(value);
  function texture(texture:Texture){
    const dimensions=(image:unknown)=>image&&typeof image==='object'?Object.fromEntries(['width','height','depth'].filter(key=>typeof (image as Record<string,unknown>)[key]==='number').map(key=>[key,(image as Record<string,unknown>)[key]])):null;
    const id=intern('textures',texture,{name:texture.name,type:texture.type,format:texture.format,internalFormat:texture.internalFormat,colorSpace:texture.colorSpace,
      dimensions:Array.isArray(texture.image)?texture.image.map(dimensions):dimensions(texture.image),channel:texture.channel,
      minFilter:texture.minFilter,magFilter:texture.magFilter,wrapS:texture.wrapS,wrapT:texture.wrapT,anisotropy:texture.anisotropy,
      flipY:texture.flipY,premultiplyAlpha:texture.premultiplyAlpha,generateMipmaps:texture.generateMipmaps,matrix:texture.matrix.toArray()});
    textureVersions.set(id,texture.version);return id;
  }
  function uniform(value:unknown):unknown{
    if(value instanceof Texture)return {texture:texture(value)};
    if(typeof value==='number')return finite(value);
    if(value===null||typeof value==='boolean'||typeof value==='string')return value;
    if(value instanceof Color)return {linearRGB:value.toArray()};
    if(value&&typeof value==='object'&&'toArray' in value&&typeof value.toArray==='function')return value.toArray().map(finite);
    return {kind:Array.isArray(value)?'array':typeof value,...(Array.isArray(value)?{length:value.length}:{})};
  }
  function material(material:Material){
    const data=material as unknown as Record<string,unknown>,properties:State={};
    for(const key of ['type','name','visible','opacity','transparent','blending','blendSrc','blendDst','blendEquation','blendSrcAlpha','blendDstAlpha','blendEquationAlpha','premultipliedAlpha','depthWrite','depthTest','alphaTest','side','forceSinglePass','toneMapped','vertexColors','roughness','metalness','emissiveIntensity','envMapIntensity','lights','fog']){
      const value=data[key];if(value!==undefined)properties[key]=typeof value==='number'?finite(value):value;
    }
    for(const key of ['color','emissive','specular','attenuationColor','sheenColor'])if(data[key] instanceof Color)properties[key]={linearRGB:data[key].toArray()};
    const textures=Object.fromEntries(Object.entries(data).filter(([,value])=>value instanceof Texture).map(([key,value])=>[key,texture(value as Texture)]));
    const uniforms=data.uniforms as Record<string,{value:unknown}>|undefined;
    return intern('materials',material,{properties,...(Object.keys(textures).length?{textures}:{}),...(data.defines?{defines:data.defines}:{}),
      ...(uniforms?{uniforms:Object.fromEntries(Object.entries(uniforms).map(([key,item])=>[key,uniform(item.value)]))}:{})});
  }
  return {
    resources,
    beginFrame(){textureVersions.clear();},
    system(system:ParticleSystem){
      const batchIndex=renderer.systemToBatchIndex.get(system),batch=batchIndex===undefined?undefined:renderer.batches[batchIndex];
      const requestedMaterial=material(system.material);
      if(!batch)return {requestedMaterial,batch:null,effectiveMaterials:[] as string[],emitterVisible:system.emitter.visible};
      let id=batches.get(batch);if(!id){id=`batch-${batches.size+1}`;batches.set(batch,id);}
      return {requestedMaterial,batch:id,effectiveMaterials:[batch.material].flat().map(material),emitterVisible:system.emitter.visible,batchVisible:batch.visible};
    },
    frame(environment:State,identity:object){return {environment:intern('environments',identity,environment),textureVersions:[...textureVersions].map(([texture,version])=>({texture,version}))};},
  };
}

/** Check the values actually used by the renderer, including parent transforms.
 * Keep one diagnostic while counting invalid fields; never retain per-step logs. */
export function inspectSystemState(system:ParticleSystem){
  let invalid=0,firstInvalid:InvalidValue|undefined;
  const check=(field:string,value:number[],particle?:number)=>{
    if(value.every(Number.isFinite))return;
    invalid++;firstInvalid??={field,...(particle===undefined?{}:{particle}),value:value.map(n=>Number.isFinite(n)?n:String(n))};
  };
  const emitter=system.emitter;
  emitter.updateWorldMatrix(true,false);
  check('emitter.position',emitter.position.toArray());check('emitter.quaternion',emitter.quaternion.toArray());check('emitter.scale',emitter.scale.toArray());
  check('emitter.matrix',emitter.matrix.elements);check('emitter.matrixWorld',emitter.matrixWorld.elements);
  for(let i=0;i<system.particleNum;i++){
    const p=system.particles[i]!;
    check('particle.position',p.position.toArray(),i);
    if(!system.worldSpace){
      if(p.parentMatrix)check('particle.parentMatrix',p.parentMatrix.elements,i);
      check('particle.worldPosition',particlePosition(system,p).toArray(),i);
    }
    check('particle.velocity',p.velocity.toArray(),i);check('particle.size',p.size.toArray(),i);check('particle.color',p.color.toArray(),i);
    check('particle.age/life',[p.age,p.life],i);
    if(p.rotation!==undefined)check('particle.rotation',typeof p.rotation==='number'?[p.rotation]:[p.rotation.x,p.rotation.y,p.rotation.z,p.rotation.w],i);
  }
  return {invalid,firstInvalid};
}

/** Stable system identity and complete particles at each requested evidence time. */
export function systemSampler(initial:Iterable<ParticleSystem>,rendering?:ReturnType<typeof renderEvidenceSampler>,experiment=false){
  const indices=new Map([...initial].map((system,index)=>[system,index]));
  const indexOf=(system:ParticleSystem)=>{const index=indices.get(system)??indices.size;indices.set(system,index);return index;};
  const sample=(systems:Iterable<ParticleSystem>,captureRendering=true)=>[...systems].map(s=>{
      const index=indexOf(s);
      const batchIndex=s._renderer?.systemToBatchIndex.get(s),renderGeometry=batchIndex===undefined?undefined:s._renderer?.batches[batchIndex]?.geometry;
      const min=new Vector3(Infinity,Infinity,Infinity),max=new Vector3(-Infinity,-Infinity,-Infinity),sum=new Vector3(),visualBounds=new Box3();let minAlpha=Infinity,maxAlpha=-Infinity;
      if(s.renderMode===2){
        const geometry=renderGeometry??s.instancingGeometry;geometry.computeBoundingBox();
        for(let i=0;i<s.particleNum;i++){
          const matrix=particleMeshMatrix(s,s.particles[i]!);
          if(geometry.boundingBox)visualBounds.union(geometry.boundingBox.clone().applyMatrix4(matrix));
        }
      }
      for(let i=0;i<s.particleNum;i++){const p=s.particles[i]!,position=particlePosition(s,p);min.min(position);max.max(position);sum.add(position);minAlpha=Math.min(minAlpha,p.color.w);maxAlpha=Math.max(maxAlpha,p.color.w);}
      return {index,...(s.emitter.name?{name:s.emitter.name}:{}),behaviors:s.behaviors.map(b=>b.type),renderOrder:s.renderOrder,mode:s.renderMode,count:s.particleNum,worldSpace:s.worldSpace,
      ...(experiment?{emitter:{position:s.emitter.position.toArray(),quaternion:s.emitter.quaternion.toArray(),scale:s.emitter.scale.toArray(),matrixWorld:s.emitter.matrixWorld.toArray()},
        ...(Object.hasOwn(s.emitter.userData,'probe')?{measurement:probeMeasurement(Object.getOwnPropertyDescriptor(s.emitter.userData,'probe')?.value)}:{})}:{}),
      ...(rendering&&captureRendering?{rendering:rendering.system(s)}:{}),
      visualBounds:visualBounds.isEmpty()?null:{min:visualBounds.min.toArray(),max:visualBounds.max.toArray()},
      aggregate:s.particleNum?{sampleCount:s.particleNum,particleCenterBounds:{min:min.toArray(),max:max.toArray()},centroid:sum.divideScalar(s.particleNum).toArray(),alphaRange:[minAlpha,maxAlpha]}:null,
      geometry:s.instancingGeometry.type,vertices:s.instancingGeometry.attributes.position?.count??0,
      ...(s.renderMode===2?{geometryFacts:renderGeometry?{...geometryFacts(renderGeometry),bufferSource:'registered-render-batch',
        bindings:{position:renderGeometry.getAttribute('position')===s.instancingGeometry.getAttribute('position'),normal:renderGeometry.getAttribute('normal')===s.instancingGeometry.getAttribute('normal'),index:renderGeometry.index===s.instancingGeometry.index}}:{available:false,reason:'No registered rendering batch at this time'}}:{}),
      particles:s.particles.slice(0,s.particleNum).map(p=>({position:particlePosition(s,p).toArray(),size:p.size.toArray(),color:p.color.toArray(),age:p.age,life:p.life,
        ...(experiment?{localPosition:p.position.toArray(),velocity:p.velocity.toArray(),rotation:typeof p.rotation==='number'?p.rotation:p.rotation?.toArray(),...(p.parentMatrix?{parentMatrix:p.parentMatrix.toArray()}:{})}: {})}))};});
  return Object.assign(sample,{indexOf,systemAt:(index:number)=>[...indices].find(([,value])=>value===index)?.[0]});
}

/** Repack existing particle buffers only; renderer.update would advance Quarks.
 * A batch may contain selected and hidden systems, so hiding the batch is wrong. */
export function withDiagnosticVisibility<T>(renderer:BatchedRenderer,systems:Set<ParticleSystem>|undefined,objects:Object3D[],render:()=>T):T{
  const emitters=[...renderer.systemToBatchIndex.keys()].map(system=>(system as ParticleSystem).emitter);
  const visibility=new Map([...emitters,...objects].map(object=>[object,object.visible]));
  const repack=()=>{for(const batch of renderer.batches)batch.update();};
  try{
    if(systems)for(const system of renderer.systemToBatchIndex.keys())if(!systems.has(system as ParticleSystem))system.emitter.visible=false;
    for(const object of objects)object.visible=false;
    repack();return render();
  }finally{
    for(const [object,visible] of visibility)object.visible=visible;
    repack();
  }
}

/** Same runtime and render path as the workbench; no generated verification assertions. */
export async function createProbe(program:Program,cast?:CastContext,options:{modelPreview?:boolean;experiment?:boolean;scenario?:Scenario;layout?:SceneLayout;playerView?:PlayerViewSelection}={}){
  const selection=options.playerView;
  const viewport=new Viewport(document.getElementById('viewport')!);
  viewport.controls.enableDamping=false;viewport.controls.minDistance=0;viewport.controls.maxDistance=Infinity;viewport.controls.maxPolarAngle=Math.PI;
  const entryView=playerView(selection);
  function frameSize(frame=PLAYER_FRAME){
    const container=document.getElementById('viewport')!;
    container.style.width=`${frame.width}px`;container.style.height=`${frame.height}px`;
    viewport.renderer.setPixelRatio(PLAYER_RENDERING.pixelRatio.evidence);viewport.renderer.setSize(frame.width,frame.height);
    viewport.camera.aspect=frame.aspect;viewport.camera.updateProjectionMatrix();
  }
  frameSize();
  const layout=!options.modelPreview&&options.layout?parseSceneLayout(options.layout):undefined;
  const world=await Playground.create(viewport.scene,options.modelPreview?[]:layout?.objects),visuals=new VisualEffects(viewport.scene,world),runtime=new Runtime(visuals);
  if(layout){const [x,y,z]=layout.caster;world.moveObject('caster',{x,y,z});}
  world.setProductionMode(true);
  if(options.modelPreview){world.caster.root.visible=false;viewport.grid.visible=false;viewport.scene.fog=null;}
  const scenario=options.scenario,actions:{kind:string;objectId:string;position:number[];requestedTime:number;actualTime:number}[]=[];
  function move(item:{objectId:string;position:[number,number,number]},kind:string,requestedTime:number,actualTime:number){
    const [x,y,z]=item.position;world.moveObject(item.objectId,{x,y,z});
    actions.push({kind,objectId:item.objectId,position:item.position,requestedTime,actualTime});
  }
  for(const item of scenario?.placements??[])move(item,'placement',0,0);
  const initial=world.objects(),initialStats=world.stats();
  const vector=(p:{x:number;y:number;z:number})=>[p.x,p.y,p.z];
  const facts=new Map(initial.map(object=>[object.id,{id:object.id,initialPosition:vector(object.position),finalPosition:vector(object.position),maxDisplacement:0,maxDisplacementTime:0,netDisplacement:0,
    ...(object.health!==undefined?{initialHealth:object.health,minHealth:object.health,finalHealth:object.health,minHealthTime:0}:{}),finite:true,missingSamples:0}]));
  let factSamples=1;
  function observeFacts(time:number){
    factSamples++;const objects=world.objects();
    for(const fact of facts.values()){
      const object=objects.find(object=>object.id===fact.id);if(!object){fact.missingSamples++;continue;}
      const position=vector(object.position),valid=position.every(Number.isFinite)&&(object.health===undefined||Number.isFinite(object.health));
      fact.finite&&=valid;if(!valid)continue;
      fact.finalPosition=position;fact.netDisplacement=Math.hypot(...position.map((n,i)=>n-fact.initialPosition[i]!));
      if(fact.netDisplacement>fact.maxDisplacement){fact.maxDisplacement=fact.netDisplacement;fact.maxDisplacementTime=time;}
      if(typeof object.health==='number'){fact.finalHealth=object.health;if(fact.minHealth===undefined||object.health<fact.minHealth){fact.minHealth=object.health;fact.minHealthTime=time;}}
    }
  }
  const aim=scenario?.cast??cast;
  const id=runtime.start(program,aim),run=runtime.instances.get(id)!;
  observeFacts(run.elapsed);
  runtime.onStep=()=>{observeFacts(run.elapsed);};
  const rendering=renderEvidenceSampler(visuals.renderer),sampleSystems=systemSampler(visuals.renderer.systemToBatchIndex.keys() as Iterable<ParticleSystem>,rendering,options.experiment);
  const moves=[...(scenario?.moves??[])].sort((a,b)=>a.time-b.time);let nextMove=0;
  function applyMoves(){while(run.status==='running'&&nextMove<moves.length&&moves[nextMove]!.time<=run.elapsed+1e-9){const item=moves[nextMove++]!;move(item,'move',item.time,run.elapsed);observeFacts(run.elapsed);}}
  let invalid=0,firstInvalid:(InvalidValue&{time:number;system:number;name:string})|undefined,peakParticles=0,steps=0,totalStepMs=0,maxStepMs=0;
  function inspect(){
    let count=0;
    for(const s of visuals.renderer.systemToBatchIndex.keys() as Iterable<ParticleSystem>){
      count+=s.particleNum;const result=inspectSystemState(s);invalid+=result.invalid;
      if(result.firstInvalid)firstInvalid??={time:run.elapsed,system:sampleSystems.indexOf(s),name:s.emitter.name,...result.firstInvalid};
    }
    peakParticles=Math.max(peakParticles,count);
  }
  // Constructors and zero-time observations must not escape the same checks.
  inspect();
  function sample(pixels?:ReturnType<typeof pixelStatistics>,foreground?:ReturnType<typeof foregroundPixelStatistics>&{repeatStable:boolean}){
    rendering.beginFrame();
    const systems=sampleSystems(visuals.renderer.systemToBatchIndex.keys() as Iterable<ParticleSystem>);
    return {time:run.elapsed,status:run.status,systems,rendering:rendering.frame(viewport.renderEvidence(),viewport),objects:world.objects(),events:world.api.events(),stats:world.stats(),...(pixels?{pixelStatistics:pixels}:{}),...(foreground?{foregroundPixels:foreground}:{})};
  }
  function render(camera:Camera,view?:ReturnType<typeof playerView>,diagnostic?:Diagnostic){
      // A diagnostic request has its own fixed projection/environment. Do not
      // inherit near/far/fog from a preceding authored player framing.
      if(!view)viewport.applyPlayerView(selection);
      frameSize(view?.frame);
      const origin=new Vector3(),bounds=new Box3();let referenceFound=camera.relativeTo==='world';
      if(camera.relativeTo==='effect'){
        const systems=sampleSystems(visuals.renderer.systemToBatchIndex.keys() as Iterable<ParticleSystem>,false);
        for(const s of systems)if(s.aggregate){const range=s.visualBounds??s.aggregate.particleCenterBounds;if([...range.min,...range.max].every(Number.isFinite)){bounds.expandByPoint(new Vector3().fromArray(range.min));bounds.expandByPoint(new Vector3().fromArray(range.max));}}
        if(bounds.isEmpty())for(const s of visuals.renderer.systemToBatchIndex.keys()){const position=(s as ParticleSystem).emitter.getWorldPosition(new Vector3());if(position.toArray().every(Number.isFinite))bounds.expandByPoint(position);}
        if(!bounds.isEmpty()){bounds.getCenter(origin);referenceFound=true;}
      }else if(camera.relativeTo==='caster'||camera.relativeTo==='target'){
        const id=camera.relativeTo==='caster'?run.cast?.casterId:run.cast?.targetId,object=id?world.api.get(id):null;
        if(object){origin.set((object.bounds.min.x+object.bounds.max.x)/2,(object.bounds.min.y+object.bounds.max.y)/2,(object.bounds.min.z+object.bounds.max.z)/2);referenceFound=true;}
      }
      viewport.camera.position.fromArray(camera.position).add(origin);viewport.controls.target.fromArray(camera.target).add(origin);
      viewport.camera.up.set(0,1,0);
      if(camera.position[0]===camera.target[0]&&camera.position[2]===camera.target[2])viewport.camera.up.set(0,0,-1);
      viewport.camera.lookAt(viewport.controls.target);viewport.camera.updateMatrixWorld();
      const authored=view&&world.cameraFrame?viewport.applySpellCamera(world.cameraFrame):undefined;
      let renderCamera=viewport.camera as typeof viewport.camera|OrthographicCamera;
      if(camera.projection==='orthographic'){
        const half=camera.span!/2;renderCamera=new OrthographicCamera(-half*viewport.camera.aspect,half*viewport.camera.aspect,half,-half,.001,Math.max(150,origin.length()+Math.hypot(...camera.position)*4));
        renderCamera.position.copy(viewport.camera.position);
        if(camera.position[0]===camera.target[0]&&camera.position[2]===camera.target[2])renderCamera.up.set(0,0,-1);
        renderCamera.lookAt(viewport.controls.target);renderCamera.updateMatrixWorld();
      }
      const capture=()=>{
      viewport.render(visuals,renderCamera);inspect();
      let pixels:ReturnType<typeof pixelStatistics>|undefined;
      let foreground:ReturnType<typeof foregroundPixelStatistics>&{repeatStable:boolean};
      {
        const canvas=document.createElement('canvas'),source=viewport.renderer.domElement;
        canvas.width=source.width;canvas.height=source.height;
        const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw Error('实验像素读取无法创建 2D canvas');
        const readPixels=()=>{context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(source,0,0);return context.getImageData(0,0,canvas.width,canvas.height).data;};
        const first=readPixels();
        const background=withDiagnosticVisibility(visuals.renderer,new Set(),[],()=>{viewport.render(visuals,renderCamera);return readPixels();});
        // Restore the original visibility and canvas before the saved PNG and
        // material readout. No physics/behavior step occurs in these renders.
        viewport.render(visuals,renderCamera);const composite=readPixels();
        foreground={...foregroundPixelStatistics(composite,background,canvas.width,canvas.height),repeatStable:first.every((value,index)=>value===composite[index])};
        if(options.experiment)pixels=pixelStatistics(composite);
      }
      // Native onBeforeRender callbacks update camera-dependent uniforms. Capture
      // their actual values after the render, without advancing the simulation.
      return {requested:authored?.camera??camera,referenceFound,position:renderCamera.position.toArray(),target:viewport.controls.target.toArray(),
        projection:renderCamera instanceof OrthographicCamera?{type:'orthographic',near:renderCamera.near,far:renderCamera.far,span:camera.span}:{type:'perspective',fov:renderCamera.fov,near:renderCamera.near,far:renderCamera.far,aspect:renderCamera.aspect},
        raster:{width:viewport.renderer.domElement.width,height:viewport.renderer.domElement.height,pixelRatio:viewport.renderer.getPixelRatio()},
        ...(view?{view}:{}),...(authored?{framing:authored.framing}:{}),...(diagnostic?{diagnostic}:{}),frame:sample(pixels,foreground)};
      };
      if(!diagnostic)return capture();
      // Resolve every id before mutating visibility; missing systems cannot be
      // silently interpreted as an empty contribution. Retired known systems can.
      for(const system of visuals.renderer.systemToBatchIndex.keys())sampleSystems.indexOf(system as ParticleSystem);
      const systems=diagnostic.systems===undefined?undefined:new Set(diagnostic.systems.map(index=>{
        const system=sampleSystems.systemAt(index);if(!system)throw Error(`未知诊断系统索引 ${index}`);return system;
      }));
      const objects=(diagnostic.hideObjects??[]).map(id=>{const object=world.objectVisual(id);if(!object)throw Error(`未知诊断场景物体 ${id}`);return object;});
      return withDiagnosticVisibility(visuals.renderer,systems,objects,capture);
  }
  return {
    context:structuredClone({initial,cast:run.cast,playerView:entryView}),
    advance(target:number){while(run.status==='running'&&run.elapsed+1e-9<target){
      applyMoves();
      const before=performance.now();runtime.step();const cost=performance.now()-before;totalStepMs+=cost;maxStepMs=Math.max(maxStepMs,cost);steps++;
      inspect();
    }applyMoves();return {time:run.elapsed,status:run.status};},
    render:(camera:Camera,diagnostic?:Diagnostic)=>render(camera,undefined,diagnostic),
    renderPlayerView(){
      if(options.modelPreview)throw Error('独立模型空场预览不是玩家视角证据');
      viewport.applyPlayerView(selection);
      return render(entryView.camera,entryView);
    },
    finish(){const result={status:run.status,error:run.error,elapsed:run.elapsed,cast:run.cast,invalid,...(firstInvalid?{firstInvalid}:{}),peakParticles,steps,meanStepMs:steps?totalStepMs/steps:0,maxStepMs,initial,initialStats,final:sample(),renderResources:rendering.resources,scenario:scenario??null,actions,pendingMoves:moves.slice(nextMove),feedback:{hitFlash:false},playerView:options.modelPreview?null:entryView,
      stepFacts:{scope:'before/after construction, every fixed step and host scenario move; no claim about events inside a single step',fixedStep:FIXED_STEP,samples:factSamples,throughTime:run.elapsed,objects:[...facts.values()]}};
      runtime.stopAll();const cleanup={visuals:visuals.snapshots().length,batches:visuals.renderer.batches.length,stats:world.stats()};visuals.dispose();world.dispose();viewport.dispose();return {...result,cleanup};}
  };
}
