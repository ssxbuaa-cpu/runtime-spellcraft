import {expect,test} from 'vitest';
import {PerspectiveCamera,Vector3} from 'three';
import {parseSpellFraming,playerView,resolveSpellCamera} from '../src/rendering/playerView.ts';

test('authored framing fits the same spatial sphere in landscape and portrait without clipping',()=>{
  const center={x:7,y:3,z:-4},direction={x:2,y:1,z:3};
  for(const aspect of [16/9,9/16])for(const radius of [.1,2,80]){
    const result=resolveSpellCamera({center,radius,direction},{entry:'game'},aspect);
    const camera=new PerspectiveCamera(result.projection.fov,aspect,result.projection.near,result.projection.far);
    camera.position.fromArray(result.camera.position);camera.lookAt(new Vector3().copy(center));camera.updateMatrixWorld();
    for(let latitude=0;latitude<=16;latitude++)for(let longitude=0;longitude<32;longitude++){
      const a=Math.PI*latitude/16,b=2*Math.PI*longitude/32;
      const point=new Vector3(Math.sin(a)*Math.cos(b),Math.cos(a),Math.sin(a)*Math.sin(b)).multiplyScalar(radius).add(new Vector3().copy(center)).project(camera);
      expect(Math.abs(point.x)).toBeLessThan(.9);expect(Math.abs(point.y)).toBeLessThan(.9);
      expect(point.z).toBeGreaterThan(-1);expect(point.z).toBeLessThan(1);
    }
  }
});

test('framing takes a snapshot and follows center/range rather than observation-camera state',()=>{
  const input={center:{x:0,y:2,z:0},radius:2,direction:{x:1,y:1,z:1}};
  const saved=parseSpellFraming(input);input.center.x=90;
  expect(saved.center.x).toBe(0);
  const before=resolveSpellCamera(saved),moved=resolveSpellCamera({...saved,center:{x:4,y:2,z:0}});
  moved.camera.position.forEach((value,index)=>expect(value-before.camera.position[index]!).toBeCloseTo(index===0?4:0));
  const wide=resolveSpellCamera({...saved,radius:4});
  expect(new Vector3().fromArray(wide.camera.position).distanceTo(new Vector3().fromArray(wide.camera.target)))
    .toBeCloseTo(2*new Vector3().fromArray(before.camera.position).distanceTo(new Vector3().fromArray(before.camera.target)));
  expect(playerView({entry:'game'}).framing.scope).toBe('live-and-evidence');
});

test('framing rejects misspelled parameters and nonfinite or empty ranges',()=>{
  const valid={center:{x:0,y:2,z:0},radius:2};
  for(const value of [{...valid,radius:0},{...valid,radius:Infinity},{...valid,direction:{x:0,y:0,z:0}},
    {...valid,center:{x:0,y:NaN,z:0}},{...valid,position:{x:1,y:2,z:3}},{...valid,center:{x:0,y:2,z:0,w:1}}])
    expect(()=>parseSpellFraming(value)).toThrow(/world.camera.frame/);
});
