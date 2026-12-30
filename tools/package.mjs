// Make an offline, self-contained, Windows x64 INTERNAL test build. The
// source tree contains five junctions. Never copy a link to the output.
import {existsSync,readFileSync,writeFileSync,lstatSync,readdirSync,mkdirSync,copyFileSync,renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,dirname} from 'node:path';
import {hash} from 'node:crypto';
import assert from 'node:assert/strict';
const base=fileURLToPath(new URL('../',import.meta.url));
const out=join(base,'dist','wjm-space');
const verify=process.argv.includes('--validate');
const manifest=join(out,'manifest.json');
const id='wjm-space-win64-internal-1';
const rootDlls=['nvngx_dlss','nvngx_dlssg','sl.common','sl.dlss','sl.dlss_g','sl.interposer','sl.pcl','sl.reflex'].map(k=>k+'.dll');
const modules=['@napi-rs/canvas','@napi-rs/canvas-win32-x64-msvc','node-web-audio-api','happy-dom','entities','whatwg-mimetype','webidl-conversions','ws','caller','buffer-image-size','fflate','fake-indexeddb'];
const roots=['wjm-space.exe',...rootDlls,'runtime/wjm.node','runtime/dxcompiler.dll','data/dx12','licenses',
  'runtime/start.cjs','runtime/package.json','engine/src','engine/wjm','engine/assets','engine/worlds','engine/vendor','engine/index.html','engine/style.css',
  'engine/LICENSE','engine/THIRD_PARTY_NOTICES.md','engine/package.json','engine/node_modules/three','engine/node_modules/meshoptimizer',
  ...modules.map(m=>'runtime/node_modules/'+m),
  ...readdirSync(join(base,'runtime')).filter(n=>n.endsWith('.mjs')&&!['check.mjs','pack.mjs'].includes(n)).map(n=>'runtime/'+n),
  ...readdirSync(join(base,'tests')).filter(n=>n.endsWith('.mjs')&&n!=='direct-present.mjs').map(n=>'tests/'+n),
  'docs/ASSETS.md','README.md','LICENSE'];
// Older local test bundles may also have the private inventory and review.
for(const file of ['docs/Blender与Steam发行评估.md','docs/audit']){
  if(existsSync(join(out,file))&&existsSync(join(base,file)))roots.push(file);
}
const filter=name=>!(/\.d\.[cm]?ts$|\.map$|\.test\.js$|\.pdb$|\/\.git($|\/)|\/\.DS_Store$/i.test(name)||
  name.startsWith('engine/assets/audio/')&&!/^engine\/assets\/audio\/sfx(\/|$)/.test(name)||
  name.includes('happy-dom/src')||
  name.startsWith('engine/node_modules/three/examples/')&&!name.startsWith('engine/node_modules/three/examples/jsm')||
  name.startsWith('runtime/node_modules/node-web-audio-api/')&&name.endsWith('.node')&&!name.endsWith('win32-x64-msvc.node'));
const used=new Map();
let updated=0;
function allowed(name){
  assert(!/(^|\/)nvngx_dlssnr\.dll$/i.test(name),'External NR runtime cannot be packaged');
  assert(/^[^:\\]*$/.test(name)&&!name.split('/').some(x=>x===''||x==='.'||x==='..'),name);
  assert(!/\.(?:mp3|m4a|wav|aac|wma|mid|webm|mp4)$/i.test(name),name);
  if(/\.(?:ogg|flac)$/i.test(name))assert(name.startsWith('engine/assets/audio/sfx/'),name);
  if(/\.exe$/i.test(name))assert.equal(name,'wjm-space.exe');
}
function ordinaryDir(p){
  if(!existsSync(p))mkdirSync(p);
  const item=lstatSync(p);assert(!item.isSymbolicLink()&&item.isDirectory(),p);
}
function enumerate(name,top=false){
  if(!filter(name))return;
  const src=join(base,name);
  const s=lstatSync(src);
  if(s.isSymbolicLink())assert(top&&['engine/assets','engine/worlds','engine/vendor','engine/node_modules/meshoptimizer','engine/node_modules/three'].includes(name),name);
  if(s.isDirectory()||s.isSymbolicLink()){
    for(const child of readdirSync(src).sort())enumerate(name+'/'+child);
    return;
  }
  allowed(name);assert(s.isFile()&&!used.has(name),name);
  const digest=hash('sha256',readFileSync(src));
  const dst=join(out,name);
  let parent=out;
  for(const directory of name.split('/').slice(0,-1)){
    parent=join(parent,directory);ordinaryDir(parent);
  }
  if(existsSync(dst))assert(lstatSync(dst).isFile(),dst);
  if(!existsSync(dst)||digest!==hash('sha256',readFileSync(dst))){
    const tmp=dst+'.'+process.pid+'.tmp';
    copyFileSync(src,tmp,1);renameSync(tmp,dst);updated++;
  }
  used.set(name,{name,bytes:s.size,sha256:digest});
}
function inspect(dir,prefix=''){
  for(const f of readdirSync(dir,{withFileTypes:true})){
    const file=prefix+f.name;
    assert(!f.isSymbolicLink(),'unexpected link '+file);
    if(f.isDirectory())inspect(join(dir,f.name),file+'/');
    else if(file!=='manifest.json'&&!file.startsWith('artifacts/'))assert(used.has(file),'extra file '+file);
  }
}
if(!verify){
  ordinaryDir(join(base,'dist'));ordinaryDir(out);
  if(existsSync(manifest))assert.equal(JSON.parse(readFileSync(manifest)).id,id);
  for(const root of roots)enumerate(root,true);
  inspect(out);
  const tmp=manifest+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify({id,scope:'Local development and rights review only. Not cleared for distribution.',files:[...used.values()]},null,2)+'\n',{flag:'wx'});
  renameSync(tmp,manifest);
  console.log('Updated',updated,'files in',out);
}
const data=JSON.parse(readFileSync(manifest));assert.equal(data.id,id);used.clear();
let bytes=0,sfx=0;
for(const entry of data.files){
  const {name}=entry;allowed(name);assert(!used.has(name));used.set(name,entry);
  const dst=join(out,name);
  assert(lstatSync(dst).isFile(),dst);
  const contents=readFileSync(dst);
  assert.equal(contents.length,entry.bytes,name);
  assert.equal(hash('sha256',contents),entry.sha256,name);
  bytes+=entry.bytes;if(/\.(ogg|flac)$/i.test(name))sfx++;
}
inspect(out);
assert.equal(sfx,31);
for(const name of ['wjm-space.exe',...rootDlls,'runtime/wjm.node','docs/ASSETS.md'])assert(used.has(name),name);
const exportsFound=['wjm','maps','ao'].filter(ext=>used.has('engine/wjm/titanium.'+ext));
assert(used.has('engine/wjm/tianheng.wjm'),'Missing TH-07');
assert(used.has('engine/wjm/th07-surfaces.json'),'Missing TH-07 material profiles');
assert.ok(!exportsFound.length||exportsFound.length===3,'Incomplete local carrier export');
console.log('Verified',used.size,'files',Math.round(bytes/1048576),'MiB,',sfx,'sound effects. No junctions. Internal only.');
