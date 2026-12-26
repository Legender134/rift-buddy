import {createHash,createPublicKey,verify} from 'node:crypto';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {validRankingReference,rankingKey,newerRanking} from '../src/core/rankings.mjs';
import {validReference,validReferenceForUse,validHexReference,compareBuildPatches} from '../src/core/builds.mjs';
import {BUILD_REGIONS,BUILD_TIERS,DEFAULT_BUILD_SOURCE,sameBuildSource,buildSourceKey,preferBuildReference,selectBuildSource} from '../src/core/build-source.mjs';
import {mergeHexPoolEvidence} from '../src/core/hex-pool-evidence.mjs';

export const DATA_FEED_ORIGIN='https://data.riftbuddy.dpdns.org';
export const DATA_FEED_KEYS=Object.freeze({
 'data-20261014':`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA01SEpVxVmulRWdIiVvTYKI4qcc9tb3lKgywo/9bpjOE=
-----END PUBLIC KEY-----
`,
 'data-20261226-hz':`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA7q+5dKH0//Q64JmTksbV1P7uvHLD2zfjBykv8eTGdX0=
-----END PUBLIC KEY-----
`,
});
export const DATA_FEED_NAMES=Object.freeze(['rankings','builds','hex-builds']);
export const DATA_FEED_MAX_PACKED=8*1024*1024,DATA_FEED_MAX_RAW=16*1024*1024;
const unzip=promisify(gunzip),hashPattern=/^[a-f0-9]{64}$/;
export const feedHash=value=>createHash('sha256').update(value).digest('hex');
export const validFeedPatch=value=>typeof value==='string'&&/^[1-9]\d{0,2}\.[1-9]\d{0,2}$/.test(value);

