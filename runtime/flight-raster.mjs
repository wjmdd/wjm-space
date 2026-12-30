// Flight HUD rasterization overlaps the world command recording. Only a
// serializable display list crosses this boundary, never game state or GPU
// objects. One shared slot is returned to the worker after the native copy.
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {FlightInk} from './flight-ink.mjs';

const WAITING=0, FREE=1, WRITING=2, READY=3, ERROR=4;
if(!isMainThread && workerData?.inkLane){
  const flag=new Int32Array(workerData.inkLane,0,1);
  const pixels=new Uint8Array(workerData.inkLane,64);
  const ink=new FlightInk(null,1);
  parentPort.on('message',({unit,items,regions,rects})=>{
    try{
      ink.unit=unit;ink.items=items;ink.regions=regions;
      for(let i=0,pos=0;i<rects.length;i++){
        const r=rects[i];
        ink.patch(r,i);
        pixels.set(r.pixels,pos);
        pos+=r.pixels.byteLength;
      }
      Atomics.store(flag,0,READY);
    }catch(e){
      Atomics.store(flag,0,ERROR);
      throw e;
    }
  });
  Atomics.store(flag,0,FREE);
}

export class FlightRaster {
  constructor(){
    const inkLane=new SharedArrayBuffer(12*1024*1024+64);
    this.flag=new Int32Array(inkLane,0,1);
    this.pixels=Buffer.from(inkLane,64);
    this.sent=0;this.hits=0;
    try{
      this.thread=new Worker(new URL(import.meta.url),
        {workerData:{inkLane},execArgv:[]});
      this.thread.on('error',err=>{
        console.warn('HUD using the main thread',err.message);
        Atomics.store(this.flag,0,ERROR);
      });
      this.thread.unref();
    }catch(e){Atomics.store(this.flag,0,ERROR)}
  }
  get ready(){return Atomics.load(this.flag,0)===FREE}
  start({items,regions,unit},rects){
    const f=this.flag;
    const status=Atomics.load(f,0);
    if(status===WAITING||status===WRITING||status===ERROR)return false;
    let length=0;
    for(const r of rects){
      length+=(r.width+32)*(r.height+32)*4;
    }
    if(length>this.pixels.byteLength)return false;
    Atomics.store(f,0,WRITING);
    try{
      this.thread.postMessage({unit,items,regions,rects});
      this.sent++;
      return true;
    }catch{
      Atomics.store(f,0,ERROR);
      return false;
    }
  }
  read(rects){
    if(Atomics.load(this.flag,0)!==READY)return false;
    let offset=0;
    for(const r of rects){
      r.guard=16;
      const end=offset+(r.width+32)*(r.height+32)*4;
      r.pixels=this.pixels.subarray(offset,end);
      offset=end;
    }
    Atomics.store(this.flag,0,FREE);
    this.hits++;
    return true;
  }
  close(){this.thread?.terminate()}
}
