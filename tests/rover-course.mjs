import assert from 'node:assert/strict';
import {sweep} from './dlss-sweep.mjs';

// Two separate launches start the cab and chase views on the same terrain.
// Keep the driver's displays, vehicle sounds and the game HUD in the sample.
export async function run(env){
  const {api,hud,wait,until,shot,down,up,tap,config,win,display}=env;
  const take=name=>shot(config.tag+'-'+name);
  const {motorPool:r,walkCtl:w,walkHud}=api._internals;
  if(hud.screen()==='splash')tap(13);
  await until(()=>hud.screen()==='home','title');
  await wait(750);
  hud.visit('canopy');
  await until(()=>hud.screen()==='play'&&!api._internals.paused&&win.wjm.excursion?.site==='canopy','free play');
  await wait(2400);
  if(win.wjm.excursion.isClear)tap(118);
  assert.ok(api.land(0,157,'meadow'));
  await until(()=>r.ready&&walkHud.readings?.place,'ground ready');
  await wait(12000);
  const ready=display.state.resolves+18;
  await until(()=>display.state.resolves>=ready,'landed',115000);
  w.pitch=-.16;
  tap(89);await until(()=>r.picking,'select site');
  for(let i=0;i<23;i++){
    await wait(470);if(r.site.good)break;w.yaw+=Math.PI/12;
  }
  const dist=r.site.local.distanceTo(w.posLocal);
  tap(89);await wait(500);
  assert.ok(r.put(dist,0,Math.PI/2),'vehicle placement');
  await wait(3600);
  await until(()=>r.settled(),'settled');
  w.posLocal.set(2.2,1.7,-.5).applyQuaternion(r.stand.quat).add(r.stand.local);
  w.pitch=-.09;
  await until(()=>r.door(),'rover door',3200);
  await wait(630);
  await take('rover-door');
  tap(70);
  await until(()=>r.ride.stage==='drive','rover drive',17000);
  await wait(1200);
  await take('wheel');
  if(config.chase){
    tap(86);await wait(1200);
    await until(()=>r.ride.view==='chase','chase');
  }
  const before=r.stand.local.clone();
  const rows=await sweep({...env,take,id:config.chase?'ride':'cab',config:{...config,
    travel:true,road:true,thrust:3000,interval:7650,order:config.order||String(config.quality??3)}});
  const metres=r.stand.local.distanceTo(before);
  console.log('[road]',metres,r.chassis.speed,r.ride.view);
  assert.ok(metres>25 && rows.every(row=>row.metres>1),'rover not driven');
  assert.equal(r.ride.view,config.chase?'chase':'cab');
  down(32);
  try{await until(()=>Math.abs(r.chassis.speed)<1,'stop rover',17000)}finally{up(32)}
  await wait(800);tap(70);
  await until(()=>!r.aboard,'leave rover',18000);
  await take('rover-exit');
}
