import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {measure} from './gpu-time.mjs';

// Exercise the settings menu's actual async resize path. Exclude shader warmup,
// screenshots, GPU queries and the first few generated frames from wall time.
export async function sweep({api,native,hud,wait,until,config,take,id,down,up}){
  const sample=()=>({t:performance.now(),...native.screen(4)});
  const initial=sample(), rows=[], {nodePipeline}=api._internals;
  const order=(config.order||'1,2,3,1').split(',').map(Number);
  const clouds=config.cloudOrder?.split(',').map(Number);
  const settings=globalThis.wjm;
  const previousPerf=hud.perf;
  if(config.usePerf)hud.perf=true;
  const initialClouds=settings.cloudMode;
  if(clouds){
    assert.equal(clouds.length,order.length);
    assert.ok(clouds.every(mode=>[0,1,2].includes(mode)));
  }
  assert.ok(initial.srSupported);
  async function select(q){
    if(sample().quality!==q)hud.change('quality',q);
    await until(()=>sample().quality===q,'mode '+q);
    await wait(Number(config.warm)||3200);
  }
  try{
    for(const [index,q] of order.entries()){
      if(clouds)settings.setClouds(clouds[index]);
      await select(q);
      const {drainStats}=await import('../runtime/dx12.mjs');
      const suffix=order.indexOf(q)===index?'':'-lap'+(index+1);
      const sampleId=config.tag+'-'+id+suffix+'-'+q;
      const profile=config.cpu||config.profileLast&&index===order.length-1;
      const stop=profile&&await (await import('./profile.mjs')).sample();
      drainStats(1);
      const stamps=[],travel=[];
      const thrust=Math.min(3000,Math.max(0,Number(config.thrust)||0));
      const interval=Number(config.interval)||5500;
      const {nav,universe,motorPool,ship}=api._internals;
      const planet=universe.system.planets[0];
      const local=()=>config.road&&motorPool?.aboard
        ?motorPool.stand.local.clone()
        :planet.worldPositionToLocal(nav.pos,new api._THREE.Vector3());
      const from=thrust?local():null;
      const overlay=config.hudCost?{calls:0,ms:0,patches:0,bytes:0,full:0}:null;
      const paint=hud.paint;
      if(overlay)hud.paint=function(...args){
        const t0=performance.now(),v=paint.apply(this,args);
        overlay.calls++;overlay.ms+=performance.now()-t0;
        if(Array.isArray(v)){
          overlay.patches++;
          for(const r of v)overlay.bytes+=r.width*r.height*4;
        }else if(v){overlay.full++;overlay.bytes+=v.byteLength}
        return v;
      };
      const start=sample();
      const trace=config.pathStats?[]:null;
      hud.display.onWorldFrame=t=>{
        if(trace){
          const {ship,nodePipeline:pipe}=api._internals;
          const {stats}=pipe.world||{};
          const state=api.sceneBuildState?.();
          trace.push({dt:t-(stamps.at(-1)??start.t),alt:ship.telemetry?.alt,speed:ship.telemetry?.speed,
            draws:stats?.drawn,casters:stats?.shadowCasters,build:state?.spentMs,steps:state?.records});
        }
        if(config.travel&&(!travel.length||t-start.t-travel.at(-1)[0]>=250)){
          const pos=local(), metres=from?Math.round(pos.distanceTo(from)):0;
          const agl=config.route?Math.round(pos.length()-planet.R-planet.height(pos.normalize())):null;
          const speed=motorPool?.aboard?motorPool.chassis.speed:ship.telemetry?.speed;
          travel.push([Math.round(t-start.t),agl,Math.round((speed||0)*100)/100,metres]);
        }
        stamps.push(t);
      };
      try{
        if(thrust>0){
          down(87);
          try{await wait(Math.min(thrust,interval))}
          finally{up(87)}
        }
        if(interval>thrust)await wait(interval-thrust);
      }finally{
        delete hud.display.onWorldFrame;
        if(overlay)hud.paint=paint;
      }
      // A UI repaint or a generated presentation never counts as a simulated frame.
      const end=sample(),dt=(end.t-start.t)/1000, n=end.resolves-start.resolves;
      const metres=from?Math.round(local().distanceTo(from)*100)/100:0;
      if(from)assert.ok(metres>1,'ship or pilot failed to move in '+id);
      const times=stamps.slice(1).map((t,i)=>t-stamps[i]).sort((a,b)=>a-b);
      const quantile=f=>times.length?+times[Math.floor((times.length-1)*f)].toFixed(2):null;
      assert.equal(stamps.length,n,'world frame counter mismatch');
      if(config.metrics)console.log('[cost]',q,drainStats(n));
      if(stop)await stop(sampleId);
      if(trace)writeFileSync('artifacts/'+sampleId+'.pathdata',JSON.stringify(trace));
      const cloud=nodePipeline.cloudPass?.target;
      const samples=end.timeSamples-start.timeSamples;
      const timeline=samples>0?Object.fromEntries(['srStageMs','postStageMs','uiStageMs'].map(k=>[k,+((end[k]-start[k])/samples).toFixed(3)])):undefined;
      const row={q,timeline,cloudMode:settings.cloudMode,input:[end.sceneWidth,end.sceneHeight],output:[end.width,end.height],
        clouds:[cloud?.width,cloud?.height],frames:n,sr:end.evaluations-start.evaluations,
        base:n/dt,display:(end.presents-start.presents)/dt,extra:(end.generated-start.generated)/dt,
        static:end.static-start.static,rendered:end.frame-start.frame,
        metres,overlay,p50ms:quantile(.5),p95ms:quantile(.95),p99ms:quantile(.99),maxMs:quantile(1),
        stalls100ms:times.filter(t=>t>100).length,
        vramMiB:Math.round(end.vramUsedMiB),budgetMiB:Math.round(end.vramBudgetMiB),
        peakMiB:Math.round(end.vramPeakMiB),spillMiB:Math.round(end.nonLocalMiB),
        budgetWarnings:end.evaluationBudgetWarnings-start.evaluationBudgetWarnings,
        status:end.status,bad:end.badFrames};
      if(travel.length){
        writeFileSync('artifacts/'+sampleId+'.travel',JSON.stringify(travel));
        if(config.route){
          const heights=travel.map(p=>p[1]);
          row.minAGL=Math.min(...heights);
          row.maxAGL=Math.max(...heights);
        }
      }
      const memory=native.desktop(12);
      for(const k in memory)row[k]=Math.round(memory[k]);
      row.fg=end.fg;row.nr=end.nrShown;
      if(config.baseline){
        assert.equal(end.fg,0);assert.equal(row.extra,0);
        assert.equal(end.nr,false);assert.equal(end.nrShown,false);assert.equal(end.nrCalls,0);
        assert.equal(settings.flight,true);
        assert.equal(end.badFrames,0);
        if(q===3)assert.ok(Math.abs(end.sceneWidth*2-end.width)<=2&&Math.abs(end.sceneHeight*2-end.height)<=2);
      }
      console.log('[sweep]',id,JSON.stringify(row));rows.push(row);
      writeFileSync('artifacts/'+config.tag+'-'+id+'.json',JSON.stringify(rows,null,2));
      assert.equal(end.failed,false);assert.equal(end.quality,q);assert.ok(n>0);
      if(config.expectCinema){
        const {encore}=await import('../runtime/encore.mjs');
        await encore.poll();
        assert.ok(encore.active&&encore.passes===3);
        assert.equal(hud.display.preserveLighting,3);
      }
      if(clouds)assert.equal(nodePipeline.cloudPass.cinemaClouds,clouds[index]===2);
      if(q)assert.ok(row.sr>=n-2,'SR is not evaluating');
      if(initial.fg)assert.ok(row.extra>0,'lost frame generation');
      if(config.gpu)await measure(hud.display,sampleId);
      await take(id+'-mode'+q+suffix+(clouds?'-cloud'+clouds[index]+'-'+index:''));
    }
    const widths=[1,2,3].map(q=>rows.find(r=>r.q===q)?.input[0]);
    if(widths.every(Boolean))assert.ok(widths[0]>widths[1]&&widths[1]>widths[2]);
  }finally{
    if(config.usePerf)hud.perf=previousPerf;
    if(clouds)settings.setClouds(initialClouds);
    if(sample().quality!==initial.quality)await select(initial.quality);
  }
  return rows;
}
