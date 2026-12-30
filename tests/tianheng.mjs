// Run with --verify --scenario=focus --extend=tianheng. Use --public to
// exercise a checkout that only has the redistributable carrier.
import assert from 'node:assert/strict';
export async function run({api,wait,shot,doc,config,tap,down,up,until}){
  const T=api._THREE,V=T.Vector3,M=T.Matrix4;
  const {carrier:c,nav,universe,celestialClock,ship,shipView}=api._internals;
  assert.equal(c.id,'tianheng');
  assert.ok(c.active&&!shipView.isCockpit());
  assert.equal(c.hull.model.ports.length,16);
  assert.equal(c.level,2);
  assert.equal(c.members.filter(m=>m.active).length,1);
  if(config.public)assert.equal(c.members.length,1);
  const p=universe.system.planets[0];
  const sun=p.sunDirWorld.clone().normalize();
  const zenith=nav.pos.clone().sub(p.posUniv).projectOnPlane(sun).normalize();
  const right=zenith.clone().cross(sun).normalize();
  const rad=Math.PI/180,original=nav.quat.clone(),frozen=celestialClock.frozen;
  celestialClock.frozen=true;
  doc.body.classList.add('hide-hud');
  c.cancelCourse();c.clearKeys();c.drive.reset();nav.vel.setScalar(0);
  const snap=async(label,yaw,pitch,range,dx,dy,dz,roll=0)=>{
    // Rotate the ship relative to the actual local star, using the gameplay
    // camera and the live renderer. No override lights or image effects.
    const sunlight=new V(dx,dy,dz).normalize();
    const top=new V(0,1,0).projectOnPlane(sunlight).normalize();
    const side=top.clone().cross(sunlight).normalize();
    const ref=new M().makeBasis(side,top,sunlight);
    const orientation=new M().makeBasis(right,zenith,sun);
    nav.quat.setFromRotationMatrix(orientation.multiply(ref.transpose())).normalize();
    nav.quat.premultiply(new T.Quaternion().setFromAxisAngle(sun,roll*rad));
    c.yaw=c.wantYaw=yaw*rad;c.pitch=c.wantPitch=pitch*rad;c.wantRange=c.range=range;
    await wait(1650);await shot('th-'+label);
  };
  if(config.views){
    await wait(1000); // Let the boarding toast expire before the first exposure.
    await snap('rake',-127,22,8370,.72,.50,.40,-32);
    await snap('alloy',-62,17,8260,-.84,-.15,-.48,59);
    await snap('deck',-48,26,8720,.66,.53,-.49,139);
    await snap('side-light',-105,13,7630,-.98,.08,.31,45);
  }
  await snap('bow',-126,21,8920,-.71,.83,-.54,25);
  await snap('stern',-52,17,8950,-.66,.7,.8,75);
  await snap('broadside',-90,9,7720,-.75,.6,-.29,105);
  if(config.views){
    await snap('forward',135,19,8150,.55,.82,-.44,108);
    await snap('bank',53,25,8100,.45,.72,.88,-90);
    await snap('under',-123,-16,7950,-.65,-.46,-.7,-60);
    await snap('jets',-19,11,8100,-.47,.73,.94,154);
    await snap('bridge',-143,29,8390,-.62,.84,-.26,161);
  }
  nav.quat.copy(original);c.preset(0,true);
  celestialClock.frozen=frozen;
  doc.body.classList.remove('hide-hud');
  down(87);await wait(2400);up(87);
  assert.ok(nav.vel.length()>1&&c.active,'capital ship thrust');
  await shot('th-helm');
  tap(86);await wait(1200);
  assert.ok(c.view===1&&!shipView.isCockpit());
  tap(66);await until(()=>!c.active&&ship.group.visible,'back to HALCYON');
  await wait(3500);await shot('th-scale');
  assert.ok(c.inRange);
  if(c.members.length<2||config.quick)return;
  for(const target of ['titanium','tianheng']){
    tap(120);await until(()=>api._internals.carrier.id===target,'F9 '+target,2500);
    const next=api._internals.carrier;
    tap(84);await until(()=>next.approaching,'T '+target,2500);
    const other=next.members.find(m=>m!==next);
    let gap=Infinity;
    await until(()=>{
      gap=Math.min(gap,other.hullDistance(nav.pos),next.hullDistance(nav.pos));
      return next.inRange&&!next.approaching;
    },'alongside '+target,65000);
    console.log('[clearance]',target,gap);
    assert.ok(gap>50,'rendezvous clears both ships');
    tap(66);await until(()=>next.active,'B '+target);
    assert.ok(!other.active&&!shipView.isCockpit());
    await wait(1450);await shot('th-board-'+target);
    if(target==='titanium'){
      tap(66);await until(()=>!next.active,'leave '+target);
    }
  }
}
