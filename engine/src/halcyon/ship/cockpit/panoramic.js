import * as THREE from 'three';
import {makeCanopyGlass,bindGlass} from './glass.js';
import {shipAmbient} from '../surfaces.js';
import {CANOPY_LAYER} from '../../../render-layers.js';

// A separate optical shell for the seated pilot. All dimensions are metres
// in ship coordinates. Both the weather film and reflections use this space.
const V=THREE.Vector3;
const smooth=(x,a,b)=>THREE.MathUtils.smoothstep(Math.abs(x),a,b);
// Define the front coaming in the pilot's perspective. A constant angular
// elevation on a wraparound pane gives an unwanted dip at both corners.
const sill=a=>Math.atan(-.599*Math.cos(a)+.225*Math.sin(a)**2)-.92*smooth(a,1.04,2.48);
const crown=a=>1.24-.42*smooth(a,1.15,2.2);
const sweep=(a,t)=>a+Math.sign(a)*.18*t*smooth(a,1.08,1.66);
const elevation=(a,t)=>sill(a)+(crown(a)-sill(a))*t;
const look=(a,p)=>new V(Math.sin(a)*Math.cos(p),Math.sin(p),-Math.cos(a)*Math.cos(p));
function point(a,t){
  const d=look(sweep(a,t),elevation(a,t));
  return d.multiplyScalar(1/Math.hypot(d.x/1.17,d.y/1.32,d.z/1.94));
}