export function validateFeedManifest(value){
 if(value?.schema!==1||!validFeedPatch(value.patch)||!Number.isSafeInteger(value.sequence)||value.sequence<1||!hashPattern.test(value.release||'')||!Number.isFinite(Date.parse(value.publishedAt)))throw Error('资料清单格式无效');
 if(value.checkedAt!==undefined&&(typeof value.checkedAt!=='string'||!Number.isFinite(Date.parse(value.checkedAt))))throw Error('来源复查时间无效');
 if(!value.files||Object.keys(value.files).length!==3)throw Error('资料清单不完整');
 for(const name of DATA_FEED_NAMES){
  const file=value.files[name];
  if(!hashPattern.test(file?.sha256||'')||!hashPattern.test(file?.rawSha256||'')||file.file!==file.sha256+'.json.gz'||!Number.isSafeInteger(file.bytes)||file.bytes<=0||file.bytes>DATA_FEED_MAX_PACKED||!Number.isSafeInteger(file.rawBytes)||file.rawBytes<=0||file.rawBytes>DATA_FEED_MAX_RAW)throw Error('资料文件清单无效');
 }
 if(feedHash(JSON.stringify({patch:value.patch,files:value.files}))!==value.release)throw Error('资料版本标识不匹配');
 return value;
}
export function verifyFeedEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 if(!envelope||typeof envelope.keyId!=='string'||!Object.hasOwn(keys,envelope.keyId)||typeof envelope.payload!=='string'||envelope.payload.length>65536||typeof envelope.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature))throw Error('资料签名格式无效');
 const payload=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 if(payload.toString('base64')!==envelope.payload)throw Error('资料清单编码无效');
 const key=createPublicKey(keys[envelope.keyId]);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,payload,key,signature))throw Error('资料签名校验失败');
 return validateFeedManifest(JSON.parse(payload));
}
export async function decodeFeedFile(bytes,file,{maxRawBytes=DATA_FEED_MAX_RAW,maxPackedBytes=DATA_FEED_MAX_PACKED}={}){
 if(!Buffer.isBuffer(bytes)||bytes.length!==file.bytes||bytes.length>maxPackedBytes||feedHash(bytes)!==file.sha256)throw Error('资料下载校验失败');
 const raw=await unzip(bytes,{maxOutputLength:Math.min(file.rawBytes,maxRawBytes)});
 if(raw.length!==file.rawBytes||feedHash(raw)!==file.rawSha256)throw Error('资料解压校验失败');
 return JSON.parse(raw);
}
export function validateFeedBundle(bundle,game,{allowInvalidEquipment=false,requireAllRankings=true}={}){
 const heroes=new Map(game.champions.map(c=>[c.id,c]));
 for(const name of DATA_FEED_NAMES){
  const entries=bundle[name]?.entries;
  if(bundle[name]?.schema!==(name==='builds'?2:1)||!entries||typeof entries!=='object'||Array.isArray(entries)||!Object.keys(entries).length)throw Error('资料内容不完整');
  for(const [key,ref] of Object.entries(entries)){
   let valid=false;
   if(name==='rankings')valid=key===ref?.key&&validRankingReference(ref,game);
   if(name==='builds'){
    const champion=heroes.get(ref?.champion);
    valid=champion&&(allowInvalidEquipment?validReferenceForUse(ref,champion,ref.role,game,{allowOlder:true}):validReference(ref,champion,ref.role,game,{allowOlder:true}))&&key===buildSourceKey(champion.id,ref.role,ref,ref.patch)&&ref.scope===undefined&&ref.opponent===undefined;
   }
   if(name==='hex-builds')valid=heroes.has(key)&&validHexReference(ref,heroes.get(key),game,{allowOlder:true});
   if(!valid||Object.hasOwn(ref,'serverCheckedAt'))throw Error('资料与当前游戏版本不兼容');
  }
 }
 if(requireAllRankings)for(const region of BUILD_REGIONS)for(const tier of BUILD_TIERS)if(!bundle.rankings.entries[rankingKey(game.patch,{region:region.id,tier:tier.id})])throw Error('资料缺少来源榜单');
 return bundle;
}
const timeFields=new Set(['fetchedAt','checkedAt','serverCheckedAt']);
function sameContent(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 for(const key of Object.keys(a))if(!timeFields.has(key)&&(!Object.hasOwn(b,key)||!sameContent(a[key],b[key])))return false;
 for(const key of Object.keys(b))if(!timeFields.has(key)&&!Object.hasOwn(a,key))return false;
 return true;
}
const feedScopes=[['rankings','rankings'],['builds','buildSources'],['hex-builds','hexBuilds']];
const verifiedRows=new WeakMap();
function immutable(value){
 if(value&&typeof value==='object'){
  for(const child of Object.values(value))immutable(child);
  Object.freeze(value);
 }
 return value;
}
// Only decoded, immutable generation assets can retain a reference-equality
// proof. A later local replacement must independently match the signed content.
function stampReferences(data,bundle,manifest){
 const checked=Date.parse(manifest?.checkedAt);
 if(manifest?.patch!==data.patch||!Number.isFinite(checked))return;
 const reusable=Object.isFrozen(bundle)&&!!manifest.release;
 for(const [name,field] of feedScopes){
  const target=data[field];
  for(const [key,ref] of Object.entries(bundle[name].entries)){
   const local=target[key];
   if(!local||ref.patch!==data.patch||name==='builds'&&(!sameBuildSource(ref,DEFAULT_BUILD_SOURCE)||ref.scope!==undefined||ref.opponent!==undefined))continue;
   const proven=reusable&&verifiedRows.get(local)===ref;
   if(!proven&&!sameContent(local,ref))continue;
   const update=checked>Math.max(Date.parse(local.fetchedAt)||0,Date.parse(local.serverCheckedAt)||0);
   if(!reusable){
    if(update)target[key]={...local,serverCheckedAt:manifest.checkedAt};
    continue;
   }
   const content=proven||local===ref?local:immutable(structuredClone(local));
   const row=update?Object.freeze({...content,serverCheckedAt:manifest.checkedAt}):content;
   verifiedRows.set(row,ref);
   target[key]=row;
  }
 }
}
export function refreshFeedMetadata(data,bundle,manifest){
 if(!Object.isFrozen(bundle)||!manifest.release||manifest.patch!==data.patch||feedScopes.some(([,field])=>!data[field]))return false;
 for(const [,field] of feedScopes)data[field]={...data[field]};
 stampReferences(data,bundle,manifest);
 selectBuildSource(data,data.buildSource);
 return true;
}

