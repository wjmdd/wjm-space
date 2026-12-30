import {ice,teal,pale,white,amber,muted,num,ui,clamp,dist,speed} from './ink.mjs';
const ink='rgba(1,13,24,.68)';
const text=v=>v==null?'':typeof v==='string'||typeof v==='number'?String(v):
  [v.before,v.value,v.unit,v.after].filter(v=>v!=null&&v!=='').join(' ');
const facts=read=>read?.facts?.map(text).filter(Boolean).join('    ·    ')||'';
const wrap=n=>(n%360+360)%360;

function bearing(h,info){
  const {cx}=h;
  const forward=info.nav.pos.clone().set(0,0,-1).applyQuaternion(info.nav.quat);
  const heading=wrap(Math.atan2(forward.x,-forward.z)*180/Math.PI);
  const start=Math.floor(heading/5);
  h.c.region?.(cx-203,0,406,98);
  h.shadow(3);
  for(let n=start-7;n<=start+7;n++){
    const angle=n*5,x=cx+(angle-heading)*4.25,major=n%3===0;
    if(Math.abs(x-cx)>146)continue;
    h.bar(x,52,x,major?42:47,major?pale:'rgba(205,245,255,.52)',1.25);
    if(major)h.text(String(wrap(angle)).padStart(3,'0'),x,31,13,pale,'center',num,500);
  }
  h.path([cx-5,62,cx,55,cx+5,62],ice,0,true);
  h.shadow(0);
  h.c.endRegion?.();
}
export function flight(h,info,state){
  if(state!=='space'&&state!=='warp')return;
  const {H,W,cx,cy}=h;
  const {ui:uiData,ship,carrier,spaceCtl}=info;
  if(carrier?.active){bearing(h,info);return}
  const tele=uiData.shipHud,t=ship.telemetry;
  if(!tele||!t)return;
  const view=info.shipView,manual=state==='space'&&!spaceCtl.voyage;
  if(!view.isCockpit()&&manual&&!carrier?.approaching)bearing(h,info);
  const {course,voyage,ground}=tele.captions?.readings||{};
  const route=(spaceCtl.voyage?voyage:info.voyageNav.goal?course:null)?.mid;
  h.shadow(4);
  if(route){
    const x=W-49,y=Math.max(52,h.statsBottom+31);
    h.c.region?.(x-400,y-45,434,178);
    if(!h.onGlass)h.rect(x-364,y-21,374,122,ink);
    h.text(route.eyebrow?.join('   /   ')||'航线',x-8,y,15,teal,'right',ui,400,344);
    h.text(route.name,x-344,y+33,20,white,'left',ui,600,154);
    h.text(text(route.figure),x-8,y+33,17,white,'right',num,500,175);
    h.progress(x-345,y+54,335,route.line?.progress||0,teal,2);
    h.text(facts(route),x-344,y+76,14,pale,'left',num,400,217);
    h.text(route.action?'[G] '+route.action:'',x-8,y+76,15,teal,'right',ui,500,115);
    h.c.endRegion?.();
  }
  if(tele.air&&!tele.course.hidden){
    const y=H-207;
    h.c.region?.(W-536,y-39,536,105);
    h.text(tele.course.children[0].textContent,W-52,y,17,amber,'right');
    h.text(tele.course.children[2].textContent,W-52,y+27,16,pale,'right');
    h.c.endRegion?.();
    const v=tele.radial;
    if(!tele.course.children[1].hidden&&v){
      const a=Math.atan2(v.x,v.y);
      h.c.region?.(cx-115,cy-115,230,230);
      const ctx=h.c;ctx.save();ctx.translate(cx,cy);ctx.rotate(a);
      h.path([-9,-78,0,-89,9,-78],amber,2);ctx.restore();
      h.c.endRegion?.();
    }
  }else if(ground?.mid&&info.nearestAlt<5000){
    h.c.region?.(W-401,H-221,401,88);
    const f=facts(ground.mid);
    if(f)h.text(f,W-52,H-184,15,pale,'right',ui,500,305);
    h.c.endRegion?.();
  }
  if(manual&&!h.onGlass){
    h.c.region?.(0,H-210,307,210);
    const fraction=tele.pulseInfinite?1:clamp(tele.pulseFuelValue/tele.pulseFuelMax,0,1);
    const fuel=tele.pulseInfinite?'∞':Math.ceil(tele.pulseFuelValue);
    h.text((tele.pulse>.08?'脉冲推进':tele.pulseRecharging?'脉冲回充':'脉冲')+'   '+fuel,52,H-45,15,tele.pulse>.08?amber:pale);
    h.progress(156,H-46,86,fraction,fraction<.18?amber:teal,2);
    if(tele.boost>.03)h.text('加力   '+Math.round(tele.boost*100)+'%',52,H-172,15,amber);
    h.c.endRegion?.();
    const vel=spaceCtl.travelVelocity;
    if(vel?.lengthSq()>225&&!carrier?.approaching){
      const direction=vel.clone().applyQuaternion(info.camera.quaternion.clone().invert()).normalize();
      const screen=info.camera.projectionMatrix.elements;
      const dx=-cx*screen[0]*direction.x/direction.z,dy=cy*screen[5]*direction.y/direction.z;
      if(direction.z<-.01&&Math.hypot(dx,dy)>20&&Math.abs(dx)<cx-180&&Math.abs(dy)<cy-180){
        const x=cx+dx,y=cy+dy;
        h.c.region?.(x-43,y-40,86,80);
        h.ring(x,y,7,teal,1.3);h.bar(x-16,y,x-7,y,teal,1.4);h.bar(x+7,y,x+16,y,teal,1.4);h.bar(x,y-7,x,y-13,teal,1.4);
        h.c.endRegion?.();
      }
    }
  }
  h.shadow(0);
}
function groundMarker(h,mark,lens,title){
  if(!mark||!Number.isFinite(mark.distance))return;
  const {cx,cy}=h,v=mark.eye,depth=Math.max(.01,Math.abs(v.z));
  let x=cx*v.x*lens[0]/depth,y=-cy*v.y*lens[1]/depth;
  if(v.z>=0&&Math.abs(x)+Math.abs(y)<1)y=cy;
  const amp=Math.max(Math.abs(x)/(cx-65),Math.abs(y)/(cy-166),v.z<0?1:0);
  if(amp>0){x/=amp;y/=amp}
  if(Number.isFinite(x+y)){
    // The label can flip sides against the right edge. Cover both
    // positions and the halo, then let FlightInk include the old one.
    h.c.region?.(cx+x-225,cy+y-55,450,110);
    h.label(cx+x,cy+y,title,dist(mark.distance),teal);
    h.c.endRegion?.();
  }
}
export function surface(h,info){
  const view=info.walkHud?.readings;
  if(!view)return;
  const {W,H,cx,cy}=h,{motorPool:r,walkCtl:person}=info;
  const cab=r?.aboard,pick=r?.picking,combat=info.surfaceGameplay.hud;
  const {gun,marks,lens,place,calls}=view;
  h.shadow(5);
  if(place?.mid&&!info.roverScene.dash){
    const p=place.mid,y=Math.max(53,h.statsBottom+40);
    h.c.region?.(W-436,y-60,436,159);
    h.gradient(W-372,y-35,372,110,['rgba(3,15,25,0)','rgba(3,15,25,.55)']);
    h.text((person.swimming?'水中   /   ':'')+p.name+'     '+text(p.figure),W-50,y,19,white,'right',ui,500,333);
    h.text([p.eyebrow?.[1],facts(p)].filter(Boolean).join('   ·   '),W-50,y+31,15,pale,'right',ui,400,347);
    h.c.endRegion?.();
  }
  if(cab){
    const v=r.chassis.speed;
    if(!info.roverScene.dash){
      h.gradient(0,H-196,W,196,['rgba(1,11,22,0)','rgba(1,11,22,.67)'],true);
      h.c.region?.(12,H-163,330,163);
      h.track('ROVER   /   全地形车',52,H-113,14,ice,1.9);
      h.text((v<-.1?'R   ':'')+Math.round(Math.abs(v)*3.6)+' km/h',52,H-73,35,white,'left',num,600);
      h.progress(52,H-44,204,Math.abs(v)/48,teal);
      h.c.endRegion?.();
      h.text('[V] 视角     [L] 车灯',W-52,H-76,17,pale,'right');
      h.text('[F] 停车后下车',W-52,H-47,15,muted,'right');
    }
    h.shadow(0);return;
  }
  groundMarker(h,marks.ship,lens,'HALCYON VII');
  groundMarker(h,marks.rover,lens,'全地形车');
  if(gun){
    const x=W-56,y=H-86;
    h.gradient(W-425,H-193,425,193,['rgba(2,10,21,0)','rgba(2,10,21,.68)'],true);
    h.text(gun.names[gun.index],x,y-49,17,ice,'right',ui,600,276);
    h.text(gun.ammo+'   /   '+gun.size,x,y-10,32,gun.ammo<=gun.size*.2?amber:white,'right',num,600);
    h.progress(x-200,y+15,200,gun.load??(gun.ammo/gun.size),gun.load==null?ice:amber,3);
    h.text('[Q]  手雷   '+gun.frags+' / '+gun.maxFrags,x,y+43,16,pale,'right');
    if(!info.surfaceWeapons.ads)h.point(cx,cy);
    if(combat.hitTimer>0){
      for(const i of [-1,1])for(const j of [-1,1])h.bar(cx+8*i,cy+8*j,cx+16*i,cy+16*j,combat.hitKind==='normal'?white:amber,2.3);
    }
  }
  h.c.region?.(0,H-174,390,174);
  if(combat.hurt){
    h.text('护盾   '+Math.round(combat.shield*100)+'%',52,H-83,17,pale);
    h.progress(52,H-56,222,combat.shield,combat.shield<.35?amber:ice,4);
  }else if(!pick){
    let y=H-49;
    for(const call of [calls.rover,calls.ship,calls.gun]){
      if(!call||(!call.coming&&!call.key))continue;
      if(call.key)h.keycap(call.key,50,y,34,ice);
      h.text(call.say,call.key?96:51,y,16,call.coming?teal:pale,'left',ui,500,242);y-=38;
    }
  }
  h.c.endRegion?.();
  if(pick){
    h.ring(cx,cy,9,r.site.good?teal:amber,1.8);
    h.text('[Y] 取消投送',W-52,H-77,17,pale,'right');
  }
  h.shadow(0);
}
