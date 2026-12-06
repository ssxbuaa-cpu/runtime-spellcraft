import {BufferGeometry,InterleavedBufferAttribute} from 'three';
import type {BufferAttribute} from 'three';

type Attribute=BufferAttribute|InterleavedBufferAttribute;
function binding(attribute:Attribute){
  const buffer=attribute instanceof InterleavedBufferAttribute?attribute.data:attribute;
  return {attribute,buffer,array:buffer.array,length:buffer.array.length,count:attribute.count,
    itemSize:attribute.itemSize,normalized:attribute.normalized,
    ...(attribute instanceof InterleavedBufferAttribute?{offset:attribute.offset,stride:attribute.data.stride}:{gpuType:attribute.gpuType})};
}
const equal=(a:ReturnType<typeof binding>,b:ReturnType<typeof binding>)=>Object.keys(a).every(key=>a[key as keyof typeof a]===b[key as keyof typeof b]);

/** Prepare before Quarks registration, then edit the retained buffers in place.
 * Quarks copies attribute references into its batch; replacing a source attribute
 * after registration otherwise leaves rendering silently bound to the old data. */
export function dynamicGeometry(geometry:BufferGeometry,options:{normals?:'compute'|'preserve'}={}){
  if(!(geometry instanceof BufferGeometry)||!geometry.getAttribute('position'))throw Error('dynamicGeometry requires a BufferGeometry with a position attribute');
  const normals=options.normals??'compute';
  if(normals!=='compute'&&normals!=='preserve')throw Error('dynamicGeometry normals must be compute or preserve');
  if(normals==='compute')geometry.computeVertexNormals();
  const attributes=new Map(Object.entries(geometry.attributes).map(([name,attribute])=>[name,binding(attribute)]));
  const index=geometry.index?binding(geometry.index):null;
  function check(){
    if(Object.keys(geometry.attributes).length!==attributes.size)throw Error('dynamicGeometry attribute set changed; retain the original attribute bindings');
    for(const [name,previous] of attributes){
      const current=geometry.getAttribute(name);
      if(!current||!equal(previous,binding(current)))throw Error(`dynamicGeometry ${name} binding or buffer layout changed; edit its existing buffer in place`);
    }
    if(index?(!geometry.index||!equal(index,binding(geometry.index))):geometry.index!==null)throw Error('dynamicGeometry index binding or buffer layout changed; edit its existing buffer in place');
  }
  function commit(){
    check();
    geometry.getAttribute('position').needsUpdate=true;
    if(normals==='compute')geometry.computeVertexNormals();
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
  }
  commit();
  return Object.freeze({commit});
}

export const engineering=Object.freeze({dynamicGeometry});
