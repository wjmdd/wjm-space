// Win32 platform adapter for the original game. There is no script execution,
// navigation, browser renderer or server in the in-memory menu/control tree.
import {engine,createCanvas,loadImage,surface,localURL} from './common.mjs';
import {Window} from 'happy-dom';
import {create,globals} from './dx12.mjs';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import 'fake-indexeddb/auto';

const set=(o,key,value)=>Object.defineProperty(o,key,{value,configurable:true,writable:true});
export function platform({width=1280,height=720,params='',profile,backend='d3d12',onExit,onFullscreen,onLock,onFrame,onError}={}){
  const win=new Window({url:new URL('index.html?desktop=1&lang=zh-CN&'+params,engine).href,width,height,settings:{
    disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,
    disableIframePageLoading:true,disableErrorCapturing:true,enableImageFileLoading:false,
    navigation:{disableMainFrameNavigation:true,disableChildFrameNavigation:true,disableChildPageNavigation:true}
  }});
  const doc=win.document;
  win.Option??=function Option(text='',value=text,defaultSelected=false,selected=false) {
    const el=doc.createElement('option');el.textContent=text;el.value=value;el.defaultSelected=defaultSelected;el.selected=selected;return el;
  };
  set(globalThis,'Option',win.Option);
  const names=['document','location','history','screen','navigator','localStorage','sessionStorage','HTMLElement','MutationObserver','HTMLCanvasElement',
    'HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement','HTMLButtonElement','HTMLDialogElement','HTMLImageElement','HTMLVideoElement','Image','Audio',
    'Node','Element','DOMParser','DOMRect','CSS','Event','EventTarget','CustomEvent','KeyboardEvent','MouseEvent','PointerEvent','WheelEvent','FocusEvent',
    'ResizeObserver','IntersectionObserver','performanceObserver','XMLSerializer','ProgressEvent','ErrorEvent','FileReader','DOMException','Text','SVGElement','NodeList','DocumentFragment','DataTransfer','HTMLMediaElement'];
  for(const k of [...names,'Document','HTMLDocument','SVGSVGElement','ShadowRoot','HTMLAnchorElement','HTMLLabelElement','HTMLFormElement','HTMLDivElement','HTMLSpanElement','InputEvent','MediaQueryList','DOMParser'])if(win[k])set(globalThis,k,win[k]);
  for(const k of ['addEventListener','removeEventListener','dispatchEvent','matchMedia','getComputedStyle']){
    set(globalThis,k,win[k].bind(win));
  }
  Object.assign(globalThis,{window:win,self:win,devicePixelRatio:1,innerWidth:width,innerHeight:height,isSecureContext:true});
  set(win,'devicePixelRatio',1);
  for(const k of ['performance','fetch','Worker','URL','URLSearchParams','Blob','Request','Response','OffscreenCanvas','ImageData','ImageBitmap','createImageBitmap','indexedDB']){
    set(win,k,globalThis[k]);
  }
  set(win.navigator,'language','zh-CN');
  set(win.navigator,'languages',['zh-CN','zh','en-US']);
  set(win.navigator,'getGamepads',()=>[]);
  set(win.navigator,'hardwareConcurrency',Math.min(32,Number(process.env.NUMBER_OF_PROCESSORS)||8));
  set(win.navigator,'deviceMemory',16);
  set(win,'isSecureContext',true);
  win.close=()=>onExit?.();
  win.focus=()=>{};
  if(!win.document.fonts)set(win.document,'fonts',{ready:Promise.resolve(),check:()=>true,load:()=>Promise.resolve([])});
  for(const k of ['requestIdleCallback','cancelIdleCallback']){
    const fn=k[0]==='c'?clearTimeout:(handler,options)=>setTimeout(()=>handler({didTimeout:false,timeRemaining:()=>6}),2);
    set(globalThis,k,fn);set(win,k,fn);
  }
  set(doc,'visibilityState','visible');
  set(doc,'hidden',false);
  doc.hasFocus=()=>true;
  let locked=null,full=null;
  const lock=v=>{
    if(locked===v)return;
    locked=v;onLock?.(!!v);
    queueMicrotask(()=>doc.dispatchEvent(new win.Event('pointerlockchange')));
  };
  Object.defineProperty(doc,'pointerLockElement',{configurable:true,get:()=>locked});
  win.HTMLElement.prototype.requestPointerLock=async function(){lock(this)};
  doc.exitPointerLock=()=>lock(null);
  function fullscreen(el){
    full=el;onFullscreen?.(!!el);
    doc.dispatchEvent(new win.Event('fullscreenchange'));
  }
  Object.defineProperty(doc,'fullscreenElement',{configurable:true,get:()=>full});
  set(doc,'fullscreenEnabled',true);
  doc.exitFullscreen=async()=>fullscreen(null);
  win.HTMLElement.prototype.requestFullscreen=async function(){fullscreen(this)};
  win.HTMLElement.prototype.animate??=function(){return {play(){},pause(){},cancel(){},finished:Promise.resolve()}};
  const profileFile=profile?join(profile,'settings.json'):null;
  let lastSave='',originalWorld=null;
  const preferenceKey=k=>k==='deepspace.prefs.v1'||k==='deep-space.graphics.v1'||k.startsWith('wjm.');
  // Keep all gameplay keys, including the sidereal clock and discovery
  // history, exactly as they were before title-scene simulation. Graphics and
  // controls remain adjustable during an excursion.
  function isolateWorld(){
    if(originalWorld)return;
    const store=win.localStorage;
    originalWorld=Object.create(null);
    for(let i=0;i<store.length;++i){
      const key=store.key(i);
      if(!preferenceKey(key))originalWorld[key]=store.getItem(key);
    }
  }
  if(profileFile){
    mkdirSync(profile,{recursive:true});
    try{
      if(existsSync(profileFile))for(const [k,v] of Object.entries(JSON.parse(readFileSync(profileFile,'utf8'))))win.localStorage.setItem(k,v);
    }catch(e){console.warn('Settings file:',e.message)}
  }
  // Workers can finish and update terrain state while still at the title.
  // A normal New / Continue releases the snapshot. A tour never does.
  if(profileFile){
    isolateWorld();
    win.addEventListener('game-user-start',()=>{if(!win.wjm?.excursion)originalWorld=null},{once:true});
  }
  function save(){
    if(!profileFile)return;
    const data={...originalWorld},store=win.localStorage;
    for(let i=0;i<store.length;++i){
      const key=store.key(i);
      if(!originalWorld||preferenceKey(key))data[key]=store.getItem(key);
    }
    const text=JSON.stringify(data,null,2);
    if(lastSave===text)return;
    try{writeFileSync(profileFile+'.tmp',text);renameSync(profileFile+'.tmp',profileFile);lastSave=text}
    catch(e){console.warn('Settings save:',e.message)}
  }
  if(profileFile){setInterval(save,5000).unref();process.on('exit',save)}
  let ticket=0,callbacks=new Map(),timer=null;
  const schedule=()=>{
    if(timer!==null)return;
    // The native swap chain and queue fences already pace active play.
    // Use the check phase for the next turn, so IO and timers run first.
    const refresh=globalThis.wjm?.flight && !globalThis.wjm?.display?.film && !win.document.hidden ? setImmediate : setTimeout;
    timer=refresh(()=>{
      timer=null;
      const current=callbacks;callbacks=new Map();
      const time=performance.now();
      for(const cb of current.values())cb(time);
      onFrame?.(time);
    },1);
  };
  globalThis.requestAnimationFrame=win.requestAnimationFrame=callback=>{
    callbacks.set(++ticket,callback);schedule();return ticket;
  };
  globalThis.cancelAnimationFrame=win.cancelAnimationFrame=key=>callbacks.delete(key);
  const gpu=create(['backend='+backend]);
  for(const [k,v] of Object.entries(globals)){set(globalThis,k,v);set(win,k,v)}
  set(win.navigator,'gpu',gpu);
  set(win,'wjm',{native:true,gpu});
  for(const name of ['createComputePipelineAsync','createComputePipeline','createRenderPipelineAsync','createRenderPipeline']){
    const fn=GPUDevice.prototype[name];
    GPUDevice.prototype[name]=function(descriptor){
      for(const key of ['compute','vertex','fragment']){
        const stage=descriptor[key];
        if(!stage?.constants)continue;
        for(const k in stage.constants)if(typeof stage.constants[k]==='boolean')stage.constants[k]=Number(stage.constants[k]);
      }
      return fn.call(this,descriptor);
    };
  }
  const request=GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice=async function(desc){
    const dev=await request.call(this,desc);
    console.info('Dawn native / '+backend+' /',this.info?.description||this.info?.architecture||this.info?.vendor,
      'maxStorage',dev.limits.maxStorageBufferBindingSize,Array.from(dev.features).join(' '));
    dev.addEventListener('uncapturederror',event=>{console.error('D3D12 device error:',event.error?.message);onError?.(event.error)});
    dev.lost.then(info=>{if(info.reason!=='destroyed'){console.error('Device lost',info.reason,info.message);onError?.(info)}});
    return dev;
  };
  GPUQueue.prototype.copyExternalImageToTexture=function(source,dest,extent){
    const src=surface(source.source);
    const w=extent.width??extent[0],h=extent.height??extent[1]??1;
    const x=source.origin?.x??source.origin?.[0]??0,y=source.origin?.y??source.origin?.[1]??0;
    // Skia already stores the cockpit's solid-backed instruments as
    // RGBA. Dawn takes ownership of the bytes before writeTexture returns.
    // Do not unpremultiply a second copy of each 4 MiB atlas every refresh.
    if(source.source.wjmOpaque && !x && !y && !source.flipY && w===src.width && h===src.height &&
        src.data && dest.texture.format.startsWith('rgba8')) {
      const pixels=source.source.wjmPixels??src.data();
      if(pixels.byteLength===w*h*4) {
        this.writeTexture(dest,pixels,{bytesPerRow:w*4,rowsPerImage:h},[w,h,1]);
        return;
      }
    }
    let bitmap=src;
    if(!src.getContext||source.flipY){
      bitmap=createCanvas(w,h);const ctx=bitmap.getContext('2d');
      if(source.flipY){ctx.translate(0,h);ctx.scale(1,-1)}
      if(src instanceof ImageData)ctx.putImageData(src,-x,-y);
      else ctx.drawImage(src,x,y,w,h,0,0,w,h);
    }
    const rgba=bitmap.getContext('2d').getImageData(bitmap===src?x:0,bitmap===src?y:0,w,h).data;
    if(dest.premultipliedAlpha)for(let i=0;i<rgba.length;i+=4){
      const a=rgba[i+3]/255;rgba[i]*=a;rgba[i+1]*=a;rgba[i+2]*=a;
    }
    if(dest.texture.format.startsWith('bgra'))for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i];rgba[i]=rgba[i+2];rgba[i+2]=r;
    }
    this.writeTexture(dest,rgba,{bytesPerRow:w*4,rowsPerImage:h},[w,h,1]);
  };
  const contexts=[];
  class NativeTarget {
    constructor(canvas){this.canvas=canvas;this.texture=null;contexts.push(this)}
    configure(config){this.unconfigure();this.config=config;this.device=config.device}
    unconfigure(){this.texture?.destroy();this.texture=null;this.config=null}
    getConfiguration(){return this.config}
    getCurrentTexture(){
      const {canvas,config}=this,w=Math.max(1,canvas.width),h=Math.max(1,canvas.height);
      if(this.texture?.width!==w||this.texture.height!==h){
        this.texture?.destroy();
        this.texture=config.device.createTexture({label:'WJM DX12 presentation surface',size:[w,h],format:config.format,
          usage:(config.usage||0)|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING,
          viewFormats:config.viewFormats||[]});
      }
      return this.texture;
    }
  }
  const cp=win.HTMLCanvasElement.prototype;
  for(const prop of ['width','height']){
    const d=Object.getOwnPropertyDescriptor(cp,prop);
    if(d?.set)Object.defineProperty(cp,prop,{...d,set(v){d.set.call(this,v);if(this.__skia)this.__skia[prop]=Math.max(v|0,1)}});
  }
  cp.getContext=function(kind,options){
    if(kind==='webgpu')return this.__dx12??=new NativeTarget(this);
    if(kind!=='2d')return null;
    const sk=this.__skia??=createCanvas(Math.max(this.width,1),Math.max(this.height,1));
    if(this.width>0&&this.width!==sk.width)sk.width=this.width;
    if(this.height>0&&this.height!==sk.height)sk.height=this.height;
    return sk.getContext('2d',options);
  };
  cp.toDataURL=function(type='image/png',quality){return this.__skia?.toDataURL(type,quality)||'data:,'};
  cp.toBlob=function(cb,type='image/png',quality){cb(this.__skia?new Blob([this.__skia.toBuffer(type,quality)],{type}):null)};
  cp.getBoundingClientRect=function(){return new win.DOMRect(0,0,this.__dx12?win.innerWidth:parseInt(this.style.width)||this.width,this.__dx12?win.innerHeight:parseInt(this.style.height)||this.height)};
  for(const k of ['Width','Height']){
    Object.defineProperty(cp,'client'+k,{configurable:true,get(){return this.__dx12?win['inner'+k]:parseInt(this.style[k.toLowerCase()])||this[k.toLowerCase()]}});
  }
  const ip=win.HTMLImageElement.prototype;
  Object.defineProperty(ip,'src',{configurable:true,get(){return this.__url||''},set(url){
    url=String(url);
    this.__url=url;
    this.__decode=(async()=>{
      const response=await fetch(url);
      if(!response.ok)throw new Error('Image '+response.status+' '+url.slice(0,100));
      const bitmap=await loadImage(Buffer.from(await response.arrayBuffer()));
      if(this.__url!==url)return;
      set(this,'__bitmap',bitmap);
      set(this,'naturalWidth',bitmap.width);set(this,'naturalHeight',bitmap.height);set(this,'complete',true);
      this.width=bitmap.width;this.height=bitmap.height;
      this.dispatchEvent(new win.Event('load'));
    })();
    this.__decode.catch(err=>{console.warn('Image',err.message);this.dispatchEvent(new win.Event('error'))});
  }});
  ip.decode=function(){return this.__decode||Promise.resolve()};
  const source=readFileSync(new URL('index.html',engine),'utf8').match(/<body[^>]*>([\s\S]*?)<\/body>/i)[1];
  doc.body.className='ui-space';
  doc.body.innerHTML=source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<!--[\s\S]*?-->/g,'');
  function resize(w,h){
    if(w<1||h<1)return;
    win.happyDOM.setViewport({width:w,height:h});
    globalThis.innerWidth=w;globalThis.innerHeight=h;
    win.dispatchEvent(new win.Event('resize'));
  }
  return {win,doc,contexts,gpu,save,isolateWorld,lock,fullscreen,resize};
}
