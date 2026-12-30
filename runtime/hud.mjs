import {Ink,ice,teal,white,pale,muted,amber,line,num,mono,ui,clamp,dist,speed} from './ink.mjs';
import {Atlas} from './atlas.mjs';
import {FlightInk} from './flight-ink.mjs';
import {FlightRaster} from './flight-raster.mjs';
import {flight,surface} from './readouts.mjs';
import {visor,visorPrompt,visorTarget} from './visor.mjs';
import {HangarDesk} from './fleet.mjs';
import {landmarks} from '../engine/wjm/landmarks.js';

const settingPages=new Set(['settings','graphics','detail','game']);
const parents={graphics:'settings',detail:'graphics',game:'settings'};
const modes=['原生分辨率','DLSS 质量','DLSS 平衡','DLSS 性能','DLAA'];
const yes=value=>value?'开':'关';
const states={hangar:'机库',walk:'地表探索',skydive:'高空降落',landed:'已停靠',landing:'正在降落',takeoff:'正在离港',warp:'跃迁航道',space:'自由飞行',shipwalk:'船舱',boarding:'登船'};
const manual=[
  ['机库与船舱','W A S D   移动      Shift   奔跑      F   开舱 / 入座 / 离座      空格   跳跃'],
  ['小船飞行','WASD   平移与推进     滚轮   油门     鼠标   转向     Q / E   滚转     V   视角'],
  ['航行','Shift   加力      X   制动      G   巡航      M   星图      L   降落'],
  ['接近旗舰','T   引导靠近      B   登舰 / 返回小船      F9   切换引导目标（双舰时）'],
  ['旗舰操纵','W / S   加减速      A / D   转向      Q / E   滚转      鼠标右键   环视      滚轮   缩放'],
  ['旗舰引擎','G   曲速蓄能 / 退出      M   选择星系      J   跳跃充能 / 取消      X   制动'],
  ['地表','Y   呼叫全地形车      F   确认投送 / 上下车      T   召回飞船      G   武器'],
  ['系统','Esc   暂停      P   摄影      F2   性能显示      F11   全屏      F12   截图']
];

