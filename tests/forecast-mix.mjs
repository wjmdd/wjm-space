import assert from 'node:assert/strict';
import {native} from '../runtime/dx12.mjs';
import {mixForecast} from '../engine/src/cloud/planet-weather-stream.js';
assert.equal(typeof native.mixForecast,'function');
let seed=145;
function series(n){
  const a=new Float32Array(n+1);
  for(let i=0;i<a.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    a[i]=(seed-2**31)*2**(i%11-31);
  }
  return a.subarray(1);
}
for(const size of [0,1,2,3,4,5,13,267,8192,65545]){
  const a=series(size),b=series(size);
  for(const held of [null,series(size)])for(const w of [0,1,.43504]){
    const src=new Float32Array(size+5).fill(959), dst=src.slice();
    globalThis.wjm=undefined;
    mixForecast(src,a,b,size,w,held,.635);
    globalThis.wjm={mixForecast:native.mixForecast};
    mixForecast(dst,a,b,size,w,held,.635);
    assert.deepEqual(dst,src);
  }
}
const a=series(7);
assert.throws(()=>native.mixForecast(a,a,a,8,.2),/size/);
assert.throws(()=>native.mixForecast(a,a,a,7,.5,series(3),.2),/size/);
assert.throws(()=>native.mixForecast(a,a,new Uint8Array(7),7,.5),/Float32/);
console.log('Forecast interpolation matches the CPU weather reference, including held forecasts, tails and typed offsets.');
