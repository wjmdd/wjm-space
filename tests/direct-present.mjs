import {create,native,globals,shutdown} from '../runtime/dx12.mjs';
import {createCanvas,loadImage} from '../runtime/common.mjs';
import assert from 'node:assert/strict';
Object.assign(globalThis,globals);
const {desktop,screen}=native;
const win=desktop(0,1280,720,true);
const gpu=create(),adapter=await gpu.requestAdapter();
const dev=await adapter.requestDevice({requiredFeatures:Array.from(adapter.features),requiredLimits:{maxStorageBufferBindingSize:2**28,maxBufferSize:2**28}});
dev.addEventListener('uncapturederror',event=>{console.error(event.error.message);process.exitCode=1});
const s=screen(0,{width:win.width,height:win.height,log:'artifacts/direct-present.log',quality:1,frames:1,timings:true});
console.log('Native window and swapchain',s);
const w=s.sceneWidth,h=s.sceneHeight;
const tex=(format,width=w,height=h)=>dev.createTexture({size:[width,height],format,usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC});
const color=tex('rgba16float'),motion=tex('rg16float'),depth=tex('r32float');
const result=tex('rgba16float',win.width,win.height),image=tex('bgra8unorm',win.width,win.height);
function fill(t,bytes){dev.queue.writeTexture({texture:t},new Uint8Array(bytes*t.width*t.height),{bytesPerRow:t.width*bytes},[t.width,t.height])}
fill(color,8);fill(motion,4);fill(depth,4);fill(image,4);
const hud=createCanvas(win.width,win.height);const ctx=hud.getContext('2d');
ctx.fillStyle='#ed643a';ctx.fillRect(10,12,72,50);
const view=new Float64Array(58);
for(let k=0;k<48;k+=5){if(k>15)break;view[k]=view[16+k]=view[32+k]=1}
view.set([.1,100000,1,w/h,0,0,0],51);
const patch=createCanvas(17+8,9+8),brush=patch.getContext('2d');
brush.fillStyle='#134589';brush.fillRect(4,4,17,9);
const buffer=patch.data(),blocks=[{x:win.width-17,y:win.height-9,width:17,height:9,guard:4,pixels:buffer},
  {x:26,y:34,width:11,height:6,pixels:Buffer.alloc(11*6*4)}];
for(let i=0;i<30;i++){
  screen(1);
  if(i>1)screen(2,color,motion,depth,result,view);
  screen(3,image,i===0?hud.data():i===17?blocks:null,i===28?'artifacts/direct-present.png':null);
  gpu.poll();
}
const state=screen(4);
console.log('final',state);screen(6);desktop(5);shutdown();
assert.ok(state.timeSamples>0&&state.srStageMs>0&&state.uiStageMs>0);
assert.ok(!state.failed&&state.resolves===28);
const shot=await loadImage('artifacts/direct-present.png');
ctx.clearRect(0,0,win.width,win.height);ctx.drawImage(shot,0,0);
const rgb=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
assert.deepEqual(rgb(26,34),[0,0,0]);
assert.deepEqual(rgb(25,34),[237,100,58]);
assert.deepEqual(rgb(win.width-1,win.height-1),[19,69,137]);
assert.deepEqual(rgb(win.width-18,win.height-1),[0,0,0]);
console.log('Native presentation patches retained across three upload buffers');
