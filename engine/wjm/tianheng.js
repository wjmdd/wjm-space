// Blender 5 master and binary format are in tools/tianheng.py and shipyard.py.
// Coordinates are ship-local metres. Positions and signed index deltas are
// little-endian. The block table stores cumulative element counts per LOD.
import * as T from 'three';
import {webgpuPort} from '../src/webgpu/registry.js';
import surfaceProfiles from './th07-surfaces.json' with {type:'json'};

function check(ok){
  if(!ok)throw Error('Damaged or incompatible Tianheng ship archive');
}
// Each Blender polygon owns a contiguous run of loop corners. Find the
// connected triangles in that run so the wear mask follows the perimeter,
// never the internal diagonal Blender adds to a quad. BA hold face UVs.
function panelCoordinates(indices,count,uv,colors){
  const last=new Uint32Array(count);
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2],lo=Math.min(a,b,c);
    last[lo]=Math.max(last[lo],a,b,c);
  }
  for(let start=0,end=0;start<count;start=end+1){
    end=last[start];
    check(end>=start+2);
    for(let i=start+1;i<=end;i++)end=Math.max(end,last[i]);
    if(end===start+3){
      // Inclined belt, girder or cut edge. Blender keeps winding order.
      colors[4*start+2]=0;colors[4*start+3]=0;
      colors[4*start+6]=1;colors[4*start+7]=0;
      colors[4*start+10]=1;colors[4*start+11]=1;
      colors[4*start+14]=0;colors[4*start+15]=1;
    }else{
      // Use the outer extent on the clipped ends of large n-gons.
      for(let k=0;k<2;k++){
        let lo=Infinity,hi=-Infinity;
        for(let i=start;i<=end;i++){lo=Math.min(lo,uv[2*i+k]);hi=Math.max(hi,uv[2*i+k])}
        for(let i=start;i<=end;i++)colors[4*i+2+k]=hi>lo?(uv[2*i+k]-lo)/(hi-lo):.5;
      }
    }
  }
}
export function decodeTianheng(buffer){
  const view=new DataView(buffer),read=new TextDecoder();
  check(buffer.byteLength>=12&&read.decode(new Uint8Array(buffer,0,8))==='WJMTH001');
  const n=view.getUint32(8,true);
  check(n>0&&n%4===0&&n<65536&&12+n<buffer.byteLength);
  const {batches,ports,scale,size,pitch,rays}=JSON.parse(read.decode(new Uint8Array(buffer,12,n)));
  check(size===2048&&pitch>0&&scale?.length===3&&scale.every(k=>k>0)&&batches?.length===23);
  check(ports?.length===16&&ports.every(v=>v.length===4&&v.every(Number.isFinite)&&v[2]>4000&&v[3]>0));
  const geometry=[],bounds=new T.Box3();
  const bytes=new Uint8Array(buffer),signed=new Int8Array(buffer);
  let offset=12+n;
  for(const {count,levels} of batches){
    const total=levels[2],end=offset+count*12+total*2;
    check(Number.isSafeInteger(count)&&count>0&&end<=buffer.byteLength&&levels.length===3&&
      levels.every((l,i)=>Number.isSafeInteger(l)&&l%3===0&&l>=(levels[i-1]??0)));
    const p=new Float32Array(3*count),normal=new Float32Array(p.length),color=new Float32Array(4*count);
    const uv=new Float32Array(count*2);
    for(let i=0;i<count;++i,offset+=12){
      const j=i*3,axis=bytes[offset+9];
      const x=p[j]=view.getInt16(offset,true)/scale[0];
      const y=p[j+1]=view.getInt16(offset+2,true)/scale[1];
      const z=p[j+2]=view.getInt16(offset+4,true)/scale[2];
      normal[j]=signed[offset+6]/127;normal[j+1]=signed[offset+7]/127;normal[j+2]=signed[offset+8]/127;
      color[i*4]=bytes[offset+10]/255;color[i*4+1]=bytes[offset+11]/255;
      // Same dominant-axis UV projection as the .blend, including the
      // longitudinal shift from the bow to the centre of mass.
      uv[i*2]=(axis===0?x:z+5000)/pitch+.137*axis;
      uv[i*2+1]=(axis===2?x:y)/pitch+.375*axis;
    }
    const index=new Uint32Array(total);
    let last=0;
    for(let i=0;i<total;i++,offset+=2){
      last+=view.getInt16(offset,true);
      check(last>=0&&last<count);
      index[i]=last;
    }
    panelCoordinates(index,count,uv,color);
    const g=new T.BufferGeometry();
    for(const [k,array] of Object.entries({position:p,normal,color,uv})){
      g.setAttribute(k,new T.BufferAttribute(array,k==='uv'?2:k==='color'?4:3));
    }
    g.setIndex(new T.BufferAttribute(index,1));
    g.userData.levels=levels;g.computeBoundingBox();g.computeBoundingSphere();
    bounds.union(g.boundingBox);geometry.push(g);
  }
  check(offset+4*size*size===buffer.byteLength&&bounds.min.z===-5000&&bounds.max.z===5000);
  const {x:beam,y:height,z:length}=bounds.getSize(new T.Vector3());
  return {beam,height,length,geometry,ports,batches,rays,size,plating:bytes.subarray(offset)};
}

