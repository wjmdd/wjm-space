import assert from 'node:assert/strict';
import {Vector3} from '../engine/vendor/three.core.js';
import {ChunkedLOD} from '../engine/src/quadtree.js';

// No GPU, worker pool or planet needed. Exercise the scheduling boundary
// with real vector operations and an observable synchronous walk.
const lod=Object.create(ChunkedLOD.prototype);
const camera=new Vector3(0,200000,0), walks=[];
Object.assign(lod,{focused:true,visible:true,startupPriority:false,edgeChanges:new Set(),
  _cameraClearance:5,planet:{},opticalZoom:0,viewCone:.58,
  viewForward:new Vector3(0,0,-1),camLocal:new Vector3(),
  update(eye,dt){this.camLocal.copy(eye);walks.push(dt)}});
let total=0;
function tick(expected,dt=.03,flight=true){
  const n=walks.length;
  total+=dt;
  lod.updateForView(camera,dt,flight);
  assert.equal(walks.length,n+Number(expected),'walk at '+total.toFixed(3));
  assert.ok(Math.abs(walks.reduce((a,b)=>a+b)+(lod.carriedTime||0)-total)<1e-6);
}
tick(true);
tick(false); tick(false); tick(false); tick(true);
assert.ok(Math.abs(walks.at(-1)-.12)<1e-6);
camera.x+=1; tick(false);
camera.x+=1; tick(true);
lod.viewForward.set(.1,0,-.995); tick(true);
lod.viewCone+=.10; tick(true);
lod.groundLodDeficit=1;
tick(false); tick(false); tick(true);
lod.groundLodDeficit=0;
lod.edgeChanges.add(42); tick(true);
lod.edgeChanges.clear(); tick(true); tick(false);
lod.visible=false; tick(true);
lod.visible=true; tick(true); tick(false);
tick(true,.01,false); tick(true); tick(false);
lod.opticalZoom=1; camera.x+=.6; tick(true);
lod.startupPriority=true; tick(true); tick(true);
lod.startupPriority=false; tick(true);
lod._cameraClearance=13000; tick(true); tick(true);
lod._cameraClearance=110;lod.opticalZoom=0;lod.planet.depthField=true;
tick(true);tick(false,.12);tick(true,.03);
camera.x+=15;tick(true);tick(true,0);
console.log('LOD movement, turn, zoom, deadlines, view changes and time accounting ok');
