import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {cachedLeaf} from '../runtime/leaf-cache.mjs';
import {drawLeafForm} from '../engine/src/vegetation/procgen/leaf-form.js';
const profile=mkdtempSync(join(tmpdir(),'wjm-leaves-'));
try {
  const path=join(profile,'world','leaves','oak-1.bin');
  let calls=0;
  const draw=(kind,i)=>{calls++;return drawLeafForm(kind,i)};
  const cache=cachedLeaf(profile,draw);
  const first=cache('oak',1);
  assert.equal(calls,1);
  const second=cachedLeaf(profile,draw)('oak',1);
  assert.equal(calls,1);
  assert.deepEqual(second,first);
  const moved=structuredClone(second,{transfer:[second.relief.buffer,second.tint.buffer]});
  assert.equal(second.relief.byteLength,0);
  assert.deepEqual(moved,first);
  const bad=readFileSync(path);
  bad[24]^=1;
  writeFileSync(path,bad);
  assert.deepEqual(cache('oak',1),first);
  assert.equal(calls,2);
  assert.deepEqual(cache('oak',1),first);
  assert.equal(calls,2);
  writeFileSync(path,bad.subarray(0,23));
  assert.deepEqual(cache('oak',1),first);
  assert.equal(calls,3);
  // Index and species are part of the record identity.
  writeFileSync(join(profile,'world','leaves','oak-0.bin'),readFileSync(path));
  assert.deepEqual(cache('oak',0).relief,drawLeafForm('oak',0).relief);
  assert.equal(calls,4);
  assert.equal(cachedLeaf(null,draw),draw);
  console.log('Leaf cache passed: bit-exact hits, transferable maps, damaged/partial/misplaced records and opt-out');
} finally {
  rmSync(profile,{recursive:true,force:true});
}
