import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';

// Pin the exact distributor builds checked with Windows Authenticode. We do
// not accept renamed SR/RR, modified variants or an arbitrary search path.
const releases=new Map([
  [165840496,'e16bcf15e16e13f527491cdf7845b2fe6521a738d8f7c9c721866a8496e1fc8e'], // 310.8.0
  [266424944,'2bc19bc09a7b89dd44f73e2ac0108fcc586e2154bdd0830f242f4f040e28789f'], // 310.9.16
]);
export async function identifyNR(path){
  try{
    const info=await lstat(path);
    const expected=releases.get(info.size);
    if(!info.isFile()||!expected)return 'unverified';
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(path,{highWaterMark:1048576}))hash.update(chunk);
    return hash.digest('hex')===expected?'verified':'unverified';
  }catch(e){return e.code==='ENOENT'?'missing':'unverified'}
}
const labels={missing:'缺少 DLL',unverified:'文件未通过校验',off:'关闭',ready:'已就绪',active:'运行中',
  core:'NGX 接口不可用',device:'设备不支持',memory:'显存分配失败',params:'参数初始化失败',
  create:'初始化失败',evaluate:'推理失败',driver:'需要更新驱动',unsupported:'设备不支持'};
export function nrLabel(s,check){
  if(check!=='verified')return labels[check];
  if(s.nrStatus==='active'&&!s.nrShown)return '待机';
  if(s.nrStatus==='create'&&s.nrCode===0xbad0000b)return '无法初始化 · 已回退';
  return labels[s.nrStatus]??'不可用';
}
