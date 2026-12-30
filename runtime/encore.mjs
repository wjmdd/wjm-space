// The community graphics plug-in is only installed in a separate test copy.
// No path lookup or downloads. The original EXE uses its own NGX integration.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createReadStream,existsSync,lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {identifyNR} from './nr.mjs';
const binary=new URL('../rtx-encore.asi',import.meta.url);
const model=new URL('../nvngx_dlssnr.dll',import.meta.url);
const host=new URL('encore.node',import.meta.url);
const report=new URL('../rtx-encore-logs/rtx-encore-status.json',import.meta.url);
const settings=fileURLToPath(new URL('../rtx-encore.jsonc',import.meta.url));
// The shipped JSONC has one setting per line. Preserve its comments, BOM,
// newlines, hotkeys and every unrelated setting verbatim.
export function passSetting(text,value){
  const fields=[...text.matchAll(/^[ \t]*"nrPasses"[ \t]*:[ \t]*([1-4])(?=[ \t]*(?:,|$|\/\/))/gm)];
  if(fields.length!==1)throw Error('Unknown RTX Encore pass configuration');
  const field=fields[0];
  if(value===undefined)return Number(field[1]);
  if(!Number.isInteger(value)||value<1||value>4)throw RangeError('NR pass count');
  const at=field.index+field[0].length-1;
  return text.slice(0,at)+value+text.slice(at+1);
}
// Edit only the four independent workload fields of the known 2.8 layout.
// Never quantize a user's custom values, change the SR scale, or rewrite
// the rest of the JSONC as JSON. Resolution is relative to the final output.
export function nrWorkload(text,edit,remember){
  const pattern=/^([ \t]*"(nrEnabled|nrPlacement|nrResolution|nrResolutionScale)"[ \t]*:[ \t]*)(true|false|"[a-z-]+"|\d+)(?=[ \t]*(?:,|$|\/\/))/gm;
  const fields=new Map();
  for(const [, ,key,raw] of text.matchAll(pattern)){
    if(fields.has(key))throw Error('Duplicate RTX Encore option '+key);
    fields.set(key,JSON.parse(raw));
  }
  const mode=fields.get('nrResolution'), percent=fields.get('nrResolutionScale');
  if(fields.size!==4||typeof fields.get('nrEnabled')!=='boolean'||
      typeof mode!=='string'||typeof fields.get('nrPlacement')!=='string'||
      !Number.isInteger(percent)||percent<33||percent>100)
    throw Error('Unsupported RTX Encore workload configuration');
  const enabled=fields.get('nrEnabled'),after=fields.get('nrPlacement')==='after-sr';
  if(remember)remember({mode,scale:percent});
  if(!edit)return {enabled,after,percent:!after?null:mode==='output'?100:mode==='custom'?percent:null};
  if(edit.enabled!==undefined){
    if(typeof edit.enabled!=='boolean')throw TypeError('NR enabled');
    fields.set('nrEnabled',edit.enabled);
  }
  // A switch back to output size must also put back the dormant custom
  // percentage. A custom 100% choice is distinct from output in Encore.
  if(edit.restore!==undefined){
    const {mode,scale}=edit.restore;
    if(!after||!['custom','output'].includes(mode)||!Number.isInteger(scale)||scale<33||scale>100)
      throw RangeError('Invalid NR resolution backup');
    fields.set('nrResolution',mode);
    fields.set('nrResolutionScale',scale);
  }else if(edit.percent!==undefined){
    if(!after)throw Error('Select After-SR first');
    if(!Number.isInteger(edit.percent)||edit.percent<33||edit.percent>100)throw RangeError('NR scale');
    fields.set('nrResolution',edit.percent===100?'output':'custom');
    if(edit.percent!==100)fields.set('nrResolutionScale',edit.percent);
  }
  return text.replace(pattern,(_,label,key)=>label+JSON.stringify(fields.get(key)));
}
export function nrPercent(target,outputHeight){
  if(!Number.isInteger(outputHeight)||outputHeight<1||!Number.isInteger(target)||target<0)
    throw RangeError('NR dimensions');
  return target?Math.min(100,Math.max(33,Math.round(target*100/outputHeight))):100;
}
// Keep the cinematic network style throughout. Fade structural enhancement
// faster than intensity so later passes don't keep outlining fine edges.
export function cinemaSettings(text){
  const values=new Map(Object.entries({
    nrStyle:2,nrIntensity:2,nrLocalTone:1.64,nrLocalStructure:1.08
  }));
  const layers=[
    ['inherit','inherit','inherit'],
    [1.30,0.28,0.72],
    [0.86,0.08,0.42],
    [0.56,0,0.22]
  ];
  layers.forEach(([intensity,tone,structure],i)=>{
    const prefix='nrPass'+(i+1);
    values.set(prefix+'Style','inherit');
    values.set(prefix+'Intensity',intensity);
    values.set(prefix+'LocalTone',tone);
    values.set(prefix+'LocalStructure',structure);
  });
  const found=new Set();
  const result=passSetting(text,3).replace(/^([ \t]*"(nr\w+)"[ \t]*:[ \t]*)("[a-z-]+"|\d+(?:\.\d+)?)(?=[ \t]*(?:,|$|\/\/))/gm,
    (all,prefix,key)=>{
      if(!values.has(key))return all;
      if(found.has(key))throw Error('Duplicate RTX Encore setting '+key);
      found.add(key);
      return prefix+JSON.stringify(values.get(key));
    });
  if(found.size!==values.size)throw Error('Incomplete RTX Encore cinematic settings');
  return result;
}
function readConfig(){
  const s=lstatSync(settings);
  if(!s.isFile()||s.size>262144)throw Error('Unexpected RTX Encore settings file');
  return readFileSync(settings,'utf8');
}
const sha256='c13b974956c9d56509f9d8f554f524e5ec86038f8a33606884bcf2755564b97d';
const labels={off:'关闭',waiting:'准备中',inactive:'待机',failed:'未生效',error:'未生效',unsupported:'不支持'};
export function parseEncore(data,pid=process.pid){
  if(data?.schema!==1||data.process?.id!==pid||data.process?.executable?.toLowerCase()!=='wjm-space.exe'||
      data.state!=='running'||data.mod?.version!=='2.8.0'||data.api!=='d3d12')return null;
  const nr=data.neuralRendering;
  if(!nr?.dllPresent)return {active:false,label:'缺少 DLL'};
  if(nr.state==='active'&&['A','B'].includes(nr.network)){
    // The local three-pass preset runs after SR. A stale network name alone
    // cannot indicate an active render path during a display mode change.
    if(data.superResolution?.state!=='active')return {active:false,label:'等待重建'};
    return {active:true,label:'运行中 · '+nr.network,network:nr.network};
  }
  return {active:false,label:labels[nr.state]??'状态未知'};
}
export const encore={
  installed:existsSync(host),loaded:false,label:'未加载',active:false,
  passes:null,workload:null,
  syncConfig(text){
    this.passes=passSetting(text);
    this.resolution=null;
    try{this.workload=nrWorkload(text,null,value=>this.resolution=value)}catch{this.workload=null}
    this.configVersion=(this.configVersion??0)+1;
  },
  setWorkload(edit){
    return this.updateConfig(text=>{
      const next=nrWorkload(text,edit);
      return edit.passes===undefined?next:passSetting(next,edit.passes);
    });
  },
  setPasses(value){return this.updateConfig(text=>passSetting(text,value))},
  resetCinema(){return this.updateConfig(cinemaSettings)},
  updateConfig(update){
    if(!this.loaded||!this.passes)return false;
    const tmp=settings+'.'+process.pid+'.tmp';
    let created=false;
    try{
      const original=readConfig();
      const next=update(original);
      const value=passSetting(next);
      if(next!==original){
        writeFileSync(tmp,next,{flag:'wx'});
        created=true;
        if(readConfig()!==original)throw Error('Settings changed outside the game');
        renameSync(tmp,settings);
        created=false;
      }
      this.syncConfig(next);
      console.log('[encore] configured passes',value,JSON.stringify(this.workload));
      return true;
    }catch(e){
      if(created)try{unlinkSync(tmp)}catch{}
      console.warn('[encore] pass configuration unchanged',e.message);
      return false;
    }
  },
  async load(){
    if(!this.installed)return;
    if(process.argv.includes('--noEncore')||process.argv.includes('--nr=0')){
      this.label=labels.off;
      return;
    }
    try{
      const info=await lstat(binary);
      if(!info.isFile()||info.size!==56479232)throw Error('Wrong plug-in size');
      const hash=createHash('sha256');
      for await(const chunk of createReadStream(binary,{highWaterMark:1024*1024}))hash.update(chunk);
      if(hash.digest('hex')!==sha256)throw Error('RTX Encore 2.8.0 plug-in hash mismatch');
      this.check=await identifyNR(model);
      if(this.check!=='verified')throw Error('Missing or unrecognized NVIDIA runtime');
      createRequire(import.meta.url)('./encore.node');
      this.loaded=true;
      this.label='准备中';
      try{
        this.syncConfig(readConfig());
        console.log('[encore] startup passes',this.passes);
      }catch(e){console.warn('[encore] pass selector unavailable',e.message)}
      console.log('[encore] 2.8.0 loaded, native NR disabled');
    }catch(e){
      this.label='加载失败';
      console.warn('[encore] falling back to game SR and FG',e.message);
    }
  },
  async poll(){
    if(!this.loaded||this.reading)return;
    this.reading=true;
    let next;
    try{
      const info=await lstat(report);
      if(info.isFile()&&info.size<=65536)next=parseEncore(JSON.parse(await readFile(report,'utf8')));
      // The plug-in's own hotkey and menu may have changed the file. A
      // pending asynchronous read must not undo an in-game change.
      const version=this.configVersion;
      const cfg=await lstat(settings);
      if(cfg.isFile()&&cfg.size<=262144&&cfg.mtimeMs!==this.lastModified){
        const text=await readFile(settings,'utf8');
        if(version===this.configVersion){
          this.syncConfig(text);
          this.lastModified=cfg.mtimeMs;
        }
      }
    }catch{/* Initial startup and atomic status updates can briefly leave no file. */}
    finally{this.reading=false}
    // RTX Encore updates the status on transitions, not at every frame.
    if(!next)next={active:false,label:'等待状态'};
    if(next.label!==this.label)console.log('[encore] NR',next.label);
    this.active=next.active;
    this.label=next.label;
  }
};
