import assert from 'node:assert/strict';
import {switchFlight} from '../runtime/flight-profile.mjs';
import {resolveQualityProfile} from '../engine/src/graphics-settings.js';

const store=new Map([['wjm.frames','1'],['wjm.rtx40.nrGrid','900/63']]);
const localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
const game=globalThis.wjm={qualityFirst:true,flight:false,cloudMode:2,linkClouds:false,
  displayKey:k=>'wjm.rtx40.'+k,setClouds(n){this.cloudMode=n},setLinkClouds(b){this.linkClouds=b}};
const plugin={loaded:true,passes:2,workload:{after:true,enabled:false,percent:63},setWorkload(edit){
  if(this.fail)return false;
  this.passes=edit.passes;this.workload={after:true,enabled:edit.enabled,percent:edit.percent};return true;
}};
const view=game.display={context:{win:{localStorage,wjm:game}},state:{srSupported:true},invalidate(){},
  setNRTarget(height,changes){
    assert.equal(height,720);
    if(!plugin.setWorkload({...changes,percent:50}))return false;
    localStorage.setItem('wjm.rtx40.nrGrid','720/50');return true;
  }};
const before=resolveQualityProfile({quality:'ultra'});
plugin.fail=true;
assert.equal(switchFlight(view,4,true,plugin),null);
assert.equal(game.flight,false);assert.equal(store.size,2);
plugin.fail=false;
assert.equal(switchFlight(view,4,true,plugin),2);
assert.equal(game.cloudMode,0);assert.equal(game.linkClouds,true);
assert.equal(plugin.passes,1);assert.equal(plugin.workload.enabled,true);
assert.equal(store.get('wjm.frames'),'1');assert.equal(store.get('wjm.rtx40.nrGrid'),'720/50');
const after=resolveQualityProfile({quality:'ultra'});
assert.ok(after.flight);assert.equal(after.gpuVegetation.tree,before.gpuVegetation.tree);
assert.equal(after.liteClouds.steps,before.liteClouds.steps);
assert.ok(after.terrainScreenError>=before.terrainScreenError);
view.film={};assert.deepEqual(resolveQualityProfile({quality:'ultra'}),before);delete view.film;
assert.equal(switchFlight(view,2,true,plugin),2);
plugin.fail=true;
assert.equal(switchFlight(view,2,false,plugin),null);
assert.ok(game.flight);
plugin.fail=false;
assert.equal(switchFlight(view,2,false,plugin),4);
assert.equal(game.cloudMode,2);assert.equal(game.linkClouds,false);
assert.equal(plugin.passes,2);assert.equal(plugin.workload.enabled,false);
assert.equal(store.get('wjm.rtx40.nrGrid'),'900/63');
assert.deepEqual(resolveQualityProfile({quality:'ultra'}),before);
plugin.loaded=false;view.state.srSupported=false;
assert.equal(switchFlight(view,0,true,plugin),0);
assert.equal(switchFlight(view,0,false,plugin),0);
console.log('Flight settings and restoration OK');
