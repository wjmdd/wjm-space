import assert from 'node:assert/strict';
// All normal opening gates and the arrival state are used. Afterwards place
// the player at the outer edge of A01 for isolated navigation tests.
export async function run(env){
  const {api,win,doc,keys,config,shot,down,up,wait,until,tap,hud}=env;
  const {nav,shipView,universe}=api._internals;
  const T=api._THREE;
  if(hud.screen()==='splash'){tap(13);await wait(700)}
  if(hud.screen()==='home'){
    // A real mouse resting over the free-flight item can move the selection
    // in visible test runs. Activate the intended home button explicitly.
    hud.click('hero-start-btn');
    await until(()=>hud.screen()==='arrival','arrival');
    down(32);await until(()=>api.state==='hangar'&&!hud.live.arrival,'hangar');up(32);await wait(840);
  }
  if(!config.indoor){
    const port=universe.system.homePort;
    const {berthToWorld,berthQuaternion}=await import('../engine/src/station/departure.js');
    api.teleport(universe.system.planets.indexOf(port.planet),.18);
    berthToWorld(port,new T.Vector3(0,0,580),nav.pos);
    berthQuaternion(port,nav.quat).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI));
    shipView.forceChase();shipView.closeRamp();nav.vel.setScalar(0);
    await wait(820);await shot('port-test');
    if(!config.small){
      if(config.hull && api._internals.carrier.id!==config.hull){
        assert.ok(api._internals.carrier.members.some(m=>m.id===config.hull&&m.hull),'Requested ship not installed');
        tap(120);
        await until(()=>api._internals.carrier.id===config.hull,'F9 '+config.hull,3500);
      }
      const c=api._internals.carrier;
      assert.ok(c.present,'carrier near station');
      if(config.rendezvous){
        tap(84);await until(()=>c.inRange&&!c.approaching,'rendezvous');
      }else{
        nav.pos.copy(c.rendezvous());c.aimAtHull(nav.quat,nav.pos);
        await until(()=>c.inRange,'near flagship');
      }
      tap(66);await until(()=>c.active,'on board');await wait(1250);await shot('flight');
    }
  }
  if(config.extend)await(await import('./'+config.extend+'.mjs')).run(env);
  if(config.rest)await wait(Number(config.rest)*1000);
}
