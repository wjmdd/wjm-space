// OS services for the original simulation. All code runs in the local
// JS engine or one of its worker threads, not a page or network service.
import {registerHooks} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readFile,stat} from 'node:fs/promises';
import {resolve,relative,extname,sep} from 'node:path';
import {createCanvas,loadImage,ImageData,Image as Bitmap,Path2D,DOMMatrix} from '@napi-rs/canvas';
import {Worker as Thread} from 'node:worker_threads';
import {resolveObjectURL} from 'node:buffer';
export const engine=new URL('../engine/',import.meta.url);
const base=fileURLToPath(engine);
const mapping=new Map([['three','three.module.js'],['three/webgpu','three.webgpu.js'],['three/tsl','three.tsl.js']]);
registerHooks({resolve(specifier,context,next){
  if(mapping.has(specifier))return {url:new URL('vendor/'+mapping.get(specifier),engine).href,shortCircuit:true};
  if(specifier.startsWith('three/addons/'))return {url:new URL('node_modules/three/examples/jsm/'+specifier.slice(13),engine).href,shortCircuit:true};
  return next(specifier,context);
}});
const types={'.json':'application/json','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.svg':'image/svg+xml','.webp':'image/webp','.glb':'model/gltf-binary','.flac':'audio/flac','.wasm':'application/wasm'};
const fetchNative=globalThis.fetch;
const SystemRequest=globalThis.Request;
export function localURL(s){
  const url=s instanceof URL?s:new URL(String(s?.url??s).replace(/^\//,''),engine);
  // Origin-relative links in authored material libraries refer to the game,
  // not to the root of the Windows drive.
  const path=url.pathname.match(/^\/(?:[A-Z]:\/)?((?:assets|vendor|worlds|src|wjm|node_modules)\/.*)$/i);
  return url.protocol==='file:'&&path?new URL(path[1]+url.search,engine):url;
}
globalThis.Request=class Request extends SystemRequest{
  constructor(s,opts){super(typeof s==='string'?localURL(s):s,opts)}
};
globalThis.fetch=async function fileFetch(path,init){
  const url=localURL(path);
  if(url.protocol==='data:'||url.protocol==='blob:')return fetchNative(path,init);
  // Remote surface libraries have in-engine fallbacks. Play offline by default.
  if(url.protocol!=='file:')return new Response(null,{status:404});
  const file=fileURLToPath(url);
  if(relative(base,file).startsWith('..'))throw new Error('Engine file outside data directory: '+url.href);
  const signal=init?.signal??path?.signal;
  signal?.throwIfAborted?.();
  try{
    let raw=await readFile(file,{signal});
    const type=types[extname(file).toLowerCase()]||'application/octet-stream';
    const range=new Headers(init?.headers??path?.headers??{}).get('range');
    const match=range?.match(/bytes=(\d+)-(\d*)/);
    const headers={'content-type':type,'accept-ranges':'bytes'};
    if(match){const end=match[2]?+match[2]+1:raw.byteLength;
      headers['content-range']='bytes '+match[1]+'-'+(end-1)+'/'+raw.byteLength;raw=raw.subarray(+match[1],end);}
    headers['content-length']=String(raw.byteLength);
    const response=new Response(raw,{headers,status:match?206:200});
    Object.defineProperty(response,'url',{value:url.href});
    return response;
  }catch(err){
    if(err.code!=='ENOENT'&&err.code!=='ENOTDIR')throw err;
    if(!url.href.includes('/audio/')&&!url.href.includes('/surface/'))console.warn('Missing asset',relative(base,file));
    return new Response(null,{status:404});
  }
};
export class Worker {
  constructor(url,options){
    this.handlers={message:new Set(),error:new Set(),messageerror:new Set()};
    const u=localURL(url);
    const leaves=u.href===new URL('src/vegetation/leaf-maps-worker.js',engine).href && !globalThis.wjm?.opening?.skip
      ? globalThis.wjm?.profile : undefined;
    this.node=new Thread(new URL('./worker.mjs',import.meta.url),{workerData:{url:u.href,leaves,body:u.protocol==='blob:'?resolveObjectURL(u.href):null,type:options?.type},execArgv:[]});
    this.node.on('message',data=>this.emit('message',{type:'message',data,target:this}));
    this.node.on('error',error=>{
      console.error('Worker',String(url),error.stack);this.emit('error',{type:'error',message:error.message,error,target:this,preventDefault(){}});
    });
    this.node.on('messageerror',error=>this.emit('messageerror',{type:'messageerror',error,target:this}));
  }
  addEventListener(key,fn){this.handlers[key]?.add(fn)}
  removeEventListener(key,fn){this.handlers[key]?.delete(fn)}
  postMessage(data,list){this.node.postMessage(data,Array.isArray(list)?list:list?.transfer)}
  emit(key,event){this['on'+key]?.(event);for(const fn of this.handlers[key])fn.call(this,event)}
  terminate(){return this.node.terminate()}
}
const CanvasProto=Object.getPrototypeOf(createCanvas(1,1).getContext('2d'));
export const surface=src=>src?.__skia||src?.__bitmap||src;
for(const name of ['drawImage','createPattern']){
  const native=CanvasProto[name];
  CanvasProto[name]=function(source,...args){return native.call(this,surface(source),...args)}
}
export class OffscreenCanvas {
  constructor(w,h){this.__skia=createCanvas(Math.max(w|0,1),Math.max(h|0,1))}
  get width(){return this.__skia.width}
  set width(v){this.__skia.width=v}
  get height(){return this.__skia.height}
  set height(v){this.__skia.height=v}
  getContext(type){return type==='2d'?this.__skia.getContext('2d'):null}
  transferToImageBitmap(){return this.__skia}
  async convertToBlob(options={}){return new Blob([this.__skia.toBuffer(options.type||'image/png')],{type:options.type||'image/png'})}
}
export async function createImageBitmap(src,...args){
  const options=typeof args.at(-1)==='object'?args.pop():{};
  let bitmap=surface(src);
  if(bitmap?.arrayBuffer)bitmap=await loadImage(Buffer.from(await bitmap.arrayBuffer()));
  if(!bitmap?.width)throw new Error('Cannot decode bitmap');
  const [x=0,y=0,w=bitmap.width,h=bitmap.height]=args;
  const width=options?.resizeWidth??w,height=options?.resizeHeight??h;
  let canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  if(options?.imageOrientation==='flipY'){ctx.translate(0,height);ctx.scale(1,-1);}
  if(bitmap instanceof ImageData)ctx.putImageData(bitmap,0,0);
  else ctx.drawImage(bitmap,x,y,w,h,0,0,width,height);
  canvas.close=()=>{};
  return canvas;
}
Object.assign(globalThis,{OffscreenCanvas,ImageData,DOMMatrix,Path2D,Worker,ImageBitmap:createCanvas(1,1).constructor,createImageBitmap});
export {createCanvas,loadImage,Bitmap};
