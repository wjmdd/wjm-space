import {native,globals,stats} from './dx12.mjs';
import {join} from 'node:path';
import {nrLabel} from './nr.mjs';
import {encore,nrPercent} from './encore.mjs';
const {screen,desktop}=native;
export class Presentation {
  constructor(context,options){
    this.context=context;this.options=options;
    this.frameData=new Float64Array(58);
    this.lastPaint=0;this.lastStat=0;this.resolved=false;this.fallbackErrors=0;
    this.visible=true;this.initialized=false;this.loading=true;this.nextCapture=null;
    this.startTime=performance.now();
    this.coalesce=!process.argv.includes('--single-queue-submit');
    this.serialOverlay=process.argv.includes('--serial-overlay');
  }
  async init(){
    const {win,gpu}=this.context;
    const adapter=await gpu.requestAdapter();
    const features=Array.from(adapter.features);
    this.device=await adapter.requestDevice({requiredFeatures:features,requiredLimits:{
      maxStorageBufferBindingSize:Math.min(adapter.limits.maxStorageBufferBindingSize,2**28),
      maxBufferSize:Math.min(adapter.limits.maxBufferSize,2**28)
    }});
    const {quality,frames,root,debug,nr,nrStrength,nrCheck}=this.options;
    this.state=screen(0,{width:win.innerWidth,height:win.innerHeight,quality,frames,debug,
      timings:process.argv.includes('--verify')&&process.argv.includes('--gpu'),
      nr,nrStrength,nrVerified:nrCheck==='verified',log:join(root,'graphics.log')});
    this.initialized=true;
    this.restoreNRTarget();
    console.log('Native D3D12',JSON.stringify(this.state));
    const T=await import('three');
    this.reproject=new T.Matrix4();this.delta=new T.Matrix4();this.home=new T.Vector3();
    win.wjm.display=this;
    return this;
  }
  get scale(){return this.state.sceneWidth/this.state.width}
  get community(){return encore.installed}
  get preserveLighting(){return encore.loaded&&encore.active&&!this.state?.failed?this.context.win.wjm.nrLight:0}
  get passCount(){return encore.passes}
  get nrPercent(){return encore.workload?.percent}
  // Store the height together with the last scale. A manual edit to
  // the plug-in outside this menu takes precedence over a saved height.
  get nrTarget(){
    const saved=this.context.win.localStorage.getItem('wjm.rtx40.nrGrid');
    const [target,percent]=String(saved??'').split('/').map(Number);
    if([720,900,1080,0].includes(target)&&percent===this.nrPercent)return target;
    return this.nrPercent===100?0:null;
  }
  get nrScaleName(){
    const t=this.nrTarget;
    if(t===0)return '跟随输出';
    if(t)return '约 '+Math.min(t,this.state.height)+'p   ·   '+this.nrPercent+'%';
    return this.nrPercent?this.nrPercent+'%   ·   自定义':'RTX Encore';
  }
  setNRTarget(target,changes={}){
    if(![720,900,1080,0].includes(target))return false;
    const percent=nrPercent(target,this.state.height);
    if(!encore.setWorkload({...changes,percent}))return false;
    this.context.win.localStorage.setItem('wjm.rtx40.nrGrid',target+'/'+percent);
    this.invalidate();
    return true;
  }
  restoreNRTarget(){
    if(!encore.loaded||!encore.workload?.after)return;
    const target=this.nrTarget;
    if(target&&nrPercent(target,this.state.height)!==this.nrPercent)this.setNRTarget(target);
  }
  get nrStatus(){
    if(!this.community)return nrLabel(this.state,this.options.nrCheck);
    if(encore.loaded&&this.state?.failed)return '重建失败 · 已回退';
    return encore.label;
  }
  setNR(on){
    if(this.community)return false;
    if(on&&this.options.nrCheck!=='verified')return false;
    this.pendingNR=!!on;
    return true;
  }
  configure(settings){
    this.state=screen(5,settings);
    this.restoreNRTarget();
    this.context.resize(this.state.width,this.state.height);
    this.ui?.resize?.(this.state);
    this.invalidate();
    return this.state;
  }
  invalidate(){
    screen(7);
    this.context.win.NMS?._pipeline?.invalidateTemporalHistory?.('display');
  }
  prepareFlight(){
    if(this.readyUI||!this.initialized||this.loading||this.film||this.nextCapture||!this.context.win.wjm.flight||this.serialOverlay)return;
    this.readyUI=this.ui?.prepareFlight?.(performance.now(),this.state);
  }
  beforeFrame(){
    if(this.readyUI){
      // The preceding frame was paced out. Restore a complete overlay
      // before allowing another partial update.
      this.ui.finishFlight();
      this.ui.flightInk=null;this.ui.changed=true;
      this.readyUI=false;
    }
    this.receive?.();
    if(!this.loading&&this.visible)screen(1);
    if(this.coalesce&&!this.loading)native.gpu(81,true);
  }
  resolve(color,velocity,depth,result,frame,camera){
    if(!this.initialized)return false;
    const data=this.frameData,c=frame.current,p=frame.previous;
    const old=frame.valid?p:c;
    // Three stores column-major matrices. This order is the transpose of
    // Streamline's row-vector clip-to-previous-clip convention.
    this.delta.makeTranslation(c.origin.x-old.origin.x,c.origin.y-old.origin.y,c.origin.z-old.origin.z);
    this.reproject.copy(old.viewProjection).multiply(this.delta).multiply(c.cameraWorld).multiply(c.inverseProjection);
    c.projection.toArray(data,0);this.reproject.toArray(data,16);c.cameraWorld.toArray(data,32);
    if(!frame.valid||this.home.distanceToSquared(c.origin)>1e14)this.home.copy(c.origin);
    data[48]=c.origin.x-this.home.x;data[49]=c.origin.y-this.home.y;data[50]=c.origin.z-this.home.z;
    data[51]=camera.near;data[52]=camera.far;
    data[53]=camera.fov*Math.PI/180;data[54]=camera.aspect;
    data[55]=c.jitterPixels.x;data[56]=c.jitterPixels.y;data[57]=Number(!frame.valid);
    const drawn=screen(2,color,velocity,depth,result,data);
    this.resolved=true;
    this.onWorldFrame?.(performance.now());
    if(!drawn&&this.state.quality>0){
      if(!this.fallbackErrors++)console.warn('DLSS evaluation unavailable, using original upscaler',screen(4));
    }
    return drawn;
  }
  afterFrame(canvas,ready,frameNo){
    if(!this.initialized)return;
    if(this.coalesce)native.gpu(81,false);
    // Hold the film clock while a terrain upload or pipeline delays the
    // next render. A re-presented swapchain image is never a movie frame.
    if(this.film&&!this.resolved)return;
    this.loading=!ready;
    const now=performance.now(),texture=canvas?.__dx12?.texture;
    // Do not advance temporal history twice while the main frame pacer is
    // waiting for a pipeline. The paused world is rendered by the game.
    const overlay=this.ui?.overlayActive?.();
    if(!this.resolved&&(!ready||now-this.lastPaint<(overlay?16:350)&&!this.nextCapture))return;
    if(!texture&&!this.resolved)return;
    this.paint(texture,now,frameNo);
  }
  paint(texture,now=performance.now(),frameNo=0){
    const capture=this.nextCapture;
    if(now-this.lastStat>500||capture){
      this.state=screen(4);this.lastStat=now;
      if(encore.loaded)void encore.poll();
    }
    const pixels=this.readyUI?this.ui.finishFlight():this.ui?.paint?.(now,this.state,frameNo,this.loading);
    this.readyUI=false;
    screen(3,texture,pixels,capture?.path);
    if(this.pendingNR!==undefined){
      this.state=screen(8,this.pendingNR);
      this.context.win.localStorage.setItem('wjm.nr',this.state.nr?'1':'0');
      this.pendingNR=undefined;
      if(this.ui)this.ui.changed=true;
    }
    this.lastPaint=now;this.resolved=false;
    if(capture){this.nextCapture=null;capture.done?.()}
  }
  capture(path){
    return new Promise(done=>{
      if(this.nextCapture)throw Error('Only one still can be pending');
      this.nextCapture={path,done};
    });
  }
  close(){
    if(!this.initialized)return;
    this.initialized=false;
    if(this.ui?.raster){
      console.log('[HUD] raster',this.ui.raster.hits,this.ui.raster.sent);
      this.ui.raster.close();
    }
    console.log('D3D12 total',JSON.stringify(screen(4)),'GPU',JSON.stringify(stats()));
    screen(6);
  }
}
