// Pilot symbology is projected after reconstruction. Anchor it to the ship
// axes, never to a screen texture inside the cabin. The lens still drives the
// actual flight path and the pitch ladder, including while zooming.
import {ice,teal,white,amber,clamp,dist,speed,num,ui} from './ink.mjs';
const rad=Math.PI/180;
const wrap=v=>(v%360+360)%360;
const bearing=v=>String(Math.round(wrap(v))%360).padStart(3,'0');
const frost='#b8f8ff', soft='rgba(179,245,255,.78)', dim='rgba(151,233,251,.50)';
const shadow='rgba(1,16,26,.67)';
const ink=(h,pts,tint=frost,width=1.45)=>{
  h.path(pts,shadow,width+1.95);h.path(pts,tint,width);
};
function label(h,title,x,y,size=14,color=white,align='center',font=num,weight=500,max=200){
  h.shadow(4);
  h.text(title,x,y+.7,size,'#052239',align,font,weight,max);
  h.text(title,x,y,size,color,align,font,weight,max);
  h.shadow(0);
}

function compass(h,heading){
  const x=h.cx,y=74;
  h.c.region?.(x-303,0,606,115);
  for(let n=Math.ceil((heading-41)/2);n*2<=heading+41;n++){
    const d=n*2-heading,dx=d*6,dy=dx*dx*.00032;
    if(Math.abs(dx)<34)continue;
    const major=n%5===0;
    const a=x+dx,b=y-dy;
    if(major&&Math.abs(dx)>51)label(h,bearing(n*2),a,b-22,12.5,soft);
    ink(h,[a,b-(major?11:4),a,b],major?frost:dim,major?1.6:1);
  }
  for(const s of [-1,1])ink(h,[x+31*s,y-23,x+31*s,y-7,x+25*s,y-1,x+12*s,y-1],ice);
  label(h,bearing(heading),x,y-16,23,white,'center',num,600);
  h.path([x-4,y+9,x,y+3,x+4,y+9],amber,0,true);
  h.c.endRegion?.();
}

function tape(h,x,y,sign,n,parts,caption,sub,alert=false){
  // A gentle bow follows the curvature of the pane. Every tick is tied
  // to a physical value, with a 1-2-5 step as the magnitude changes.
  const right=sign>0,align=right?'left':'right',accent=alert?amber:ice;
  h.c.region?.(right?x-47:x-242,y-139,289,278);
  const raw=Math.max(right?1:.5,Math.abs(n)/34);
  const decade=Math.pow(10,Math.floor(Math.log10(raw)));
  const step=decade*([1,2,5,10].find(k=>k*decade>=raw)??10);
  const phase=n/step;
  const at=d=>x-sign*(d*d*.00102);
  for(const s of [-1,1]){
    const pts=[];
    for(let d=20;d<=116;d+=8)pts.push(at(d),y+d*s);
    ink(h,pts,dim,1.05);
  }
  for(let k=Math.ceil(phase-9);k<=phase+9;k++){
    const d=(phase-k)*13;
    if(Math.abs(d)<22||k<0)continue;
    const xx=at(d),major=k%5===0;
    ink(h,[xx,y+d,xx+sign*(major?14:6),y+d],major?frost:dim,major?1.6:1);
  }
  ink(h,[x+11*sign,y-10,x+2*sign,y,x+11*sign,y+10],accent,2.05);
  const t=x+23*sign;
  label(h,caption,t,y-31,13,accent,align,ui,500,148);
  label(h,parts[0],t,y+1,34,white,align,num,500,137);
  label(h,parts[1]||'',t,y+28,15,frost,align);
  if(sub)label(h,sub,t,y+57,14,alert?amber:soft,align,ui,500,182);
  h.c.endRegion?.();
}

