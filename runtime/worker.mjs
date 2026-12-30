import './common.mjs';
import {parentPort,workerData} from 'node:worker_threads';
globalThis.self=globalThis;
if(workerData.leaves)globalThis.wjmLeaf=(await import('./leaf-cache.mjs')).cachedLeaf(workerData.leaves);
globalThis.location=new URL(workerData.url);
globalThis.postMessage=(message,transfer)=>parentPort.postMessage(message,Array.isArray(transfer)?transfer:transfer?.transfer);
globalThis.close=()=>process.exit(0);
const listeners=new Set();
globalThis.addEventListener=(type,listener)=>{if(type==='message')listeners.add(listener)};
globalThis.removeEventListener=(type,listener)=>{if(type==='message')listeners.delete(listener)};
globalThis.onmessage=null;
if(workerData.body){
  const js=await workerData.body.text();
  if(workerData.type==='module')await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  else (await import('node:vm')).runInThisContext('(function(process,module,exports,require){\n'+js+'\n}).call(self);',{filename:'runtime-worker.js'});
}else await import(workerData.url);
parentPort.on('message',data=>{
  const message={data};
  globalThis.onmessage?.(message);
  for(const fn of listeners)fn(message);
});
