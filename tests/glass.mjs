// Start from a clean test profile and enter the pilot's seat on foot.
import assert from 'node:assert/strict';
import {encore} from '../runtime/encore.mjs';
export async function run({api,config,keys,display,doc,hud,shot,down,up,tap,wait,until,native}){
  const {shipView:v,ship,camera}=api._internals;
  const capture=async name=>{
    await wait(580);
    const s=native.screen(4);
    if(config.expectCinema)assert.ok(encore.active&&encore.passes===3&&!s.failed);
    assert.equal(v.panoramic,name!=='chase','canopy visibility at '+name);
    console.log('[glass]',name,v.viewMode,camera.fov,v.freeYaw,v.freePitch,ship.telemetry?.speed);
    await shot(config.slot+'-'+name);
  };
  if(hud.screen()==='splash'){tap(13);await wait(700)}
  hud.click('hero-start-btn');
  await until(()=>hud.screen()==='arrival','arrival');
  down(32);await until(()=>api.state==='hangar'&&!hud.live.arrival,'hangar');up(32);
  await wait(900);
  down(160);down(87);
  await until(()=>hud.live.departure.nearRamp(),'ramp');
  if(v.rampTarget<.5)tap(70);
  await until(()=>api.state==='shipwalk','cabin');
  await until(()=>v.walkPos.z<3,'corridor');up(160);
  await until(()=>v.walkPos.z< -5.5&&Math.hypot(v.walkPos.x,v.walkPos.z-v.def.dims.seatZ)<1.9,'seat');
  up(87);tap(70);
  await until(()=>api.state==='landed'&&v.seatT>=1,'seated');
  assert.ok(v.isCockpit());
  await capture('seat');
  down(87);await until(()=>api.state==='takeoff','departure');
  await wait(3900);await capture('exit');
  await until(()=>api.state==='space'&&!hud.live.departure,'orbit');
  up(87);await wait(1200);
  if(!v.isCockpit()){tap(86);await wait(1200)}
  await capture('orbit');
  keys.pointer('down',2,460,320);
  keys.pointer('move',0,460,320,164,23);
  await capture('turn');
  keys.pointer('up',2,460,320);
  await wait(1450);
  if(config.quick)return;
  tap(72);await until(()=>doc.body.classList.contains('hide-hud')||doc.body.classList.contains('hud-cloaked'),'hidden');
  await capture('clean');
  tap(72);await wait(800);
  down(87);down(69);await wait(960);up(69);up(87);
  await capture('bank');
  tap(86);await wait(1280);assert.ok(!v.isCockpit());
  await capture('chase');
  tap(86);await wait(1280);assert.ok(v.isCockpit());
  await capture('return');
}
