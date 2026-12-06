import * as THREE from 'three';
import {postDimensions,type SceneObject} from './scene.ts';

/** Host scenery only. Post motion comes exclusively from its constrained Rapier body. */
export class FixtureVisual {
  readonly root=new THREE.Group();
  private readonly moving=new THREE.Group();
  private readonly materials=new Set<THREE.MeshStandardMaterial>();
  private readonly resources=new Set<{dispose():void}>();
  constructor(definition:SceneObject){
    const [sx,sy,sz]=definition.size;
    this.root.name=definition.id;
    const own=<T extends {dispose():void}>(resource:T)=>{this.resources.add(resource);return resource;};
    const material=(options:THREE.MeshStandardMaterialParameters)=>{
      const result=own(new THREE.MeshStandardMaterial(options));this.materials.add(result);return result;
    };
    const mesh=(geometry:THREE.BufferGeometry,mat:THREE.MeshStandardMaterial,y=0,parent:THREE.Object3D=this.root)=>{
      const result=new THREE.Mesh(own(geometry),mat);result.position.y=y;
      result.castShadow=definition.id!=='ground';result.receiveShadow=true;parent.add(result);return result;
    };
    if(definition.shape!=='post'){
      mesh(new THREE.BoxGeometry(sx,sy,sz),material({color:definition.color,roughness:.8}));return;
    }
    const dimensions=postDimensions(definition.size),radius=dimensions.targetRadius,width=128,height=256,data=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const u=x/width*Math.PI*2,v=y/height;
      const grain=Math.sin(u*17+Math.sin(v*12+u)*.8)*13+Math.sin(u*43+Math.sin(v*21)*.6)*6;
      const i=(y*width+x)*4;data[i]=155+grain;data[i+1]=101+grain*.7;data[i+2]=51+grain*.4;data[i+3]=255;
    }
    const texture=own(new THREE.DataTexture(data,width,height));texture.colorSpace=THREE.SRGBColorSpace;
    texture.wrapS=THREE.RepeatWrapping;texture.magFilter=texture.minFilter=THREE.LinearFilter;texture.needsUpdate=true;
    const wood=material({map:texture,roughness:.87}),end=material({color:0xc39358,roughness:.9});
    const iron=material({color:0x515b64,metalness:.65,roughness:.45}),rings=material({color:0x79502d,roughness:1});
    const steel=material({color:0xc3cdd6,metalness:.25,roughness:.45});
    const rubber=material({color:0x202a33,roughness:.9});
    const base=mesh(new THREE.CylinderGeometry(dimensions.baseRadius,dimensions.baseRadius,dimensions.baseHeight,48),rubber,-sy/2+dimensions.baseHeight/2);base.name='base';
    this.moving.name='supported-post';this.root.add(this.moving);
    mesh(new THREE.CylinderGeometry(dimensions.rodRadius,dimensions.rodRadius,dimensions.rodHeight,24),steel,dimensions.pivotY+dimensions.rodHeight/2,this.moving).name='support';
    // A visible flexible boot explains the spring joint at the top of the stationary base.
    mesh(new THREE.CylinderGeometry(dimensions.rodRadius*1.5,dimensions.rodRadius*2,.12,24),rubber,dimensions.pivotY+.06,this.moving);
    const targetBottom=dimensions.pivotY+dimensions.rodHeight,targetCenter=targetBottom+dimensions.targetHeight/2;
    const trunk=mesh(new THREE.CylinderGeometry(radius,radius,dimensions.targetHeight,40,1,true),wood,targetCenter,this.moving);trunk.name='wood';
    mesh(new THREE.CylinderGeometry(radius,radius,.012,40),end,sy/2-.006,this.moving);
    mesh(new THREE.CircleGeometry(radius,40),end,targetBottom,this.moving).rotation.x=Math.PI/2;
    for(const fraction of [.15,.85])mesh(new THREE.CylinderGeometry(radius*1.015,radius*1.015,.07,40,1,true),iron,targetBottom+dimensions.targetHeight*fraction,this.moving);
    for(const scale of [.22,.43,.66,.85]){
      const ring=mesh(new THREE.RingGeometry(radius*scale-.005,radius*scale+.005,48),rings,sy/2,this.moving);
      ring.rotation.x=-Math.PI/2;ring.material.polygonOffset=true;ring.material.polygonOffsetFactor=-1;
    }
    // A shallow target carved on the side facing the default caster, still part of the wood.
    for(const r of [.12,.25]){
      const mark=mesh(new THREE.TorusGeometry(r,.012,6,40),rings,targetCenter,this.moving);
      mark.position.x=-radius*1.005;mark.rotation.y=Math.PI/2;
    }
  }
  sync(position:THREE.Vector3Like,orientation:THREE.QuaternionLike,anchor?:THREE.Vector3Like){
    this.root.position.copy(anchor??position);
    if(anchor){this.moving.position.copy(position).sub(this.root.position);this.moving.quaternion.copy(orientation);}
    else this.root.quaternion.copy(orientation);
  }
  glow(enabled:boolean){for(const material of this.materials)material.emissive.setHex(enabled?0x8a4520:0);}
  dispose(){this.root.removeFromParent();for(const resource of this.resources)resource.dispose();this.resources.clear();}
}