function attitude(h,info,focus,focal){
  const t=info.ship.telemetry,ctx=h.c;
  const pitch=clamp(t.pitch||0,-Math.PI/2,Math.PI/2)/rad;
  const bank=t.roll||0;
  ctx.region?.(focus.x-221,focus.y-221,442,442);
  ctx.save();ctx.translate(focus.x,focus.y);ctx.rotate(-bank);
  for(let i=Math.ceil((pitch-11)/5)*5;i<=pitch+11;i+=5){
    if(Math.abs(i)>90)continue;
    const y=focal*Math.tan((pitch-i)*rad);
    if(Math.abs(y)>141||Math.abs(y)<14&&i!==0)continue;
    const tint=i===0?frost:soft;
    for(const s of [-1,1]){
      if(!i)ink(h,[s*52,y,s*112,y,s*112,y+5],tint,1.3);
      else if(i>0)ink(h,[s*48,y,s*78,y,s*78,y+5],tint,1.1);
      else{
        ink(h,[s*48,y,s*59,y],tint,1.1);
        ink(h,[s*65,y,s*78,y,s*78,y-5],tint,1.1);
      }
    }
    if(i!==0&&i%10===0)label(h,i>0?'+'+i:String(i),99,y,12,soft);
  }
  ctx.restore();
  // Boresight. Short wings and a small centre dot leave the target visible.
  const {x,y}=focus;
  for(const s of [-1,1])ink(h,[x+33*s,y,x+19*s,y,x+12*s,y+6],frost,1.8);
  h.ring(x,y,3,shadow,0);h.ring(x,y,1.8,white,0);
  ctx.endRegion?.();
  const v=info.spaceCtl.travelVelocity;
  if(t.mode!=='space'||!v||v.lengthSq()<225||info.carrier?.approaching)return;
  const d=v.clone().applyQuaternion(info.camera.quaternion.clone().invert()).normalize();
  if(d.z>=-.01)return;
  const a=h.cx-focal*d.x/d.z,b=h.cy+focal*d.y/d.z;
  if(Math.abs(a-h.cx)>h.cx-106||Math.abs(b-h.cy)>h.cy-90||Math.hypot(a-x,b-y)<21)return;
  ctx.region?.(a-32,b-32,64,64);
  h.ring(a,b,7,shadow,3);h.ring(a,b,7,teal,1.5);
  for(const s of [-1,1])ink(h,[a+s*7,b,a+s*16,b],teal);
  ink(h,[a,b-7,a,b-14],teal);
  ctx.endRegion?.();
}

// Context prompts stay short. Keep the sight, nose and lower sill clear.
export function visorPrompt(h,text){
  const t=String(text).replace(/<b>(.*?)<\/b>/gi,'[$1]').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
  if(!t)return;
  const y=h.cy+Math.min(h.cy*.654,295);
  label(h,t,h.cx,y,16,white,'center',ui,500,Math.min(530,h.W*.48));
}
export function visorTarget(h,x,y,title,detail,tint=teal){
  const side=x<h.W-252?1:-1,align=side===1?'left':'right';
  // Move the text off the object and keep a small open centre.
  const dy=y<h.cy-115?1:-1;
  for(const s of [-1,1])ink(h,[x+5*s,y-6,x+11*s,y,x+5*s,y+6],tint,1.45);
  ink(h,[x+12*side,y,x+20*side,y+dy*8,x+32*side,y+dy*8],tint,1);
  label(h,title,x+39*side,y+dy*8-8,16,white,align,ui,500,184);
  label(h,detail,x+39*side,y+dy*8+13,14,tint,align,ui,500,199);
}

