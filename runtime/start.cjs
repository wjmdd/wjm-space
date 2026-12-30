const fs=require('node:fs');
const path=require('node:path');

// The local cinema install has its own DLL search directory. In particular,
// never load two different graphics integrations in the same process.
function cinemaTarget(root,args){
  if(args.includes('--standard')||args.includes('--noEncore')||args.includes('--nr=0')
    ||fs.existsSync(path.join(root,'runtime','encore.node')))return null;
  const explicit=args.includes('--cinema');
  if(!explicit&&(args.includes('--verify')||!fs.existsSync(path.join(root,'cinema.local'))))return null;
  const dir=path.join(root,'rtx40');
  const required=['wjm-space.exe','runtime/start.cjs','runtime/encore.node','runtime/wjm.node',
    'rtx-encore.asi','rtx-encore.jsonc','nvngx_dlssnr.dll'];
  if(required.some(f=>!fs.existsSync(path.join(dir,f)))){
    if(explicit)throw Error('缺少本机电影画质版文件，请检查 rtx40 文件夹');
    console.warn('Local cinema install incomplete, starting standard renderer');
    return null;
  }
  return path.join(dir,'wjm-space.exe');
}
exports.cinemaTarget=cinemaTarget;
exports.start=async profile=>{
  const mod=require('node:module');
  const args=process.argv.slice(1);
  if(args[0]===process.execPath)args.shift();
  const target=cinemaTarget(path.dirname(process.execPath),args);
  if(target){
    const testing=args.includes('--verify');
    const child=require('node:child_process').spawn(target,args,{cwd:path.dirname(target),
      stdio:'ignore',windowsHide:testing&&!args.includes('--visible')});
    await new Promise((resolve,reject)=>{
      child.once('error',reject);
      if(testing)child.once('exit',code=>{process.exitCode=code??1;resolve()});
      else child.once('spawn',()=>{child.unref();resolve()});
    });
    return;
  }
  mod.enableCompileCache(path.join(profile,'scripts'));
  if(fs.existsSync(path.join(__dirname,'encore.node'))){
    const {encore}=await import('./encore.mjs');
    await encore.load();
  }
  const {run}=await import('./main.mjs');
  return run(profile);
};
