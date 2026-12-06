import {expect,test} from 'vitest';
import {BufferGeometry,Float32BufferAttribute,InterleavedBuffer,InterleavedBufferAttribute,PlaneGeometry} from 'three';
import type {BufferAttribute} from 'three';
import {dynamicGeometry} from '../src/runtime/engineering.ts';

test('dynamic geometry reuses bindings and Three normals/bounds without dirtying other channels',()=>{
  const geometry=new PlaneGeometry(2,2);geometry.deleteAttribute('normal');
  const update=dynamicGeometry(geometry),position=geometry.getAttribute('position') as BufferAttribute,normal=geometry.getAttribute('normal'),uv=geometry.getAttribute('uv') as BufferAttribute;
  const uvVersion=uv.version,positionVersion=position.version;
  for(let i=0;i<position.count;i++)position.setZ(i,position.getX(i));
  update.commit();
  expect(geometry.getAttribute('position')).toBe(position);expect(geometry.getAttribute('normal')).toBe(normal);
  expect(position.version).toBe(positionVersion+1);expect(uv.version).toBe(uvVersion);
  expect(normal.getX(0)).toBeCloseTo(-Math.SQRT1_2,6);expect(normal.getY(0)).toBe(0);expect(normal.getZ(0)).toBeCloseTo(Math.SQRT1_2,6);
  expect(geometry.boundingBox!.min.toArray()).toEqual([-1,-1,-1]);expect(geometry.boundingBox!.max.toArray()).toEqual([1,1,1]);
  expect(geometry.boundingSphere!.radius).toBeCloseTo(Math.sqrt(3));
  geometry.dispose();
});

test.each(['position','normal','uv','custom'])('dynamic geometry rejects replaced %s bindings before marking a successful commit',name=>{
  const geometry=new PlaneGeometry(2,2);geometry.setAttribute('custom',new Float32BufferAttribute([0,1,2,3],1));
  const update=dynamicGeometry(geometry),old=geometry.getAttribute(name);
  geometry.setAttribute(name,old.clone());
  expect(()=>update.commit()).toThrow(name+' binding');geometry.dispose();
});

test('dynamic geometry rejects attribute set, index and underlying buffer layout changes',()=>{
  const geometry=new PlaneGeometry(2,2),update=dynamicGeometry(geometry),position=geometry.getAttribute('position') as BufferAttribute,index=geometry.index!;
  geometry.setAttribute('extra',new Float32BufferAttribute([0,1,2,3],1));expect(()=>update.commit()).toThrow('attribute set');geometry.deleteAttribute('extra');
  geometry.setIndex(index.clone());expect(()=>update.commit()).toThrow('index binding');geometry.setIndex(index);
  const original=position.array;position.array=new Float32Array(original.length);expect(()=>update.commit()).toThrow('position binding');position.array=original;
  position.itemSize=2;expect(()=>update.commit()).toThrow('position binding');position.itemSize=3;
  geometry.deleteAttribute('uv');expect(()=>update.commit()).toThrow('attribute set');geometry.dispose();
});

test('dynamic geometry supports interleaved buffers, preserved normals and empty positions',()=>{
  const data=new InterleavedBuffer(new Float32Array([-1,0,0,0,0,1,1,0,0,0,0,1,0,1,0,0,0,1]),6),geometry=new BufferGeometry();
  geometry.setAttribute('position',new InterleavedBufferAttribute(data,3,0));geometry.setAttribute('normal',new InterleavedBufferAttribute(data,3,3));
  const update=dynamicGeometry(geometry,{normals:'preserve'}),normal=geometry.getAttribute('normal');
  geometry.getAttribute('position').setZ(1,2);update.commit();expect(normal.getZ(1)).toBe(1);
  data.stride=3;expect(()=>update.commit()).toThrow('position binding');geometry.dispose();
  const empty=new BufferGeometry();empty.setAttribute('position',new Float32BufferAttribute([],3));
  expect(()=>dynamicGeometry(empty).commit()).not.toThrow();expect(empty.getAttribute('normal').count).toBe(0);empty.dispose();
});
