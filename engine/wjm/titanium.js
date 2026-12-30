// The Blender export is in metres. WJMSHIP2 uses a left-handed forward
// axis (+Z). Changing Z restores a right-handed mesh looking along Three's
// -Z axis. The exported indices are Blender's original CCW triangles.
import * as T from 'three';
import {HullSun} from './hull-sun.js';
import {webgpuPort} from '../src/webgpu/registry.js';

const side=2048;
const chain=(side*side*4-1)/3*4;
const texture=(bytes,srgb=false,size=side)=>{
  const t=new T.DataTexture(bytes,size,size,T.RGBAFormat,T.UnsignedByteType);
  t.flipY=false;t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter;
  t.anisotropy=8;t.wrapS=t.wrapT=T.RepeatWrapping;
  if(srgb)t.colorSpace=T.SRGBColorSpace;
  t.needsUpdate=true;return t;
};
export function decodeHull(buffer){
  const view=new DataView(buffer);
  let off=0;
  const u=()=>{const x=view.getUint32(off,true);off+=4;return x};
  const f=()=>{const x=view.getFloat32(off,true);off+=4;return x};
  if(new TextDecoder().decode(new Uint8Array(buffer,0,8))!=='WJMSHIP2')throw Error('Incompatible carrier file');
  off=8;
  const beam=f(),height=f(),length=f(),layers=u(),nozzles=u();
  if(length!==10000||layers!==3||nozzles!==13)throw Error('Incorrect Hel-Titanium dimensions or sockets');
  const ports=Array.from({length:nozzles},()=>[f(),f(),-f(),f()]);
  const geometry=[];
  for(let i=0;i<layers;i++){
    const nv=u(),ni=u();
    const x=new Float32Array(buffer,off,12*nv);off+=48*nv;
    const elements=new Uint32Array(buffer,off,ni);off+=4*ni;
    const g=new T.BufferGeometry();
    for(const [attr,start,size] of [['position',0,3],['normal',3,3],['tangent',6,4],['uv',10,2]]){
      const a=new Float32Array(size*nv);
      for(let j=0;j<nv;++j)for(let k=0;k<size;k++){
        const index=start+k;
        a[j*size+k]=x[j*12+index]*([2,5,8,9].includes(index)?-1:1);
      }
      g.setAttribute(attr,new T.BufferAttribute(a,size));
    }
    g.setIndex(new T.BufferAttribute(elements,1));g.computeBoundingBox();g.computeBoundingSphere();
    geometry.push(g);
  }
  if(buffer.byteLength!==off)throw Error('Truncated carrier geometry');
  return {beam,height,length,ports,geometry};
}

export function applyVisibility(model,archive){
  const vertices=model.geometry.reduce((n,g)=>n+g.attributes.position.count,0);
  const indices=model.geometry.reduce((n,g)=>n+g.index.count,0);
  const header=new DataView(archive);
  if(new TextDecoder().decode(new Uint8Array(archive,0,8))!=='WJMOCC01'||
    header.getUint32(8,true)!==vertices||header.getUint32(12,true)*3!==indices||
    archive.byteLength!==16+2*vertices)throw Error('Visibility bake does not match the carrier');
  const bytes=new Uint8Array(archive,16);
  let offset=0;
  for(const g of model.geometry){
    const values=new Float32Array(g.attributes.position.count*3);
    for(let k=0;k<values.length;k+=3){
      values[k]=bytes[offset++]/255;
      values[k+1]=bytes[offset++]/255;
      values[k+2]=1;
    }
    g.setAttribute('color',new T.BufferAttribute(values,3));
  }
}

// Keep the original Blender base colour, packed normals and metal masks.
// Separate polished high points from the darker coating in recessed panels.
const titaniumFinish={
  surface: /* wgsl */`
    let visibility = dot(aperture,vec2f(0.66,0.34));
    let cavity = 1.0-smoothstep(0.19,0.96,visibility);
    let bevel = smoothstep(0.008,0.18,1.0-saturate(dot(nonPerturbedNormal,normal)));
    let plated = smoothstep(0.45,0.87,metalnessFactor);
    let cleanMetal = plated*(1.0-cavity);
    let plateValue = dot(diffuseColor.rgb,vec3f(0.2126,0.7152,0.0722));
    let alloy = smoothstep(0.052,0.36,plateValue);
    let coat = mix(vec3f(0.74,0.88,1.08),vec3f(1.10,1.04,0.93),alloy);
    let rolled = coat*(0.81+0.31*alloy+0.32*finish.x-0.21*finish.y);
    diffuseColor = vec4f(diffuseColor.rgb*rolled,diffuseColor.a);
    roughnessFactor = clamp(roughnessFactor - cleanMetal*(0.11+0.08*bevel)
      + 0.13*cavity + 0.072*finish.x,0.185,0.78);
    metalnessFactor = min(0.97,metalnessFactor+0.064*cleanMetal*bevel);
  `,
  reflection: /* wgsl */`
    // Intersect the reflection ray with the live planet. The blue limb and
    // sunlit crescent move across the plates as the vessel rolls.
    let rho = max(0.001,U.hullPlanet.w);
    let axis = dot(nadir,R);
    let t = axis - sqrt(max(0.0,axis*axis+rho*rho-1.0));
    let radiusDir = (R*t-nadir)/rho;
    let phase = smoothstep(-0.24,0.89,dot(radiusDir,toStar));
    let rim = 1.0-smoothstep(blur,0.20+blur,abs(axis-edge));
    let ocean = mix(vec3f(0.22,0.46,0.80),vec3f(1.72,1.83,1.92),phase);
    radiance += U.hullFlux.rgb * (disk*ocean + rim*vec3f(0.60,1.22,2.34))*cleanMetal;
  `,
  lighting: /* wgsl */`
    let nSun = saturate(dot(geometryNormal,toStar));
    let lit = sunlit*smoothstep(0.0,0.67,nSun);
    let openSky = 0.58+0.24*aperture.x+0.18*aperture.y;
    let occlusion = openSky*(1.0-0.40*cavity);
    let key = vec3f(1.14,1.045,0.92)*(0.81+0.58*lit)*(1.0-0.34*cavity);
    let ambient = reflectedLight.indirectDiffuse*occlusion*vec3f(0.66,0.72,0.83);
    let base = reflectedLight.directDiffuse*key + ambient;
    let direct = reflectedLight.directSpecular * key * (1.46+0.82*bevel);
    let environment = reflectedLight.indirectSpecular*occlusion*occlusion*(0.56+0.38*cleanMetal);
    let steel = direct + environment;
    let peak = max(steel.r,max(steel.g,steel.b));
    // Smooth shoulder only on specular energy. Never lift empty space.
    var outgoingLight = base + steel/(1.0 + 0.16*max(0.0,peak-0.20)) + totalEmissiveRadiance;
  `
};