// Mutates only reference collections. Saved drafts, accepted loadouts and LCU
// state are deliberately outside this operation.
export function applyFeedBundle(data,bundle,manifest=null){
 validateFeedBundle(bundle,data,{allowInvalidEquipment:true,requireAllRankings:manifest?.schema!==3});
 const rankings={...data.rankings},builds={...data.buildSources},hex={...data.hexBuilds};
 for(const [key,ref] of Object.entries(bundle.rankings.entries))if(newerRanking(ref,rankings[key]))rankings[key]=ref;
 for(const [key,ref] of Object.entries(bundle.builds.entries))if(preferBuildReference(ref,builds[key]))builds[key]=ref;
 for(const [key,ref] of Object.entries(bundle['hex-builds'].entries)){
  const old=hex[key],order=old?compareBuildPatches(ref.patch,old.patch):1;
  if(!old||order>0||order===0&&Date.parse(ref.fetchedAt)>Date.parse(old.fetchedAt))hex[key]=mergeHexPoolEvidence(ref,old);
  else if(order===0)hex[key]=mergeHexPoolEvidence(old,ref);
 }
 // Freshness authority comes only from the verified manifest. An asset may
 // retain other scopes or old patches which this collector never rechecked.
 data.rankings=rankings;data.buildSources=builds;data.hexBuilds=hex;
 stampReferences(data,bundle,manifest);
 selectBuildSource(data,data.buildSource);
}
export function createDataFeedActivationGate({requireIdleConfirmation=false,maxAgeMs=Infinity,clock=()=>performance.now()}={}){
 let idle=!requireIdleConfirmation,observedAt=null,generation=0;
 const fresh=age=>age>=0&&age<=maxAgeMs;
 const current=()=>idle&&(observedAt===null||fresh(clock()-observedAt));
 const invalidate=()=>{generation++;idle=false;observedAt=null;};
 // A later idle heartbeat can issue a new permit, but cannot extend one
 // already in staging. Also retire it permanently on clock reversal.
 const capture=()=>{
  const at=observedAt,issued=generation;
  let valid=current();
  return ()=>{
   const age=at===null?0:clock()-at;
   return valid=valid&&issued===generation&&fresh(age);
  };
 };
 const observe=(client,{allowOfflineAbsent=false}={})=>{
  if(client?.connected){
   const now=clock();
   if(observedAt!==null&&!fresh(now-observedAt))generation++;
   observedAt=now;
   idle=idleClientPhase(client);
  }else if(allowOfflineAbsent&&offlineAbsentIdle(client)){
   const now=clock();
   if(observedAt!==null&&!fresh(now-observedAt))generation++;
   observedAt=now;
   idle=true;
  }else if(requireIdleConfirmation||observedAt!==null)invalidate();
  return current();
 };
 return Object.assign(observe,{current,invalidate,capture});
}

const idleClientPhase=client=>!!client?.connected&&!client.session&&['None','Lobby','EndOfGame','PreEndOfGame'].includes(client.phase);
const offlineAbsentIdle=client=>client?.connected===false&&client.clientAbsent===true&&client.gameProcessPresent===false;

