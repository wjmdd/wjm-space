import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {decodeTianheng,finish} from '../engine/wjm/tianheng.js';

const raw=gunzipSync(readFileSync(new URL('../engine/wjm/tianheng.wjm',import.meta.url)),
  {maxOutputLength:96*1024*1024});
const data=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
assert.throws(()=>decodeTianheng(data.slice(0,128)),/archive/);
const hull=decodeTianheng(data);
assert.equal(hull.length,10000);
assert.equal(hull.beam,2950);
assert.ok(hull.height>1700&&hull.height<1750);
assert.equal(hull.ports.length,16);
assert.ok(hull.ports.every(([x,y,z,r])=>Math.abs(x)<1500&&Math.abs(y)<900&&z>4000&&z<=5000&&r>0));
assert.ok(hull.batches.some(b=>b.emission)&&hull.batches.some(b=>b.texture));
assert.equal(hull.plating.length,4*2048**2);
const triangles=[0,0,0];
let occlusion=false;
for(const g of hull.geometry){
  const levels=g.userData.levels;
  assert.ok(0<=levels[0]&&levels[0]<=levels[1]&&levels[1]<=levels[2]);
  assert.equal(levels[2],g.index.count);
  for(let i=0;i<3;i++)triangles[i]+=levels[i]/3;
  for(const a of Object.values(g.attributes)){
    assert.equal(a.count,g.attributes.position.count);
    assert.ok(a.array.every(Number.isFinite));
  }
  assert.equal(g.attributes.color.itemSize,4);
  assert.ok(g.attributes.color.array.every(c=>c>=0&&c<=1));
  occlusion ||= g.attributes.color.array.some((c,i)=>i%4<2&&c<.9);
}
assert.ok(occlusion&&hull.rays>0,'production geometry must have baked visibility');
assert.ok(triangles[0]<triangles[1]&&triangles[1]<triangles[2]&&triangles[2]>500000);
const paint=finish(hull,(bytes,srgb,size)=>{
  assert.equal(bytes.length,4*size**2);
  return null;
});
const coatings=hull.batches.map((_,i)=>paint(i,{attach(){}}));
const [ceramic,,,,edge,,steel,moly]=coatings;
assert.ok(edge.metalness>.9&&steel.metalness>.85&&moly.metalness>.8);
assert.ok(ceramic.metalness<.3&&ceramic.roughness>steel.roughness);
assert.ok(coatings.every(m=>m.metalness>=0&&m.metalness<=1&&m.roughness>0&&m.roughness<=1));
console.log('TH-07 checked:',hull.length,'m, LOD triangles',triangles,'AO samples',hull.rays);
