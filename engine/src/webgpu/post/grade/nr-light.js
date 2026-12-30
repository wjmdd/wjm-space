// Preserve scene radiometry through neural reconstruction. Both inputs are
// scene-linear, before glare, film, display transfer and interface rendering.
import { WgslPass } from '../wgsl-pass.js';
import { Vector2 } from 'three';

const code = /* wgsl */`
struct Params { shift: vec2f, look: f32, exposure: f32, highSun: f32, }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var ss: sampler;
@group(0) @binding(3) var nr: texture_2d<f32>;
@group(0) @binding(4) var sn: sampler;
struct Vertex { @builtin(position) pos: vec4f, @location(0) uv: vec2f, }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Vertex {
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Vertex(vec4f(p*2.0-1.0,0.0,1.0),vec2f(p.x,1.0-p.y));
}
const Y = vec3f(0.2126,0.7152,0.0722);
@fragment fn fs(in: Vertex) -> @location(0) vec4f {
  let uv=in.uv;
  let sampleNR=textureSampleLevel(nr,sn,uv,0.0);
  let image=max(sampleNR.rgb,vec3f(0.0));
  let pixel=1.0/vec2f(textureDimensions(scene,0));
  let reference=uv+u.shift*pixel;
  let anchor=max(textureSampleLevel(scene,ss,reference,0.0).rgb,vec3f(0.0));
  let y=dot(image,Y);
  let eps=0.00024;
  // Reconstruct only the low-frequency change of exposure and white
  // balance. An edge-aware estimate avoids copying jittered geometry.
  var diff=vec3f(0.0);
  var white=vec3f(0.0);
  var sum=0.0;
  var detail=0.0;
  for(var j=-2; j<=2; j++){
    for(var i=-2; i<=2; i++){
      let d=vec2f(f32(i),f32(j));
      let delta=d*pixel*1.55;
      let a=max(textureSampleLevel(scene,ss,reference+delta,0.0).rgb,vec3f(0.0));
      let b=max(textureSampleLevel(nr,sn,uv+delta,0.0).rgb,vec3f(0.0));
      let distance=log2((dot(b,Y)+eps)/(y+eps));
      let w=exp2(-0.35*dot(d,d)-0.87*distance*distance);
      // Compare chromaticities at similar scene luminance. Distant bright
      // neighbours must not tint a dark hull or the edge of a tree.
      let da=log2((dot(a,Y)+eps)/(dot(anchor,Y)+eps));
      white+=(a+eps)/(dot(a,Y)+eps)*w*exp2(-da*da);
      diff+=clamp(log2((a+eps)/(b+eps)),vec3f(-2.0),vec3f(2.0))*w;
      detail-=distance*w;
      sum+=w;
    }
  }
  let shift=diff/max(0.01,sum);
  let ev=dot(shift,Y);
  // Retain the full-frequency NR image. Re-anchor broad illumination and
  // neutral surfaces to the renderer without whitening coloured lighting.
  let gain=vec3f(0.96*ev)+1.03*(shift-vec3f(ev));
  let lit=image*exp2(gain);
  let l=dot(lit,Y);
  let chroma=lit-vec3f(l);
  let saturated=length(chroma)/(l+eps);
  var colour=lit+0.16*chroma*(1.0-smoothstep(0.33,0.95,saturated));
  let cinema=u.look>1.5;
  if(cinema){
    // Repeated stylisation sometimes paints neutral plates gold or turns
    // sun glints green. Bound only the excess hue drift, retaining NR luma.
    let expected=white/max(dot(white,Y),eps);
    let drift=colour-l*expected;
    let radius=0.12+0.09*length(expected-vec3f(1.0));
    colour=l*expected+drift*min(1.0,(l+eps)*radius/max(eps,length(drift)));
  }
  // Preserve the luminous cores which drive bloom on water and thrusters.
  // Do not amplify a solitary aliased subpixel from the raw input.
  let peak=smoothstep(0.88,4.0,l)*smoothstep(0.56,2.8,dot(anchor,Y));
  let light=mix(colour,max(colour,min(anchor,lit*1.85)),peak*0.85);
  // Expand the scene's middle range in stops and retain both toe and
  // shoulder. Detail comes from the resolved neural image, not raw geometry.
  let stops=log2(max(eps,l*u.exposure)/0.16);
  let roll=smoothstep(-6.0,-2.4,stops)*(1.0-smoothstep(2.4,5.5,stops));
  // Keep the broad contrast curve. A much smaller local term avoids
  // outlining every panel seam or leaf after several NR passes.
  let contrast=0.40*tanh(stops*0.61)+select(0.20,0.035,cinema)*tanh(2.3*detail/max(0.01,sum));
  var radiance=light*exp2(min(1.0,u.look)*roll*contrast);
  if(cinema){
    let shade=vec3f(-0.085,0.012,0.135)*(1.0-smoothstep(-2.6,0.3,stops));
    let sun=vec3f(0.075,0.004,-0.089)*smoothstep(-0.2,2.5,stops);
    let balance=vec3f(1.0)+roll*(shade+sun)*(1.0-smoothstep(0.3,1.1,saturated));
    radiance*=balance/dot(balance,Y);
    // Soften the daylight shoulder before metering and glare. A scalar
    // gain retains hue and the slope stays positive beyond the knee.
    let headroom=0.32*smoothstep(0.35,3.4,stops)+0.62*smoothstep(2.8,7.0,stops);
    radiance*=exp2(-u.highSun*headroom);
  }
  return vec4f(clamp(radiance,vec3f(0.0),vec3f(64000.0)),sampleNR.a);
}`;

export class NeuralLightPass {
  constructor(renderer) {
    this.uniforms={shift:{value:new Vector2()},look:{value:0},exposure:{value:1},highSun:{value:0},scene:{value:null},nr:{value:null}};
    this.pass=new WgslPass(renderer,{
      label:'NR / HDR lighting',code,layout:[['shift','vec2f'],['look','f32'],['exposure','f32'],['highSun','f32']],uniforms:this.uniforms,
      textures:{1:{uniform:'scene',kind:'2d',sampler:true},3:{uniform:'nr',kind:'2d',sampler:true}},
    });
  }
  render(scene,nr,shift,out,mode,exposure=1,highSun=0) {
    this.uniforms.shift.value.copy(shift);
    this.uniforms.look.value=mode-1;
    this.uniforms.exposure.value=exposure;
    this.uniforms.highSun.value=highSun;
    this.uniforms.scene.value=scene.texture;
    this.uniforms.nr.value=nr.texture;
    out.setSize(nr.width,nr.height);
    this.pass.render(out);
    return out;
  }
  dispose(){this.pass.dispose()}
}
