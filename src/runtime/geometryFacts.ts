import {Vector3,type BufferGeometry} from 'three';

/** Measures actual mesh buffers. Index connectivity is not geometric welding;
 * folds, open boundaries and multiple components need not be defects. */
export function geometryFacts(geometry:BufferGeometry){
  const position=geometry.getAttribute('position');
  if(!position)return {available:false,reason:'position attribute missing'};
  const index=geometry.index,total=index?.count??position.count;
  const start=geometry.drawRange.start,end=Math.min(total,start+geometry.drawRange.count);
  const parent=Array.from({length:position.count},(_,i)=>i),used=new Set<number>();
  const root=(i:number):number=>{while(parent[i]!==i){parent[i]=parent[parent[i]!]!;i=parent[i]!;}return i;};
  const edges=new Map<string,{count:number;direction:number;length:number}>();
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),cross=new Vector3(),ab=new Vector3(),ac=new Vector3();
  const min=new Vector3(Infinity,Infinity,Infinity),max=new Vector3(-Infinity,-Infinity,-Infinity);
  let invalidVertices=0,invalidIndices=0,degenerateTriangles=0,triangles=0,area=0,minArea=Infinity,maxArea=0;
  for(let i=0;i<position.count;i++){
    a.fromBufferAttribute(position,i);
    if(!a.toArray().every(Number.isFinite))invalidVertices++;else{min.min(a);max.max(a);}
  }
  const epsilon=Number.EPSILON*Math.max(max.clone().sub(min).lengthSq(),Number.MIN_VALUE)*16;
  for(let offset=start;offset+2<end;offset+=3){
    const ids=[0,1,2].map(k=>index?index.getX(offset+k):offset+k);
    if(ids.some(i=>!Number.isInteger(i)||i<0||i>=position.count)){invalidIndices++;continue;}
    triangles++;
    a.fromBufferAttribute(position,ids[0]!);b.fromBufferAttribute(position,ids[1]!);c.fromBufferAttribute(position,ids[2]!);
    const size=cross.crossVectors(ab.subVectors(b,a),ac.subVectors(c,a)).length()/2;
    if(!Number.isFinite(size)||size<=epsilon)degenerateTriangles++;else{area+=size;minArea=Math.min(minArea,size);maxArea=Math.max(maxArea,size);}
    for(let k=0;k<3;k++){
      const i=ids[k]!,j=ids[(k+1)%3]!,key=i<j?`${i}:${j}`:`${j}:${i}`;
      used.add(i);parent[root(i)]=root(j);
      const edge=edges.get(key)??{count:0,direction:0,length:new Vector3().fromBufferAttribute(position,i).distanceTo(new Vector3().fromBufferAttribute(position,j))};
      edge.count++;edge.direction+=i<j?1:-1;edges.set(key,edge);
    }
  }
  const values=[...edges.values()],lengths=values.map(e=>e.length).filter(Number.isFinite);
  return {available:true,space:'geometry-local',topology:index?'indexed':'non-indexed; no implicit welding',
    vertices:position.count,triangles,invalidVertices,invalidIndices,degenerateTriangles,
    indexedComponents:index?new Set([...used].map(root)).size:null,
    boundaryEdges:values.filter(e=>e.count===1).length,nonManifoldEdges:values.filter(e=>e.count>2).length,
    inconsistentWindingEdges:values.filter(e=>e.count===2&&Math.abs(e.direction)===2).length,
    area,triangleAreaRange:minArea===Infinity?null:[minArea,maxArea],
    edgeLengthRange:lengths.length?[lengths.reduce((a,b)=>Math.min(a,b),Infinity),lengths.reduce((a,b)=>Math.max(a,b),0)]:null,
    bounds:invalidVertices===position.count?null:{min:min.toArray(),max:max.toArray()},
    limitation:'Sampled buffer topology only; not an all-self-intersections test, aesthetic judgement, or continuous collision proof.'};
}
