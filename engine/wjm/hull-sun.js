// The ground cascades span metres. A 10 km ship in orbit gets its own
// sun projection in ship-local metres, independent of the floating origin.
// Rotating a camera, translating or circling the ship reuses this map.
import * as T from 'three';

const width=4096,height=2048;
const vertex = /* wgsl */`
struct Projection { side: vec4f, up: vec4f, depth: vec4f }
@group(0) @binding(0) var<uniform> light: Projection;

@vertex fn castSun(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  let p = vec4f(pos, 1.0);
  return vec4f(dot(p,light.side)*2.0-1.0, 1.0-dot(p,light.up)*2.0, dot(p,light.depth), 1.0);
}`;

const shadows = /* wgsl */`
@group(2) @binding(13) var tHullDepth: texture_depth_2d;
@group(2) @binding(14) var sHullDepth: sampler_comparison;

// Fine brushed plate variation anchored to the hull. Cell boundaries are
// prefiltered by the pixel footprint before they influence the GGX lobe.
// The cut-outs and the major plates remain those from the model's normal map.
fn plateHash(id: vec2f) -> f32 {
  var h=fract(vec3f(id.xyx)*vec3f(0.1031,0.11369,0.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
fn plateFinish(p: vec3f) -> vec3f {
  let dx=dpdx(p);
  let dy=dpdy(p);
  let axis=abs(cross(dx,dy));
  let zy=axis.x > axis.y;
  let face=select(p.zx,p.zy,zy);
  let uv=select(face,p.xy,axis.z>max(axis.x,axis.y));
  let footprint=vec2f(length(vec2f(dpdx(uv.x),dpdy(uv.x))),length(vec2f(dpdx(uv.y),dpdy(uv.y))));
  let fade=1.0-smoothstep(5.0,18.0,max(footprint.x,footprint.y));
  let row=floor((uv.y+7.3)/27.0);
  let seed=plateHash(vec2f(row,38.0));
  let span=vec2f(52.0+58.0*seed,27.0);
  let coord=(uv+vec2f(813.0*seed,7.3))/span;
  let tile=floor(coord);
  let polish=plateHash(tile);
  let edge=(0.5-abs(fract(coord)-0.5))*span;
  let seam=clamp((0.18+0.46*footprint-edge)/max(footprint,vec2f(0.24)),vec2f(0.0),vec2f(1.0));
  let cut=max(seam.x,seam.y)*smoothstep(0.05,0.55,polish);
  let grain=plateHash(floor(uv*vec2f(0.05,0.7)))-0.5;
  let close=1.0-smoothstep(0.32,2.7,footprint.y);
  return vec3f((polish-0.5)*fade,cut*fade,grain*close);
}

fn hullSunlight(pos: vec3f, NoL: f32) -> f32 {
  let p = vec4f(pos,1.0);
  let uv = vec2f(dot(p,U.hullSide), dot(p,U.hullUp));
  let depth = dot(p,U.hullDepth) - (0.23 + 0.65*(1.0-NoL))*length(U.hullDepth.xyz);
  let step = vec2f(0.68) / vec2f(textureDimensions(tHullDepth));
  let a = textureSampleCompareLevel(tHullDepth,sHullDepth,uv-step,depth);
  let b = textureSampleCompareLevel(tHullDepth,sHullDepth,uv+step,depth);
  let c = textureSampleCompareLevel(tHullDepth,sHullDepth,uv+step*vec2f(1.0,-1.0),depth);
  let d = textureSampleCompareLevel(tHullDepth,sHullDepth,uv+step*vec2f(-1.0,1.0),depth);
  return (a+b+c+d)*0.25*U.hullSun.w;
}`;

const bounce = /* wgsl */`
  // Approximate the planet as a finite disk in the specular lobe. Its
  // angular size, phase and direction come from the live simulation.
  let nadir = (frame.viewMatrix * vec4f(U.hullPlanet.xyz,0.0)).xyz;
  let R = reflect(-geometryViewDir,geometryNormal);
  let blur = 0.018 + 0.55 * material.roughness * material.roughness;
  let edge = U.hullFlux.w;
  let disk = smoothstep(edge-blur,edge+blur,dot(R,nadir));
  let skyWrap = saturate((dot(nadir,geometryNormal)+0.42)*0.70);
  iblIrradiance += U.hullFlux.rgb * (3.14 * skyWrap);
  radiance += U.hullFlux.rgb * (disk + 0.065*skyWrap);
`;

function replace(source,needle,subst){
  if(!source.includes(needle))throw Error('Missing carrier material hook '+needle);
  return source.replaceAll(needle,subst);
}

