import assert from 'node:assert/strict';
import { SurfaceCells, CELL_FLOATS, TREE_CONTACT_FULL, TREE_CONTACT_END } from '../engine/src/vegetation/surface-cells.js';
import { DROWNED } from '../engine/src/vegetation/cell-sampling.js';
import { TREE_LOD } from '../engine/src/vegetation/tree-lod.js';

// Independently apply the placement shader's soil correction and the visibility
// shader's distance interval, including the area where contact fades to zero.
const field = new SurfaceCells(true,3800), cells = 23;
const lanes = field.stride**2, count = cells*lanes;
field.treeLimit = cells;
field.origin.set(3058256.22,-400000.83,418430.3);
const roots = field.treeRoots = new Float32Array(count*6);
field.treeHeads = new Int32Array(3).fill(-1);
field.treeNext = new Int32Array(count);
field.data = new Float32Array(CELL_FLOATS*cells);
field.contact = new Float32Array(count+1);
field.contact[0] = cells;
let seed = 217;
const rnd = () => (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
const clamped = n => Math.max(0,Math.min(1,n));
const stages=[1,1,.86,.48];
for (let c=0;c<cells;c++) {
  const angle = 7*rnd();
  field.data.set([Math.cos(angle),Math.sin(angle),0],c*CELL_FLOATS+16);
  for (let i=c*lanes;i<(c+1)*lanes;i++) {
    const s=i%3;
    field.treeNext[i]=field.treeHeads[s]; field.treeHeads[s]=i;
    roots.set([c*82+(rnd()-.5)*63,123*rnd()-60,120*rnd()-60,rnd(),.74+rnd()*.63,.85+rnd()*.3],i*6);
    field.contact[1+i] = rnd()<.31 ? DROWNED : 70*rnd()-32;
  }
}
const eye=field.origin.clone();
let rejected=0, hits=0;
for (let k=0;k<1000;k++) {
  const x=3600*rnd()-850, y=rnd()*460-180, z=rnd()*170-100;
  eye.set(x,y,z).add(field.origin);
  const high=40+1700*rnd(), low=rnd()*high, height=.15+2*rnd();
  const visible=1+k%7, variant=k%4, pick=visible<<6 | variant<<9 | 4<<13;
  const bound=1+(k%cells);
  field.contact[0]=Math.floor(rnd()*(cells+1));
  const result=field.treePrefix(pick,bound,eye,high,height,stages,low);
  assert.ok(result>=0 && result<=bound);
  if(result<bound) rejected++;
  for(let i=0;i<bound*lanes;i++) {
    const c=Math.floor(i/lanes), j=c*CELL_FLOATS+16, r=i*6, s=i%3;
    if(!(visible & (1<<s)) || Math.floor(4*roots[r+3])!==variant) continue;
    const a=roots[r]-x, b=roots[r+1]-y, d=roots[r+2]-z;
    const off=c<field.contact[0]?field.contact[1+i]:0;
    if(off<DROWNED/2) continue;
    const t=clamped((Math.hypot(a,b,d)-TREE_CONTACT_FULL)/(TREE_CONTACT_END-TREE_CONTACT_FULL));
    const settle=off*(1-t*t*(3-2*t));
    const dist=Math.hypot(a+field.data[j]*settle,b+field.data[j+1]*settle,d);
    const scale=height*stages[s+1]*roots[r+4];
    const lod=dist/Math.min(TREE_LOD.max,Math.max(TREE_LOD.min,scale));
    if(lod<low*roots[r+5] || lod>=high*roots[r+5]) continue;
    hits++;
    assert.ok(result>c,`lost tree ${i} for camera ${k}`);
  }
}
assert.ok(hits>1000 && rejected>100);
field.contact[0]=cells; field.contact.fill(DROWNED,1);
assert.equal(field.treePrefix(7<<6,cells,eye,20000,1,stages),0);
assert.equal(field.treePrefix(7<<6,cells+1,eye,20000,1,stages),cells+1);
console.log('tree prefix: 1,000 views,',hits,'roots kept,',rejected,'prefix reductions');
