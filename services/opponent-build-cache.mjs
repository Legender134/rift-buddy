import fs from 'node:fs/promises';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {createReferenceContext,commitReferenceCache} from './reference-cache-write.mjs';
import {fetchOpponentBuild} from './opponent-build-source.mjs';
import {validReferenceForUse} from '../src/core/builds.mjs';
import {requireBuildSource,normalizeBuildSource,sameBuildSource,preferBuildReference} from '../src/core/build-source.mjs';
import {opponentBuildKey} from '../src/core/opponent-build-source.mjs';

const MAX_REFERENCES=128,MAX_HISTORICAL=16,MAX_BYTES=4*1024*1024;
const sizes=new WeakMap();
function boundedReferences(entries,patch,latest){
 const retained={};let count=0,historical=0,bytes=Buffer.byteLength('{"schema":1,"entries":{}}');
 const rows=Object.entries(entries).sort(([a,x],[b,y])=>
  Number(b===latest)-Number(a===latest)||Number(y.patch===patch)-Number(x.patch===patch)||Date.parse(y.fetchedAt)-Date.parse(x.fetchedAt));
 for(const [key,ref] of rows){
  if(count>=MAX_REFERENCES)break;
  if(ref.patch!==patch&&historical>=MAX_HISTORICAL)continue;
  let size=sizes.get(ref);
  if(size===undefined){size=Buffer.byteLength(JSON.stringify(ref));sizes.set(ref,size);}
  const cost=size+Buffer.byteLength(JSON.stringify(key))+1+(count?1:0);
  if(bytes+cost>MAX_BYTES)continue;
  retained[key]=ref;bytes+=cost;count++;
  if(ref.patch!==patch)historical++;
 }
 return retained;
}

export async function loadOpponentBuildSources(root,data){
 const entries={};
 try{const parsed=JSON.parse(await fs.readFile(path.join(root,'opponent-builds.json'),'utf8'));
  for(const [key,ref] of Object.entries(parsed.entries||{})){
   const champion=data.champions.find(c=>c.id===ref?.champion);
   if(champion&&ref.scope==='specific-opponent'&&typeof ref.opponent==='string'&&validReferenceForUse(ref,champion,ref.role,data,{allowOlder:true,opponent:ref.opponent})&&key===opponentBuildKey(champion.id,ref.role,ref.opponent,ref,ref.patch))entries[key]=ref;
  }
 }catch{}
 return boundedReferences(entries,data.patch);
}
export function createOpponentBuildCache({root,getData,fetchBuild=fetchOpponentBuild,interval=1200,write=atomicJSON}){
 const pending=new Map(),context=createReferenceContext(getData);let queue=Promise.resolve(),lastStart=0;
 return function refresh(id,role,opponentId,filter){
  const request=context(),data=request.data,patch=data.patch,champion=data.champions.find(c=>c.id===id),opponent=data.champions.find(c=>c.id===opponentId),source=filter===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(filter);
  if(!champion||!opponent||id===opponentId||!['top','jungle','mid','bottom','support'].includes(role))return Promise.reject(Error('请确认自己的英雄、位置与所选对手'));
  const key=opponentBuildKey(id,role,opponentId,source,patch),pendingKey=request.key+':'+key;
  if(pending.has(pendingKey))return pending.get(pendingKey);
  if(pending.size>=5)return Promise.reject(Error('已有多个对手配置正在刷新，请稍后再试'));
  const task=queue.catch(()=>{}).then(async()=>{
   const wait=interval-(Date.now()-lastStart);if(wait>0)await new Promise(r=>setTimeout(r,wait));lastStart=Date.now();
   if(!request.current())throw Error('资料已更新，请重新刷新对手参考');
   const ref=await fetchBuild(champion,role,opponent,data,source),current=getData();
   if(!request.current())throw Error('资料已更新，旧的对手响应未采用');
   if(!validReferenceForUse(ref,champion,role,current,{opponent:opponentId})||!sameBuildSource(ref,source))throw Error('对手来源配置不完整，已保留原参考');
   const existing=current.opponentBuildSources?.[key];if(existing&&!preferBuildReference(ref,existing))return existing;
   const previous=current.opponentBuildSources,next=boundedReferences({...previous,[key]:ref},patch,key);
   if(!next[key])throw Error('对手参考超过缓存上限，已保留原参考');
   await commitReferenceCache(path.join(root,'opponent-builds.json'),{schema:1,entries:next},{write,current:()=>request.current()&&current.opponentBuildSources===previous,commit:()=>{current.opponentBuildSources=next;}});return ref;
  }).finally(()=>pending.delete(pendingKey));pending.set(pendingKey,task);queue=task;return task;
 };
}
