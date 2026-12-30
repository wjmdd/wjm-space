// Same D3D12 device and packed stream as the game, with no window or plug-in.
import assert from 'node:assert/strict';
import {create,globals,native,shutdown} from '../runtime/dx12.mjs';
const {GPUBufferUsage:B,GPUTextureUsage:T,GPUMapMode:M}=globals;
try{
  const gpu=create(),adapter=await gpu.requestAdapter(),device=await adapter.requestDevice();
  const format='rgba8unorm';
  const tex=device.createTexture({size:[8,8,1],format,usage:T.RENDER_ATTACHMENT|T.COPY_SRC});
  const dst=device.createBuffer({size:8*256,usage:B.COPY_DST|B.MAP_READ});
  const module=device.createShaderModule({code:`
    @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
      let corner=vec2f(f32(i&1u),f32(i>>1u));
      return vec4f(corner*4.0-1.0,0.0,1.0);
    }
    @fragment fn red()->@location(0) vec4f {return vec4f(1,0,0,1);}
    @fragment fn cyan()->@location(0) vec4f {return vec4f(0,1,1,1);}`});
  const pipeline=entryPoint=>device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},
    fragment:{module,entryPoint,targets:[{format}]}});
  const cyan=pipeline('cyan'),red=pipeline('red');
  function record(p){
    const encoder=device.createRenderBundleEncoder({colorFormats:[format]});
    encoder.setPipeline(p);encoder.draw(3);
    return encoder.finish();
  }
  const bundle=record(cyan),other=record(red);
  const encoder=device.createCommandEncoder();
  const pass=encoder.beginRenderPass({colorAttachments:[{view:tex.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}]});
  assert.throws(()=>native.gpu(67,pass._native,new Uint32Array(1),2,[bundle,other]),/count/);
  assert.throws(()=>native.gpu(67,pass._native,new Uint32Array([0]),1,[bundle]),/Expired/);
  assert.throws(()=>native.gpu(67,pass._native,new Uint32Array([native.gpu(83,red._native)]),1,[red]),/Invalid/);
  assert.throws(()=>native.gpu(80,pass._native,new Uint32Array([50,1]),2,[null,red],false,new Uint32Array(1)),/Truncated/);
  assert.throws(()=>native.gpu(80,pass._native,new Uint32Array([50,1]),2,[null,red],false,new Uint32Array([0,0])),/Expired/);
  pass.executeBundles([]);
  pass.setPipeline(red);pass.draw(3);
  pass.executeBundles(Array.from({length:1109},(_,i)=>i===1108?bundle:other));
  pass.executeBundles([other,bundle]);
  pass.setScissorRect(0,0,4,8);
  pass.setPipeline(red);pass.draw(3);pass.end();
  encoder.copyTextureToBuffer({texture:tex},{buffer:dst,bytesPerRow:256},[8,8,1]);
  device.queue.submit([encoder.finish()]);
  await dst.mapAsync(M.READ);
  const rgba=new Uint8Array(dst.getMappedRange());
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){
    const i=y*256+x*4;
    assert.deepEqual([...rgba.subarray(i,i+4)],x<4?[255,0,0,255]:[0,255,255,255]);
  }
  dst.unmap();dst.destroy();tex.destroy();
  console.log('Native draw stream OK, 1111 bundles, scissor, stale and malformed IDs');
}finally{shutdown()}