// Linear-light metal/paint separation for TH-07 only. The original
// Hel-Titanium uses an artist-authored metallic/roughness texture instead.
const coating={
  surface: /* wgsl */`
    // A plate edge has a physical width, even if the panel itself spans
    // hundreds of metres. Integrate subpixel strips instead of outlining it.
    let uvSpan = max(fwidth(in.vColor.ba),vec2f(0.000001));
    let edgePx = min(in.vColor.ba,1.0-in.vColor.ba)/uvSpan;
    let metrePx = max(0.06,0.5*(length(dpdx(in.hullPos))+length(dpdy(in.hullPos))));
    let widthM = min(edgePx.x,edgePx.y)*metrePx;
    let lip = saturate(0.5+(1.45-widthM)/metrePx)*min(1.0,1.65/metrePx);
    let coatingBand = saturate(0.5+(5.5-widthM)/metrePx)*min(1.0,6.0/metrePx);
    let yardUV = in.vUv*790.0;
    let rowId = floor(yardUV.y/61.0);
    let run = vec2f(yardUV.x+plateHash(vec2f(rowId,5.7))*172.0,yardUV.y)/vec2f(164.0,61.0);
    let lot = plateHash(floor(run)+28.7);
    let blendRange = 1.0-smoothstep(15.0,70.0,metrePx);
    let grade = (lot-0.5)*blendRange;
    let lamina = finish.x+0.7*grade;
    let film = smoothstep(0.68,0.98,lot)*blendRange;
    // Re-sample the rolled stock at tool scale for longitudinal scratches
    // and uneven polishing. Use the existing filtered atlas to avoid aliasing.
    let mill = textureSample(map,mapSampler,in.vUv*vec2f(1.9,13.0)+vec2f(0.31,0.51)).r;
    let hairline = (mill-0.81)*(1.0-smoothstep(1.7,11.0,metrePx));
    let wear = smoothstep(0.18,0.93,0.68+hairline+0.56*lamina+0.16*finish.z);
    let exposed = lip*wear*smoothstep(0.25,0.98,aperture.x);
    let occluded = 1.0-dot(aperture,vec2f(0.62,0.38));
    let bare = smoothstep(0.34,0.85,U.metalness);
    let armour = U.hasNormalMap;
    let rolled = mix(vec3f(1.065,1.01,0.925),vec3f(0.88,1.0,1.065),bare);
    let anneal = mix(rolled,vec3f(1.32,1.05,0.78),0.52*film);
    let value = 1.02+0.34*grade+0.25*finish.x+0.19*hairline-0.30*finish.y;
    let oxide = (0.22*coatingBand+0.52*occluded)*(1.0-exposed);
    let substrate = diffuseColor.rgb*anneal*max(0.12,value-oxide) + vec3f(0.065,0.071,0.079)*bare*aperture.y;
    let nickel = vec3f(0.59,0.61,0.64)*(0.94+0.23*lamina);
    let stripped = saturate(0.84*exposed+0.25*finish.y*wear);
    let aft = smoothstep(3910.0,4470.0,in.hullPos.z)*smoothstep(0.36,0.68,U.metalness);
    let metal = mix(U.metalness,0.94,aft) + 0.089*lamina - 0.16*occluded;
    metalnessFactor = mix(metalnessFactor,mix(clamp(metal,0.08,0.97),0.985,stripped),armour);
    let toolRough = roughnessFactor - 0.035*aft + 0.17*lamina - 0.24*hairline
                    + 0.17*occluded + 0.07*film;
    roughnessFactor = mix(roughnessFactor,mix(clamp(toolRough,0.20,0.85),0.21,stripped),armour);
    diffuseColor = vec4f(mix(diffuseColor.rgb,mix(substrate,nickel,stripped),armour),diffuseColor.a);
    // Two slopes of the narrow, machined bevel. Its reflection moves with
    // eye and light instead of adding a permanently bright contour.
    let basis = getTangentFrame(-in.vViewPosition,nonPerturbedNormal,in.vColor.ba);
    let uDir = basis[0]*inverseSqrt(max(dot(basis[0],basis[0]),0.000001));
    let vDir = basis[1]*inverseSqrt(max(dot(basis[1],basis[1]),0.000001));
    let toward = select(vDir*sign(in.vColor.a-0.5),uDir*sign(in.vColor.b-0.5),edgePx.x<edgePx.y);
    let roll = getTangentFrame(-in.vViewPosition,nonPerturbedNormal,in.vUv);
    let slope = roll[0]*(0.027*grade+0.035*finish.x)+roll[1]*(0.13*hairline-0.047*lamina);
    normal = normalize(normal+armour*(slope+toward*(0.43*lip+0.082*coatingBand)));
  `,
  reflection: /* wgsl */`
    // Analytic shading of the reflected planet. Resolve its lit hemisphere
    // and limb from the real star and orbital radius, softened by roughness.
    let rho = max(U.hullPlanet.w,0.001);
    let axis = dot(nadir,R);
    let hit = axis - sqrt(max(0.0,axis*axis+rho*rho-1.0));
    let radial = (R*hit-nadir)/rho;
    let phase = smoothstep(-0.25,0.92,dot(toStar,radial));
    let limb = 1.0-smoothstep(0.0,0.32+blur,abs(axis-edge));
    let skyTint = mix(vec3f(0.61,0.86,1.26),vec3f(1.7,1.32,1.06),phase);
    radiance += U.hullFlux.rgb * (disk*skyTint*(0.7+phase) + limb*vec3f(0.58,0.79,1.12));
  `,
  lighting: /* wgsl */`
    // Keep the existing ambient exposure on the unlit side. Shape the
    // contrast with direct sunlight, bevel highlights and recessed shadow.
    let openSky = 0.22 + 0.78*pow(saturate(1.0-occluded),1.4);
    let key = sunlit*smoothstep(0.02,0.72,dot(nonPerturbedNormal,toStar));
    let mask = 0.68 + 0.32*aperture.x;
    let plateDiffuse = reflectedLight.directDiffuse*mask*(0.79+0.45*key) + reflectedLight.indirectDiffuse*openSky*0.79;
    let spec = reflectedLight.directSpecular*mask*(1.13+0.36*key) + reflectedLight.indirectSpecular*openSky*openSky;
    let peak = max(spec.r,max(spec.g,spec.b));
    // Roll off broad reflected highlights earlier than tiny machined edges.
    let shoulder = mix(0.24,0.105,stripped);
    let steel = spec * (1.04 / (1.0 + shoulder*max(0.0,peak-0.17)));
    var outgoingLight = plateDiffuse + steel + totalEmissiveRadiance;
  `
};

