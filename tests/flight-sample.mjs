import assert from 'node:assert/strict';
import {flightSample} from '../runtime/flight-sample.mjs';
const sample=flightSample();
assert.equal(sample.read().base,null);
let t=0;
sample.frame(t);
for(let i=0;i<100;i++)sample.frame(t+=i===99?131:i>=94?33.3:16.67);
const api={state:'walk',_internals:{motorPool:{aboard:true,ride:{view:'cab'},chassis:{speed:12.2}},
  shipView:{viewMode:'cockpit'},carrier:{active:false},nearestAlt:4.5,nodePipeline:{world:{stats:{drawn:700}}}}};
const a=sample.read(api);
assert.equal(a.frames,100);
assert.equal(a.base,Math.round(1000000/t)/10);
assert.deepEqual([a.p50,a.p95,a.p99,a.max,a.stalls],[17,33,33,131,1]);
assert.deepEqual([a.view,a.vehicle,a.altitude,a.speed,a.draws],['cab','rover',5,12,700]);
sample.frame(t+=750);
const b=sample.read({state:'space',_internals:{carrier:{active:true,id:'tianheng',vel:{length:()=>1112}}}});
assert.deepEqual([b.frames,b.p95,b.max,b.stalls,b.speed,b.vehicle],[1,512,750,1,1112,'tianheng']);
assert.equal(sample.read().p95,null);
console.log('world frame pacing and scene log ok');