// Phase evidence has a single lifetime, but only a manual refresh may start
// offline before the first authoritative client observation.
export function createFeedObservation({clock:timeSource,hasLive=()=>false,helperActive=()=>false,eventsConnected=()=>true,readStatus,onRevoke=()=>{}}={}){
 // Live payloads use wall-clock timestamps. Phase permits measure elapsed time.
 const clock=timeSource??Date.now;
 const manualPhase=createDataFeedActivationGate({clock:timeSource,maxAgeMs:15000});
 const signedPhase=createDataFeedActivationGate({clock:timeSource,requireIdleConfirmation:true,maxAgeMs:15000});
 let epoch=0,nativeGame=false,nativeClient=false,liveAt=null,previouslyAllowed=true,initialOffline=true,signedOffline=false;
 const liveCurrent=()=>liveAt!==null&&clock()>=liveAt&&clock()-liveAt<=12000;
 function live(value){
  if(!value?.available||!Number.isFinite(value.at)||value.at>clock()||clock()-value.at>12000)return;
  // A client disconnect can clear the UI's latestLive before the next poll.
  // Preserve only its timestamp, never a second copy of the player data.
  if(!liveCurrent())revoke();
  liveAt=Math.max(liveAt??0,value.at);
 }
 function revoke(){
  epoch++;previouslyAllowed=false;initialOffline=false;signedOffline=false;manualPhase.invalidate();signedPhase.invalidate();onRevoke(epoch);
 }
 function native(value){
  // Losing the observer is not evidence that a running game exited.
  if(value){
   const nextClient=!!value.client;
   if(nextClient&&!nativeClient&&signedOffline){nativeClient=true;revoke();}
   else nativeClient=nextClient;
  }
  const present=!!value?.game||value?.gameProcessPresent===true;
  if(present&&!nativeGame){nativeGame=true;revoke();}
  else if(!present&&nativeGame&&value?.gameProcessPresent===false){nativeGame=false;revoke();}
 }
 function observe(client,ticket){
  if(ticket!==epoch)return false;
  if(client?.connected)initialOffline=false;
  const confirmedAbsent=!nativeClient&&!nativeGame&&!helperActive()&&offlineAbsentIdle(client);
  const wasSignedOffline=signedOffline;
  signedOffline=confirmedAbsent;
  if(wasSignedOffline!==signedOffline&&!client?.connected&&signedPhase.current())signedPhase.invalidate();
  manualPhase(client,{allowOfflineAbsent:confirmedAbsent});
  signedPhase(client,{allowOfflineAbsent:confirmedAbsent});
  if(previouslyAllowed&&!manualPhase.current())revoke();
  previouslyAllowed=manualPhase.current();
  return signed();
 }
 const signed=()=>signedPhase.current()&&!nativeGame&&!(signedOffline&&(nativeClient||helperActive()))&&!liveCurrent()&&!hasLive();
 const manual=()=>manualPhase.current()&&!nativeGame&&!liveCurrent()&&!hasLive();
 function capture(check=signed,options={}){
  const ticket=epoch,elevated=helperActive();
  const isManual=options?.kind==='manual'||check===manual;
  const offlinePermit=!isManual&&signedOffline;
  const withinLifetime=(isManual?manualPhase:signedPhase).capture();
  const current=()=>ticket===epoch&&elevated===helperActive()&&withinLifetime()&&check();
  // A helper or disconnected event stream leaves a gap between polls.
  // Ask the transport directly after staging, never the outer status() poll.
  if(elevated||!eventsConnected()||isManual&&initialOffline||offlinePermit)current.refresh=async()=>{
   if(!current())return false;
   let client;
   try{client=await readStatus();}catch{}
   if(!current())return false;
   if(!elevated&&!nativeClient&&(offlinePermit||isManual&&initialOffline)&&offlineAbsentIdle(client))return true;
   if(!idleClientPhase(client)){revoke();return false;}
   return current();
  };
  return current;
 }
 function captureManualSession(){
  // Collection may outlast a heartbeat, but it must start in an allowed epoch.
  if(!manual())return null;
  const ticket=epoch,elevated=helperActive();
  const valid=()=>ticket===epoch&&elevated===helperActive()&&!nativeGame&&!liveCurrent()&&!hasLive();
  async function confirmActivation(){
   if(!valid())return null;
   let client;
   try{client=await readStatus();}catch{}
   if(!valid())return null;
   const absent=!elevated&&!nativeClient&&initialOffline&&offlineAbsentIdle(client);
   if(!absent&&!idleClientPhase(client)){revoke();return null;}
   observe(client,ticket);
   return valid()&&manual()?capture(manual,{kind:'manual'}):null;
  }
  return {valid,confirmActivation};
 }
 async function recheckManual(){
  // A quiet event stream can outlive its last heartbeat. A revoked stream
  // must supply a new observation before another session can begin.
  if(manual()||(!previouslyAllowed&&eventsConnected())||nativeGame||liveCurrent()||hasLive())return;
  const ticket=epoch,elevated=helperActive();
  let client;
  try{client=await readStatus();}catch{return;}
  if(elevated===helperActive()&&idleClientPhase(client))observe(client,ticket);
 }
 async function recheckSigned(){
  if(signed())return true;
  if(nativeGame||liveCurrent()||hasLive())return false;
  const ticket=epoch,elevated=helperActive();
  let client;
  try{client=await readStatus?.();}catch{return false;}
  if(ticket!==epoch||elevated!==helperActive())return false;
  if(idleClientPhase(client)||!elevated&&!nativeClient&&offlineAbsentIdle(client))observe(client,ticket);
  return signed();
 }
 return {epoch:()=>epoch,observe,revoke,native,live,liveCurrent,capture,captureManualSession,signed,manual,recheckManual,recheckSigned};
}
