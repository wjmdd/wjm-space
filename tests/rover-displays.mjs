import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {createCanvas} from '../runtime/common.mjs';
const {RoverDisplays}=await import('../engine/src/rover/displays.js');
globalThis.document={createElement:()=>createCanvas(1024,1024)};
globalThis.wjm={native:true,flight:true,display:{}};
const screen=new RoverDisplays(), local=new RoverDisplays(createCanvas(1024,1024));
const input={
  speed:14,gear:'D',mode:'TRAVERSE',clock:'14:09',grade:1.8,roll:0.7,heading:172,
  wheels:Array.from({length:6},()=>({q:.2,load:.6,slip:.04,angle:.1,contact:true})),
  slip:.04,hand:false,afloat:false,charge:.7,power:410,temp:22,air:'1.00 bar',elevation:135,
  ship:{distance:154,bearing:.38},link:.8,at:{x:7,z:-7},ground:(x,z)=>3*Math.sin(.04*x)+z*.1,
};
async function settled(){
  const end=performance.now()+8000;
  while(screen.pending){
    assert.ok(performance.now()<end,'dashboard timeout');
    await pause(5);
  }
  assert.ok(screen.worker,'unexpected synchronous fallback');
}
try{
  for(let n=0;n<=8;n++){
    if(n===2){
      for(let i=0;i<48;i++) {screen.scan(input); local.scan(input)}
      assert.ok(screen.map.ready&&local.map.ready);
    }
    if(n===4)input.radio={muted:false,isAudible:()=>true,getTrack:()=>({title:'Test',freq:'90.0',id:2}),
      getSpectrum:n=>Array(n).fill(.52),getCurrentTime:()=>23,getDuration:()=>98};
    input.speed+=.6;
    local.update(.1,input);
    assert.equal(screen.update(.1,input),false);
    await settled();
    assert.ok(local.canvas.data().equals(screen.canvas.wjmPixels),'rover pixels differ on draw '+n);
  }
  const last=screen.canvas.wjmPixels;
  screen.update(.1,input);
  screen.rebase((x,z)=>[x-7,z+7]);
  await settled();
  assert.equal(screen.canvas.wjmPixels,last);
  assert.equal(screen.map.ready,false);
  screen.worker.onerror();
  assert.equal(screen.worker,null);
  assert.equal(screen.update(.1,input),true);
  assert.equal(screen.canvas.wjmPixels,null);
  console.log('Rover dashboard matched speed, survey and radio. Stale replies ignored. Worker fallback passed.');
} finally {
  screen.dispose();local.dispose();
}
