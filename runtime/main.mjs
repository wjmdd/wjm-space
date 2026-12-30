// Native entry. The HWND and message pump have their own thread. World,
// scene graph, storage and input share this V8 isolate. All graphics work
// (including the presentation of the transparent HUD) stays on one DX12 GPU.
import {native,shutdown} from './dx12.mjs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {mkdirSync,existsSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {identifyNR} from './nr.mjs';
import {encore} from './encore.mjs';
import {flightSample} from './flight-sample.mjs';
import {switchFlight} from './flight-profile.mjs';

async function localModel(name){
  const file=await open(new URL('../engine/wjm/'+name,import.meta.url),'r');
  try{
    const {size}=await file.stat();
    if(size>192*1024*1024)throw Error('Invalid flagship model size');
    const result=new ArrayBuffer(size);
    const view=new Uint8Array(result);let position=0;
    while(position<size){
      const {bytesRead}=await file.read(view,position,size-position,position);
      if(!bytesRead)throw Error('Unexpected end of '+name);
      position+=bytesRead;
    }
    return result;
  }finally{await file.close()}
}

export async function run(profile){
  const options=Object.fromEntries(process.argv.slice(1).filter(v=>v.startsWith('--')).map(v=>{
    const [name,val='1']=v.slice(2).split('=');return [name,val];
  }));
  const verify=!!options.verify;
  const hidden=verify&&!options.visible;
  const slot=verify&&/^[a-zA-Z0-9_-]{1,40}$/.test(options.slot||'')?join(process.cwd(),'artifacts','slots',options.slot):undefined;
  const trace=verify&&options.profile?await import('../tests/profile.mjs'):null;
  const stopBoot=await trace?.sample();
  const start=performance.now(),secs=()=>((performance.now()-start)*.001).toFixed(2)+'s';
  const stages=(n,msg)=>native.desktop(4,n,msg);
  const size=n=>Number.isInteger(+n)&&+n>=360&&+n<=8192?+n:0;
  const width=size(options.width)||(verify?1280:0),height=size(options.height)||(verify?720:0);
  const init=native.desktop(0,width,height,hidden,verify&&!hidden);
  if(hidden&&(init.width!==width||init.height!==height)){
    native.desktop(5);
    throw Error(`Verification requested ${width}x${height}, received ${init.width}x${init.height}`);
  }
  stages(4,'正在准备本地资源');
  const check=encore.check??identifyNR(join(process.cwd(),'nvngx_dlssnr.dll'));
  const models=new Map();
  const localHull=verify&&options.public?[]:['titanium.wjm','titanium.maps','titanium.ao']
    .filter(name=>existsSync(new URL('../engine/wjm/'+name,import.meta.url)));
  if(localHull.length && localHull.length!==3){
    console.warn('Incomplete optional Hel-Titanium export, using TH-07 only.');
    localHull.length=0;
  }
  const flagship=localModel('tianheng.wjm')
    .then(data=>promisify(gunzip)(new Uint8Array(data),{maxOutputLength:96*1024*1024}))
    .then(data=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
  flagship.catch(()=>{});
  models.set('tianheng.wjm',flagship);
  for(const name of localHull){
    const task=localModel(name);task.catch(()=>{});models.set(name,task);
  }
  const logroot=join(profile,'logs');
  const [{platform},{Presentation},{Input},{Hud}]=await Promise.all([
    import('./platform.mjs'),import('./presentation.mjs'),import('./input.mjs'),import('./hud.mjs')
  ]);
  console.log('Window',init.width,init.height,hidden?'diagnostic':'interactive',secs());
  let ctx,controls,view,overlay,closing=false,started=false,verifyRunning=false;
  const exit=(restart=false,code=0)=>{
    if(closing)return;
    closing=true;
    console.log('Closing',secs(),code);
    try{
      controls?.close();
      if(started)ctx.win.dispatchEvent(new ctx.win.Event('pagehide'));
      ctx?.save();
      ctx?.win?.wjm?.opening?.close();
      view?.close();
      shutdown();
    }catch(e){console.error('Cleanup',e.stack);code=1}
    native.desktop(5);
    if(restart&&!verify){
      // The freshly created window is an interactive game window.
      spawn(process.execPath,[],{detached:true,windowsHide:false,stdio:'ignore'}).unref();
    }
    process.exit(code);
  };
  ctx=platform({width:init.width,height:init.height,profile:verify?slot:profile,
    params:'save=1'+(verify&&options.query?'&'+decodeURIComponent(options.query):''),
    onError:e=>{throw e},onLock:b=>native.desktop(2,b&&!hidden),
    onFullscreen:b=>{if(!hidden)native.desktop(3,b)},onExit:exit});
  const {win,doc}=ctx;
  const {OpeningCache}=await import('./cache.mjs');
  globalThis.wjm=win.wjm;
  win.wjm.mixForecast=native.mixForecast;
  win.wjm.composeGrove=native.composeGrove;
  // Keep the same voyage, controls and HUD in both builds. Only the image
  // settings have separate defaults and persist independently.
  const qualityFirst=win.wjm.qualityFirst=encore.installed;
  const displayKey=win.wjm.displayKey=name=>
    (qualityFirst&&['quality','clouds','linkClouds','nrLight','flight'].includes(name)?'wjm.rtx40.':'wjm.')+name;
  win.wjm.opening=new OpeningCache(join(profile,'world'),!!options.nocache);
  const saved=win.localStorage;
  const number=(name,fallback,max)=>{
    const n=Number(options[name]??saved.getItem(displayKey(name))??fallback);
    return Number.isInteger(n)&&n>=0&&n<=max?n:fallback;
  };
  // A benchmark uses its own slot. A launch shortcut applies the same
  // reversible preset as the settings menu after the driver is ready.
  // With an explicit DLSS quality, --flight is a one-run override. Do not
  // replace that quality or overwrite the saved reversible menu profile.
  const sessionFlight=options.flight==='1'&&options.quality!==undefined;
  win.wjm.flight=sessionFlight||(verify?!!number('flight',0,1):saved.getItem(displayKey('flight'))==='1');
  win.wjm.preferRenderThread=enabled=>native.desktop(11,enabled);
  win.wjm.preferRenderThread(win.wjm.flight);
  const flightLaunch=!verify&&options.flight==='1'&&!win.wjm.flight;
  // Preserve the saved 0 (temporal) and 1 (full) choices.
  win.wjm.cloudMode=number('clouds',qualityFirst?2:0,2);
  win.wjm.fullClouds=win.wjm.cloudMode!==0;
  win.wjm.nrLight=number('nrLight',qualityFirst?3:2,3);
  win.wjm.setNRLight=value=>{
    win.wjm.nrLight=value;
    saved.setItem(displayKey('nrLight'),String(value));
  };
  win.wjm.linkClouds=!!number('linkClouds',qualityFirst?0:1,1);
  win.wjm.setLinkClouds=enabled=>{
    win.wjm.linkClouds=!!enabled;
    saved.setItem(displayKey('linkClouds'),enabled?'1':'0');
    view.invalidate();
  };
  win.wjm.setClouds=mode=>{
    win.wjm.cloudMode=Number(mode);
    win.wjm.fullClouds=win.wjm.cloudMode!==0;
    saved.setItem(displayKey('clouds'),String(win.wjm.cloudMode));
  };
  win.wjm.restart=()=>exit(true);
  win.wjm.hasTitanium=localHull.length===3;
  win.wjm.takeAsset=name=>{const task=models.get(name);models.delete(name);return task};
  win.wjm.mile=stage=>console.log('[boot milestone '+secs()+']',stage);
  win.wjm.profile=profile;
  const {gamePrefs}=await import('../engine/src/game-prefs.js');
  if(!saved.getItem('deepspace.prefs.v1')){
    const prefs=gamePrefs.get();
    gamePrefs.set({...prefs,display:{...prefs.display,fullscreen:false}});
  }
  stages(9,'正在初始化 Direct3D 12 和 NVIDIA Streamline');
  const nrCheck=await check;
  const nr=!encore.installed&&!!number('nr',Number(nrCheck==='verified'),1);
  const nrStrength=Number.isFinite(+options.nrStrength)?Math.min(1,Math.max(0,+options.nrStrength)):.65;
  console.log('DLSS-NR',nrCheck,'native requested',nr,'external',encore.loaded,'native strength',nrStrength);
  const previousQuality=number('quality',qualityFirst?4:1,4);
  view=await new Presentation(ctx,{quality:flightLaunch?2:previousQuality,frames:number('frames',1,5),root:logroot,debug:!!options.debug,nr,nrCheck,nrStrength}).init();
  if(flightLaunch&&switchFlight(view,previousQuality,true)===null){
    console.warn('Flight profile unavailable, retaining previous settings');
    view.configure({quality:previousQuality});
  }
  if((!verify||options.audio)&&!options.mute)try{
    const {AudioContext}=await import('node-web-audio-api');
    globalThis.AudioContext=win.AudioContext=AudioContext;
  }catch(e){console.warn('Audio unavailable',e.message)}
  const stills=verify?join(process.cwd(),'artifacts','photos'):join(profile,'screenshots');
  const {snapshot,writePhoto}=await import('./snapshot.mjs');
  win.wjm.snapshot=snapshot;
  win.wjm.saveImage=(blob,name)=>writePhoto(stills,blob,name);
  const capture=async()=>{
    if(!win.NMS?.booted||view.nextCapture)return;
    mkdirSync(stills,{recursive:true});
    const file=join(stills,new Date().toISOString().replace(/[:.]/g,'-')+'.png');
    await view.capture(file);
    console.log('Snapshot',file);overlay.toast('已保存截图  /  '+file.split('\\').pop());
  };
  view.ui=overlay=win.wjm.ui=new Hud(ctx,view,gamePrefs,{exit,capture});
  controls=new Input(ctx,view,overlay,{exit,hidden});
  win.wjm.capture=capture;
  let prev=0,progress=14,lastGate=0;
  const pacing=!verify&&win.wjm.flight?flightSample():null;
  const logState=()=>{
    if(pacing)console.log('[flight '+secs()+']',JSON.stringify(pacing.read(win.NMS,native.desktop(12))));
    const s=native.screen(4);
    console.log('[D3D12 '+secs()+']',win.NMS?.state,native.desktop(10)?'focused':'in background',JSON.stringify(s));
  };
  const tick=setInterval(()=>{
    if(closing)return;
    const api=win.NMS,now=performance.now();
    if(!api?.booted){
      if(now-start>240000&&verify)throw Error('Startup timeout');
      const gate=api?.startupGates();
      progress=Math.min(96,Math.max(progress+.35,gate?64:16));
      stages(Math.round(progress),!gate?'正在装载恒星系、空间站与飞船':!gate.terrainReady?'正在生成瑞亚星地貌与云层':'正在准备轨道场景');
      if(now-lastGate>4000){
        lastGate=now;console.log('[boot '+secs()+']',JSON.stringify(gate||'assets'));
        const p=api?._internals.universe.system?.planets?.[0];
        if(p)console.log('Ground coverage',JSON.stringify([p.lod,p.waterLod].map(t=>{
          const g=t?.debugStats?.();return g&&[g.visible,g.visibleMinLevel,g.visibleMaxLevel,g.pending];
        })));
      }
      return;
    }
    if(!started){
      if(pacing)view.onWorldFrame=pacing.frame;
      started=true;prev=now;console.log('[ready '+secs()+']',api.state,doc.body.className,JSON.stringify(ctx.gpu.stats()));
      console.log('[cache] ready',win.wjm.opening.hits,win.wjm.opening.misses,win.wjm.opening.bytes);
      ctx.save();
    }
    if(now-prev>15000){prev=now;logState()}
    if(verify&&!verifyRunning){
      verifyRunning=true;
      if(!hidden&&!native.desktop(10))native.desktop(9);
      (async()=>{
        await stopBoot?.('startup');
        const {run}=await import('../tests/exe.mjs');
        await run({api,ctx,win,doc,display:view,keys:controls,config:options,secs,hud:overlay,native});
        logState();console.log('[verified '+secs()+']');exit();
      })();
    }
  },180);
  stages(14,'正在载入天阙港');
  await import('../engine/src/i18n/boot.js');
  const {CameraPanel}=await import('./photo.mjs');
  overlay.photography=new CameraPanel(overlay);
  const {WorldSettings}=await import('./settings.mjs');
  overlay.worldSettings=new WorldSettings(overlay);
  await import('../engine/src/main.js');
  console.log('Runtime initialized',secs());
}