export function visor(h,info,state){
  const {cx,cy}=h,{ship,ui:data,camera,spaceCtl:ctl,departure:d}=info;
  const tel=data.shipHud,t=ship.telemetry;
  const focus={x:cx,y:cy},focal=cy*Math.abs(camera.projectionMatrix.elements[5]);
  const forward=info.nav.pos.clone().set(0,0,-1).applyQuaternion(ship.group.quaternion)
    .applyQuaternion(camera.quaternion.clone().invert());
  if(forward.z<-.001){
    focus.x-=focal*forward.x/forward.z;
    focus.y+=focal*forward.y/forward.z;
  }
  // A collimated sight follows the vehicle nose. Peripheral telemetry
  // travels a little across the wraparound glass, even on a side glance.
  const dx=clamp(-forward.x/Math.min(-.01,forward.z)*focal*.23,-cx*.22,cx*.22);
  const dy=clamp(forward.y/Math.min(-.01,forward.z)*focal*.18,-cy*.19,cy*.19);
  const heading=Number.isFinite(t.heading)?t.heading:0;
  const actual=Math.max(0,t.speed||0);
  const valid=Number.isFinite(t.alt);
  const alt=valid?Math.max(0,t.alt):0;
  const caution=state==='space'&&valid&&alt<120&&actual>20;
  const s=info.shipView;
  const station=d?d.port.site.name+'   /   '+d.bay.id:t.body||info.nearest?.name||'';
  const modes={landed:'已停靠',takeoff:'离港',landing:'降落',warp:'跃迁'};
  const mode=modes[state]||(info.carrier?.approaching?'引导接近':ctl.voyage?'自动航行':ctl.cruise?'巡航':'手动飞行');
  const extent=Math.min(cy*.827,cx*.50);
  const offset=clamp(dx,-cx+extent+180,cx-extent-180);
  compass(h,heading);
  const left=cx+offset-extent,right=cx+offset+extent;
  const drive=tel.pulse>.08?'脉冲推进':tel.boost>.03?'加力   '+Math.round(tel.boost*100)+'%':tel.pulseRecharging?'脉冲回充':'';
  const parts=actual<1000?[String(Math.round(actual)),'m/s']:speed(actual).split(' ');
  const height=valid?dist(alt).split(' '):['—',''];
  const reference=h.val('altitude-reference');
  tape(h,left,cy+dy,-1,actual,parts,'航速',drive,!!drive&&!tel.pulseRecharging);
  tape(h,right,cy+dy,1,alt,height,reference||'高度',caution?'低空':t.body,caution);
  if(forward.z<0&&Math.abs(focus.x-cx)<cx-126&&Math.abs(focus.y-cy)<cy-108){
    if(state==='landed'||state==='takeoff'&&d){
      for(const sign of [-1,1])ink(h,[focus.x+sign*18,focus.y,focus.x+sign*7,focus.y],soft);
      h.ring(focus.x,focus.y,2,frost,0);
    }else attitude(h,info,focus,focal);
  }
  const y=cy+Math.min(cy*.511,230);
  const accent=state==='landed'?amber:teal;
  // Recessed marks at the foot of the glass carry secondary instruments.
  const fuel=tel.pulseInfinite?1:clamp(tel.pulseFuelValue/Math.max(1,tel.pulseFuelMax),0,1);
  const x=cx+dx*.35;
  h.c.region?.(x-183,y-40,366,100);
  for(const sign of [-1,1]){
    const a=x+sign*94;
    ink(h,[a,y-8,a+sign*8,y,a+sign*51,y],dim,1.2);
    ink(h,[a+sign*56,y,a+sign*61,y],accent,1.6);
  }
  label(h,mode,x,y-3,16,accent,'center',ui,500,136);
  if(d)label(h,station,x,y+22,14,frost,'center',ui);
  h.c.endRegion?.();
  if(state==='space'&&!ctl.voyage){
    const yy=cy+dy+(drive?92:64);
    h.c.region?.(left-246,yy-16,255,70);
    for(let i=0;i<10;i++){
      const start=left-22-i*10;
      ink(h,[start,yy,start-6,yy],fuel*10>i?(fuel<.18?amber:teal):dim,2.1);
    }
    label(h,'脉冲   '+(tel.pulseInfinite?'∞':Math.ceil(tel.pulseFuelValue)),left-22,yy+20,13,frost,'right',ui);
    h.c.endRegion?.();
  }
  if(s._fpZoom>1.04)label(h,s._fpZoom.toFixed(1)+' ×',x,y+23,15,frost);
}
