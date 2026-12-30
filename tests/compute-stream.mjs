// Native D3D12 readback. Checks commands spanning multiple stream buffers,
// indirect dispatches, scratch offsets and a malformed-list rejection.
import assert from 'node:assert/strict';
import { create, globals, shutdown, native } from '../runtime/dx12.mjs';
const {GPUBufferUsage:U,GPUShaderStage:S,GPUMapMode:M}=globals;
try{
  const gpu=create(), adapter=await gpu.requestAdapter();
  const device=await adapter.requestDevice(), queue=device.queue;
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:S.COMPUTE,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:4}},
    {binding:1,visibility:S.COMPUTE,buffer:{type:'storage'}}
  ]});
  const pipeline=device.createComputePipeline({
    layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
    compute:{entryPoint:'main',module:device.createShaderModule({code:`
      @group(0) @binding(0) var<uniform> slot: u32;
      @group(0) @binding(1) var<storage,read_write> hits: array<atomic<u32>>;
      @compute @workgroup_size(1) fn main() { atomicAdd(&hits[slot],1u); }`})}});
  const offsets=device.createBuffer({size:512,usage:U.UNIFORM|U.COPY_DST});
  queue.writeBuffer(offsets,256,new Uint32Array([1]));
  const indirect=device.createBuffer({size:16,usage:U.INDIRECT|U.COPY_DST});
  queue.writeBuffer(indirect,0,new Uint32Array([0,2,2,1]));
  const dst=device.createBuffer({size:8,usage:U.COPY_SRC|U.STORAGE});
  const map=device.createBuffer({size:8,usage:U.MAP_READ|U.COPY_DST});
  const group=device.createBindGroup({layout,entries:[
    {binding:0,resource:{buffer:offsets,size:4}},{binding:1,resource:{buffer:dst}}]});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
  assert.throws(()=>native.gpu(82,pass._native,new Uint32Array([72,1]),2,[null],false),/Truncated/);
  pass.setPipeline(pipeline);
  const scratch=new Uint32Array([333,0,111]);
  for(let i=0;i<3700;i++){
    scratch[1]=(i&1)*256;
    pass.setBindGroup(0,group,scratch,1,1);
    scratch[1]=4096;
    if(i&1)pass.dispatchWorkgroupsIndirect(indirect,4);
    else pass.dispatchWorkgroups(3);
  }
  pass.end();
  encoder.copyBufferToBuffer(dst,0,map,0,8);
  queue.submit([encoder.finish()]);
  await map.mapAsync(M.READ);
  const hits=Array.from(new Uint32Array(map.getMappedRange()));
  assert.deepEqual(hits,[5550,7400]);
  map.unmap();
  console.log('Native compute stream OK',hits);
}finally{shutdown()}