// Material codes match the named Blender slots. Dry-dock paint retains a
// broad diffuse response. Only exposed alloys get the low-roughness lobe.
export function finish(model,texture){
  const {plating,size,batches}=model;
  const pigment=new Uint8Array(plating.length),normal=new Uint8Array(plating.length);
  const finish=new Uint8Array(plating.length);
  for(let j=0;j<plating.length;j+=4){
    const x=plating[j]/127.5-1,y=plating[j+1]/127.5-1;
    normal[j]=plating[j];normal[j+1]=plating[j+1];
    normal[j+2]=Math.round(127.5*(1+Math.sqrt(Math.max(0,1-x*x-y*y))));
    pigment[j]=pigment[j+1]=pigment[j+2]=plating[j+2];
    finish[j+1]=plating[j+3];finish[j]=finish[j+2]=255;
    pigment[j+3]=normal[j+3]=finish[j+3]=255;
  }
  delete model.plating;
  const maps={map:texture(pigment,false,size),normalMap:texture(normal,false,size),roughnessMap:texture(finish,false,size)};
  const white={map:texture(Uint8Array.of(255,255,255,255),false,1)};
  return (i,shade)=>{
    const b=batches[i],tint=new T.Color('#'+b.base);
    const [metalness,roughness]=surfaceProfiles[b.name.slice(0,2)]??[b.metal,b.roughness];
    const mat=new T.MeshStandardMaterial({
      name:'天衡级 / '+b.name,...(b.texture?maps:white),vertexColors:true,
      color:b.emission?tint.clone().multiplyScalar(.1):tint,metalness,
      roughness:roughness*(b.texture?1.16:1),envMapIntensity:.85,
      emissive:b.emission?tint:0,emissiveIntensity:b.emission
    });
    webgpuPort('standard-material')?.(mat,true,{colorAlpha:true});
    shade.attach(mat,coating);
    return mat;
  };
}
