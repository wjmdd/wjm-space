// Native interactive QA. All key transitions enter via the same game input
// adapter as the Win32 pump. No system-level events are synthesized.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
export async function run(args){
  mkdirSync('artifacts',{recursive:true});
  const {api,display,config,secs,native,keys,hud,doc}=args;
  const wait=ms=>new Promise(done=>setTimeout(done,ms));
  const down=k=>keys.key(k,true),up=k=>keys.key(k,false),tap=k=>{down(k);up(k)};
  const shot=async name=>{
    await display.capture('artifacts/exe-'+name+'.png');
    const s=native.screen(4);
    console.log('[shot '+secs()+']',name,api.state,hud.screen(),s.frame,s.evaluations,s.generated,Math.round(s.displayFPS),doc.body.className);
  };
  const until=async(pred,name,limit=48000)=>{
    const start=performance.now();
    while(!pred()){
      if(performance.now()-start>limit){
        console.log('Last state',api.state,hud.screen(),api._internals.shipView?.walkPos,hud.live?.departure?.eye);
        await shot('timeout');throw Error('Timeout at '+name);
      }
      await wait(23);
    }
    console.log('[input '+secs()+']',name,api.state,hud.screen());
  };
  const env={...args,wait,until,down,up,tap,shot};
  const entryLap=async(id,interval=6000,warm=1800)=>{
    const {sweep}=await import('./dlss-sweep.mjs');
    await sweep({...env,id,take:()=>{},config:{...config,interval,warm,order:String(config.quality??3)}});
  };
  if(config.visible){
    await until(()=>native.desktop(10),'Foreground HWND',5800);
  }
  await wait(1500);await shot('splash');
  if(config.scenario)return (await import('./'+config.scenario+'.mjs')).run(env);
  if(hud.screen()==='splash')tap(13);
  await wait(1050);await shot('menu');
  assert.equal(hud.screen(),'home');
  tap(40);tap(13);await wait(1150);await shot('settings');
  assert.equal(hud.screen(),'settings');
  tap(27);await wait(580);tap(13);await until(()=>hud.screen()==='arrival','arrival');
  if(!config.cinema)down(32);
  else {await wait(3400);await shot('arrival')}
  await until(()=>api.state==='hangar'&&!hud.live.arrival,'hangar');
  up(32);await wait(1100);await shot('hangar');
  const {departure:d,shipView:view,nav}=api._internals;
  assert.equal(d.bay.id,'A01');
  if(config.entryCourse)await entryLap('hangar');
  assert.ok(doc.pointerLockElement,'pointer lock');
  down(160);down(87);
  await until(()=>d.nearRamp(),'ramp');
  if(view.rampTarget<.5)tap(70);
  await shot('ramp');
  await until(()=>api.state==='shipwalk','cabin');
  await until(()=>view.walkPos.z<3,'corridor');up(160);
  await shot('cabin');
  await until(()=>view.walkPos.z< -5.5&&Math.hypot(view.walkPos.x,view.walkPos.z-(view.def.dims?.seatZ??-7.35))<1.9,'pilot seat');
  up(87);tap(70);
  await until(()=>api.state==='landed'&&view.seatT>=1,'seated');
  await wait(950);await shot('seated');
  if(config.entryCourse)await entryLap('seated');
  down(87);
  await until(()=>api.state==='takeoff','takeoff');
  if(config.entryCourse)await entryLap('launch',5200,1);
  else await wait(5200);
  await shot('launch');
  await until(()=>api.state==='space'&&!hud.live.departure,'clear');
  if(config.entryCourse)await entryLap('exit',6200,320);
  up(87);await wait(1050);await shot('outside');
  if(view.isCockpit())tap(86);
  await wait(1550);await shot('chase');
  assert.equal(view.isCockpit(),false);
  console.log('Outbound',JSON.stringify({position:nav.pos,velocity:nav.vel,offset:nav.pos.clone().sub(d.port.posUniv),quat:nav.quat,port:d.port.group.quaternion}));
  if(config.extend)await(await import('./'+config.extend+'.mjs')).run(env);
  if(config.rest)await wait(1000*config.rest);
  const s=native.screen(4);
  assert.ok(!s.failed&&s.frame>150&&(!s.quality||s.evaluations>150),'DX12 and upscaler');
}