function pane(eye){
  const positions=[],uv=[],indices=[];
  // Sample the angular grid more tightly along the perimeter for the
  // laminated edge, without introducing a line down the centre of the pane.
  const cols=192,rows=60;
  for(let y=0;y<=rows;y++){
    const t=(1-Math.cos(y*Math.PI/rows))*.5;
    for(let x=0;x<=cols;x++){
      const a=(x/cols-.5)*5.8;
      const q=point(a,t),p=q.clone().add(eye);
      const edge=Math.min(Math.abs(t),Math.abs(1-t))*(crown(a)-sill(a));
      positions.push(p.x,p.y,p.z);
      uv.push(Math.min(edge,Math.abs(Math.abs(a)-1.82))*q.length(),t);
      const i=x+y*(cols+1);
      if(x&&y)indices.push(i-cols-2,i,i-cols-1,i-cols-2,i-1,i);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices);g.computeVertexNormals();return g;
}

// Cross sections run from the inboard black elastomer gasket across a
// brushed titanium shoulder to a recessed centre channel. One draw call.
function rails(eye){
  const positions=[],normals=[],uv=[],indices=[];
  // The seal seats in a solid pressure shell below the glass. The lip
  // continues down behind the pilot even when looking at the footwell.
  const rows=[ [0,0,0],[.008,.006,1],[.013,.013,2],[.019,.014,.7],[.024,.012,0],
    [.026,.007,0],[.033,.017,1],[.042,.02,1],[.052,.02,.42],[.055,.018,0],
    [.060,.021,.63],[.083,.031,.64],[.102,.035,.38],[.109,.035,.11],[.12,.03,.45],
    [.15,.034,.45],[.18,.04,.24],[.21,.042,.12],[.3,.04,.21],[.58,.02,.12],[1,.02,.12] ];
  for(let i=0;i<=384;i++){
    const a=(i/384-.5)*5.8,p=sill(a);
    for(const [down,inset,metal] of rows){
      const dir=look(a,p-(Math.PI*.501+p)*down);
      const q=dir.clone().multiplyScalar(1/Math.hypot(dir.x/1.17,dir.y/1.32,dir.z/1.94)-inset);
      const k=positions.length/3,w=rows.length;
      q.add(eye);
      positions.push(q.x,q.y,q.z);
      normals.push(-dir.x,-dir.y,-dir.z);uv.push(metal,a);
      if(i&&down>0)indices.push(k-w-1,k-w,k,k-w-1,k,k-1);
    }
  }
  function section(curve,start,end,steps,profile){
    for(let i=0;i<=steps;i++){
      const u=start+(end-start)*i/steps,p=curve(u);
      const tangent=curve(u+.0002).sub(curve(u-.0002)).normalize();
      const right=new V().crossVectors(tangent,p).normalize();
      const inward=new V().crossVectors(tangent,right).normalize();
      for(let j=1;j<profile.length;j++){
        const [x,y]=profile[j-1],[xx,yy,finish]=profile[j];
        const n=inward.clone().multiplyScalar(xx-x).addScaledVector(right,y-yy).normalize();
        for(const [a,b] of [[x,y],[xx,yy]]){
          const q=p.clone().add(eye).addScaledVector(right,a*.001).addScaledVector(inward,b*.001);
          positions.push(q.x,q.y,q.z);normals.push(n.x,n.y,n.z);uv.push(finish,u);
        }
        const k=uv.length/2-2,w=(profile.length-1)*2;
        if(i)indices.push(k-w,k-w+1,k,k,k-w+1,k+1);
      }
    }
  }
  const rim=[[-15,-3],[-14,3,0],[-11,6,1],[-9,6,0],[-8,10,2],[-6,12,3],[-4,12,1],
    [-3,10,0],[3,10,0],[4,12,1],[6,12,2],[9,9,1],[10,5,0],[13,4,2],[14,-3,0]];
  const cuff=[[-17,0],[-17,9,0],[-14,13,3],[-11,15,2],[10,15,1],[16,10,2],[16,0,0]];
  for(const t of [0,1]){
    const curve=a=>point(a,t);
    section(curve,-2.8,2.8,360,rim);
    for(const sign of [-1,1]){
      for(const a of [.59,.87,1.32,1.82,2.12]){
        const mid=a*sign;
        section(curve,mid-.023,mid+.023,7,cuff);
        for(const z of [-.012,.012])section(curve,mid+z-.002,mid+z+.002,2,[[-12,15],[-10,16,2],[10,16,0],[11,15,1]]);
      }
      // Recessed guide lights sit physically inside the sill.
      if(!t)for(const [a,b] of [[.629,.673],[.684,.694],[.705,.715],[1.32,1.42]]){
        section(curve,sign*a,sign*b,14,[[-1.5,11.2],[1.5,11.2,4]]);
      }
    }
  }
  for(const a of [-1.82,1.82]){
    const pillar=t=>point(a,t);
    section(pillar,0,1,44,rim);
    for(const t of [.03,.94])section(pillar,t,t+.045,4,cuff);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(indices);return g;
}

function alloy(eye){
  const m=new THREE.ShaderMaterial({side:THREE.DoubleSide});
  const sun=new V(),inverse=new THREE.Quaternion();
  m.userData.wgslWorld={
    attributes:[['position','vec3f'],['normal','vec3f'],['uv','vec2f']],
    layout:[['eye','vec3f'],['sun','vec3f'],['sunlight','vec3f'],['sky','vec3f']],
    uniforms:{eye:{value:eye},sun:{value:sun},sunlight:shipAmbient.uShipSunColor,sky:shipAmbient.uShipWinSky},
    textures:[],phase:'opaque',castShadow:false,
    state:{depthTest:true,depthWrite:true,cullMode:'none',blend:'none'},
    code:`
struct RimLight { eye:vec3f, sun:vec3f, sunlight:vec3f, sky:vec3f, }
@group(2) @binding(0) var<uniform> U:RimLight;
struct VOut {
  @builtin(position) pos:vec4f,
  @location(0) p:vec3f, @location(1) n:vec3f, @location(2) trim:vec2f,
}
@vertex fn vs(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f)->VOut{
  var o:VOut;
  o.pos=frame.projectionMatrix*object.modelViewMatrix*vec4f(p,1.0);
  o.p=p-U.eye; o.n=n; o.trim=uv; return o;
}
@fragment fn fs(input:VOut)->@location(0) vec4f {
  let v=normalize(-input.p);
  let base=normalize(input.n);
  let n=faceForward(base,-v,base);
  let r=reflect(-v,n);
  let f=input.trim.x;
  let key=clamp(dot(n,U.sun),0.0,1.0);
  let sheen=pow(saturate(dot(r,U.sun)),54.0);
  let wrap=0.35+0.65*saturate(0.5+0.5*r.y);
  let bounce=vec3f(0.067,0.098,0.139)*wrap+min(U.sky,vec3f(1.5))*0.19*wrap;
  let metal=select(select(0.042,0.29,f>0.5),select(0.71,1.46,f>2.5),f>1.5);
  let light=min(U.sunlight,vec3f(5.0))*(key*0.084+sheen*0.76);
  let grain=0.96+0.04*sin(1510.0*input.trim.y);
  let tint=(bounce+light)*metal*grain;
  return vec4f(select(tint,vec3f(0.12,1.58,2.08),f>3.5),1.0);
}`};
  m.userData.orient=q=>sun.copy(shipAmbient.uShipSunDirWorld.value).applyQuaternion(inverse.copy(q).invert());
  return m;
}

export function makePanoramicCanopy(ship,probes){
  const root=new THREE.Group(),{eyeY,eyeZ}=ship.def.dims;
  const eye=new V(0,eyeY,eyeZ),frame=alloy(eye),glass=makeCanopyGlass(probes);
  root.name='Halcyon panoramic flight canopy';
  root.visible=false;
  // No display to reflect. Keep a valid texture binding and a degenerate
  // display plane so screenAlong exits before sampling.
  glass.uniforms.uAcross.value.setScalar(0);
  glass.uniforms.uScreen.value=probes.cockpitPanorama;
  glass.uniforms.uRoomGain.value=.23;
  const window=new THREE.Mesh(pane(eye),glass);
  bindGlass(window,glass);
  root.add(window,new THREE.Mesh(rails(eye),frame));
  root.traverse(o=>{o.layers.set(CANOPY_LAYER);o.frustumCulled=false});
  root.updatePose=(camera,orientation=ship.group.quaternion)=>{
    root.quaternion.copy(orientation);
    root.position.copy(eye).applyQuaternion(root.quaternion).negate().add(camera.position);
    frame.userData.orient(root.quaternion);
    root.updateMatrixWorld(true);
  };
  return root;
}
