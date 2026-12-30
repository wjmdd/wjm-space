// Dock with the local Hel-Titanium and compare real, HUD-free swap-chain
// captures. Never substitute a different model for an absent local asset.
import assert from 'node:assert/strict';
import {copyFileSync,readFileSync} from 'node:fs';
import {encore,parseEncore} from '../runtime/encore.mjs';

export async function run({api,config,native,doc,tap,wait,until,shot,hud}){
  const {carrier:c,nav,celestialClock:clock}=api._internals;
  assert.ok(c.active && c.id==='titanium' && !c.tianheng);
  assert.equal(c.hull.name,'尘世级');
  assert.equal(c.hull.model.length,10000);
  assert.equal(c.hull.model.ports.length,13);
  const tag=config.slot;
  assert.match(tag,/^[a-zA-Z0-9_-]+$/);
  const file='rtx-encore-logs/rtx-encore-status.json';
  const frozen=clock.frozen;
  clock.frozen=true;
  try{
    c.cancelCourse();c.clearKeys();c.drive.reset();nav.vel.setScalar(0);
    const pose=(yaw,pitch,r)=>{
      c.yaw=c.wantYaw=yaw*Math.PI/180;
      c.pitch=c.wantPitch=pitch*Math.PI/180;
      c.range=c.wantRange=r;
    };
    pose(-51,21,8150);
    await wait(1800);
    if(!hud.perf)tap(113);
    await until(()=>config.expectOff?encore.label==='关闭':encore.active,'requested NR mode',8000);
    await wait(1100);
    if(config.expectCinema){
      assert.equal(encore.passes,3);
      assert.equal(globalThis.wjm.nrLight,3);
      const pipeline=api._internals.nodePipeline;
      assert.equal(pipeline.grade.uniforms.uDetail.value,0.15);
      assert.equal(pipeline.grade.uniforms.uCinema.value,1);
    }
    await shot(tag+'-status');
    if(hud.perf)tap(113);
    const clean=()=>doc.body.classList.contains('hide-hud')||doc.body.classList.contains('hud-cloaked');
    if(!clean())tap(72); // H in normal flight, F7 belongs to excursion mode.
    await until(clean,'clean HUD',1800);
    await wait(800);
    for(const [key,yaw,pitch,range] of [['side',-51,21,8150],['aft',-16,9,6840],['bow',141,14,7820]]){
      pose(yaw,pitch,range);
      await wait(2400);
      const first=native.screen(4),start=performance.now();
      await wait(3300);
      const last=native.screen(4),secs=(performance.now()-start)/1000;
      const status=JSON.parse(readFileSync(file,'utf8'));
      const nr=parseEncore(status);
      assert.equal(nr?.active,!config.expectOff);
      if(!config.expectOff)assert.equal(nr.network,'A');
      assert.deepEqual(status.errors,[]);
      assert.deepEqual(status.superResolution.render,status.superResolution.output);
      if(config.expectCinema)assert.deepEqual(status.superResolution.output,[+config.width,+config.height]);
      assert.ok(c.active&&clean()&&!last.failed&&last.quality===4&&last.evaluations>first.evaluations);
      assert.equal(hud.screen(),'play');
      if(config.visible)assert.ok(last.generated>first.generated);
      console.log('[layers]',key,JSON.stringify({ship:c.hull.name,fps:(last.resolves-first.resolves)/secs,
        fg:last.generated-first.generated,foreground:native.desktop(10),network:status.neuralRendering.network}));
      await shot(tag+'-'+key);
    }
    copyFileSync(file,'artifacts/'+tag+'-status.json');
    if(config.menuTest){
      const choose=async(label,screen)=>{
        hud.sync(hud.screen());
        const i=hud.items.findIndex(row=>row[0]===label);
        assert.ok(i>=0,label);
        const n=(i+hud.items.length-hud.focus)%hud.items.length;
        for(let j=0;j<n;j++)tap(40);
        if(screen){
          tap(13);await until(()=>hud.screen()===screen,screen);await wait(440);
        }
      };
      tap(72);tap(27);await until(()=>hud.screen()==='pause','pause');
      await choose('系统设置','settings');
      await choose('场景画质','graphics');
      await choose('神经渲染层数');
      const initial=encore.passes;
      assert.ok(initial);
      const old=readFileSync('rtx-encore.jsonc','utf8');
      try{
        tap(39);await wait(1200);
        assert.equal(encore.passes,initial%4+1);
        await shot(tag+'-menu-next');
        tap(37);await wait(500);
        assert.equal(encore.passes,initial);
        assert.equal(readFileSync('rtx-encore.jsonc','utf8'),old);
        if(config.expectCinema){
          await choose('神经渲染光影');
          tap(37);await wait(400);
          assert.equal(globalThis.wjm.nrLight,2);
          await choose('画面锐度');
          tap(39);await wait(400);
          assert.equal(hud.worldSettings.pending.sharpness,20);
          await choose('恢复场景默认设置');
          tap(13);await wait(700);
          assert.equal(hud.worldSettings.pending.sharpness,15);
          assert.equal(globalThis.wjm.nrLight,3);
          assert.equal(encore.passes,3);
          assert.equal(readFileSync('rtx-encore.jsonc','utf8'),old);
          await choose('神经渲染光影');
        }
        await wait(1350);
        await shot(tag+'-menu');
      }finally{if(encore.passes!==initial)encore.setPasses(initial)}
    }
  }finally{clock.frozen=frozen}
}
