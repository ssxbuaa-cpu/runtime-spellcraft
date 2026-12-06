import type { VisualEffects } from '../world/VisualEffects.ts';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {PLAYER_RENDERING,playerView,resolveSpellCamera,type PlayerViewSelection,type SpellFraming} from './playerView.ts';

export class Viewport {
  onPick?:(ray:THREE.Raycaster)=>void;
  onMove?:(id:string,position:THREE.Vector3)=>void;
  private readonly transform:TransformControls;
  private moveMode=false;
  private entryView:PlayerViewSelection={entry:'workbench'};
  private framingActive=false;
  private readonly events=new AbortController();
  private depthTarget?:THREE.WebGLRenderTarget;
  private readonly drawingSize=new THREE.Vector2();
  private readonly composedSize=new THREE.Vector2();
  private readonly composer:EffectComposer;
  private readonly scenePass:RenderPass;
  private readonly bloom:UnrealBloomPass;
  private readonly output:OutputPass;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(PLAYER_RENDERING.projection.fov, 1, PLAYER_RENDERING.projection.near, PLAYER_RENDERING.projection.far);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly grid = new THREE.GridHelper(PLAYER_RENDERING.grid.size, PLAYER_RENDERING.grid.divisions, PLAYER_RENDERING.grid.center, PLAYER_RENDERING.grid.lines);
  private readonly resizeObserver: ResizeObserver;
  private readonly sun = new THREE.DirectionalLight(PLAYER_RENDERING.sun.color, PLAYER_RENDERING.sun.intensity);

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, PLAYER_RENDERING.pixelRatio.maximum));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE[PLAYER_RENDERING.toneMapping];
    this.renderer.toneMappingExposure = PLAYER_RENDERING.exposure;
    // Blend the whole scene in linear HDR. Tone mapping and display conversion
    // happen once after composition, not independently before additive layers.
    const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:4});
    this.composer=new EffectComposer(this.renderer,target);
    this.composer.setPixelRatio(1);
    this.scenePass=new RenderPass(this.scene,this.camera);
    this.bloom=new UnrealBloomPass(new THREE.Vector2(1,1),PLAYER_RENDERING.bloom.strength,PLAYER_RENDERING.bloom.radius,PLAYER_RENDERING.bloom.threshold);
    this.output=new OutputPass();
    this.composer.addPass(this.scenePass);this.composer.addPass(this.bloom);this.composer.addPass(this.output);
    this.renderer.domElement.setAttribute('aria-label', '3D 测试场景：左键旋转，滚轮缩放，右键平移');
    this.renderer.domElement.tabIndex = 0;
    container.append(this.renderer.domElement);
    let down:PointerEvent|undefined;
    this.renderer.domElement.addEventListener('pointerdown',e=>{down=e;},{signal:this.events.signal});
    this.renderer.domElement.addEventListener('pointerup',e=>{
      if(!down||e.button!==0||this.transform.axis||Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>4)return;
      const rect=this.renderer.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),this.camera);
      ray.far=150;this.onPick?.(ray);
    },{signal:this.events.signal});
    this.scene.background = new THREE.Color(PLAYER_RENDERING.background);
    this.scene.fog = new THREE.Fog(PLAYER_RENDERING.fog.color, PLAYER_RENDERING.fog.near, PLAYER_RENDERING.fog.far);

    this.scene.add(new THREE.HemisphereLight(PLAYER_RENDERING.hemisphere.sky, PLAYER_RENDERING.hemisphere.ground, PLAYER_RENDERING.hemisphere.intensity));
    this.sun.position.fromArray(PLAYER_RENDERING.sun.position);
    this.sun.castShadow = true;
    const shadow=PLAYER_RENDERING.sun.shadow;
    this.sun.shadow.mapSize.set(shadow.size, shadow.size);
    Object.assign(this.sun.shadow.camera, { left:shadow.left,right:shadow.right,top:shadow.top,bottom:shadow.bottom,near:shadow.near,far:shadow.far });
    this.sun.shadow.normalBias = shadow.normalBias;
    this.sun.shadow.bias = shadow.bias;
    this.scene.add(this.sun);
    this.grid.position.y = PLAYER_RENDERING.grid.height;
    this.scene.add(this.grid);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 42;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.025;
    this.applyPlayerView();
    this.controls.saveState();

    this.transform=new TransformControls(this.camera,this.renderer.domElement);
    this.transform.setMode('translate');this.transform.setSpace('world');this.transform.setSize(.85);
    this.transform.enabled=false;this.scene.add(this.transform.getHelper());
    this.transform.addEventListener('dragging-changed',event=>{this.controls.enabled=!event.value;});
    this.transform.addEventListener('objectChange',()=>{
      const object=this.transform.object;if(object)this.onMove?.(object.name,object.position.clone());
    });

    this.resizeObserver = new ResizeObserver(() => {
      const { width, height } = container.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      this.camera.aspect = width / height;
      this.fitGameView();
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, PLAYER_RENDERING.pixelRatio.maximum));
      this.renderer.setSize(width, height);
    });
    this.resizeObserver.observe(container);
  }

  /** Shared by the real entry UI and isolated evidence capture. Spell framing
   * is applied afterwards; diagnostic orbits never rewrite that framing. */
  applyPlayerView(selection:PlayerViewSelection={entry:'workbench'}){
    this.entryView=selection;
    this.framingActive=false;
    const view=playerView(selection),damping=this.controls.enableDamping;
    this.controls.enableDamping=false;this.controls.update();
    this.camera.position.fromArray(view.camera.position);this.controls.target.fromArray(view.camera.target);
    this.camera.fov=view.projection.fov;this.camera.near=view.projection.near;this.camera.far=view.projection.far;
    this.camera.up.set(0,1,0);
    if(this.scene.fog instanceof THREE.Fog){this.scene.fog.near=view.rendering.fog.near;this.scene.fog.far=view.rendering.fog.far;}
    this.camera.aspect=view.frame.aspect;this.camera.updateProjectionMatrix();
    this.container.style.aspectRatio=`${view.frame.width} / ${view.frame.height}`;
    this.controls.update();this.controls.enableDamping=damping;
    const {width,height}=this.container.getBoundingClientRect();
    if(width>0&&height>0){this.camera.aspect=width/height;this.fitGameView();this.camera.updateProjectionMatrix();}
    return view;
  }

  /** The same deterministic pose is used for every live frame and player PNG.
   * Apply after controls.update so orbit limits cannot clamp an authored shot. */
  applySpellCamera(framing:SpellFraming){
    const resolved=resolveSpellCamera(framing,this.entryView,this.camera.aspect);
    this.framingActive=true;
    this.camera.position.fromArray(resolved.camera.position);this.controls.target.fromArray(resolved.camera.target);
    this.camera.fov=resolved.projection.fov;this.camera.near=resolved.projection.near;this.camera.far=resolved.projection.far;
    this.camera.up.set(0,1,0);
    if(Math.hypot(this.camera.position.x-this.controls.target.x,this.camera.position.z-this.controls.target.z)<1e-8)this.camera.up.set(0,0,-1);
    this.camera.lookAt(this.controls.target);this.camera.updateProjectionMatrix();this.camera.updateMatrixWorld();
    if(this.scene.fog instanceof THREE.Fog){this.scene.fog.near=resolved.fog.near;this.scene.fog.far=resolved.fog.far;}
    return resolved;
  }

  /** Keep the arena visible in portrait windows; the nominal evidence view stays fixed. */
  private fitGameView(){
    if(this.entryView.entry!=='game')return;
    // Widen portrait framing without moving the camera beyond the scene's fog.
    const view=playerView(this.entryView),scale=Math.max(1,1.25/this.camera.aspect);
    this.camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(THREE.MathUtils.degToRad(view.projection.fov)/2)*scale));
  }

  setMoveMode(enabled:boolean){this.moveMode=enabled;this.transform.enabled=enabled;if(!enabled){this.transform.detach();this.controls.enabled=true;}}
  editObject(object:THREE.Object3D|undefined){
    if(!this.moveMode||!object){if(this.transform.object)this.transform.detach();return;}
    if(this.transform.object!==object)this.transform.attach(object);
  }

  resetCamera(): void {
    this.controls.reset();
  }

  focus(position: THREE.Vector3): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.copy(position);
    this.camera.position.copy(position).add(offset);
    this.controls.update();
  }

  /** Read the same environment used by the actual render path. Linear RGB
   * values and light settings explain images; they are not visual verdicts. */
  renderEvidence() {
    const lights:Record<string,unknown>[]=[];
    this.scene.traverse(object=>{
      if(!(object instanceof THREE.Light))return;
      const light=object as THREE.Light&{groundColor?:THREE.Color;target?:THREE.Object3D;distance?:number;decay?:number;angle?:number;penumbra?:number};
      let visible=true;for(let parent:THREE.Object3D|null=light;parent;parent=parent.parent)visible&&=parent.visible;
      lights.push({type:light.type,name:light.name,visible,color:{linearRGB:light.color.toArray()},intensity:light.intensity,
        position:light.getWorldPosition(new THREE.Vector3()).toArray(),castShadow:light.castShadow,
        ...(light.groundColor?{groundColor:{linearRGB:light.groundColor.toArray()}}:{}),
        ...(light.target?{target:light.target.getWorldPosition(new THREE.Vector3()).toArray()}:{}),
        ...Object.fromEntries(['distance','decay','angle','penumbra'].filter(key=>typeof light[key as keyof typeof light]==='number').map(key=>[key,light[key as keyof typeof light]]))});
    });
    const fog=this.scene.fog;
    return {renderer:{toneMapping:this.renderer.toneMapping,exposure:this.renderer.toneMappingExposure,outputColorSpace:this.renderer.outputColorSpace},
      background:this.scene.background instanceof THREE.Color?{linearRGB:this.scene.background.toArray()}:null,
      fog:fog?{type:fog instanceof THREE.FogExp2?'FogExp2':'Fog',color:{linearRGB:fog.color.toArray()},...(fog instanceof THREE.Fog?{near:fog.near,far:fog.far}:{density:fog.density})}:null,
      environment:{present:!!this.scene.environment,intensity:this.scene.environmentIntensity},lights,
      postprocessing:{scene:{enabled:this.scenePass.enabled},bloom:{enabled:this.bloom.enabled,strength:this.bloom.strength,radius:this.bloom.radius,threshold:this.bloom.threshold},output:{enabled:this.output.enabled},targetType:this.composer.readBuffer.texture.type},
      note:'采样时的宿主渲染设置；颜色为线性工作空间 RGB。亮部、曝光、材质与纹理共同影响屏幕结果，参数不是画质判分；没有据此声称执行过关灯或换背景对照。'};
  }

  render(visuals?:VisualEffects,camera?:THREE.Camera): void {
    if(!camera){
      this.controls.update();
      const framing=visuals?.world?.cameraFrame;
      if(framing)this.applySpellCamera(framing);
      else if(this.framingActive)this.applyPlayerView(this.entryView);
      camera=this.camera;
    }
    this.renderer.getDrawingBufferSize(this.drawingSize);
    if(!this.composedSize.equals(this.drawingSize)){
      this.composer.setSize(this.drawingSize.x,this.drawingSize.y);
      this.composedSize.copy(this.drawingSize);
    }
    if(visuals?.renderer.batches.some(b=>b.settings.softParticles)){
      if(!this.depthTarget){this.depthTarget=new THREE.WebGLRenderTarget(1,1);this.depthTarget.depthTexture=new THREE.DepthTexture(1,1);}
      this.depthTarget.setSize(this.drawingSize.x,this.drawingSize.y);
      const previous=this.renderer.getRenderTarget(),visible=visuals.renderer.visible;
      try {
        visuals.renderer.visible=false;this.renderer.setRenderTarget(this.depthTarget);
        this.renderer.render(this.scene,camera);
      } finally {visuals.renderer.visible=visible;this.renderer.setRenderTarget(previous);}
      visuals.renderer.setDepthTexture(this.depthTarget.depthTexture);
    } else if(this.depthTarget){visuals?.renderer.setDepthTexture(null);this.depthTarget.dispose();this.depthTarget=undefined;}
    this.scenePass.camera=camera;
    this.composer.render(0);
  }

  dispose(): void {
    this.events.abort();
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.transform.dispose();this.transform.getHelper().removeFromParent();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.sun.shadow.dispose();
    this.depthTarget?.dispose();
    this.scenePass.dispose();this.bloom.dispose();this.output.dispose();this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
