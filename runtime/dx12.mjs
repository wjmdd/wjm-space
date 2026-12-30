// Script-side command encoders. Interface names keep the original engine and
// authored WGSL usable. Native handles and command lists live in wjm.node.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
export const native=require('./wjm.node');
const tracing=process.argv.includes('--verify')&&process.argv.includes('--metrics');
const counters=new Map();
function counted(method,prefix){
  return function(op,...args){
    const id=prefix+op;
    let bucket=counters.get(id);
    if(!bucket)counters.set(id,bucket={calls:0,time:0,total:0});
    const now=performance.now();
    const out=method(op,...args);
    bucket.time+=performance.now()-now;
    bucket.calls++;
    if(op===67)bucket.total+=args[2]??args[1].length;
    if(op===80||op===82)bucket.total+=args[2];
    return out;
  };
}
if(tracing)native.screen=counted(native.screen,'present.');
const op=tracing?counted(native.gpu,'gpu.'):native.gpu;
export function drainStats(n){
  const out=Array.from(counters).sort((a,b)=>b[1].time-a[1].time).slice(0,10)
    .map(([k,b])=>k+'='+ (b.time/n).toFixed(2)+'ms/'+(b.calls/n).toFixed(1)+(b.total?'/'+Math.round(b.total/n):''));
  counters.clear();return out.join(' ');
}
let maintenance,device,pendingTimer;
const noop=()=>{};
function poll(){
  const stats=op(2);
  if(typeof stats==='number')return stats;
  for(const message of stats.errors)device?.notify({message});
  if(stats.lost)device?.reportLoss({reason:'unknown',message:stats.lost});
  return stats.pending;
}
function wake(){
  if(!pendingTimer)pendingTimer=setTimeout(()=>{
    pendingTimer=null;
    if(poll()>0)wake();
  },1);
}
function asyncResult(value){wake();return value}
class NativeResource {
  constructor(tag,descriptor){
    this._native=tag;
    this._stamp=0;this._slot=0;this._key=0;
    this.label=descriptor?.label??'';
  }
}
class GPUBuffer extends NativeResource {
  constructor(handle,d){
    super(handle,d);
    this.size=d.size;this.usage=d.usage;
    this.mapState=d.mappedAtCreation?'mapped':'unmapped';
    this._read=false;this._views=null;this._start=0;this._length=this.size;
  }
  unmap(){
    if(this._views)for(const ab of this._views)if(ab.byteLength)op(37,ab);
    this._views=null;this.mapState='unmapped';op(27,this._native);
  }
  getMappedRange(start=0,size=this.size-start){
    if(this.mapState!=='mapped'||start<this._start||size<0||start+size>this._start+this._length)throw Error('Buffer mapping outside range');
    const result=op(29,this._native,start,size,this._read);
    (this._views??=[]).push(result);return result;
  }
  async mapAsync(mode,start=0,size=this.size-start){
    this.mapState='pending';this._read=!!(mode&1);this._start=start;this._length=size;
    // Mapping flushes the native command batch. Let the rest of this
    // frame's synchronous draws submit first for read-only staging buffers.
    if(this._read){
      const ticket=this._ticket={};
      await Promise.resolve();
      if(this.mapState!=='pending'||ticket!==this._ticket)throw new DOMException('Readback cancelled','AbortError');
    }
    try{await asyncResult(op(28,this._native,mode,start,size));this.mapState='mapped'}
    catch(e){this.mapState='unmapped';throw e}
  }
  destroy(){if(this.mapState!=='unmapped')this.unmap();op(25,this._native)}
}
class GPUTextureView extends NativeResource {}
class GPUTexture extends NativeResource {
  constructor(handle,d){
    super(handle,d);
    this.width=d.size.width??d.size[0];
    this.height=d.size.height??d.size[1]??1;
    this.depthOrArrayLayers=d.size.depthOrArrayLayers??d.size[2]??1;
    this.mipLevelCount=d.mipLevelCount??1;this.sampleCount=d.sampleCount??1;
    this.dimension=d.dimension??'2d';this.format=d.format;this.usage=d.usage;
  }
  createView(desc){return new GPUTextureView(op(12,desc,this._native),desc)}
  destroy(){op(26,this._native)}
}
class GPUSampler extends NativeResource {}
class GPUBindGroup extends NativeResource {}
class GPUBindGroupLayout extends NativeResource {}
class GPUPipelineLayout extends NativeResource {}
class GPUShaderModule extends NativeResource {
  getCompilationInfo(){return asyncResult(op(30,this._native))}
}
class GPURenderPipeline extends NativeResource {
  getBindGroupLayout(i){return new GPUBindGroupLayout(op(23,this._native,i))}
}
class GPUComputePipeline extends NativeResource {
  getBindGroupLayout(i){return new GPUBindGroupLayout(op(23,this._native,i))}
}
class GPUQuerySet extends NativeResource {
  constructor(handle,d){super(handle,d);this.type=d.type;this.count=d.count}
  destroy(){op(24,this._native)}
}
class GPUCommandBuffer extends NativeResource {}
class GPURenderBundle extends NativeResource {}
class Encoder extends NativeResource {
  pushDebugGroup(){}
  insertDebugMarker(){}
  popDebugGroup(){}
}
class DirectDraw extends Encoder {
  setPipeline(p){op(50,this._native,p._native)}
  setBindGroup(i,g,o,start,n){op(51,this._native,i,g?._native,o,start,n)}
  setVertexBuffer(i,b,off,size){op(52,this._native,i,b?._native,off,size)}
  setIndexBuffer(b,fmt,off,size){op(53,this._native,b._native,fmt,off,size)}
  draw(count,instances,first,start){op(54,this._native,count,instances,first,start)}
  drawIndexed(count,instances,first,base,start){op(55,this._native,count,instances,first,base,start)}
  drawIndirect(b,off){op(56,this._native,b._native,off)}
  drawIndexedIndirect(b,off){op(57,this._native,b._native,off)}
}
// Retain object references until native replay. Never expose a GPU or
// CPU address to the game. Use the direct path for unusually large ranges.
const streamPool=[];
const streamKey=obj=>obj._key||(obj._key=op(83,obj._native));
let bundleKeys=new Uint32Array(1024);
let nextStamp=0;
class DrawStream {
  constructor(){this.refs=[null];this.words=new Uint32Array(32768);this.keys=new Uint32Array(this.words.length+1);this.reset()}
  reset(){this.length=0;this.refs.length=1;this.stamp=++nextStamp}
  ref(obj){
    if(!obj)return 0;
    if(obj._stamp===this.stamp)return obj._slot;
    obj._stamp=this.stamp;
    obj._slot=this.refs.length;this.refs.push(obj._native);
    this.keys[obj._slot]=streamKey(obj);
    return obj._slot;
  }
}
class PackedDraw extends DirectDraw{
  constructor(handle,d){super(handle,d);this.stream=streamPool.pop()||new DrawStream()}
  flush(end=false){
    const s=this.stream;
    if(s.length)op(80,this._native,s.words,s.length,s.refs,end,s.keys);
    else if(end)op(60,this._native);
    s.reset();
    if(end){if(streamPool.length<12)streamPool.push(s);this.stream=null}
  }
  room(n){
    const s=this.stream;
    if(s.length+n>s.words.length)this.flush();
    return s;
  }
  setPipeline(p){
    const s=this.room(2),w=s.words;let i=s.length;
    w[i++]=50;w[i++]=s.ref(p);s.length=i;
  }
  setBindGroup(index,group,offsets,start=0,n){
    const size=n??(offsets?offsets.length-start:0);
    if(size>256||size<0||start<0||(offsets&&size+start>offsets.length)){
      this.flush();return super.setBindGroup(index,group,offsets,start,n);
    }
    const s=this.room(4+size),w=s.words;let i=s.length;
    w[i++]=51;w[i++]=index;w[i++]=s.ref(group);w[i++]=size;
    for(let j=0;j<size;j++)w[i++]=offsets[start+j];
    s.length=i;
  }
  setVertexBuffer(index,b,offset=0,size){
    if(offset>0xffffffff||size>=0xffffffff){this.flush();return super.setVertexBuffer(index,b,offset,size)}
    const s=this.room(5),w=s.words;let i=s.length;
    w[i++]=52;w[i++]=index;w[i++]=s.ref(b);w[i++]=offset;w[i++]=size??0xffffffff;s.length=i;
  }
  setIndexBuffer(b,fmt,offset=0,size){
    if(offset>0xffffffff||size>=0xffffffff){this.flush();return super.setIndexBuffer(b,fmt,offset,size)}
    const s=this.room(5),w=s.words;let i=s.length;
    w[i++]=53;w[i++]=s.ref(b);w[i++]=fmt==='uint32'?32:16;w[i++]=offset;w[i++]=size??0xffffffff;s.length=i;
  }
  draw(count,instances=1,first=0,start=0){
    const s=this.room(5),w=s.words;let i=s.length;
    w[i++]=54;w[i++]=count;w[i++]=instances;w[i++]=first;w[i++]=start;s.length=i;
  }
  drawIndexed(count,instances=1,first=0,base=0,start=0){
    const s=this.room(6),w=s.words;let i=s.length;
    w[i++]=55;w[i++]=count;w[i++]=instances;w[i++]=first;w[i++]=base;w[i++]=start;s.length=i;
  }
  indirect(tag,b,off){
    const s=this.room(3),w=s.words;let i=s.length;
    w[i++]=tag;w[i++]=s.ref(b);w[i++]=off;s.length=i;
  }
  drawIndirect(b,off){this.indirect(56,b,off)}
  drawIndexedIndirect(b,off){this.indirect(57,b,off)}
}
class GPURenderPassEncoder extends PackedDraw {
  end(){this.flush(true)}
  setViewport(x,y,w,h,min,max){this.flush();op(61,this._native,x,y,w,h,min,max)}
  setScissorRect(x,y,w,h){this.flush();op(62,this._native,x,y,w,h)}
  setStencilReference(ref){this.flush();op(63,this._native,ref)}
  setBlendConstant(color){this.flush();op(64,this._native,color)}
  beginOcclusionQuery(i){this.flush();op(65,this._native,i)}
  endOcclusionQuery(){this.flush();op(66,this._native)}
  executeBundles(items){
    this.flush();
    // Resolve thousands of resident tile bundles without a JS array
    // allocation or crossing N-API per tile. Keep owners live through op().
    const n=items.length;
    if(n>bundleKeys.length)bundleKeys=new Uint32Array(n*2);
    for(let i=0;i<n;i++)bundleKeys[i]=streamKey(items[i]);
    op(67,this._native,bundleKeys,n,items);
  }
  writeTimestamp(set,i){this.flush();op(68,this._native,set._native,i)}
}
class GPURenderBundleEncoder extends DirectDraw {
  finish(desc){return new GPURenderBundle(op(69,this._native,desc),desc)}
}
// Coalesce compute calls, especially the hundreds of small vegetation
// visibility dispatches. Dynamic offsets must be copied when set, before
// the caller can reuse a scratch array. Queries remain in command order.
class GPUComputePassEncoder extends Encoder {
  constructor(handle,d){super(handle,d);this.stream=streamPool.pop()||new DrawStream()}
  flush(end=false){
    const s=this.stream;
    if(s.length)op(82,this._native,s.words,s.length,s.refs,end,s.keys);
    else if(end)op(74,this._native);
    s.reset();
    if(end){if(streamPool.length<12)streamPool.push(s);this.stream=null}
  }
  room(n){
    const s=this.stream;
    if(s.length+n>s.words.length)this.flush();
    return s;
  }
  setPipeline(p){
    const s=this.room(2),w=s.words;
    w[s.length++]=70;w[s.length++]=s.ref(p);
  }
  setBindGroup(index,group,offsets,start=0,count){
    const size=count??(offsets?offsets.length-start:0);
    if(!Number.isInteger(size)||!Number.isInteger(start)||size>256||size<0||start<0||size+start>(offsets?.length??0)){
      this.flush();op(71,this._native,index,group?._native,offsets,start,count);return;
    }
    const s=this.room(4+size),w=s.words;let i=s.length;
    w[i++]=71;w[i++]=index;w[i++]=s.ref(group);w[i++]=size;
    for(let j=0;j<size;j++)w[i++]=offsets[start+j];
    s.length=i;
  }
  dispatchWorkgroups(x,y=1,z=1){
    const s=this.room(4),w=s.words;let i=s.length;
    w[i++]=72;w[i++]=x;w[i++]=y;w[i++]=z;s.length=i;
  }
  dispatchWorkgroupsIndirect(b,off){
    if(off>0xffffffff||off<0){this.flush();op(73,this._native,b._native,off);return}
    const s=this.room(3),w=s.words;
    w[s.length++]=73;w[s.length++]=s.ref(b);w[s.length++]=off;
  }
  end(){this.flush(true)}
  writeTimestamp(set,i){this.flush();op(75,this._native,set._native,i)}
}
class GPUCommandEncoder extends Encoder {
  beginRenderPass(d){return new GPURenderPassEncoder(op(40,this._native,d),d)}
  beginComputePass(d){return new GPUComputePassEncoder(op(41,this._native,d),d)}
  finish(d){return new GPUCommandBuffer(op(42,this._native,d),d)}
  copyBufferToBuffer(src,off,dst,target,size){
    if(typeof off==='object'){size=dst??src.size;dst=off;off=target=0}
    op(43,this._native,src._native,off,dst._native,target,size??src.size-off);
  }
  copyTextureToBuffer(src,dst,size){op(44,this._native,src,dst,size)}
  copyBufferToTexture(src,dst,size){op(45,this._native,src,dst,size)}
  copyTextureToTexture(src,dst,size){op(46,this._native,src,dst,size)}
  clearBuffer(buf,off,size){op(47,this._native,buf._native,off,size)}
  resolveQuerySet(set,first,n,dst,off){op(48,this._native,set._native,first,n,dst._native,off)}
  writeTimestamp(set,i){op(49,this._native,set._native,i)}
}
class GPUQueue {
  submit(list){op(35,list)}
  writeBuffer(buffer,off,data,start=0,count){
    const size=data.BYTES_PER_ELEMENT||1;
    op(33,buffer._native,off,data,start*size,count===undefined?undefined:count*size);
  }
  writeTexture(dest,data,layout,extent){op(34,dest,data,layout,extent)}
  onSubmittedWorkDone(){return asyncResult(op(36))}
}
class GPUDevice {
  constructor(desc){
    this.listeners=new Set();
    this.lost=new Promise(resolve=>this.reportLoss=resolve);
    this.features=new Set(desc.features);this.limits=desc.limits;this.adapterInfo=desc.info;
    this.queue=new GPUQueue();
  }
  addEventListener(type,listener){if(type==='uncapturederror')this.listeners.add(listener)}
  removeEventListener(type,listener){if(type==='uncapturederror')this.listeners.delete(listener)}
  notify(error){
    const event={error,preventDefault:noop};
    this.onuncapturederror?.(event);
    for(const fn of this.listeners)fn(event);
  }
  createBuffer(d){return new GPUBuffer(op(10,d),d)}
  createTexture(d){return new GPUTexture(op(11,d),d)}
  createSampler(d){return new GPUSampler(op(13,d),d)}
  createBindGroupLayout(d){return new GPUBindGroupLayout(op(14,d),d)}
  createBindGroup(d){return new GPUBindGroup(op(15,d),d)}
  createPipelineLayout(d){return new GPUPipelineLayout(op(16,d),d)}
  createShaderModule(d){return new GPUShaderModule(op(17,d),d)}
  createQuerySet(d){return new GPUQuerySet(op(18,d),d)}
  createCommandEncoder(d){return new GPUCommandEncoder(op(19,d),d)}
  createComputePipeline(d){return new GPUComputePipeline(op(20,d,false),d)}
  createRenderPipeline(d){return new GPURenderPipeline(op(21,d,false),d)}
  async createComputePipelineAsync(d){return new GPUComputePipeline(await asyncResult(op(20,d,true)),d)}
  async createRenderPipelineAsync(d){return new GPURenderPipeline(await asyncResult(op(21,d,true)),d)}
  createRenderBundleEncoder(d){return new GPURenderBundleEncoder(op(22,d),d)}
  pushErrorScope(type){op(31,type)}
  popErrorScope(){return asyncResult(op(32))}
  destroy(){shutdown()}
}
class GPUAdapter {
  constructor(desc){this.info=desc.info;this.features=new Set(desc.features);this.limits=desc.limits}
  async requestDevice(options={}){return device??=new GPUDevice(op(1,options))}
  async requestAdapterInfo(){return this.info}
}
export const globals={GPUAdapter,GPUDevice,GPUQueue,GPUTexture,GPUTextureView,GPUBuffer,GPUBindGroupLayout,GPUBindGroup,GPUQuerySet,
  GPUShaderModule,GPURenderPipeline,GPUComputePipeline,GPUSampler,GPUPipelineLayout,GPUCommandBuffer,GPUCommandEncoder,
  GPURenderPassEncoder,GPURenderBundle,GPURenderBundleEncoder,GPUComputePassEncoder,
  GPUShaderStage:{VERTEX:1,FRAGMENT:2,COMPUTE:4},GPUMapMode:{READ:1,WRITE:2},
  GPUTextureUsage:{COPY_SRC:1,COPY_DST:2,TEXTURE_BINDING:4,STORAGE_BINDING:8,RENDER_ATTACHMENT:16},
  GPUColorWrite:{RED:1,GREEN:2,BLUE:4,ALPHA:8,ALL:15},
  GPUBufferUsage:{MAP_READ:1,MAP_WRITE:2,COPY_SRC:4,COPY_DST:8,INDEX:16,VERTEX:32,UNIFORM:64,STORAGE:128,INDIRECT:256,QUERY_RESOLVE:512}
};
export const stats=()=>op(3);
export function shutdown(){
  clearInterval(maintenance);clearTimeout(pendingTimer);device?.reportLoss({reason:'destroyed'});op(4);
}
export function create(){
  let adapter;
  maintenance=setInterval(poll,25).unref();
  const gpu={
    requestAdapter:async()=>adapter??=new GPUAdapter(op(0,process.env.WJM_CACHE||resolve(process.env.LOCALAPPDATA||'.','wjm-space'))),
    getPreferredCanvasFormat:()=> 'bgra8unorm',
    wgslLanguageFeatures:new Set(['readonly_and_readwrite_storage_textures','packed_4x8_integer_dot_product','pointer_composite_access','unrestricted_pointer_parameters']),
    stats,poll
  };
  return gpu;
}
