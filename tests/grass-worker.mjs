import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { Color, Vector3 } from '../engine/vendor/three.core.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../engine/src/galaxy-layout.js';
import { generateSystemSpec } from '../engine/src/astronomy.js';
import { ACTIVE_GALAXY_ID, getGalaxyConfig, resolveBodyTuning, applySystemBodyTuning } from '../engine/src/world-config.js';
import { Planet } from '../engine/src/planet.js';
import { discover, SurfaceCells } from '../engine/src/vegetation/surface-cells.js';
import { TreePrefetch } from '../engine/src/vegetation/tree-prefetch.js';
import { describe, contactSamples } from '../engine/src/vegetation/cell-sampling.js';

const galaxyId=ACTIVE_GALAXY_ID, seed=getGalaxyConfig(galaxyId).seed;
const home=new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
const tuning=bodyId=>resolveBodyTuning({galaxyId,seed,systemId:home.id,bodyId});
const system=applySystemBodyTuning(generateSystemSpec(seed,home),tuning);
const spec=system.bodies.find(b=>b.bodyId==='planet-0');
const planet=new Planet({...spec,tuning:tuning(spec.bodyId),posUniv:new Vector3(),deferRoots:true});
planet.flora={grassTint:new Color(.16,.43,.095)};
assert(planet.landform);
const eye=new Vector3(853474.9674566303,-197711.81489069137,820468.3361982373).normalize();
function compare(a,b) {
  assert.equal(a.length,b.length);
  for(let i=0;i<a.length;i++){
    assert(Object.is(a[i],b[i])||Math.abs(a[i]-b[i])<1e-4,'grass mismatch '+i+' '+a[i]+' vs '+b[i]);
  }
}
for(const [size,stride,contactReach] of [[9,30,90],[9,6,0],[22,5,0]]) {
  const field=new SurfaceCells(false,120);
  field.size=size;field.stride=stride;
  const plan=discover(eye,planet,size,140).slice(0,51);
  assert.equal(plan.length,51);
  const pending=[];
  let thread, timeout;
  const lane={postMessage(batch){thread.postMessage(batch)},terminate(){thread.terminate()}};
  const pool=new TreePrefetch(field,planet,url=>{
    thread=new Worker(new URL('../runtime/worker.mjs',import.meta.url),{workerData:{url:url.href,type:'module'}});
    thread.on('message',data=>pending.shift()?.(data));
    return lane;
  });
  try{
    assert.equal(pool.lanes.length,1);
    field.prefetch=pool;
    field.job={plan:structuredClone(plan),index:0};
    pool.pump(field.job,contactReach);
    // Reuse the scratch discovery records before the first worker reply.
    for(const c of field.job.plan)c.key=-1;
    field.job={plan:[],index:0};
    const count=pool.lanes[0].batches.length;
    assert(count>0);
    const batch=Promise.all(Array.from({length:count},()=>new Promise(r=>pending.push(r))));
    const failed=new Promise((_,reject)=>{
      thread.once('error',reject);
      thread.once('exit',code=>reject(new Error('tree worker exited before result '+code)));
      timeout=setTimeout(()=>reject(new Error('grass worker timeout')),30000);
    });
    for(const data of await Promise.race([batch,failed]))lane.onmessage({data});
    assert.equal(field.cache.size,plan.length);
    assert(!field.cache.has(-1));
    let visible=0;
    for(const cell of plan) {
      const expected=describe(planet,cell,field);
      const actual=field.cache.get(cell.key);
      if(!expected){assert.equal(actual,null);continue}
      visible++;
      assert.equal(actual.seed,expected.seed);
      assert(actual.origin.isVector3);
      compare(actual.data,expected.data);
      if(cell.distance<=contactReach)compare(actual.contact,contactSamples(planet,expected,false,stride,false));
      else assert(!actual.contact);
    }
    assert(visible>0);
    console.log('grass',size,stride,'visible',visible,'matched',plan.length);
  }finally{clearTimeout(timeout);pool.stop()}
}
