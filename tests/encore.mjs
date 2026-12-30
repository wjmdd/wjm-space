import assert from 'node:assert/strict';
import {existsSync,copyFileSync,readFileSync} from 'node:fs';
import {parseEncore,encore} from '../runtime/encore.mjs';
export async function run({display,api,wait,shot,config,native,tap,hud}){
  const {carrier:c,nav,celestialClock}=api._internals;
  assert.ok(c.active);
  const frozen=celestialClock.frozen;
  celestialClock.frozen=true;
  c.cancelCourse();c.clearKeys();c.drive.reset();nav.vel.setScalar(0);
  const angle=Math.PI/180;
  c.yaw=c.wantYaw=-51*angle;c.pitch=c.wantPitch=21*angle;c.wantRange=c.range=8240;
  const label=(config.slot||'encore').replace(/[^A-Za-z0-9_-]/g,'');
  try{
    await wait(2000);
    const first=native.screen(4),t=performance.now();
    assert.equal(first.nr,false);
    const file='rtx-encore-logs/rtx-encore-status.json';
    for(let i=0;i<3;i++){
      await wait(3000);
      if(existsSync(file))copyFileSync(file,'artifacts/'+label+'-'+i+'.json');
      if(i===0||i===2)await shot(label+'-'+i);
    }
    const last=native.screen(4),secs=(performance.now()-t)/1000;
    console.log('[encore] measured',label,JSON.stringify({game:((last.resolves-first.resolves)/secs).toFixed(2),fg:last.generated-first.generated,sr:last.evaluations-first.evaluations,foreground:native.desktop(10),failure:last.failed}));
    assert.ok(!last.failed&&last.evaluations>first.evaluations);
    const report=JSON.parse(readFileSync(file,'utf8'));
    console.log('[encore] plugin report',JSON.stringify(report.neuralRendering));
    if(!hud.perf)tap(113);
    await wait(1100);
    await shot(label+'-status');
    assert.ok(encore.loaded);
    const nr=parseEncore(report);
    assert.ok(nr&&nr.active===!config.expectOff);
    assert.equal(encore.active,nr.active);
    assert.equal(report.superResolution.state,'active');
    if(config.expectUltra){
      assert.equal(nr.network,'A');
      assert.equal(last.quality,4);
      assert.deepEqual(report.superResolution.render,report.superResolution.output);
      assert.ok(globalThis.wjm.qualityFirst&&globalThis.wjm.fullClouds&&!globalThis.wjm.linkClouds);
    }
    if(config.visible)assert.ok(last.generated>first.generated);
    assert.deepEqual(report.errors,[]);
  }finally{celestialClock.frozen=frozen}
}
