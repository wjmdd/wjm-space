import assert from 'node:assert/strict';
import { native } from '../runtime/dx12.mjs';
import { Grove, SIDE, WIDTH, START } from '../engine/src/vegetation/grove.js';
import { hollow } from '../engine/src/vegetation/woodland-pattern.js';

assert.equal(typeof native.composeGrove, 'function');
const g = new Grove(), camera = g.u.clone().set(0,100000,0);
const planet = {
  R:100000, intSeed:255, fullMaxFreq:5, seaLevel:0,
  height:q=>7*Math.sin(q.x*1234)+21*Math.sin(q.z*6789),
  landMoisture:q=>0.5+0.4*Math.sin(q.x*1e5),
  landT:h=>h, woodlandCover:(q,h,m)=>Math.min(1,0.2+0.83*m),
};
g.u.set(2,0,0);
g.v.set(0,0,2);
let seed=5528;
const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
const image=new Uint8Array(START+WIDTH**2+15).fill(71);
for(const [left,top] of [[-127.5,-127.5],[-111.5,-143.5],[48.5,320.5]]){
  g.left=left;g.top=top;
  assert(g.prepareTiles(planet,camera));
  const first=g.tiles.values().next().value;
  assert.equal(first[6],Math.fround(hollow(left*.5,planet.R,top*.5,planet.intSeed)));
  for(const plane of g.planes){
    for(let i=0;i<plane.length;i++)plane[i]=random()<.65?0:random()*1.55;
  }
  const planes=g.planes.map(p=>p.slice());
  const out=image.slice();
  globalThis.wjm=undefined;
  g.compose(out);
  const actual=image.slice();
  native.composeGrove(planes,[...g.tiles.values()],actual);
  assert.deepEqual(actual,out);
  for(let i=0;i<planes.length;i++)assert.deepEqual(planes[i],g.planes[i]);
}
const cells=[...g.tiles.values()];
for(const invalid of [[],cells.slice(0,-1),cells.with(0,new Float32Array(99)),cells.with(255,new Uint32Array(16*16*9))]){
  assert.throws(()=>native.composeGrove(g.planes,invalid,image),/grove/i);
}
assert.throws(()=>native.composeGrove(g.planes,cells,image.subarray(0,START+WIDTH**2-1)), /atlas/i);
assert.throws(()=>native.composeGrove(g.planes.with(3,new Float32Array(SIDE*SIDE-1)),cells,image), /grove/i);
assert(image.every(x=>x===71));
console.log('Grove composition matches CPU masks and packed R8 channels, including shifted windows');
