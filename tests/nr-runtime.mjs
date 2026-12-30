// CPU-only release and status checks. Never load a module in this test.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile,truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {identifyNR,nrLabel} from '../runtime/nr.mjs';
import {cinemaSettings,nrPercent,nrWorkload,parseEncore,passSetting} from '../runtime/encore.mjs';
import host from '../runtime/start.cjs';
import {readGraphicsSettings,writeGraphicsSettings,resolveQualityProfile} from '../engine/src/graphics-settings.js';
const dir=await mkdtemp(join(tmpdir(),'wjm-nr-'));
const dll=join(dir,'nvngx_dlssnr.dll');
try{
  const target=join(dir,'rtx40');
  await mkdir(join(target,'runtime'),{recursive:true});
  assert.equal(host.cinemaTarget(dir,[]),null);
  assert.throws(()=>host.cinemaTarget(dir,['--cinema']),/rtx40/);
  for(const f of ['wjm-space.exe','runtime/start.cjs','runtime/encore.node','runtime/wjm.node',
    'rtx-encore.asi','rtx-encore.jsonc','nvngx_dlssnr.dll'])await writeFile(join(target,f),'');
  assert.equal(host.cinemaTarget(dir,[]),null);
  await writeFile(join(dir,'cinema.local'),'rtx40');
  assert.equal(host.cinemaTarget(dir,[]),join(target,'wjm-space.exe'));
  assert.equal(host.cinemaTarget(dir,['--verify','--cinema']),join(target,'wjm-space.exe'));
  for(const arg of ['--verify','--standard','--noEncore','--nr=0'])
    assert.equal(host.cinemaTarget(dir,[arg]),null);
  assert.equal(host.cinemaTarget(target,['--cinema']),null);
  assert.equal(await identifyNR(dll),'missing');
  await writeFile(dll,'wrong DLL');
  assert.equal(await identifyNR(dll),'unverified');
  await truncate(dll,165840496);
  assert.equal(await identifyNR(dll),'unverified','size alone is not a valid runtime');
  const on={nrStatus:'active',nrShown:true};
  assert.equal(nrLabel(on,'missing'),'缺少 DLL');
  assert.equal(nrLabel(on,'unverified'),'文件未通过校验');
  assert.equal(nrLabel(on,'verified'),'运行中');
  assert.equal(nrLabel({...on,nrShown:false},'verified'),'待机');
  assert.equal(nrLabel({nrStatus:'create',nrCode:0xbad0000b},'verified'),'无法初始化 · 已回退');
  const report={schema:1,state:'running',process:{id:321,executable:'wjm-space.exe'},
    api:'d3d12',mod:{version:'2.8.0'},superResolution:{state:'active'},neuralRendering:{dllPresent:true,state:'active',network:'B'}};
  assert.equal(parseEncore({...report,superResolution:{state:'inactive'}},321).active,false);
  assert.equal(parseEncore({...report,superResolution:null},321).active,false);
  assert.equal(parseEncore(report,322),null,'ignore the previous process');
  assert.equal(parseEncore({...report,state:'stopped'},321),null);
  assert.equal(parseEncore(report,321).active,true);
  report.neuralRendering.state='waiting';
  assert.equal(parseEncore(report,321).active,false);
  report.neuralRendering.state='off';
  assert.equal(parseEncore(report,321).label,'关闭');
  report.neuralRendering={state:'active',network:'A',dllPresent:true};
  assert.equal(parseEncore(report,321).network,'A');
  const store=new Map();
  const text='\uFEFF{\r\n  // "nrPasses": 1,\r\n  "nrPasses": 2, // test\r\n  "nrStyle": 1\r\n}';
  for(const n of [1,2,3,4]){
    const adjusted=passSetting(text,n);
    assert.equal(passSetting(adjusted),n);
    assert.equal(passSetting(adjusted,2),text);
  }
  for(const invalid of [0,5,-1,1.5,'2',null])assert.throws(()=>passSetting(text,invalid));
  for(const invalid of ['{}','"nrPasses": 12,','"nrPasses": 2.5',text+'\n'+text])
    assert.throws(()=>passSetting(invalid));
  const config='\uFEFF{\r\n  // "nrEnabled": true,\r\n  "nrEnabled": false, // unplugged\r\n'+
    '  "nrResolution": "output",\r\n  "nrPlacement":"after-sr",\r\n  "nrResolutionScale": 67 // default\r\n}';
  assert.deepEqual(nrWorkload(config),{enabled:false,after:true,percent:100});
  const flight=nrWorkload(config,{enabled:true,percent:nrPercent(720,1440)});
  assert.deepEqual(nrWorkload(flight),{enabled:true,after:true,percent:50});
  assert.equal(flight,config.replace('false','true').replace('"output"','"custom"').replace('67 //','50 //'));
  assert.equal(nrWorkload(flight,{enabled:true,percent:50}),flight);
  let restore;
  nrWorkload(config,null,raw=>restore=raw);
  assert.deepEqual(restore,{mode:'output',scale:67});
  assert.equal(nrWorkload(flight,{enabled:false,restore}),config);
  assert.throws(()=>nrWorkload(config,{restore:{mode:'output',scale:0}}));
  assert.equal(nrWorkload(nrWorkload(flight,{percent:100})).percent,100);
  assert.equal(nrWorkload(nrWorkload(flight,{enabled:false})).enabled,false);
  assert.throws(()=>nrWorkload(config+config,{enabled:true}));
  assert.throws(()=>nrWorkload(config.replace('after-sr','before-sr'),{percent:50}));
  assert.throws(()=>nrWorkload(config.replace('nrEnabled','nrEnabled2').replace('false','null')));
  for(const percent of ['50',32,101,49.5,null])assert.throws(()=>nrWorkload(config,{percent}));
  assert.deepEqual([540,720,1080,1440,2160,4320].map(h=>nrPercent(720,h)),[100,100,67,50,33,33]);
  assert.throws(()=>nrPercent(720,0));
  const sample={nrPasses:2,nrIntensity:1,nrLocalTone:1,nrLocalStructure:2,nrStyle:1,
    nrEnabled:true,dlssNrPreset:'a',hotkey:'Ctrl+Alt+N'};
  for(let i=1;i<=4;i++)for(const field of ['Style','LocalTone','LocalStructure','Intensity'])
    sample['nrPass'+i+field]=field==='Style'?'natural':'inherit';
  const json=JSON.stringify(sample,null,2);
  const film=JSON.parse(cinemaSettings(json));
  assert.deepEqual([film.nrPasses,film.nrStyle,film.nrLocalStructure],[3,2,1.08]);
  assert.equal(film.nrPass2Style,'inherit');
  assert.deepEqual([film.nrIntensity,film.nrPass2Intensity,film.nrPass3Intensity,film.nrPass4Intensity],[2,1.30,0.86,0.56]);
  assert.deepEqual([film.nrPass2LocalStructure,film.nrPass3LocalStructure,film.nrPass4LocalStructure],[0.72,0.42,0.22]);
  const annotated='\uFEFF// "nrStyle": 1\r\n'+json.replaceAll('\n','\r\n');
  const updated=cinemaSettings(annotated);
  assert.equal(updated,'\uFEFF// "nrStyle": 1\r\n'+JSON.stringify(film,null,2).replaceAll('\n','\r\n'));
  assert.equal(cinemaSettings(updated),updated);
  assert.equal(film.hotkey,sample.hotkey);
  assert.equal(film.dlssNrPreset,'a');
  assert.throws(()=>cinemaSettings(text));
  assert.throws(()=>cinemaSettings(json+'\n"nrStyle": 1'));
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  writeGraphicsSettings({quality:'balanced'},storage);
  globalThis.wjm={qualityFirst:true};
  const defaults=readGraphicsSettings(storage);
  assert.equal(defaults.sharpness,15);
  writeGraphicsSettings({...defaults,sharpness:0},storage);
  assert.equal(readGraphicsSettings(storage).sharpness,0);
  assert.deepEqual([defaults.quality,defaults.fsr,defaults.adaptive],['ultra','native','off']);
  const profile=resolveQualityProfile(defaults);
  assert.equal(profile.liteClouds.steps,128);
  assert.equal(profile.sunCascades.resolution,2048);
  assert.deepEqual(profile.indirectLight,{stride:1,taps:10,traceSteps:64});
  const mixed=resolveQualityProfile({...defaults,overrides:{clouds:'balanced',terrain:'high'}});
  assert.equal(mixed.liteClouds.steps,80);
  assert.equal(mixed.sunCascades.resolution,2048);
  writeGraphicsSettings({quality:'performance'},storage);
  assert.equal(readGraphicsSettings(storage).quality,'performance');
  delete globalThis.wjm;
  assert.equal(readGraphicsSettings(storage).sharpness,55);
  assert.equal(readGraphicsSettings(storage).quality,'balanced');
  assert.equal(resolveQualityProfile(defaults).liteClouds.steps,96);
  console.log('NR runtime and status tests passed');
}finally{
  await rm(dir,{recursive:true,force:true});
}