export class HullSun {
  constructor(geometry){
    this.geometry=geometry;
    this.bounds=new T.Box3();
    for(const g of geometry)this.bounds.union(g.boundingBox);
    this.center=this.bounds.getCenter(new T.Vector3());
    this.extent=this.bounds.getSize(new T.Vector3()).multiplyScalar(.5);
    this.direction=new T.Vector3();
    this.sun=new T.Vector3();
    this.nadir=new T.Vector3();
    this.inverse=new T.Quaternion();
    this.side=new T.Vector3();
    this.up=new T.Vector3();
    this.z=new T.Vector3();
    this.matrix=new Float32Array(12);
    this.last={passes:0,coverage:1,planet:0};
    this.texture=new T.Texture();
    this.texture.isHullShadow=true;
    this.texture.isDepthTexture=true;
    this.texture.magFilter=this.texture.minFilter=T.LinearFilter;
    this.texture.generateMipmaps=false;
    this.materials=[];
    this.fields={hullSide:new T.Vector4(),hullUp:new T.Vector4(),hullDepth:new T.Vector4(),
      hullSun:new T.Vector4(),hullPlanet:new T.Vector4(),hullFlux:new T.Vector4()};
  }

  attach(material,coating=null){
    const world=material.userData.wgslWorld;
    if(!world)return;
    const layout=Object.keys(this.fields).map(k=>[k,'vec4f']);
    let code=world.code;
    const tail='}\n@group(2) @binding(0) var<uniform> U: StandardUniforms;';
    code=replace(code,tail,layout.map(([k])=>'  '+k+': vec4f,').join('\n')+'\n'+tail+shadows);
    code=replace(code,'@location(5) vUv: vec2f,','@location(5) vUv: vec2f,\n  @location(6) hullPos: vec3f,');
    code=replace(code,'out.vViewPosition = -mvPosition.xyz;','out.vViewPosition = -mvPosition.xyz;\n  out.hullPos = transformed;');
    code=replace(code,'diffuseColor *= in.vColor;',`
      let aperture = clamp(in.vColor.rg,vec2f(0.0),vec2f(1.0));
      let finish = plateFinish(in.hullPos);
      let plate = 1.0 + finish.x*0.104 - finish.y*0.14 + finish.z*0.068;
      diffuseColor = vec4f(diffuseColor.rgb * plate, diffuseColor.a);`);
    code=replace(code,'material.roughness = max(roughnessFactor, 0.045);',`
      let roughPlate = roughnessFactor + 0.046*finish.x + 0.057*finish.y + 0.026*finish.z;
      material.roughness = max(roughPlate, 0.045);`);
    code=replace(code,'var directLight: IncidentLight;',`
      let toStar = (frame.viewMatrix * vec4f(U.hullSun.xyz,0.0)).xyz;
      let sunlit = hullSunlight(in.hullPos, saturate(dot(nonPerturbedNormal,toStar)));
      var directLight: IncidentLight;`);
    code=replace(code,'directLight = getDirectionalLightInfo(directionalLight);',`
      directLight = getDirectionalLightInfo(directionalLight);
      if (dot(directLight.direction,toStar) > 0.999) {
        directLight.color *= sunlit;
      }`);
    if(coating)code=replace(code,'var material: PhysicalMaterial;',coating.surface+'\n  var material: PhysicalMaterial;');
    code=replace(code,'RE_Indirect(irradiance, iblIrradiance, radiance,',bounce+(coating?.reflection??'')+'  RE_Indirect(irradiance, iblIrradiance, radiance,');
    for(const [name,value] of Object.entries(this.fields))world.uniforms[name]={value};
    world.uniforms.hullMap={value:this.texture};
    Object.defineProperties(world,{
      layout:{value:[...world.layout,...layout]},
      textures:{value:[...world.textures,{binding:13,uniform:'hullMap',sampleType:'depth',sampler:{binding:14,compare:'less-equal'}}]}
    });
    code=replace(code,'var outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',coating?.lighting??`
      // Two local visibility integrals soften light under overhangs and in
      // narrow slots. The sun itself uses dynamic occlusion, never baked light.
      let openSky = 0.58 + 0.24*aperture.x + 0.18*aperture.y;
      let mask = 0.86 + 0.14*aperture.x;
      let plateDiffuse = reflectedLight.directDiffuse*mask + reflectedLight.indirectDiffuse*openSky;
      let plateSpecular = reflectedLight.directSpecular*mask + reflectedLight.indirectSpecular*openSky;
      // Keep the narrow stellar glints in HDR. Roll off only the hottest
      // reflections so a long, continuous metal plate keeps its seams.
      let specPeak = max(plateSpecular.r,max(plateSpecular.g,plateSpecular.b));
      let steel = plateSpecular * (0.48 / (1.0 + 0.18 * specPeak));
      var outgoingLight = plateDiffuse * 0.68 + steel + totalEmissiveRadiance;`);
    world.code=code;
    this.materials.push(material);
  }

