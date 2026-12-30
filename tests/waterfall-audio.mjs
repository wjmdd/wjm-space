// Exercise the real native Web Audio implementation offline. No audio output,
// no global Web Audio constructors and no GPU are needed for this test.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {FallSound} from '../engine/src/waterfalls/sound.js';
const {OfflineAudioContext}=createRequire(new URL('../runtime/package.json',import.meta.url))('node-web-audio-api');
const sampleRate=24000;
const ctx=new OfflineAudioContext(2,sampleRate,sampleRate);
const noiseBuffer=ctx.createBuffer(1,4*sampleRate,sampleRate);
const noise=noiseBuffer.getChannelData(0);
let state=12345;
for(let i=0;i<noise.length;i++){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  noise[i]=(state/4294967296-.5)*.09;
}
const master=ctx.createGain();master.connect(ctx.destination);
const audio={ctx,noiseBuffer,master};
const waterfall=new FallSound();
assert.equal(typeof globalThis.AudioParam,'undefined');
waterfall.hear(audio,0,2500,0,0);
assert.ok(!waterfall.out);
waterfall.hear(audio,.36,24,.2,0);
const voices=waterfall.voices;
assert.deepEqual(voices.map(s=>Math.round(s.playbackRate.value*100)),[80,127,290]);
assert.ok(voices.every(s=>s.loop&&s.buffer));
assert.equal(waterfall.air.type,'lowpass');
for(let i=0;i<300;i++){
  waterfall.hear(audio,i%5?.33:0,20+i,.2,i%2);
  assert.equal(waterfall.voices,voices,'re-entering the cove must reuse the three sources');
}
const rendered=await ctx.startRendering();
for(let i=0;i<2;i++){
  const out=rendered.getChannelData(i);
  assert.ok(out.every(Number.isFinite));
  assert.ok(out.some(s=>Math.abs(s)>1e-5),'silent waterfall');
}
console.log('Waterfall OK: native stereo audio, 300 updates, one voice bank');
