import type {ModelTask,Artifact} from '../../server/agent/contracts.ts';

/** Handwritten ABI fixture, not a model response or a visual quality benchmark. */
export const modelTask:ModelTask={id:'blade',prompt:'一块有厚度的红色剑刃测试块',contract:{parts:['blade'],size:[.4,.2,2],origin:'几何中心'}};
export const modelAsset:Artifact={source:`function create() {
return {parts:[{name:'blade',geometry:own(new THREE.BoxGeometry(.4,.2,2)),
material:own(new THREE.MeshBasicMaterial({color:0xffffff,transparent:true})),color:[1,.05,.02,.8]}]};
}
return {create};`};