function surface(bytes,index,shade,size=side){
  const stride=size===side?chain:4;
  const offset=index*stride;
  const pixels=bytes.subarray(offset,offset+size*size*4);
  const packed=bytes.subarray(3*stride+offset,3*stride+offset+size*size*4);
  const normal=new Uint8Array(packed.length),mr=new Uint8Array(packed.length);
  for(let j=0;j<packed.length;j+=4){
    const x=packed[j]/127.5-1,y=packed[j+1]/127.5-1;
    normal[j]=packed[j];normal[j+1]=packed[j+1];
    normal[j+2]=Math.round(127.5*(1+Math.sqrt(Math.max(0,1-x*x-y*y))));normal[j+3]=255;
    mr[j]=mr[j+3]=255;mr[j+1]=packed[j+2];mr[j+2]=packed[j+3];
  }
  const albedo=texture(pixels,true,size),metalRough=texture(mr,false,size);
  const material=new T.MeshStandardMaterial({
    name:'尘世级 / '+['Graphite','Titanium 0','Titanium 1'][index],
    map:albedo,normalMap:texture(normal,false,size),roughnessMap:metalRough,metalnessMap:metalRough,
    normalScale:new T.Vector2(1.32,1.32),
    roughness:.94,metalness:1,envMapIntensity:.35,vertexColors:true,
  });
  webgpuPort('standard-material')?.(material,true);
  shade.attach(material,titaniumFinish);
  return material;
}

// Only light is added, at the exhaust sockets of the loaded hull.
// A narrow hot core and a wider halo both attenuate towards the bow.
function plume(ports){
  const size=96,bytes=new Uint8Array(4*size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const d=((x+.5)/size-.5)**2+((y+.5)/size-.5)**2;
    const i=(y*size+x)*4;
    bytes[i]=Math.round(75+180*Math.exp(-d*510));
    bytes[i+1]=Math.round(185+70*Math.exp(-d*350));bytes[i+2]=255;
    bytes[i+3]=Math.round(255*Math.min(1,Math.exp(-d*230)*1.65+.22*Math.exp(-d*25)));
  }
  const map=new T.DataTexture(bytes,size,size);map.magFilter=T.LinearFilter;map.needsUpdate=true;
  const material=new T.SpriteMaterial({map,blending:T.AdditiveBlending,transparent:true,opacity:.46,depthWrite:false});
  webgpuPort('sprite-material')?.(material);
  const lights=ports.map(([x,y,z,r])=>{
    const p=new T.Sprite(material);p.name='Thermal glow';p.position.set(x,y,z+r*.23);
    p.scale.setScalar(r*14);return p;
  });
  return {lights,material};
}
async function bytes(name){
  const native=globalThis.wjm?.takeAsset?.(name);
  if(native)return native;
  const r=await fetch(new URL(name,import.meta.url));
  if(!r.ok)throw Error('Missing local carrier asset '+name);
  return r.arrayBuffer();
}
export async function loadTitanium(){
  const [bin,maps,visibility]=await Promise.all([bytes('titanium.wjm'),bytes('titanium.maps'),bytes('titanium.ao')]);
  if(maps.byteLength!==6*chain)throw Error('Truncated carrier material archive');
  const model=decodeHull(bin);
  applyVisibility(model,visibility);
  const packed=new Uint8Array(maps);
  return assemble(model,'尘世级','HEL-TITANIUM',(i,shade)=>surface(packed,i,shade));
}
export async function loadTianheng(){
  const {decodeTianheng,finish}=await import('./tianheng.js');
  const model=decodeTianheng(await bytes('tianheng.wjm'));
  const paint=finish(model,texture);
  return assemble(model,'天衡级','TH-07',paint);
}
async function assemble(model,name,reg,paint){
  const group=new T.Group();
  const shade=new HullSun(model.geometry);
  group.name=name+'  /  '+reg+'  /  10 000 m';
  for(let i=0;i<model.geometry.length;i++){
    const m=new T.Mesh(model.geometry[i],paint(i,shade));
    m.name=m.material.name;group.add(m);
    if(i%5===0)await new Promise(done=>setTimeout(done,1));
  }
  const {lights,material}=plume(model.ports);
  group.add(...lights);group.visible=false;
  return {name,reg,group,model,lights,material,shade};
}
