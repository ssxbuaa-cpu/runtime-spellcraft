import * as THREE from 'three';

/** Static host mannequin. Local +Z is forward; its position is the point between the feet. */
export class Caster {
  readonly root=new THREE.Group();
  private readonly resources=new Set<{dispose():void}>();
  private readonly localBounds=new THREE.Box3();
  constructor(scene:THREE.Scene){
    const own=<T extends {dispose():void}>(resource:T):T=>{this.resources.add(resource);return resource;};
    const width=128,height=512,data=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const u=x/width,v=y/height;
      const grain=Math.sin(u*190+3*Math.sin(v*9+u*5)+Math.sin(v*23))*7
        +Math.sin(u*470+Math.sin(v*16)*4)*3;
      const i=(y*width+x)*4;
      data[i]=206+grain;data[i+1]=177+grain;data[i+2]=132+grain;data[i+3]=255;
    }
    const texture=own(new THREE.DataTexture(data,width,height));
    texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearFilter;texture.needsUpdate=true;
    const wood=own(new THREE.MeshStandardMaterial({map:texture,roughness:.67}));
    const joint=own(new THREE.MeshStandardMaterial({color:0x9d7d51,roughness:.72}));
    const sphere=own(new THREE.SphereGeometry(1,24,16));
    const pin=own(new THREE.CylinderGeometry(.032,.032,1,20));
    const mesh=(name:string,geometry:THREE.BufferGeometry,position:number[],scale:number[],material:THREE.Material=wood)=>{
      const part=new THREE.Mesh(geometry,material);part.name=name;
      part.position.fromArray(position);part.scale.fromArray(scale);part.castShadow=part.receiveShadow=true;
      this.root.add(part);return part;
    };
    const lathe=(points:number[][])=>own(new THREE.LatheGeometry(points.map(([radius,y])=>new THREE.Vector2(radius!,y!)),32));
    const ellipsoid=(name:string,position:number[],scale:number[],material=wood)=>mesh(name,sphere,position,scale,material);
    const hinge=(name:string,x:number,y:number,radius:number,width:number)=>{
      ellipsoid(name,[x,y,0],[radius,radius,radius],joint);
      const axle=mesh(`${name}-pin`,pin,[x,y,0],[1,width,1]);axle.rotation.z=Math.PI/2;
    };
    mesh('chest',lathe([[0,0],[.12,.02],[.135,.10],[.20,.31],[.19,.36],[.10,.39],[0,.39]]),[0,1.14,0],[1,1,.65]);
    ellipsoid('waist',[0,1.115,0],[.108,.067,.085],joint);
    mesh('pelvis',lathe([[0,0],[.17,.02],[.18,.07],[.14,.18],[.12,.20],[0,.20]]),[0,.89,0],[1,1,.65]);
    ellipsoid('neck',[0,1.555,0],[.06,.075,.06],joint);
    ellipsoid('head',[0,1.78,.008],[.13,.20,.12]);
    // A small flattened face plane gives the otherwise featureless head an unambiguous front.
    ellipsoid('face',[0,1.765,.076],[.086,.13,.055]);
    const upperArm=lathe([[0,0],[.052,.015],[.061,.08],[.065,.23],[.05,.28],[0,.29]]);
    const forearm=lathe([[0,0],[.036,.01],[.048,.08],[.055,.22],[.046,.26],[0,.27]]);
    const thigh=lathe([[0,0],[.065,.015],[.083,.16],[.09,.29],[.074,.34],[0,.35]]);
    const shin=lathe([[0,0],[.043,.012],[.061,.18],[.068,.28],[.052,.31],[0,.32]]);
    for(const side of [-1,1]){
      const label=side<0?'left':'right';
      hinge(`${label}-shoulder`,side*.235,1.45,.079,.17);
      mesh(`${label}-upper-arm`,upperArm,[side*.25,1.10,0],[1,1,1]);
      hinge(`${label}-elbow`,side*.255,1.075,.053,.12);
      mesh(`${label}-forearm`,forearm,[side*.263,.755,0],[1,1,1]);
      ellipsoid(`${label}-wrist`,[side*.265,.733,0],[.036,.037,.036],joint);
      ellipsoid(`${label}-hand`,[side*.266,.645,.007],[.045,.077,.034]);
      hinge(`${label}-hip`,side*.102,.88,.075,.15);
      mesh(`${label}-thigh`,thigh,[side*.105,.48,0],[1,1,1]);
      hinge(`${label}-knee`,side*.106,.447,.061,.13);
      mesh(`${label}-shin`,shin,[side*.108,.081,0],[1,1,1]);
      ellipsoid(`${label}-ankle`,[side*.108,.075,0],[.046,.05,.045],joint);
      ellipsoid(`${label}-foot`,[side*.108,.057,.063],[.063,.057,.135]);
    }
    this.localBounds.setFromObject(this.root);
    const guide=own(new THREE.MeshBasicMaterial({color:0xc6a676,transparent:true,opacity:.55,depthWrite:false,side:THREE.DoubleSide}));
    const ring=mesh('footprint',own(new THREE.RingGeometry(.43,.44,64)),[0,.018,0],[1,1,1],guide);
    ring.rotation.x=-Math.PI/2;ring.castShadow=ring.receiveShadow=false;
    const arrow=new THREE.Shape();arrow.moveTo(-.07,.48);arrow.lineTo(.07,.48);arrow.lineTo(0,.65);arrow.closePath();
    const forward=mesh('forward',own(new THREE.ShapeGeometry(arrow)),[0,.019,0],[1,1,1],guide);
    forward.rotation.x=Math.PI/2;forward.castShadow=forward.receiveShadow=false;
    this.root.name='caster';this.root.rotation.y=Math.PI/2;this.reset();scene.add(this.root);
  }
  reset(){this.root.position.set(-6.35,0,0);}
  snapshot(){
    this.root.updateWorldMatrix(true,false);
    const bounds=this.localBounds.clone().applyMatrix4(this.root.matrixWorld);
    const forward=new THREE.Vector3(0,0,1).transformDirection(this.root.matrixWorld);
    const vector=(v:THREE.Vector3)=>({x:v.x,y:v.y,z:v.z});
    return {id:this.root.name,name:'施法者',kind:'caster',position:vector(this.root.position),
      forward:vector(forward),bounds:{min:vector(bounds.min),max:vector(bounds.max)},
      size:this.localBounds.getSize(new THREE.Vector3()).toArray(),dynamic:false,collidable:false,health:undefined};
  }
  dispose(){this.root.removeFromParent();for(const resource of this.resources)resource.dispose();this.resources.clear();}
}
