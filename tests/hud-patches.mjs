import assert from 'node:assert/strict';
import {Hud} from '../runtime/hud.mjs';
import {surface} from '../runtime/readouts.mjs';
import {FlightRaster} from '../runtime/flight-raster.mjs';
import {setTimeout as pause} from 'node:timers/promises';
import {FlightInk} from '../runtime/flight-ink.mjs';
import {Vector3,Quaternion} from '../engine/vendor/three.module.js';

function build(width,height,partial){
  const hud=Object.create(Hud.prototype);
  hud.resize({width,height});
  hud.c=new FlightInk(hud.c,hud.unit,partial?width:0,height);
  hud.val=()=>'';hud.show=name=>name==='crosshair';
  return hud;
}
function paint(hud,step,panoramic,fade=false,lane=null){
  const heading=21+step*1.75, speed=272+step*38, alt=135.25-step*7.1;
  const quat=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),heading*Math.PI/180);
  const info={
    ship:{telemetry:{heading,speed,alt,pitch:step*.03,roll:step*.05,body:'晨昏',mode:'space'},group:{quaternion:quat}},
    shipView:{panoramic,isCockpit:()=>panoramic},
    nav:{pos:new Vector3(),quat,vel:new Vector3(0,0,speed)},
    camera:{quaternion:quat.clone(),projectionMatrix:{elements:[.7,0,0,0,0,1.4]}},
    spaceCtl:{travelVelocity:new Vector3(0,0,-speed)},voyageNav:{},nearestAlt:alt,nearest:{name:'晨昏'},
    ui:{shipHud:{speed,air:true,radial:{x:.8+step*.02,y:.5},pulse:0,boost:0,pulseFuelValue:18-step,pulseFuelMax:18,
      course:{hidden:false,children:[{textContent:'拉起   '+(4.8-step*.1).toFixed(1)+' km'},{hidden:false},{textContent:'警告'}]}}}
  };
  const c=hud.c;
  c.clearRect(0,0,hud.W,hud.H);c.save();
  c.globalAlpha=.95;
  if(typeof panoramic==='string'){
    const cab=panoramic==='rover';
    const eye={x:.25+step*.16,y:-.12+step*.02,z:-.9};
    const mark={eye,distance:423+31*step};
    surface(hud,{walkHud:{readings:{marks:{ship:mark},lens:[.75,1.13],calls:{rover:{key:'Y',say:'全地形车'}},
      place:{mid:{name:'瑞亚星',figure:step,facts:['林地',step+' m']}}}},
      roverScene:{dash:false},motorPool:{aboard:cab,chassis:{speed:step*4-2}},walkCtl:{},surfaceGameplay:{hud:{}}});
  }else hud.hudFlight(info,'space');
  if(fade)hud.rect(0,0,hud.W,hud.H,'rgba(0,0,0,.3)');
  c.restore();
  if(!c.flush(lane))return null;
  return c.patches??hud.canvas.data();
}

for(const [width,height] of [[1441,907],[3440,1440],[3840,2160]]){
  const ref=build(width,height,false),partial=build(width,height,true);
  const data=Buffer.alloc(width*height*4);
  let patches=0,maxDelta=0,totalDiff=0;
  for(const cockpit of [false,true,'rover','walk']){
    for(const i of [0,1,3,6,7,7,8,9]){
      const expected=paint(ref,i,cockpit,i===8),current=paint(partial,i,cockpit,i===8);
      if(!expected){assert.equal(current,null);continue}
      if(i===0||i>=8)assert.ok(!Array.isArray(current),'transition needs a clean overlay');
      if(Array.isArray(current)){
        patches++;
        for(const b of current){
          assert.ok(b.width>0&&b.height>0&&b.x>=0&&b.x+b.width<=width&&b.y>=0&&b.y+b.height<=height);
          const pitch=b.width+2*b.guard;
          assert.equal(b.pixels.length,pitch*(b.height+2*b.guard)*4);
          for(let r=0;r<b.height;r++){
            const src=4*(pitch*(r+b.guard)+b.guard);
            b.pixels.copy(data,4*(b.x+(b.y+r)*width),src,src+4*b.width);
          }
        }
      }else current.copy(data);
      if(!data.equals(expected)){
        let diff=0,max=0,m=0;
        for(let k=0;k<data.length;k++){
          const d=Math.abs(data[k]-expected[k]);
          if(d>max){max=d;m=k}
          diff+=d;
        }
        if(max>6)console.log('delta',width,cockpit,i,max,diff,(m>>2)%width,Math.floor((m>>2)/width));
        maxDelta=Math.max(maxDelta,max);totalDiff+=diff;
      }
    }
  }
  console.log('HUD',width,height,{patches,maxDelta,totalDiff});
  // On smaller displays overlapping dials can be cheaper as a full draw.
  assert.ok(patches>=(width>=3000?16:12));
  // Skia's translated subpixel paths may differ by a few AA coverage levels
  // on an edge. Bound both the worst channel and total error over all frames.
  assert.ok(maxDelta<=6&&totalDiff<width*height*.002);
}

// Compare the exact patch bytes with a worker hit and a guaranteed miss,
// including the frame after the late completion.
const lane=new FlightRaster();
async function until(test) {
  const end=performance.now()+8000;
  while(!test()){
    assert.ok(performance.now()<end,'HUD worker timeout');
    await pause(5);
  }
}
try {
  await until(()=>lane.ready);
  const local=build(3440,1440,true), worker=build(3440,1440,true);
  for(const i of [0,1,3,5,7]){
    const expected=paint(local,i,true);
    const route=i===3 ? {start:()=>true,read:()=>false} : lane;
    const actual=paint(worker,i,true,false,route);
    if(worker.c.pending && route===lane)await until(()=>Atomics.load(lane.flag,0)!==2);
    worker.c.complete();
    if(Array.isArray(expected)){
      assert.equal(actual.length,expected.length);
      for(let j=0;j<actual.length;j++)assert.ok(expected[j].pixels.equals(actual[j].pixels),'HUD phase '+i+' patch '+j);
    }else assert.deepEqual(actual,expected);
  }
  assert.ok(lane.hits>=2&&lane.sent===lane.hits);
  console.log('HUD parallel and synchronous patches agree',lane.hits);
}finally{lane.close()}
