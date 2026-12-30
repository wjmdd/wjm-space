// --verify --scenario=focus --extend=nr --public --slot=nr-qa --nr=1
import assert from 'node:assert/strict';
export async function run({display,native,api,wait,shot,until,config,doc,tap,hud}){
  const info=()=>native.screen(4),s=info();
  const {carrier:c,celestialClock}=api._internals;
  assert.ok(c.active);
  console.log('[NR TEST]',JSON.stringify(s));
  if(config.expectFallback){
    assert.ok(s.nr&&['missing','core','params','create','device','evaluate','driver','unsupported'].includes(s.nrStatus));
    assert.equal(s.nrCalls,0);
    assert.ok(!s.nrShown&&s.evaluations>0);
    // An offscreen DXGI swap chain is not evidence for frame generation.
    if(config.visible)assert.ok(s.generated>0);
    if(!hud.perf)tap(113);
    await wait(1100);
    await shot('nr-fallback');
    display.setNR(false);
    await until(()=>!info().nr,'NR disabled');
    const off=info();
    if(display.options.nrCheck==='verified'){
      assert.ok(display.setNR(true));
      await until(()=>info().nr,'NR requested');
    }else assert.equal(display.setNR(true),false);
    await wait(800);
    const end=info();
    assert.ok(!end.failed&&!end.nrShown&&end.evaluations>off.evaluations);
    if(config.visible)assert.ok(end.generated>off.generated);
    console.log('[NR TEST] fallback and switching verified',JSON.stringify(end));
    return;
  }
  assert.equal(s.nrStatus,'active','NGX result 0x'+s.nrCode.toString(16));
  const frozen=celestialClock.frozen;
  celestialClock.frozen=true;
  c.cancelCourse();c.clearKeys();c.drive.reset();
  doc.body.classList.add('hide-hud');
  c.yaw=c.wantYaw=-.83;c.pitch=c.wantPitch=.44;c.wantRange=c.range=8380;
  try{
    await wait(2400);
    await until(()=>info().nrCalls>=s.nrCalls+12,'NR temporal');
    await shot('nr-on');
    const on=info();assert.ok(on.nrShown);
    display.setNR(false);
    await until(()=>!info().nr,'NR off');
    const off=info();
    await wait(1100);await shot('nr-off');
    assert.equal(info().nrCalls,off.nrCalls);
    display.setNR(true);
    await until(()=>info().nrCalls>off.nrCalls+12,'NR re-created');
    await shot('nr-restored');
    const end=info();
    assert.ok(end.nrShown&&end.nrStarts>on.nrStarts);
    assert.ok(!end.failed&&end.generated>s.generated&&end.evaluations>s.evaluations);
    console.log('[NR TEST] verified',JSON.stringify(end));
  }finally{
    celestialClock.frozen=frozen;doc.body.classList.remove('hide-hud');
  }
}