export class Hud extends Ink {
  constructor(ctx,display,prefs,{exit,capture}){
    super();this.ctx=ctx;this.doc=ctx.doc;this.win=ctx.win;
    this.display=display;this.prefs=prefs;this.exit=exit;this.capture=capture;
    this.perf=this.win.localStorage.getItem('wjm.perf')==='1';this.lastToast=0;
    this.page='';this.focus=0;this.items=[];this.hits=[];this.held=null;this.ids=new Map();
    this.chart=new Atlas(this);
    this.fleet=new HangarDesk(this);
    this.resize(display.state);
  }
  get api(){return this.win.NMS}
  get live(){return this.api?._internals}
  get data(){return this.display.state}
  id(key){let e=this.ids.get(key);if(!e){e=this.doc.getElementById(key);if(e)this.ids.set(key,e)}return e}
  show(id){const e=this.id(id);return !!e&&!e.hidden&&!e.classList.contains('hidden')&&e.style.display!=='none'}
  val(id){return this.id(id)?.textContent?.trim()||''}
  click(id){this.id(id)?.click();this.changed=true}
  toast(message,duration=2900){this.lastToast=performance.now()+duration;this.message=message;this.changed=true}
  blur(){this.held=null;this.live?.carrier?.clearKeys?.()}
  setting(group,key,val){
    const p=this.prefs.get();this.prefs.set({...p,[group]:{...p[group],[key]:val}});
    this.changed=true;
  }
  change(key,value){
    this.win.localStorage.setItem(this.win.wjm.displayKey(key),String(value));
    this.changed=true;
    setImmediate(()=>{
      this.display.configure({[key]:value});
      if(key==='quality')this.toast(modes[this.data.quality]);
      if(key==='frames')this.toast(this.data.fg?'DLSS 帧生成  ×'+(this.data.fg+1):'帧生成已关闭');
    });
  }
  screen(){
    if(!this.api?.booted)return 'loading';
    if(this.page)return this.page;
    if(this.show('hero-splash')&&!this.id('hero-splash').classList.contains('splash-leaving'))return 'splash';
    if(this.show('hero-overlay')&&!this.id('hero-overlay').classList.contains('hero-leaving'))return 'home';
    if(this.live?.starMap?.isOpen)return 'chart';
    if(this.live?.fleet?.isOpen)return 'fleet';
    if(this.show('route-choice'))return 'route';
    if(this.show('pause-overlay'))return 'pause';
    return this.live?.arrival?'arrival':'play';
  }
  enter(page){this.page=page;this.resetFocus()}
  resetFocus(){this.focus=0;this.held=null;this.hits=[];this.changed=true}
  capturesKeys(){return !['loading','arrival','play'].includes(this.screen())}
  overlayActive(){return !!this.chart.map?.isOpen||!!this.live?.fleet?.isOpen}
  char(ch){if(this.chart.map?.isOpen)this.chart.char(ch)}
  settings(){
    const {game,display:d,audio,controls}=this.prefs.get(),s=this.data;
    const cycle=(key,val,max)=>step=>this.change(key,(val+step+max+1)%(max+1));
    const range=(group,key,val,step)=>dir=>this.setting(group,key,val+dir*step);
    return [
      ['超分辨率',s.srSupported?modes[s.quality]:'不支持',s.srSupported?cycle('quality',s.quality,4):null],
      ['DLSS 帧生成',s.fgSupported?(s.fg?'×'+(1+s.fg):'关'):'不支持',s.fgSupported?cycle('frames',s.fg,s.maxFG):null],
      ['全屏显示',yes(!!this.doc.fullscreenElement),()=>{
        const full=!this.doc.fullscreenElement;this.setting('display','fullscreen',full);
        if(full!==!!this.doc.fullscreenElement)this.ctx.fullscreen(full?this.doc.documentElement:null);
      }],
      ['视野偏移',(d.fov>0?'+':'')+d.fov+'°',range('display','fov',d.fov,2)],
      ['曝光补偿',(d.brightness/10).toFixed(1)+' EV',range('display','brightness',d.brightness,1)],
      ['界面不透明度',d.hudOpacity+'%',range('display','hudOpacity',d.hudOpacity,5)],
      ['鼠标灵敏度',controls.sensitivity+'%',range('controls','sensitivity',controls.sensitivity,5)],
      ['镜头振动',yes(game.cameraShake),()=>this.setting('game','cameraShake',!game.cameraShake)],
      ['主音量',audio.master+'%',range('audio','master',audio.master,5)],
      ['性能显示',yes(this.perf),()=>this.toggleStats()],
      ['实时飞行',this.win.wjm.flight?'开  ·  恢复原设置':s.srSupported?'启用  ·  均衡 M':'启用',()=>this.worldSettings.toggleFlight()],
      ['场景画质',this.worldSettings.reboot?'待重启':'图形设置',()=>this.enter('graphics')],
      ['游戏与手柄','详细设置',()=>this.enter('game')],
      ['返回','Esc',()=>this.enter('')]
    ];
  }
  toggleStats(){this.perf=!this.perf;this.win.localStorage.setItem('wjm.perf',Number(this.perf));this.changed=true}
  get canVisit(){
    const live=this.live;
    return !!this.win.wjm.excursion&&live.universe.system.planets[0]?.seed==='MILKY-038:p:0,0,0:0'
      && !live.departure&&!live.carrier?.active&&!live.motorPool?.aboard&&['walk','space'].includes(this.api.state);
  }
  visit(id){
    const launch=!this.win.wjm.excursion;
    if(!launch&&!this.canVisit)return;
    this.enter('');
    if(launch){
      this.ctx.isolateWorld();
      this.win.wjm.excursion={site:id};
      this.click('hero-start-btn');
    }else{
      if(!this.live.beginExcursion(id))return;
      this.click('resume-btn');
    }
    this.toast(landmarks[id].title+'   ·   试飞不写入航行存档    [F7] 驾驶界面    [F8] 时间流动    [Esc] 菜单',6500);
  }
  clearView(){
    const live=this.live,tour=this.win.wjm.excursion;
    if(!tour||live.carrier?.active||live.departure)return;
    tour.isClear=!tour.isClear;
    this.doc.body.classList.toggle('hide-hud',tour.isClear);
    live.ship.debugHidden=this.api.state==='space'&&tour.isClear;
    live.ship.group.visible=!live.ship.debugHidden&&!live.ship.orbitalStandby;
    this.changed=true;
  }
  solarTime(){
    const body=this.live?.nearest,nav=this.live?.nav;
    if(!body||!nav||!body.sunDirWorld)return '';
    const pitch=Math.asin(clamp(body.sunDirWorld.dot(nav.pos.clone().sub(body.posUniv).normalize()),-1,1))*180/Math.PI;
    return (pitch< -6?'夜间':pitch<6?'晨昏':'白昼')+'    太阳高度 '+(pitch>0?'+':'')+pitch.toFixed(1)+'°';
  }
  rows(screen){
    const go=id=>()=>this.click(id),page=id=>()=>this.enter(id);
    if(screen==='settings')return this.settings();
    if(settingPages.has(screen))return this.worldSettings.rows(screen);
    if(screen==='route')return [['恒星跃迁','自动航行    1',go('route-warp-btn')],['开启裂隙','手动穿越    2',go('route-rift-btn')],['取消航线','Esc',go('route-cancel-btn')]];
    if(screen==='help')return [['返回','Esc',page('')]];
    if(screen==='excursion')return [...Object.entries(landmarks).map(([id,p])=>[p.title,p.description,()=>this.visit(id)]),['返回','Esc',page('')]];
    if(screen==='time')return [['等待日出','SUNRISE','sunrise'],['等待日落','SUNSET','sunset'],['等待食象','ECLIPSE','eclipse']].map(([title,desc,event])=>[title,desc,()=>{
      this.enter('');
      this.click('wait-'+event+'-btn');
      setTimeout(()=>{if(this.screen()==='pause')this.toast(this.val('pause-status'))},400);
    }]).concat([['返回','Esc',page('')]]);
    if(screen==='restart')return [[this.win.wjm.excursion?'结束试飞并返回标题':'保存并返回标题','',()=>this.exit(true)],['取消','Esc',page('')]];
    if(screen==='quit')return [['退出游戏','',()=>this.exit()],['取消','Esc',page('')]];
    const list=[];
    if(screen==='home'){
      if(!this.id('hero-continue-btn')?.disabled)list.push(['继续航行','CONTINUE',go('hero-continue-btn')]);
      list.push(['开始航行','NEW VOYAGE',go('hero-start-btn')]);
    }else if(screen==='pause'){
      list.push(['继续航行','ESC',go('resume-btn')]);
      if(this.show('pause-map-btn')&&!this.id('pause-map-btn').disabled)list.push(['星图','M',go('pause-map-btn')]);
      if(this.show('pause-photo-btn')&&!this.id('pause-photo-btn').disabled)list.push(['摄影模式','P',go('pause-photo-btn')]);
      if(this.show('pause-hover-btn')&&!this.id('pause-hover-btn').disabled)list.push([this.val('pause-hover-btn')||'悬停','',go('pause-hover-btn')]);
    }else return list;
    if(screen==='pause'&&!this.id('wait-sunrise-btn')?.disabled&&!this.live?.carrier?.active&&['space','walk','landed','shipwalk'].includes(this.api.state))list.push(['星历快进','TIME',page('time')]);
    list.push(['系统设置','SETTINGS',page('settings')]);
    if(screen==='home'||this.canVisit)list.push([screen==='home'?'实景试飞':'切换试飞地点','F6',page('excursion')]);
    if(screen==='pause'&&this.canVisit)list.push([this.win.wjm.excursion.isClear?'显示驾驶界面':'纯净视野','F7',()=>{this.clearView();this.click('resume-btn')}]);
    list.push(['操作指南','CONTROLS',page('help')]);
    if(screen==='pause')list.push(['返回标题','TITLE',page('restart')]);
    list.push(['退出游戏','QUIT',page('quit')]);return list;
  }
  sync(screen){
    if(this.prev!==screen){this.prev=screen;this.resetFocus();this.entered=performance.now()}
    this.items=this.rows(screen);this.focus=clamp(this.focus,0,Math.max(0,this.items.length-1));
  }
  select(dir=1){this.items[this.focus]?.[2]?.(dir);this.changed=true}
  key(code,pressed,repeat,mod){
    const scene=this.screen();
    if(pressed&&!repeat&&code==='F2'){this.toggleStats();return true}
    if(pressed&&!repeat&&code==='F10'&&this.display.community&&this.worldSettings){
      this.worldSettings.toggleNR();return true;
    }
    if(pressed&&!repeat&&code==='F12'){void this.capture();return true}
    if(scene==='loading')return true;
    if(pressed&&!repeat&&code==='F6'&&(scene==='home'||scene==='pause'&&this.canVisit)){this.enter('excursion');return true}
    if(scene==='splash'){
      if(pressed&&!repeat&&!code.startsWith('Alt')&&!code.startsWith('Shift'))this.click('hero-splash');
      return true;
    }
    if(scene==='arrival')return false;
    if(scene==='play'){
      if(this.live?.photoMode?.active)return this.photography.key(code,pressed,repeat);
      if(pressed&&!repeat&&this.win.wjm.excursion){
        if(code==='F7'){this.clearView();return true}
        if(code==='F8'&&!this.show('time-warp-indicator')){
          const clock=this.live.celestialClock;
          clock.frozen=!clock.frozen;
          this.toast(clock.frozen?'已固定星历时间':'星历时间开始流动',2100);return true;
        }
      }
      if(pressed&&code==='F1'&&!repeat){this.enter('help');this.ctx.lock(null);return true}
      return this.live?.carrier?.key?.(code,pressed,repeat,mod)??false;
    }
    if(scene==='chart')return this.chart?.key(code,pressed,repeat)??false;
    if(scene==='fleet')return this.fleet?.key(code,pressed,repeat)??false;
    if(!pressed)return false;
    this.sync(scene);
    const n=this.items.length;
    if(code==='ArrowUp'||code==='KeyW')this.focus=(this.focus+n-1)%n;
    else if(code==='ArrowDown'||code==='KeyS'||code==='Tab')this.focus=(this.focus+1)%n;
    else if(code==='Escape'&&!repeat){
      if(this.page){this.enter(parents[scene]||'');if(this.screen()==='play')this.api._renderer.domElement.requestPointerLock()}
      else if(scene==='pause')this.click('resume-btn');
      else if(scene==='route')this.click('route-cancel-btn');
      else this.enter('quit');
    }else if(settingPages.has(scene)&&['ArrowLeft','ArrowRight','KeyA','KeyD'].includes(code))this.select(['ArrowLeft','KeyA'].includes(code)?-1:1);
    else if(!repeat&&['Enter','NumpadEnter','Space'].includes(code))this.select();
    else if(!repeat&&scene==='route'&&['Digit1','Digit2'].includes(code)){this.focus=code==='Digit1'?0:1;this.select()}
    else if(!repeat&&scene==='pause'&&['KeyM','KeyP'].includes(code))return false;
    this.changed=true;return true;
  }
  pointer(type,button,x,y,dx,dy,buttons,mod){
    const s=this.screen();
    x/=this.unit;y/=this.unit;
    if(s==='splash'){if(type==='up'&&button===0)this.click('hero-splash');return true}
    if(s==='chart')return this.chart?.pointer(type,button,x,y,dx,dy,buttons,mod)??false;
    if(s==='fleet')return this.fleet?.pointer(type,button,x,y,dx,dy,buttons,mod)??false;
    if(s==='play'&&this.live?.photoMode?.active)return this.photography.pointer(type,button,x,y,dx,dy,buttons);
    if(s==='play')return this.live?.carrier?.pointer?.(type,button,x,y,dx,dy,buttons,mod)??false;
    if(s==='arrival')return false;
    const hit=this.hits.find(h=>x>=h.x&&y>=h.y&&x<h.x+h.w&&y<h.y+h.h);
    if(hit&&this.focus!==hit.index){this.focus=hit.index;this.changed=true}
    if(type==='down'&&hit)this.held=hit.index;
    if(type==='up'){
      if(button===2&&!settingPages.has(s))this.key('Escape',true,false,0);
      else if(hit&&this.held===hit.index)this.select(button===2||settingPages.has(s)&&x<hit.x+hit.w*.65?-1:1);
      this.held=null;
    }
    if(type==='wheel'&&settingPages.has(s)&&hit)this.select(dy>0?-1:1);
    return true;
  }
  buttons(x,y,w,h,small=false){
    const c=this.c;
    this.items.forEach(([title,action,fn],i)=>{
      const top=y+i*h,cy=top+h/2,hot=i===this.focus,active=hot&&fn;
      this.hits.push({x,y:top,w,h,index:i});
      if(hot){
        this.gradient(x,top+2,w,h-4,['rgba(92,218,255,.24)','rgba(30,116,150,.12)','rgba(37,129,160,.025)']);
        this.rect(x,top+3,3,h-6,ice);
        this.path([x+w-16,cy-5,x+w-11,cy,x+w-16,cy+5],ice,1.7);
      }
      this.bar(x,top+h,w+x,top+h,'rgba(177,221,242,.19)');
      this.text(title,x+(hot?27:17),cy+1,small?18:22,fn?(hot?white:pale):muted,'left',ui,active?600:400,w*.53);
      if(action)this.text(action,x+w-37,cy+2,small?18:15,hot?ice:muted,'right',small?ui:num,500,w*.44);
    });
  }
  menu(s,now){
    const {W,H,cx,cy}=this,x=Math.min(150,.082*W),splash=s==='splash';
    const title=splash||s==='home';
    this.gradient(0,0,W,H,['rgba(2,10,21,.97)','rgba(2,11,23,.81)','rgba(1,10,21,.18)','rgba(2,8,16,.015)','rgba(5,13,25,.04)']);
    if(!title)this.rect(0,0,W,H,'rgba(4,12,23,.43)');
    this.gradient(0,H-174,W,174,['rgba(2,9,18,0)','rgba(1,9,19,.78)'],true);
    if(title){
      const y=cy-(splash?54:175);
      this.mark(x+30,y-80,1.05);
      this.track('RHEA    /    TIANQUE PORT',x+82,y-79,15,ice,3);
      this.track('WJM-SPACE',x-3,y+8,88,white,4,'left',num,600);
      this.bar(x,y+82,x+452,y+82,'rgba(185,234,248,.38)');
      this.rect(x,y+81,66,3,ice);this.diamond(x+464,y+82,3,ice,0);
      if(splash){
        this.diamond(x+10,y+145,8,'rgba(139,235,255,'+(.62+.28*Math.cos(now*.003))+')',2);
        this.track('点击或按任意键进入',x+38,y+144,19,white,3,'left',ui);
      }else this.buttons(x,y+117,385,61);
      this.shadow(9);
      this.track('01    /    RHEA',W-65,H-113,14,ice,2.5,'right');
      this.text('天阙港',W-65,H-75,31,white,'right',ui,600);
      this.text('瑞亚星轨道   ·   420 km',W-65,H-41,16,pale,'right');
      this.shadow(0);
      this.text('基于 Deep Space  ·  Eray114514',x,H-62,15,pale);
      this.text('github.com/Eray114514/Deep-Space',x,H-37,14,muted,'left',mono);
    }else{
      const labels={excursion:['实景试飞','RHEA    /    FREE FLIGHT'],time:['星历快进','EPHEMERIS'],graphics:['场景画质','GRAPHICS'],detail:['地形与植被','LANDSCAPE'],game:['游戏与手柄','GAMEPLAY'],pause:['暂停航行','PAUSED'],route:['航线选择','ROUTE'],settings:['系统设置','SETTINGS'],help:['操作指南','CONTROLS'],
        restart:['返回标题画面？','TITLE'],quit:['退出游戏？','QUIT']};
      const [title,eyebrow]=labels[s]||['',''];
      const settings=settingPages.has(s);
      let w=settings?610:s==='help'?940:s==='excursion'?548:439,dy=Math.min(settings?48:59,Math.floor((H-236)/this.items.length));
      const y=cy-(s==='help'?308:Math.max(180,68+this.items.length*dy/2));
      this.mark(x+20,y,.78);this.track(eyebrow,x+65,y+2,16,ice,3);
      this.text(title,x,y+64,40,white,'left',ui,600);
      if(s==='excursion'){
        this.text('试飞不写入航行存档',x+w,y+55,17,ice,'right',ui);
        this.text('F7 切换驾驶界面    F8 切换时间流动',x+w,y+82,15,pale,'right',ui);
      }
      if(s==='pause'&&this.win.wjm.excursion)this.text('实景试飞   ·   不存档',x+w,y+68,16,ice,'right',ui);
      if(s==='time')this.text(this.solarTime(),x+w,y+68,16,pale,'right',ui);
      if(s==='route')this.text(this.val('route-choice-name'),x+w,y+66,18,ice,'right',ui,500,243);
      if(s==='settings'){
        this.text(this.data.name,x+w,y+53,16,pale,'right',num);
        this.text(this.data.sceneWidth+' × '+this.data.sceneHeight+'    →    '+this.data.width+' × '+this.data.height,x+w,y+78,16,ice,'right',num);
      }
      if(s==='graphics'||s==='detail'){
        this.text('当前场景     '+({performance:'性能',balanced:'均衡',high:'高',ultra:'极高'}[this.live.graphics.tier]||'自动'),x+w,y+53,16,pale,'right',ui);
        this.text(this.worldSettings.reboot?'重启后应用新画质':'已应用',x+w,y+78,16,this.worldSettings.reboot?amber:ice,'right',ui);
      }
      if(s==='help'){
        manual.forEach(([k,v],i)=>{
          const yy=y+138+i*51;
          this.text(k,x,yy,18,ice);this.text(v,x+144,yy,18,pale,'left',ui,400,w-146);
          this.bar(x,yy+25,x+w,yy+25,line);
        });
        this.buttons(x,y+550,339,57);
      }else this.buttons(x,y+116,w,dy,settings);
      this.text(settings?'↑ ↓   选择项目       ← →   调整数值       Esc   返回':'↑ ↓   选择       Enter   确定       Esc   返回',x,H-47,16,pale);
    }
  }
  notice(text,y=this.H-64,color=white){
    if(!text)return;
    text=String(text).replace(/<b>(.*?)<\/b>/gi,'[$1]').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
    const c=this.c;c.font='500 18px '+ui;
    const w=Math.min(this.W-150,Math.max(172,c.measureText(text).width+55)),x=this.cx-w/2;
    this.rect(x,y-22,w,44,'rgba(2,14,25,.78)');
    this.rect(x,y-12,2,24,ice);this.rect(x+w-2,y-12,2,24,ice);
    this.text(text,this.cx,y+1,18,color,'center',ui,500,w-27);
  }
  label(x,y,title,subtitle,color=ice){
    if(this.onGlass)return visorTarget(this,x,y,title,subtitle,color);
    this.diamond(x,y,11,color,1.5);this.diamond(x,y,2.5,color,0);
    const right=x<this.W-256,side=right?'left':'right',tx=x+(right?23:-23);
    this.text(title,tx,y-9,17,white,side,ui,600);
    this.text(subtitle,tx,y+14,16,color,side,num,500);
  }
  marker(){
    if(this.show('destination-marker')){
      const style=this.id('destination-marker').style;
      const x=parseFloat(style.left)/this.unit,y=parseFloat(style.top)/this.unit;
      if(Number.isFinite(x+y)){
        const title=this.val('destination-marker-name'),distance=this.val('destination-marker-distance');
        const bounded=this.onGlass || (title.length<=16 && distance.length<=16);
        if(bounded)this.c.region?.(x-384,y-67,768,134);
        this.label(x,y,title,distance);
        if(bounded)this.c.endRegion?.();
      }
    }
  }
  hudFlight(info,state){
    const {W,H,cy,cx}=this;
    const carrier=info.carrier;
    if(info.shipView.panoramic){
      this.onGlass=true;
      try{
        visor(this,info,state);
        this.marker();
        flight(this,info,state);
        carrier?.draw?.(this);
      }finally{this.onGlass=false}
      return;
    }
    const active=carrier?.active;
    const readout=info.ui.shipHud;
    const V=active?info.nav.vel.length():(readout?.speed??info.nav.vel.length()),alt=info.nearestAlt;
    const vel=active||!this.val('speed-unit')?speed(V):this.val('speed-value')+' '+this.val('speed-unit');
    const elevation=this.val('altitude-value')+' '+this.val('altitude-unit');
    const l=52,r=W-52,y=H-99;
    this.gradient(0,H-190,W,190,['rgba(0,8,17,0)','rgba(1,12,23,.66)'],true);
    this.shadow(5);
    this.c.region?.(0,H-195,385,183);
    this.track(active?'VELOCITY   /   航速':'SPEED   /   速度',l,y-35,13,ice,1.6);
    this.text(vel.trim()&&vel.trim()!=='—'?vel:speed(V),l,y,32,white,'left',num,500);
    this.progress(l,y+26,190,active?Math.abs(carrier.throttle||0):clamp(V/Math.max(1,readout?.speedLimit||3000),0,1),ice,2.5);
    this.c.endRegion?.();
    this.c.region?.(W-420,H-195,420,183);
    this.track('ALTITUDE   /   高度',r,y-35,13,ice,1.6,'right');
    this.text(elevation.trim()&&elevation.trim()!=='—'?elevation:dist(alt),r,y,32,white,'right',num,500);
    this.text(info.nearest?.name||'',r,y+30,16,pale,'right');
    this.c.endRegion?.();
    if(this.show('crosshair')||active)this.point(cx,cy);
    this.marker();
    flight(this,info,state);
    carrier?.draw?.(this);
    this.shadow(0);
  }
  play(now){
    const info=this.live,{W,H,cx,cy}=this;
    if(!info)return;
    const state=this.api.state,carrier=info.carrier,active=carrier?.active,d=info.departure,view=info.shipView;
    const pilot=['space','warp','landing','takeoff','landed'].includes(state);
    const glass=pilot&&view.panoramic;
    if(info.photoMode?.active){this.photography?.paint();return}
    if(this.doc.body.classList.contains('hud-cloaked')||this.doc.body.classList.contains('hide-hud'))return;
    const body=info.nearest?.name||this.val('sys-name');
    const title=d?d.port.site.name+'   /   '+d.bay.id:active?carrier.hull.name+'   /   超级航母':pilot||state==='shipwalk'?'HALCYON  VII':body;
    const line2=d?(states[state]||'')+'   ·   '+(d.port.planet?.name||''):pilot?(body+'   /   '+(states[state]||state)):(states[state]||state);
    // Fade across both axes to avoid a hard horizon on snow and clouds.
    if(!glass){
      this.c.save();
      this.c.scale(1,.38);
      const shade=this.c.createRadialGradient(109,130,0,109,130,328);
      shade.addColorStop(0,'rgba(2,10,20,.66)');
      shade.addColorStop(.5,'rgba(2,10,20,.34)');
      shade.addColorStop(1,'rgba(2,10,20,0)');
      this.rect(0,0,439,461,shade);
      this.c.restore();
      this.shadow(5);this.mark(72,62,.71);
      this.text(title,113,49,20,white,'left',ui,600,305);
      this.text(line2,113,78,15,pale);
      this.shadow(0);
    }
    if(pilot)this.hudFlight(info,state);
    else if(this.show('crosshair')||d||state==='shipwalk'){this.shadow(4);this.ring(cx,cy,2.3,white,0);this.shadow(0)}
    if(state==='walk')surface(this,info);
    const interacting=info.ui._interactText;
    let msg=interacting||'';
    if(d&&state==='hangar')msg=d.prompt(false)||msg;
    if(d&&state==='takeoff')msg=d.flightPrompt(false);
    if(d&&state==='landed'&&view.seatT>=1)msg='[W]  启动引擎并离港      [F]  离开驾驶座';
    if(!msg&&state==='shipwalk'&&view.seatT>=1)msg='沿过道走到驾驶座，按 [F] 入座';
    if(!msg&&this.show('land-btn'))msg=this.val('land-btn');
    if(!msg&&this.show('hint')&&!this.id('hint').classList.contains('hint-faded'))msg=info.ui._hintText;
    if(this.show('time-warp-indicator'))msg='';
    if(!active&&!carrier?.inRange&&!carrier?.approaching&&msg){
      if(state==='space'&&msg.length>85)msg='[W/S] 推进与反推    [Shift] 加力    [X] 制动    [G] 巡航    [M] 星图    [V] 视角    [F1] 操作指南';
      if(glass){
        if(d&&state==='landed')msg='[W]  启动离港      [F]  离座';
        if(state==='space'&&msg.length>48)msg=this.prefs.get().game.hints==='always'?'[F1]  操作指南':'';
        visorPrompt(this,msg);
      }else this.notice(msg,pilot?H-45:H-81);
    }
    if(this.show('arrival-title')){
      this.shadow(6);
      this.track(this.val('arrival-kicker'),cx,114,16,ice,3,'center',ui);
      this.text(this.val('arrival-name'),cx,154,35,white,'center',ui,600);
      this.text(this.val('arrival-system'),cx,193,17,pale,'center');
      this.shadow(0);
    }
  }
  arrival(){
    const cover=this.id('arrival-cut'),c=this.c,w=this.W,h=this.H;
    const opacity=Number(cover.style.opacity);
    if(opacity>0){
      c.save();c.globalAlpha=opacity;
      if(cover.__skia&&cover.width>2)c.drawImage(cover.__skia,0,0,w,h);
      else this.rect(0,0,w,h,'#02060b');
      c.restore();
    }
    if(this.doc.body.classList.contains('cinematic-bars')){
      const margin=Math.max(0,(h-w/2.27)*.5);
      this.rect(0,0,w,margin,'#020507');this.rect(0,h-margin,w,margin,'#020507');
    }
    if(this.live.arrival.skippable){
      const skip=Number(this.id('skip-hold')?.style.getPropertyValue('--skip')||0);
      this.text('长按空格跳过',w-52,h-46,16,pale,'right');
      this.progress(w-153,h-27,102,skip,ice,2);
    }
  }
  entry(now){
    const tour=this.win.wjm.excursion;
    if(!tour?.started||tour.clearAt&&now-tour.clearAt>720)return;
    const t=now-tour.started;
    if(!tour.checked||now-tour.checked>500){
      tour.checked=now;
      const stats=this.live?.nearest?.lod?.debugStats?.();
      if(!tour.clearAt&&(t>17000||t>1800&&stats?.pending<6&&stats.visibleMaxLevel>=10))tour.clearAt=now;
    }
    if(t<1800&&this.live.nav.vel.length()<1&&tour.isClear){
      const shade=clamp((1800-t)/1300,0,1);
      this.rect(0,0,this.W,this.H,'rgba(2,10,18,'+(shade*shade*.96)+')');
    }
    if(!tour.isClear||tour.clearAt&&t>17000)return;
    this.c.save();
    this.c.globalAlpha=tour.clearAt?clamp(1-(now-tour.clearAt)/720,0,1):1;
    const title=tour.clearAt?'地形已就绪':'正在载入地表细节';
    this.shadow(7);
    this.text(title,55,this.H-66,16,white,'left',ui,500);
    for(let i=0;i<3;i++)this.diamond(202+i*14,this.H-66,2.4,'rgba(159,223,245,'+(.6+.4*Math.sin(t*.005-i))+')',0);
    this.c.restore();
  }
  // Leave room below the live statistics for the flight or surface readout.
  get statsBottom(){
    if(!this.perf)return 0;
    const flight=this.screen()==='play'&&!this.live?.departure;
    return 26+(flight?99:69)+(this.data?.nr||this.display.community?27:0)+(this.data?.vramBudgetMiB?27:0);
  }
  stats(s){
    const x=this.W-392;
    const flight=this.screen()==='play'&&!this.live?.departure;
    const showNR=s.nr||this.display.community;
    this.rect(x,26,360,this.statsBottom-26,'rgba(2,10,20,.79)');
    if(showNR){
      const count=this.display.passCount;
      const detail=this.display.community?(count?'设定 '+count+' 层'+(this.display.nrPercent?' · '+this.display.nrPercent+'%':''):'RTX Encore'):s.nrCalls+' 帧';
      this.text('DLSS 5 NR    '+this.display.nrStatus+'    '+detail,x+17,flight?130:103,14,ice,'left',ui,400,329);
    }
    if(s.vramBudgetMiB){
      const used=Math.round(s.vramUsedMiB),budget=Math.round(s.vramBudgetMiB);
      const pressure=used>=budget?'超出预算':used>=.92*budget?'接近上限':'进程 / 预算';
      this.text('显存    '+used+' / '+budget+' MiB     '+pressure,x+17,this.statsBottom-21,14,
        used>=.92*budget?amber:pale,'left',ui,400,329);
    }
    this.text(Math.round(s.worldFPS??s.fps)+'  渲染帧     '+Math.round(s.displayFPS)+'  显示帧',x+17,47,18,white,'left',num,500);
    if(flight){
      const tier={performance:'性能',balanced:'均衡',high:'高',ultra:'极高'}[this.live?.graphics?.tier]||'';
      this.text(tier+'     '+s.sceneWidth+'×'+s.sceneHeight+'    '+this.solarTime(),x+17,104,14,pale,'left',ui,400,329);
    }
    const status=s.fg?(s.badFrames||!s.generated||s.displayFPS<=s.fps*1.04?'FG 待机':'FG ×'+(s.fg+1)):'FG 关';
    this.text(modes[s.quality]+(s.quality?' M':'')+'     '+status+'     '+(s.reflex?'Reflex     ':'')+s.width+'×'+s.height,x+17,76,15,ice,'left',num,400,329);
  }
  prepareFlight(now,data){
    if(!this.flightInk||this.screen()!=='play'||this.live?.arrival||this.live?.photoMode?.active)return false;
    this.raster??=new FlightRaster();
    this.early=true;
    try{this.readyPixels=this.paint(now,data,0,false)}
    finally{this.early=false}
    this.readyInk=this.flightInk;
    return true;
  }
  finishFlight(){
    this.readyInk?.complete();
    const pixels=this.readyPixels;
    this.readyPixels=null;this.readyInk=null;
    return pixels;
  }
  paint(now,data,frameNo,loading){
    const s=this.screen();
    this.sync(s);
    const toast=now<this.lastToast;
    // Once the HUD has faded out, retain the already transparent GPU layer.
    // A resize or a toast still needs one paint to replace previous pixels.
    const tour=this.win.wjm.excursion;
    const blank=s==='play'&&!loading&&!this.live?.photoMode?.active&&!this.perf&&!toast&&
      this.doc.body.classList.contains('hide-hud')&&(!tour?.started||tour.clearAt&&now-tour.clearAt>720)&&
      !(parseFloat(this.id('fade')?.style.opacity)>0)&&!this.show('time-warp-indicator');
    if(blank&&this.wasBlank&&!this.changed)return null;
    if(!!blank!==!!this.wasBlank)this.changed=true;
    this.wasBlank=blank;
    if(s==='fleet'&&!this.changed&&!this.fleet.dirty&&!!this.toastVisible===toast&&now-this.lastDraw<350)return null;
    if(s==='chart'&&!this.changed&&!this.chart.dirty&&!!this.toastVisible===toast&&now-this.lastDraw<500)return null;
    if(!this.changed&&!!this.toastVisible===toast&&now-this.lastDraw<(s==='home'||s==='pause'||settingPages.has(s)?this.perf?280:900:s==='splash'?38:s==='play'&&!this.live?.photoMode?.active?15:0))return null;
    this.changed=false;this.lastDraw=now;this.toastVisible=toast;
    const real=this.c;
    if(s==='play'&&!loading&&!this.live?.arrival&&!this.live?.photoMode?.active&&!blank){
      if(this.flightInk?.real!==real)this.flightInk=new FlightInk(real,this.unit,this.canvas.width,this.canvas.height);
      this.c=this.flightInk;
    }else this.flightInk=null;
    const c=this.c,w=this.W,h=this.H;
    c.clearRect(0,0,w,h);this.hits=[];c.save();
    if(s==='loading'||loading){
      this.rect(0,0,w,h,'#030914');
      this.mark(this.cx,this.cy-68,1.3);
      this.track('WJM-SPACE',this.cx,this.cy,44,white,4,'center',num,600);
      this.text('正在准备天阙港',this.cx,this.cy+67,18,ice,'center');
    }else if(s==='arrival')this.arrival();
    else if(s==='play'){
      c.save();c.globalAlpha=this.prefs.get().display.hudOpacity/100;
      this.play(now);c.restore();
    }else if(s==='chart')this.chart?.paint(now);
    else if(s==='fleet')this.fleet?.paint(now);
    else this.menu(s,now);
    const fade=parseFloat(this.id('fade')?.style.opacity);
    if(fade>0&&['play','arrival'].includes(s))this.rect(0,0,w,h,'rgba(0,0,0,'+fade+')');
    if(s==='play'&&this.show('time-warp-indicator')){
      this.notice(this.val('time-warp-label')+'   ·   '+this.val('time-warp-rate')+'    [Esc] 中止',h-102,ice);
    }
    if(s==='play'&&!this.live?.photoMode?.active)this.entry(now);
    if(this.perf){
      c.region?.(w-410,0,410,this.statsBottom+24);
      this.stats(data);
      c.endRegion?.();
    }
    if(toast&&!this.live?.photoMode?.uiHidden)this.notice(this.message,119,ice);
    c.restore();
    this.c=real;
    if(this.flightInk&&!this.flightInk.flush(this.early?this.raster:null))return null;
    return this.flightInk?.patches??this.canvas.data();
  }
}
