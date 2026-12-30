// Deterministic leaf atlases are costly to generate on the approach to a
// forest. Read and populate the cache in the same leaf worker, never in
// the flight loop. Each record owns two transferable ArrayBuffers.
import {mkdirSync,openSync,closeSync,fstatSync,readSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {threadId} from 'node:worker_threads';
import {crc32} from 'node:zlib';
import {LEAF_FORMS,LEAF_PX,LEAF_SHAPES,drawLeafForm} from '../engine/src/vegetation/procgen/leaf-form.js';

const bytes=4*LEAF_PX*LEAF_PX, header=12, magic=0x574c4631;
function read(file,stamp){
  const fd=openSync(file,'r');
  try{
    if(fstatSync(fd).size!==header+bytes*2)return;
    const tag=Buffer.alloc(header);
    if(readSync(fd,tag,0,header,null)!==header||tag.readUInt32LE()!==magic||tag.readUInt32LE(4)!==stamp)return;
    const relief=new Uint8Array(bytes),tint=new Uint8Array(bytes);
    if(readSync(fd,relief,0,bytes,null)!==bytes||readSync(fd,tint,0,bytes,null)!==bytes)return;
    if(tag.readUInt32LE(8)===crc32(tint,crc32(relief,stamp)))return {relief,tint};
  }finally{closeSync(fd)}
}

export function cachedLeaf(profile,draw=drawLeafForm){
  if(!profile)return draw;
  const root=join(profile,'world','leaves');
  let version;
  try{
    mkdirSync(root,{recursive:true});
    version=crc32('leaf-v1.'+process.versions.v8);
    for(const src of ['rng.js','vegetation/procgen/leaf-form.js']){
      version=crc32(readFileSync(new URL('../engine/src/'+src,import.meta.url)),version);
    }
  }catch{return draw}
  return (kind,individual)=>{
    if(!Object.hasOwn(LEAF_FORMS,kind)||!/^[a-z0-9_-]+$/i.test(kind)||!Number.isInteger(individual)||
        individual<0||individual>=LEAF_SHAPES)return draw(kind,individual);
    const name=kind+'-'+individual+'.bin',file=join(root,name),stamp=crc32(name,version);
    try{
      const result=read(file,stamp);
      if(result)return result;
    }catch{} // Missing or unreadable records are ordinary cache misses.
    const {relief,tint}=draw(kind,individual);
    if(relief.byteLength===bytes&&tint.byteLength===bytes){
      const tmp=file+'.'+process.pid+'-'+threadId+'.tmp';
      try{
        const tag=Buffer.alloc(header);
        tag.writeUInt32LE(magic);tag.writeUInt32LE(stamp,4);tag.writeUInt32LE(crc32(tint,crc32(relief,stamp)),8);
        writeFileSync(tmp,Buffer.concat([tag,relief,tint]));
        renameSync(tmp,file);
      }catch{try{unlinkSync(tmp)}catch{}}
    }
    return {relief,tint};
  };
}