  init(device){
    const B=GPUBufferUsage,D=GPUTextureUsage;
    // The middle tier retains the hull, galleries and shell. Small deck
    // fixtures still receive shadows and have local baked occlusion.
    const elements=g=>g.userData.levels?.[1]??g.index.count;
    const vertices=new Float32Array(3*this.geometry.reduce((n,g)=>n+elements(g),0));
    let at=0;
    for(const g of this.geometry){
      const p=g.attributes.position.array;
      for(const i of g.index.array.subarray(0,elements(g))){
        vertices[at++]=p[3*i];vertices[at++]=p[3*i+1];vertices[at++]=p[3*i+2];
      }
    }
    this.count=at/3;
    this.positions=device.createBuffer({label:'Titanium shadow mesh',size:vertices.byteLength,usage:B.VERTEX|B.COPY_DST});
    device.queue.writeBuffer(this.positions,0,vertices);
    this.uniform=device.createBuffer({label:'Titanium solar projection',size:this.matrix.byteLength,usage:B.UNIFORM|B.COPY_DST});
    const shader=device.createShaderModule({label:'Titanium sunlight',code:vertex});
    this.pipeline=device.createRenderPipeline({
      label:'Titanium / sun depth',layout:'auto',
      vertex:{module:shader,entryPoint:'castSun',buffers:[{arrayStride:12,attributes:[{format:'float32x3',offset:0,shaderLocation:0}]}]},
      primitive:{topology:'triangle-list',cullMode:'none'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less',depthBias:3,depthBiasSlopeScale:1.25,depthBiasClamp:.001}
    });
    this.group=device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.uniform}}]});
    this.texture.texture=device.createTexture({label:'Titanium solar occlusion',size:[width,height,1],format:'depth32float',usage:D.RENDER_ATTACHMENT|D.TEXTURE_BINDING});
    this.view=this.texture.texture.createView();
  }

  row(dir,vec,index){
    const e=this.extent;
    const scale=.5/(Math.abs(dir.x)*e.x+Math.abs(dir.y)*e.y+Math.abs(dir.z)*e.z+24);
    vec.set(dir.x*scale,dir.y*scale,dir.z*scale,.5-dir.dot(this.center)*scale).toArray(this.matrix,index);
  }

  update(device,rotation,lighting,radiance,body,pos){
    if(!this.pipeline)this.init(device);
    const u=this.fields;
    const star=lighting.keyDirectionWorld;
    const local=this.sun.copy(star).applyQuaternion(this.inverse.copy(rotation).invert()).normalize();
    const nadir=this.nadir.set(0,-1,0);
    let radius=0,visible=1,energy=0;
    if(body){
      const distance=nadir.subVectors(body.posUniv,pos).length();
      nadir.normalize();
      radius=Math.min(1,body.R/Math.max(1,distance));
      const limb=Math.sqrt(Math.max(0,1-radius*radius));
      const phase=-nadir.dot(star);
      visible=T.MathUtils.smoothstep(phase+limb,-.008,.008);
      energy=radius*radius*T.MathUtils.smoothstep(phase,-.45,.84)*Math.min(1,lighting.keyIntensity/4);
    }
    u.hullSun.set(star.x,star.y,star.z,visible);
    u.hullPlanet.set(nadir.x,nadir.y,nadir.z,radius);
    u.hullFlux.set(.095*energy,.15*energy,.23*energy,Math.sqrt(1-radius*radius));
    this.last.coverage=visible;this.last.planet=energy;
    const env=radiance.outdoorEnvironment||radiance.spaceEnvironment;
    for(const mat of this.materials)mat.envMap=env?.isPMREMTexture?env:null;
    // Sub-texel angular tolerance, shared by all the hull's materials.
    if(this.direction.distanceToSquared(local)<4e-8)return;
    this.direction.copy(local);
    const z=this.z.copy(local).negate();
    const x=this.side.set(0,0,1).projectOnPlane(z);
    if(x.lengthSq()<1e-7)x.set(1,0,0).projectOnPlane(z);
    x.normalize();
    this.up.crossVectors(z,x).normalize();
    this.row(x,u.hullSide,0);this.row(this.up,u.hullUp,4);this.row(z,u.hullDepth,8);
    device.queue.writeBuffer(this.uniform,0,this.matrix);
    const enc=device.createCommandEncoder({label:'Titanium sunlight'});
    const pass=enc.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:this.view,depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:1}});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.group);pass.setVertexBuffer(0,this.positions);
    pass.draw(this.count);pass.end();
    device.queue.submit([enc.finish()]);
    ++this.last.passes;
  }
}
