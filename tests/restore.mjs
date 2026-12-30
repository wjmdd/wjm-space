import assert from 'node:assert/strict';
export async function run({api,win,config,tap,wait,until,hud,shot}){
  const save=JSON.parse(win.localStorage.getItem('deepspace.save.v1')||'null');
  assert.ok(save?.flagship?.version);
  const data=save.flagship;
  const {nav}=api._internals;
  console.log('[restore]',data.active,data.systemId,data.primary,data.target,data.view);
  if(hud.screen()==='splash')tap(13);
  await wait(1080);assert.equal(hud.screen(),'home');
  await shot('continue');
  tap(13);await until(()=>hud.screen()==='play'&&!api._internals.carrier.anchored&&api.state==='space','restored');
  const {carrier:c}=api._internals;
  if(data.hull)assert.equal(c.id,data.hull);
  if(data.parked){
    const other=c.members.find(m=>m.id===data.parked.hull);
    assert.ok(other&&!other.anchored&&!other.active);
    assert.equal(other.systemId,data.parked.systemId);
  }
  await wait(1050);
  assert.equal(data.systemId,c.systemId);
  assert.equal(data.active,c.active);
  if(c.active){
    assert.equal(c.target.id,data.target);assert.equal(c.view,data.view);
    console.log('[resume]',c.view,c.target.id,nav.vel.length(),c.drive.omega.toArray());
    const host=c.universe().system.bodyById.get(data.primary);
    if(host){
      const loc=host.worldPositionToLocal(nav.pos,new api._THREE.Vector3());
      const err=loc.distanceTo(new api._THREE.Vector3().fromArray(data.pose.position));
      console.log('[resume] position delta',err);
      assert.ok(err<1+Math.max(1,nav.vel.length())*4);
    }
    await shot('restore');tap(66);await until(()=>!c.active&&c.inRange,'back to shuttle');
    await wait(1700);await shot('restore-small');
  }else{
    assert.ok(c.inRange);await shot('restore-pair');
    tap(66);await until(()=>c.active,'back on board');
    await wait(1000);await shot('restore-carrier');
  }
  if(config.extend)await(await import('./'+config.extend+'.mjs')).run({api,win,config,tap,wait,until,hud,shot});
  await wait(1200);
}
