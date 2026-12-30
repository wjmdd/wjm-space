import assert from 'node:assert/strict';
import {sweep} from './dlss-sweep.mjs';
import {landmarks,landmarkPose} from '../engine/wjm/landmarks.js';

// Use --scenario=focus --extend=flight-course. --small bypasses boarding,
// --orbitOnly skips the descent. W makes every measured leg a moving one.
// Only positioning between courses uses teleportation.
export async function run(env){
  const {api,hud,wait,until,tap,config,shot}=env;
  const {shipView,universe,nav}=api._internals;
  const take=x=>shot(config.tag+'-'+x);
  const lap=async(id,thrust,interval=8500,route=false)=>{
    const rows=await sweep({...env,id,take,config:{...config,order:config.order||String(config.quality??3),
      thrust,interval,route,travel:true}});
    assert.equal(api.state,'space');
    for(const row of rows){
      assert.ok(row.metres>1,'no motion for '+id);
      if(route)assert.ok(row.minAGL>0 && row.maxAGL<130,'leaving the low-altitude course');
    }
  };
  const current=()=>api._internals.carrier;
  async function release(){
    tap(66);
    await until(()=>!current().active,'back to shuttle');
    await wait(1800);
  }
  if(current().active){
    await lap(current().id,2450);
    await release();
    await lap('shuttle',1850);
    if(current().members.length>1){
      const old=current().id;
      tap(120);
      await until(()=>current().id!==old,'other hull',6000);
      nav.pos.copy(current().rendezvous());
      current().aimAtHull(nav.quat,nav.pos);
      await until(()=>current().inRange,'near carrier');
      tap(66);
      await until(()=>current().active,'other bridge');
      await lap(current().id,2300);
      await release();
    }
  }else if(config.orbitOnly)await lap('shuttle',1850);
  if(config.orbitOnly)return;
  const planet=universe.system.planets[0];
  const site={...landmarks.canopy,agl:61,pitch:-2.4,heading:285};
  const target=landmarkPose(planet,site);
  api.teleport(0,target.altitude,target);
  await until(()=>api.state==='space'&&hud.screen()==='play','free flight',12000);
  await wait(Number(config.restAtCanopy)||12300);
  if(!shipView.isCockpit())tap(86);
  await until(()=>shipView.isCockpit(),'flight deck');
  await lap('forest',2180,14000,true);
  tap(86);await until(()=>!shipView.isCockpit(),'chase camera');
  await wait(950);
  await lap('external',1370,14000,true);
}
