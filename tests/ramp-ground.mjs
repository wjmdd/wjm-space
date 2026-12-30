// Run with runtime/node.exe tests/ramp-ground.mjs. No saves or GPU required.
import assert from 'node:assert/strict';
import { ShipView } from '../engine/src/ship-view.js';
let heights=0, mesh=0, lift=0;
const planet={R:6000000,fullMaxFreq:9000,landform:{},
  surfaceRadius(){++heights;return this.R},
  lod:{renderedRadiusAt(){++mesh;return planet.R+lift}}
};
const ship={parkedPlanet:planet,parkedLocal:{x:0,y:planet.R+1.3,z:0},
  parkedLocalQuat:{x:0,y:0,z:0,w:1},hoverMode:'low',afloat:false};
const view=Object.assign(Object.create(ShipView.prototype),{
  ship,t:0,def:{dims:{rampHingeY:0,rampHingeZ:0}},_rampEnvelopePivot:null,
  _rampEnvelope:[{x:0,dy:0,dz:2},{x:.8,dy:0,dz:1.6}]
});
const solve=()=>{view.t+=1;return view.groundClampedRampMax()};
const original=solve();
assert.ok(original>0&&original<1);
let before=heights,oldMesh=mesh;
assert.equal(solve(),original);
assert.equal(heights,before,'no repeat procedural solves');
assert.ok(mesh>oldMesh,'a morphing mesh must be tested again');
lift=.6;assert.ok(solve()<original);
lift=0;assert.equal(solve(),original);
for (const change of [()=>ship.parkedLocal.x+=1,()=>planet.fullMaxFreq++,()=>planet.landform={}]){
  before=heights;change();solve();assert.ok(heights>before);
}
before=heights;ship.afloat=true;solve();assert.equal(heights,before);
ship.afloat=false;ship.hoverMode='high';assert.equal(solve(),.57);
view.stationRampLimit=.46;assert.equal(solve(),.46);
console.log('ramp ground probes OK');
