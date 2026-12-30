import * as T from 'three';
import {berthToWorld,berthQuaternion} from '../src/station/departure.js';
import {gamePrefs} from '../src/game-prefs.js';
import {loadTitanium,loadTianheng} from './titanium.js';
import {CapitalDrive,ahead,CRUISE,CHARGE,SPOOL,rateLimit} from './drive.js';

const {clamp,lerp,smootherstep}=T.MathUtils;
const V=T.Vector3,Q=T.Quaternion;
const RAD=Math.PI/180;
const a=new V(),b=new V(),up=new V(),q=new Q(),matrix=new T.Matrix4(),euler=new T.Euler();
const Y=new V(0,1,0);
const BOARD=1500;
const km=m=>m<1000?Math.ceil(m)+' m':m>1e7?(m/1e6).toFixed(2)+' Mm':(m*.001).toFixed(1)+' km';
const isFlight=new Set(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','KeyX','ShiftLeft','ShiftRight','ArrowRight','ArrowLeft','ArrowUp','ArrowDown']);
const activeKeys=new Set([...isFlight,'KeyF','KeyT','KeyB','KeyV','KeyG','KeyJ','KeyL','KeyR','Space','ControlLeft','ControlRight']);
const modes=['旗舰侧后方','舰尾追踪','旗舰侧视'];
const presets=[[-48,19,9420],[0,15,9760],[-77,12,9680]];

// Keep the flagship in the same celestial reference frame as the player.
// The small craft and its controls remain owned by Deep Space. Only committing
// the transfer changes which hull consumes the flight controls.
export class Flagship {
  constructor({scene,nav,ship,shipView,spaceCtl,ui,camera,audio,universe,state,allowed,jump,invalidate,releaseCourse},id='tianheng'){
    this.id=id;this.members=[this];
    this.tianheng=id==='tianheng';
    Object.assign(this,{scene,nav,ship,shipView,spaceCtl,ui,camera,audio,universe,state,allowed,jump,invalidate,releaseCourse});
    this.pos=new V();this.rot=new Q();this.vel=new V();this.offset=new V();this.local=new V();
    this.lastBodyPos=new V();this.oldEye=new V();this.guardPoint=new V();this.scratch=new V();
    this.lastFrame=new Q();this.frameDelta=new Q();this.frameEye=new V();
    this.mouse=new T.Vector2();this.keys=new Set();
    this.patrolTime=0;this.active=false;this.same=false;this.anchored=true;
    this.present=false;this.gap=Infinity;this.side=1;this.time=0;
    this.preset(0,true);
    this.drive=new CapitalDrive(nav,{
      mode:m=>this.sound(m),path:(origin,axis)=>this.clearance(origin,axis),
      warning:msg=>this.message(msg),jump:()=>this.jump(this.target,this.targetBody)
    });
  }
  load(){
    if(!this.loading)this.loading=(this.tianheng?loadTianheng():loadTitanium()).then(hull=>{
      this.hull=hull;this.scene.add(hull.group);
      console.log('['+hull.name+']',hull.model.length+' m',hull.model.ports.length+' exhaust sockets',hull.model.geometry.length+' mesh layers');
      return hull;
    }).catch(e=>{console.error(this.id+' loading failed',e.stack);this.error=e});
    return this.loading;
  }
  get inRange(){return this.present&&!this.active&&this.state()==='space'&&this.gap<=BOARD}
  get approaching(){return !!this.guidance}
  get throttle(){return this.drive.throttle}
  get controlling(){return this.active||!!this.guidance}
  message(s){window.wjm?.ui?.toast?.(s,3400)}
  sound(m){
    if(m==='spool'||m==='charge')this.audio.cue('warp-spool');
    else if(m==='warp')this.audio.cue('warp-enter');
    else if(m==='brake')this.audio.cue('warp-exit');
  }
  clearKeys(){this.keys.clear();this.mouse.set(0,0);this.orbit=false}
  preset(i,snap=false){
    this.view=i%3;
    const [yaw,pitch,range]=presets[this.view];
    this.wantYaw=RAD*yaw;this.wantPitch=RAD*pitch;this.wantRange=range;
    if(snap){this.yaw=this.wantYaw;this.pitch=this.wantPitch;this.range=range}
  }
  setTarget(star,bodyId=null){
    if(!star||star.id===this.universe().system.star.id)return false;
    if(this.drive.mode==='charge'){this.message('按 J 取消当前充能后再更换目标');return false}
    this.cancelCourse();
    this.target=star;this.targetBody=bodyId;
    this.message('已锁定 '+star.name+'   ·   按 J 进行跳跃充能');
    return true;
  }
  courseTo(body){
    const system=this.universe().system;
    if(!system.frames.has(body.bodyId)||this.drive.mode!=='cruise')return this.message('当前无法锁定该天体');
    this.course=body;this.mouse.set(0,0);this.message('正在对准 '+body.name+'   ·   转向或按 X 取消');
  }
  cancelCourse(){this.course=null;this.arc=null}
  steering(){
    if(!this.course)return null;
    const goal=this.universe().system.frames.get(this.course.bodyId)?.position;
    if(!goal||this.drive.mode!=='cruise'){this.cancelCourse();return null}
    const unit=this.frameEye.subVectors(goal,this.nav.pos).normalize().applyQuaternion(q.copy(this.nav.quat).invert());
    const omega=this.drive.omega;
    const lim=rateLimit(this.nav.vel.length());
    const yaw=Math.atan2(unit.x,-unit.z);
    const pitch=Math.atan2(unit.y,Math.hypot(unit.x,unit.z));
    this.arc=Math.hypot(yaw,pitch);
    if(this.arc<.00065&&Math.hypot(omega.x,omega.y)<.00045){
      this.message('舰首已对准 '+this.course.name);this.cancelCourse();return null;
    }
    return {yaw:clamp((yaw*.85+omega.y*4.2)/lim,-1,1),pitch:clamp((pitch*.85-omega.x*4.2)/(.84*lim),-1,1)};
  }
  nearestTarget(){
    const u=this.universe(),home=u.system.star;
    let best=null,dist=Infinity;
    for(const star of u.allStars()){
      if(star.id===home.id)continue;
      const d=home.pos.distanceToSquared(star.pos);
      if(d<dist){dist=d;best=star}
    }
    this.target=best;this.targetBody=null;
  }
  clearance(origin,axis){
    let room=Infinity;
    const sys=this.universe().system;
    for(const body of sys.planets)room=Math.min(room,ahead(origin,axis,body.posUniv,this.minimum(body)+90000));
    for(const s of sys.starViews)if(s.positionUniv)room=Math.min(room,ahead(origin,axis,s.positionUniv,s.spec.radiusRender*1.8+110000));
    for(const p of sys.ports||[])room=Math.min(room,ahead(origin,axis,p.posUniv,58000));
    for(const c of sys.compactObjects||[])room=Math.min(room,ahead(origin,axis,c.posUniv,c.R*3.5+120000));
    return room;
  }
  minimum(body){
    return body.R+Math.max(65000,(body.hAmp||0)*2+22000,(body.atmoHeight||0)*.55);
  }
  checkBounds(){
    const sys=this.universe().system;
    const guard=(centre,radius)=>{
      const p=this.nav.pos,v=this.nav.vel;
      if(p.distanceToSquared(centre)>=radius*radius)return;
      a.subVectors(p,centre).normalize();p.copy(centre).addScaledVector(a,radius);
      v.addScaledVector(a,-Math.min(0,a.dot(v)));
      if(this.drive.field>0)this.drive.disengage(0);
      if(this.time>(this.nextBoundary||0)){
        this.nextBoundary=this.time+4;
        this.message('旗舰安全距离限制   ·   按 B 换乘小船继续接近');
      }
    };
    for(const body of sys.planets)guard(body.posUniv,this.minimum(body));
    for(const s of sys.starViews)if(s.positionUniv)guard(s.positionUniv,s.spec.radiusRender*1.55);
    for(const p of sys.ports||[])guard(p.posUniv,51000);
    for(const c of sys.compactObjects||[])guard(c.posUniv,c.R*3.1+10000);
  }
  // The carrier patrols an arc outside the A01 traffic lane. Every position
  // is derived from the moving berth, never a baked universe coordinate.
  patrol(dt,port){
    this.patrolTime+=dt;
    const phase=this.patrolTime/180;
    if(this.tianheng)a.set(-10600+1050*Math.sin(phase),6100+316*Math.sin(.6*phase),17600+640*Math.sin(phase));
    else a.set(4500+1350*Math.sin(phase),4150+285*Math.sin(.7*phase),21100+900*Math.sin(phase));
    berthToWorld(port,a,this.pos);
    const yaw=Math.PI+RAD*(66+6*Math.sin(phase*.8));
    berthQuaternion(port,this.rot).multiply(q.setFromEuler(euler.set(.044,yaw,.1,'YXZ')));
    this.vel.set(0,0,-8).applyQuaternion(this.rot);
    this.host=port.planet;
  }
  // Frame motion must be identical for both hulls. Rhea transports local
  // traffic by both its orbital translation and its rotation. Omitting the
  // second part produces a large apparent impulse on disembarkation.
  transport(body,translation,rotation){
    if(this.active||this.anchored||!this.same||this.hostId!==body?.bodyId)return;
    this.pos.add(translation);
    if(rotation){
      this.pos.sub(body.posUniv).applyQuaternion(rotation).add(body.posUniv);
      this.rot.premultiply(rotation);
      this.vel.applyQuaternion(rotation);
    }
    this.host=body;this.lastBodyPos.copy(body.posUniv);this.offset.subVectors(this.pos,body.posUniv);
    this.lastFrame.copy(body.frameOrientation);this.transported=true;
  }
  tick(dt,nearest){
    const u=this.universe(),sys=u.system;
    if(!sys||!this.hull)return;
    if(!this.homeId&&sys.homePort){this.homeId=sys.star.id;this.systemId=this.homeId}
    this.time+=dt;
    if(this.active){
      this.systemId=sys.star.id;this.same=this.present=true;
      if(this.state()==='space'&&this.drive.mode==='tunnel'){
        this.drive.reset();this.drive.cooldown=3;this.nearestTarget();
        this.shipView.forceChase();this.spaceCtl.clearTransientInput();
        this.message('已抵达 '+sys.name+'   ·   跳跃引擎冷却中');
        this.invalidate();
      }
      return;
    }
    this.same=this.systemId===sys.star.id;
    if(!this.same){this.present=false;return}
    if(this.anchored){
      if(!sys.homePort){this.present=false;return}
      this.patrol(dt,sys.homePort);
    }else{
      const body=this.hostId?sys.bodyById.get(this.hostId):null;
      if(body&&!this.transported){
        const dq=this.frameDelta.copy(body.frameOrientation).multiply(this.lastFrame.invert());
        this.pos.copy(this.offset).applyQuaternion(dq).add(body.posUniv);
        this.vel.applyQuaternion(dq);this.rot.premultiply(dq);
        this.host=body;this.lastBodyPos.copy(body.posUniv);this.lastFrame.copy(body.frameOrientation);
      }
      this.transported=false;
      this.pos.addScaledVector(this.vel,dt);
      this.vel.multiplyScalar(Math.exp(-dt/25));
      if(body)this.offset.subVectors(this.pos,body.posUniv);
    }
    this.present=this.nav.pos.distanceToSquared(this.pos)<4500000**2;
    if(!this.present){this.gap=Infinity;return}
    this.oldEye.copy(this.nav.pos);
    this.gap=this.hullDistance(this.nav.pos);
  }
  localAt(point,out){return out.subVectors(point,this.pos).applyQuaternion(q.copy(this.rot).invert())}
  hullDistance(point){
    const v=this.localAt(point,this.local);
    if(this.tianheng){
      // Rounded rectangular envelope covers the rectangular bow and stepped
      // shoulders. Keep the thin corners clear all the way to the stern.
      const x=Math.abs(v.x)-1270,y=Math.abs(v.y)-700,z=Math.abs(v.z)-4800;
      return Math.hypot(Math.max(0,x),Math.max(0,y),Math.max(0,z))+Math.min(0,Math.max(x,y,z))-235;
    }
    return Math.hypot(v.x,v.y*1.26,v.z-clamp(v.z,-3950,3950))-1110;
  }
  guardSmall(){
    if(!this.present||this.controlling||this.state()!=='space')return;
    const {pos,vel}=this.nav;
    // Sweep the motion segment against a stretched capsule. Sample near
    // closest approach so even a high-speed crossing cannot skip the hull.
    const seg=b.subVectors(pos,this.oldEye),len=seg.length();
    if(len>1e-4)seg.multiplyScalar(1/len);
    const z=clamp(a.subVectors(this.pos,this.oldEye).dot(seg),0,len);
    const from=Math.max(0,z-5900),to=Math.min(len,z+5900);
    let d=from;
    for(let steps=0;steps<44&&d<=to+1e-6;steps++){
      const point=this.guardPoint.copy(this.oldEye).addScaledVector(seg,d);
      const gap=this.hullDistance(point);
      if(gap<60){
        const normal=a.copy(this.local);
        if(this.tianheng){
          const v=this.local;
          normal.set(v.x-clamp(v.x,-1270,1270),v.y-clamp(v.y,-700,700),v.z-clamp(v.z,-4800,4800));
          if(!normal.lengthSq()){
            const dx=1270-Math.abs(v.x),dy=700-Math.abs(v.y),dz=4800-Math.abs(v.z);
            const axis=dx<dy&&dx<dz?'x':dy<dz?'y':'z';
            normal[axis]=Math.sign(v[axis])||1;
          }
        }else{
          normal.z-=clamp(normal.z,-3950,3950);
          normal.y*=1.26*1.26;
        }
        normal.normalize().applyQuaternion(this.rot);
        pos.copy(point).addScaledVector(normal,61-gap);
        vel.addScaledVector(normal,-Math.min(0,vel.dot(normal)));
        this.spaceCtl.clearTransientInput();break;
      }
      if(d>=to)break;
      d=Math.min(to,d+clamp((gap-60)*.7,8,5000));
    }
    this.gap=this.hullDistance(pos);
  }
  transfer(){
    if(!this.allowed())return;
    const {nav,shipView,spaceCtl,drive}=this;
    if(this.active){
      if(drive.mode!=='cruise'){this.message('请先结束引擎充能或退出曲速');return}
      if(nav.vel.length()>CRUISE*1.12){this.message('航速过高   ·   按住 X 减速后再换乘');return}
      this.active=false;this.anchored=false;
      this.pos.copy(nav.pos);this.rot.copy(nav.quat);this.vel.copy(nav.vel);
      const system=this.universe().system;
      this.host=null;this.hostId=null;
      let distance=Infinity;
      for(const p of system.planets){
        const d=this.pos.distanceToSquared(p.posUniv);
        if(d<distance&&d<Math.max(p.R*10,5*(p.atmoHeight||0))**2){
          this.host=p;this.hostId=p.bodyId;distance=d;
          this.lastBodyPos.copy(p.posUniv);this.offset.subVectors(this.pos,p.posUniv);
          this.lastFrame.copy(p.frameOrientation);
        }
      }
      this.ship.group.visible=true;
      nav.pos.copy(this.rendezvous());
      this.aimAtHull(nav.quat,nav.pos);
      this.gap=this.hullDistance(nav.pos);
      this.message('已换乘 HALCYON VII');
      console.log('Carrier released',this.hostId,this.gap,this.pos.toArray(),this.offset.toArray());
    }else{
      if(!this.inRange){this.message('进入距舰体 1.5 km 内后可登舰   ·   按 T 引导靠近');return}
      this.guidance=null;this.active=true;this.anchored=false;
      this.side=this.localAt(nav.pos,this.local).x>=0?1:-1;
      nav.pos.copy(this.pos);nav.vel.copy(this.vel);nav.quat.copy(this.rot);
      this.ship.group.visible=false;
      this.preset(0,true);drive.reset();this.nearestTarget();this.gap=0;
      this.message('已接管'+this.hull.name+'   ·   10 000 米超级航母');
    }
    this.clearKeys();this.cancelCourse();this.releaseCourse();spaceCtl.clearTransientInput();spaceCtl.focus=null;
    shipView.forceChase();this.ui.setCockpitView(false);this.invalidate();
    console.log('[transfer]',this.active?'carrier':'HALCYON VII',this.systemId);
  }
  approachPoint(out){
    return this.tianheng?out.set(this.side*2540,245,1240):out.set(this.side*2180,490,2420);
  }
  rendezvous(){
    return this.approachPoint(a).applyQuaternion(this.rot).add(this.pos);
  }
  aimAtHull(out,eye){
    up.set(0,1,0).applyQuaternion(this.rot);
    const target=this.scratch.set(0,0,-1140).applyQuaternion(this.rot).add(this.pos);
    return out.setFromRotationMatrix(matrix.lookAt(eye,target,up));
  }
  approach(){
    if(this.guidance){this.guidance=null;this.message('已取消靠近引导');return}
    if(!this.allowed()||this.active||!this.same)return;
    if(!this.present||this.nav.pos.distanceTo(this.pos)>200000){
      this.message('请先飞至旗舰 200 km 范围内');return;
    }
    if(this.inRange){this.message('已进入换乘范围   ·   按 B 登舰');return}
    this.releaseCourse();this.spaceCtl.clearTransientInput();
    this.localAt(this.nav.pos,this.local);this.side=this.local.x>=0?1:-1;
    const d=this.nav.pos.distanceTo(this.rendezvous());
    // Plot in the moving carrier frame. When leaving the opposite flank
    // of another capital ship, a direct intercept can graze its hull.
    const g={start:this.local.clone(),from:this.nav.quat.clone(),time:0,
      end:this.approachPoint(new V()),bend:this.side*clamp(Math.abs(this.local.z)*.27,1100,4500)};
    const gap=Math.min(...this.members.filter(c=>c.present).map(c=>c.hullDistance(this.nav.pos)));
    const steps=Math.ceil((d+32000)/100);
    const clear=lift=>{
      g.lift=lift;
      for(let i=1;i<=steps;++i){
        const point=this.guidePoint(g,i/steps);
        if(this.members.some(c=>c.present&&c.hullDistance(point)<clamp(gap-1,60,420)))return false;
      }
      return true;
    };
    if(![0,1900,-1900,3900,-3900,7800,-7800].some(clear)){
      this.message('引导航线受阻   ·   请先远离舰体');return;
    }
    g.duration=clamp(Math.hypot(d,2*g.lift)/1900,5,50);
    this.guidance=g;
    this.message('接近引导已启用   ·   再按 T 取消');
  }
  guidePoint(g,f){
    const here=a.copy(g.start).lerp(g.end,f),arc=Math.sin(f*Math.PI);
    here.x+=arc*g.bend;
    here.y+=arc*g.lift;
    return here.applyQuaternion(this.rot).add(this.pos);
  }
  guide(dt){
    const g=this.guidance,nav=this.nav;
    g.time+=dt;
    const f=smootherstep(g.time,0,g.duration);
    const save=this.scratch.copy(nav.pos);
    const here=this.guidePoint(g,f);
    if(this.members.some(c=>c.present&&c!==this&&c.hullDistance(here)<60)){
      this.guidance=null;nav.vel.setScalar(0);
      this.message('航线受阻，已停止接近');return;
    }
    nav.pos.copy(here);
    if(dt>0)nav.vel.subVectors(nav.pos,save).multiplyScalar(1/dt);
    const orient=this.aimAtHull(q,nav.pos);
    nav.quat.copy(g.from).slerp(orient,smootherstep(g.time,0,Math.min(4,g.duration)));
    this.gap=this.hullDistance(nav.pos);
    if(f>=1){
      this.guidance=null;nav.vel.copy(this.vel);
      this.message('引导完成   ·   按 B 登上'+this.hull.name);
    }
  }
  fly(dt){
    if(!this.active){this.guide(dt);return}
    const held=k=>Number(this.keys.has(k));
    const pad=window.navigator.getGamepads?.()[0];
    const stick=i=>Math.abs(pad?.axes[i]||0)>.14?pad.axes[i]:0;
    const key=i=>pad?.buttons[i]?.pressed;
    if(stick(0)||stick(1))this.cancelCourse();
    const steer=this.steering();
    this.drive.advance(dt,{
      yaw:steer?.yaw??clamp(held('KeyD')-held('KeyA')+held('ArrowRight')-held('ArrowLeft')+this.mouse.x+stick(0),-1,1),
      pitch:steer?.pitch??clamp(held('ArrowUp')-held('ArrowDown')+this.mouse.y-stick(1),-1,1),
      roll:held('KeyE')-held('KeyQ')+Number(!!key(5))-Number(!!key(4)),
      thrust:held('KeyW')||key(7),boost:held('ShiftLeft')||held('ShiftRight')||key(10),
      brake:held('KeyS')||key(6),stop:held('KeyX')||key(2),
    });
    this.mouse.multiplyScalar(Math.exp(-dt/1.8));
    const d=this.drive;
    if(d.mode!=='tunnel')this.checkBounds();
    this.spaceCtl.throttleInput=d.throttle;this.spaceCtl.boostLevel=d.field;
  }
  key(code,pressed,repeat){
    if(!['space','warp'].includes(this.state()))return false;
    if(!pressed){
      this.keys.delete(code);return false;
    }
    if(this.state()==='warp')return this.active&&activeKeys.has(code);
    if(!this.allowed())return false;
    if(!this.active){
      if(code==='F9'&&this.members.length>1){
        if(!repeat){
          const next=this.members.find(c=>c!==this&&c.hull&&c.same);
          if(next){
            this.guidance=null;this.select(next);
            this.message('已选中'+next.hull.name+'   ·   T 引导靠近');
          }else this.message('当前星系没有其他可用旗舰');
        }
        return true;
      }
      if(code==='KeyB'&&!this.inRange&&!repeat){
        const nearby=this.members.find(c=>c.inRange);
        if(nearby){this.guidance=null;this.select(nearby);nearby.transfer();return true}
      }
      if(this.guidance&&isFlight.has(code)&&!repeat)this.guidance=null;
      if(this.guidance&&['KeyL','KeyF','KeyG','Space'].includes(code))return true;
      if(code==='KeyT'&&this.same){if(!repeat)this.approach();return true}
      if(code==='KeyB'&&this.present){if(!repeat)this.transfer();return true}
      return false;
    }
    if(!activeKeys.has(code))return false;
    if(['KeyD','KeyA','ArrowRight','ArrowLeft','ArrowUp','ArrowDown','KeyX','KeyJ','KeyG'].includes(code))this.cancelCourse();
    if(isFlight.has(code))this.keys.add(code);
    if(repeat)return true;
    const d=this.drive;
    if(code==='KeyB')this.transfer();
    if(code==='KeyV'){this.preset(this.view+1);this.message(modes[this.view])}
    if(code==='KeyG'&&!d.engage()){
      this.message(d.cooldown>0?'引擎冷却中':d.mode==='cruise'?'航向受阻   ·   调整舰首方向后再试':'当前引擎忙碌');
    }
    if(code==='KeyJ'){
      if(!this.target)this.nearestTarget();
      if(!this.target||!d.charge())this.message(d.cooldown>0?'引擎冷却中':'请先退出曲速');
    }
    if(code==='KeyF'||code==='KeyL')this.message('按 B 换乘小船，可进入机库或着陆');
    return true;
  }
  pointer(kind,button,x,y,dx,dy,buttons){
    if(!this.active)return false;
    if(!this.allowed())return false;
    if(kind==='wheel')this.wantRange=clamp(this.wantRange*Math.exp(dy*.00135),6650,56000);
    if(kind==='move'&&document.pointerLockElement){
      const s=gamePrefs.get().controls.sensitivity*.01;
      if(buttons&2){
        this.wantYaw-=dx*.004*s;this.wantPitch=clamp(this.wantPitch+dy*.004*s,-1.45,1.45);
      }else{
        if(Math.abs(dx)+Math.abs(dy)>3)this.cancelCourse();
        this.mouse.x=clamp(this.mouse.x+dx*.006*s,-1,1);
        this.mouse.y=clamp(this.mouse.y-dy*.006*s,-1,1);
      }
    }
    if(kind==='down'&&!document.pointerLockElement)window.NMS._renderer.domElement.requestPointerLock();
    return true;
  }
  channels(ch){
    if(!this.active||this.state()!=='space')return;
    const d=this.drive,t=d.field,shock=d.mode==='warp'?Math.max(0,1-d.time/1.7):0;
    const jump=d.mode==='charge'?d.progress:0;
    ch.fold=.068*t+.28*shock+.02*jump;
    ch.blur=.12*t+.14*shock;
    ch.shockRadius=.88*(1-shock);
    ch.shockAmp=.32*shock;
    ch.fov=7*t+3*jump;
    ch.hull=.42*t+.21*jump;
    ch.flash=.08*shock;
  }
  place(dt,photo=false){
    if(!this.hull)return;
    const {nav,camera,hull,drive:d}=this;
    const group=hull.group;
    group.visible=this.present&&this.same;
    if(!group.visible)return;
    if(this.active){
      this.pos.copy(nav.pos);this.rot.copy(nav.quat);
      this.ship.group.visible=false;
      if(!photo){
        const k=1-Math.exp(-dt*4.3);
        this.yaw=lerp(this.yaw,this.wantYaw,k);this.pitch=lerp(this.pitch,this.wantPitch,k);
        this.range=lerp(this.range,this.wantRange,k);
        camera.quaternion.copy(this.rot).multiply(q.setFromEuler(euler.set(-this.pitch,this.yaw,0,'YXZ')));
        camera.position.set(0,0,this.range).applyQuaternion(camera.quaternion);
        camera.updateMatrixWorld();
      }
    }
    group.position.copy(this.pos).sub(nav.pos);
    group.quaternion.copy(this.rot);group.updateMatrixWorld(true);
    if(this.tianheng){
      const distance=camera.position.distanceTo(group.position);
      const lod=distance<16500?2:distance<49500?1:0;
      if(lod!==this.level){
        for(const g of hull.model.geometry)g.setDrawRange(0,g.userData.levels[lod]);
        this.level=lod;
      }
    }
    const line=a.subVectors(camera.position,group.position).normalize();
    const facing=line.dot(b.set(0,0,1).applyQuaternion(this.rot));
    const load=this.active?Math.max(d.throttle,d.field,d.mode==='charge'?d.progress*.7:0):.16;
    const shine=.35+load*.93;
    hull.material.opacity=shine*smootherstep(facing,-.05,.42);
    hull.material.color.setRGB(2+load*3,4+load*5,6+load*7);
    for(let i=0;i<hull.lights.length;i++){
      hull.lights[i].scale.setScalar(hull.model.ports[i][3]*(11+6*load));
    }
  }
  draw(h,secondary=false){
    if(!this.present||!this.hull)return;
    const {W,H,cx,cy}=h,nav=this.nav;
    if(!this.active){
      if(!this.allowed()||this.state()!=='space')return;
      const metres=this.pos.distanceTo(nav.pos);
      if(metres>250000)return;
      const point=a.copy(this.hull.group.position).project(this.camera);
      const behind=b.copy(this.hull.group.position).sub(this.camera.position).dot(this.camera.getWorldDirection(up))<0;
      const radius=clamp(2070000/metres,42,198);
      let dx=point.x*cx,dy=-point.y*cy-radius;
      if(behind){dx=-dx;dy=-dy;if(Math.abs(dx)+Math.abs(dy)<1)dy=cy}
      const edge=Math.max(Math.abs(dx)/(cx-63),Math.abs(dy)/(cy-120),behind?.0001:1);
      const x=cx+dx/edge,y=clamp(cy+dy/edge,146,H-145);
      if(!secondary){
        for(const c of this.members)if(c!==this)c.draw(h,true);
      }
      if(!this.inRange&&Number.isFinite(x+y)){
        h.c?.region?.(x-288,y-57,576,114);
        h.label(x,y,this.hull.name,km(Math.max(0,this.gap))+'  ·  '+(secondary?'[F9] 选中':this.approaching?'引导中':'[T] 靠近'),secondary?'#98afc8':'#9ef5e3');
        h.c?.endRegion?.();
      }
      if(this.inRange&&!this.guidance)h.notice('[B]   登舰并驾驶'+this.hull.name,H-68,'#aaefec');
      if(this.guidance){
        h.c?.region?.(cx-205,H-126,410,57);
        h.progress(cx-173,H-100,346,this.guidance.time/this.guidance.duration,'#9bf0dc');
        h.c?.endRegion?.();
        h.notice('正在接近'+this.hull.name+'   ·   [T] 取消引导',H-60);
      }
      return;
    }
    const drive=this.drive,mode=drive.mode,fg='#99edf8',gold='#ffd197';
    const status={spool:'曲速引擎加速',warp:'曲速飞行',brake:'曲速降速',charge:'跳跃引擎充能',tunnel:'星际跃迁',cruise:'常规推进'};
    const time=mode==='charge'?CHARGE-drive.time:mode==='spool'?SPOOL-drive.time:0;
    const hint=mode==='cruise'?'[G] 曲速     [J] 跳跃     [M] 星图     [B] 换乘小船     [V] 镜头':
      mode==='charge'?'[J] 取消充能':mode==='tunnel'?'正在通过跃迁航道':mode==='brake'?'等待曲速场消散':'[G] 退出曲速';
    h.text(hint,cx,H-40,16,'#d0e3ea','center');
    h.c?.region?.(cx-275,H-146,550,112);
    if(mode!=='cruise'){
      h.progress(cx-188,H-80,376,drive.progress,mode==='charge'?gold:fg);
      h.text(status[mode]+(time>0?'     '+time.toFixed(1)+' s':''),cx,H-109,20,mode==='charge'?gold:fg,'center');
    }else{
      h.text('推力  '+Math.round(drive.throttle*100)+'%     ·     转弯半径  '+km(drive.radius),cx,H-80,16,fg,'center');
    }
    h.c?.endRegion?.();
    const star=this.target;
    if(star){
      const name=star.name||star.id;
      h.text('跳跃目标   /   '+name,W-53,Math.max(57,h.statsBottom+23),17,mode==='charge'?gold:fg,'right');
    }
    if(this.course){
      h.c?.region?.(cx-389,H-163,778,85);
      h.text('自动对准   /   '+this.course.name+'    '+((this.arc||0)/RAD).toFixed(2)+'°',cx,H-119,18,fg,'center',undefined,400,715);
      h.c?.endRegion?.();
    }
    if(this.mouse.lengthSq()>.005){
      const x=cx+this.mouse.x*78,y=cy-this.mouse.y*78;
      const size=Math.max(110,Math.abs(x-cx)+28,Math.abs(y-cy)+28);
      h.c?.region?.(cx-size,cy-size,2*size,2*size);
      h.bar(cx,cy,x,y,'rgba(154,231,245,.34)');h.ring(x,y,5,fg);
      h.c?.endRegion?.();
    }
  }
}
