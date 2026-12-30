import {createCanvas} from './common.mjs';

// Retain the last flight overlay on the GPU. Compare what is actually
// drawn, including course labels, the reticle and animation, not just speed.
// The command list is only used by the simple in-flight 2D instruments.
export class FlightInk {
  constructor(ctx,unit,width,height){
    this.unit=unit;this.width=width;this.height=height;
    this.regions=[];this.lastRegions=[];this.tiles=[];
    this.real=ctx;
    this.items=[];
    this.previous=[];
    this.styles=[];
    this.measurements=new Map();
    for(const name of ['save','restore','scale','translate','rotate','beginPath','moveTo','lineTo',
      'stroke','fill','arc','ellipse','closePath','clearRect','fillRect','strokeRect','fillText']){
      this[name]=(...args)=>this.emit(name,args);
    }
    for(const name of ['createLinearGradient','createRadialGradient']){
      this[name]=(...args)=>{
        const index=this.styles.length;
        this.styles.push(null);
        this.emit(name,args);
        return {index,addColorStop:(p,c)=>this.emit('stop',[index,p,c])};
      };
    }
    for(const key of ['fillStyle','strokeStyle','font','textAlign','letterSpacing','globalAlpha',
      'lineWidth','shadowColor','shadowBlur','shadowOffsetY']){
      Object.defineProperty(this,key,{set:value=>{
        if(key==='font')this.currentFont=value;
        if(key==='fillStyle'&&typeof value==='object')this.emit('gradient',[value.index]);
        else this.emit('set',[key,value]);
      }});
    }
  }
  measureText(text){
    const key=this.currentFont+'\n'+text;
    if(!this.measurements.has(key)){
      if(this.measurements.size>=256)this.measurements.clear();
      this.real.font=this.currentFont;
      this.measurements.set(key,this.real.measureText(text));
    }
    return this.measurements.get(key);
  }
  emit(name,args){
    // Subpixel changes below 1/16 logical pixel need no fresh rasterization.
    if(name==='lineTo'||name==='moveTo'||name==='fillText'||name==='fillRect'){
      for(let i=0;i<args.length;i++)if(typeof args[i]==='number')args[i]=Math.round(args[i]*16)/16;
    }
    this.items.push(name,args.length,...args);
  }
  // An unmarked change (a modal, a fade or a different layout) always
  // invalidates the entire overlay. Regions are in logical screen space.
  region(x,y,width,height){
    this.regions.push({start:this.items.length,end:-1,x,y,width,height});
    this.save();
  }
  endRegion(){
    this.restore();
    const r=this.regions.at(-1);
    r.end=this.items.length;
    r.gradients=this.styles.length;
  }
  same(start,end,old,oldEnd){
    if(end-start!==oldEnd-old)return false;
    for(;start<end;start++,old++)if(this.items[start]!==this.previous[old])return false;
    return true;
  }
  damage(){
    if(!this.width||!this.previous.length||this.regions.length!==this.lastRegions.length)return;
    let curr=0,prev=0;
    const rects=[],s=this.unit;
    for(let i=0;i<this.regions.length;i++){
      const r=this.regions[i],p=this.lastRegions[i];
      if(r.start<curr||p.start<prev||r.end<r.start||p.end<p.start||
         !this.same(curr,r.start,prev,p.start))return;
      curr=r.end;prev=p.end;
      if(this.same(r.start,curr,p.start,prev))continue;
      // Include the old footprint so that moving symbols leave no trail.
      // Snap the edges to limit the number of raster target sizes.
      let x=Math.max(0,16*Math.floor(s*Math.min(r.x,p.x)/16));
      let y=Math.max(0,16*Math.floor(s*Math.min(r.y,p.y)/16));
      let right=Math.min(this.width,16*Math.ceil(s*Math.max(r.x+r.width,p.x+p.width)/16));
      let bottom=Math.min(this.height,16*Math.ceil(s*Math.max(r.y+r.height,p.y+p.height)/16));
      if(!(x<right&&y<bottom))return;
      for(let j=rects.length-1;j>=0;j--){
        const b=rects[j];
        if(right<b.x||x>b.right||bottom<b.y||y>b.bottom)continue;
        const union=(Math.max(right,b.right)-Math.min(x,b.x))*(Math.max(bottom,b.bottom)-Math.min(y,b.y));
        if(union>((right-x)*(bottom-y)+(b.right-b.x)*(b.bottom-b.y))*1.25)continue;
        x=Math.min(x,b.x);y=Math.min(y,b.y);
        right=Math.max(right,b.right);bottom=Math.max(bottom,b.bottom);
        rects.splice(j,1);
      }
      rects.push({x,y,right,bottom});
    }
    if(!rects.length||rects.length>8||!this.same(curr,this.items.length,prev,this.previous.length))return;
    let area=0;
    for(const r of rects){
      r.width=r.right-r.x;r.height=r.bottom-r.y;
      area+=r.width*r.height;
    }
    if(area<this.width*this.height*.46)return rects;
  }
  replay(ctx,tile){
    const arr=this.items,s=this.unit;
    let g=0,group=0;
    for(let i=0;i<arr.length;){
      // Each region has a balanced save/restore and self-contained paths.
      // Skip entire unrelated dials, including their text and shadows.
      if(tile&&this.regions[group]?.start===i){
        const r=this.regions[group++];
        if(r.x*s>=tile.right||r.y*s>=tile.bottom||
           (r.x+r.width)*s<=tile.x||(r.y+r.height)*s<=tile.y){
          i=r.end;g=r.gradients;
          continue;
        }
      }
      const name=arr[i++],count=arr[i++];
      if(name==='set')ctx[arr[i]]=arr[i+1];
      else if(name==='gradient')ctx.fillStyle=this.styles[arr[i]];
      else if(name==='stop')this.styles[arr[i]].addColorStop(arr[i+1],arr[i+2]);
      else if(name.startsWith('create'))this.styles[g++]=ctx[name](...arr.slice(i,i+count));
      else if(count===0)ctx[name]();
      else if(count===2)ctx[name](arr[i],arr[i+1]);
      else if(count===4)ctx[name](arr[i],arr[i+1],arr[i+2],arr[i+3]);
      else ctx[name](...arr.slice(i,i+count));
      i+=count;
    }
  }
  patch(rect,index){
    // Guard the clip against Skia edge AA when another instrument crosses
    // the tile border. The native copy excludes this padding.
    const guard=rect.guard=16;
    const {x,y}=rect,width=rect.width+2*guard,height=rect.height+2*guard;
    let canvas=this.tiles[index];
    if(canvas?.width!==width||canvas.height!==height){
      canvas=this.tiles[index]=createCanvas(width,height);
    }
    // Replay with a pixel-aligned translation. This restores everything
    // underneath an instrument, including the translucent bottom gradient.
    const ctx=canvas.getContext('2d');
    ctx.setTransform(this.unit,0,0,this.unit,guard-x,guard-y);
    ctx.textBaseline='middle';ctx.lineJoin='round';
    this.replay(ctx,rect);
    rect.pixels=canvas.data();
  }
  complete(){
    const task=this.pending;
    if(!task)return;
    this.pending=null;
    // A slow worker must not delay presentation or repeat an old overlay.
    // Paint exactly the same list locally on a miss.
    if(!task.read(this.patches)){
      for(let i=0;i<this.patches.length;i++)this.patch(this.patches[i],i);
    }
    this.commit(true);
  }
  flush(lane=null){
    const arr=this.items;
    const changed=!this.same(0,arr.length,0,this.previous.length);
    this.patches=null;
    if(changed){
      const rects=this.damage();
      if(rects){
        this.patches=rects;
        if(lane?.start(this,rects)){
          this.pending=lane;
          return true;
        }
        for(let i=0;i<rects.length;i++)this.patch(rects[i],i);
      }else this.replay(this.real);
    }
    return this.commit(changed);
  }
  commit(changed){
    if(changed){
      const arr=this.items;
      this.items=this.previous;this.previous=arr;
      const old=this.lastRegions;this.lastRegions=this.regions;this.regions=old;
    }
    this.items.length=0;this.styles.length=0;this.regions.length=0;
    return changed;
  }
}
