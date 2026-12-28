import {Worker} from 'node:worker_threads';
import {cropIconBand} from './hex-icon-search.mjs';

const launch=workerData=>new Worker(new URL('./hex-icon-worker.mjs',import.meta.url),{workerData,execArgv:[]});

// At most one active scan and one cache of catalog templates per scanner.
// A failed worker is retired for this catalog, allowing the same pure search
// to run inline without repeatedly spawning a broken worker.
export function createIconThread({imageDir,spawn=launch,timeoutMs=4500}){
 let active=null;

 function settle(state,result){
  if(!state.pending)return;
  const {timer,resolve}=state.pending;
  state.pending=null;
  clearTimeout(timer);
  state.worker?.unref();
  resolve(result);
 }

 function retire(state){
  const worker=state.worker;
  state.worker=null;
  settle(state,null);
  if(worker)worker.terminate().catch(()=>{});
 }

 function stop(){
  if(active)retire(active);
  active=null;
 }

 function prepare({augments,version}){
  if(active&&active.augments===augments&&active.version===version)return active;
  stop();
  const state=active={augments,version,worker:null,pending:null};
  if(!Array.isArray(augments)||!augments.length)return state;
  try{
   const catalog=augments.filter(a=>Number.isSafeInteger(a?.id)&&a.id>0&&a.catalogEnabled!==false)
    .map(({id,name,rarity})=>({id,name,rarity}));
   if(!catalog.length)return state;
   const worker=state.worker=spawn({imageDir,augments:catalog});
   worker.on('message',result=>settle(state,result));
   worker.on('error',()=>retire(state));
   worker.on('exit',()=>{state.worker=null;settle(state,null);});
   worker.unref();
  }catch{retire(state);}
  return state;
 }

 function inspect(data,image,plan){
  const state=prepare(data);
  if(!state.worker||state.pending)return null;
  const band=cropIconBand(image,plan);
  if(!band)return null;
  return new Promise(resolve=>{
   const timer=setTimeout(()=>retire(state),timeoutMs);
   state.pending={resolve,timer};
   try{
    state.worker.ref();
    state.worker.postMessage({image:band,plan},[band.data.buffer]);
   }catch{retire(state);}
  });
 }

 return {warmup:data=>{prepare(data);},inspect,stop};
}
