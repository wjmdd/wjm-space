// Wall clock between actual world resolves. The HUD, static repaints and
// interpolated presentations must not turn a hitch into two short frames.
// Share the existing 15 s local engine log tick, with no GPU query or readback.
export function flightSample() {
  const bins=new Uint32Array(513);
  let last, count=0, elapsed=0, worst=0, stalls=0;
  function frame(t) {
    if(last!==undefined && t>last) {
      const d=t-last;
      bins[Math.min(512,Math.round(d))]++;
      count++; elapsed+=d; worst=Math.max(worst,d);
      if(d>100)stalls++;
    }
    last=t;
  }
  function read(api,memory) {
    const info=api?._internals||{};
    const {carrier,ship,shipView,nearestAlt,motorPool:pool,nodePipeline:pipe}=info;
    const rover=!!pool?.aboard, stats=pipe?.world?.stats;
    const round=n=>Number.isFinite(n)?Math.round(n):null;
    function percentile(fraction){
      let target=Math.ceil(fraction*count);
      if(!target)return null;
      for(let i=0;i<bins.length;i++)if((target-=bins[i])<=0)return i;
      return null;
    }
    // Scene details describe the final view of this interval, not a complete
    // travel history. Keep world coordinates and player inputs out of logs.
    const row={frames:count,base:elapsed?Math.round(10000*count/elapsed)/10:null,
      p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:round(worst),stalls,
      paused:!!info.paused,vehicle:rover?'rover':carrier?.active?carrier.id:api?.state==='space'?'shuttle':null,
      view:rover?pool.ride?.view:carrier?.active?'chase':shipView?.viewMode,
      altitude:round(nearestAlt),speed:round(rover?pool.chassis?.speed:carrier?.active?carrier.vel?.length():ship?.telemetry?.speed),
      draws:stats?.drawn,casters:stats?.shadowCasters};
    if(memory){
      for(const field in memory)row[field]=round(memory[field]);
      const {heapUsed,external}=process.memoryUsage();
      row.jsMiB=round(heapUsed/1048576); row.externalMiB=round(external/1048576);
    }
    count=elapsed=worst=stalls=0;
    bins.fill(0);
    return row;
  }
  return {frame,read};
}
