import fs from 'node:fs/promises';
import path from 'node:path';
import {createPublicKey,verify} from 'node:crypto';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,validFeedPatch} from './data-feed.mjs';
import {validStatisticsCoverage,validateHexStatisticsPayload} from './aramhex-source.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';

export const HEX_STATISTICS_FEED_PATH='/hex-statistics/v1/latest.json';
export const HEX_STATISTICS_MAX_MANIFEST=64*1024,HEX_STATISTICS_MAX_PACKED=2*1024*1024,HEX_STATISTICS_MAX_RAW=8*1024*1024;
const cacheName='hex-statistics-feed.json';
const bounded=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const fresh=(manifest,now)=>now-Date.parse(manifest.checkedAt)<=36*3600000&&now-Date.parse(manifest.checkedAt)>=-300000;
export const hexStatisticsFeedRelease=({patch,sequence,coverage,file})=>feedHash(JSON.stringify({patch,sequence,coverage,file}));

export function validateHexStatisticsManifest(m){
 const file=m?.file;
 if(m?.schema!==1||m.kind!=='hex-statistics'||m.provider!=='AramHex'||m.rules!=='normal'||!validFeedPatch(m.patch)||
  !bounded(m.sequence,1e9)||!date(m.publishedAt)||!date(m.checkedAt)||Date.parse(m.publishedAt)>Date.parse(m.checkedAt)||
  !validStatisticsCoverage(m.coverage)||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||
  !bounded(file.bytes,HEX_STATISTICS_MAX_PACKED)||!bounded(file.rawBytes,HEX_STATISTICS_MAX_RAW)||m.release!==hexStatisticsFeedRelease(m))throw Error('国服海克斯统计清单无效');
 return m;
}
export function verifyHexStatisticsEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>HEX_STATISTICS_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('国服海克斯统计签名格式无效');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=createPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('国服海克斯统计签名校验失败');
 return validateHexStatisticsManifest(JSON.parse(bytes));
}
export async function decodeHexStatisticsAsset(asset,manifest,data){
 validateHexStatisticsManifest(manifest);
 const body=await decodeFeedFile(asset,manifest.file,{maxRawBytes:HEX_STATISTICS_MAX_RAW,maxPackedBytes:HEX_STATISTICS_MAX_PACKED});
 validateHexStatisticsPayload(body,data);
 if(body.patch!==manifest.patch||body.sequence!==manifest.sequence||Date.parse(body.fetchedAt)>Date.parse(manifest.publishedAt)+300000||
  Object.keys(body.coverage).some(k=>body.coverage[k]!==manifest.coverage[k]))throw Error('国服海克斯统计与清单不匹配');
 return body;
}
const active=({manifest,payload})=>({...payload,checkedAt:manifest.checkedAt,publishedAt:manifest.publishedAt,release:manifest.release});
export async function loadCachedHexStatisticsFeed(root,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const filename=path.join(root,cacheName),stat=await fs.lstat(filename);
  if(!stat.isFile()||stat.size>HEX_STATISTICS_MAX_MANIFEST+4*Math.ceil(HEX_STATISTICS_MAX_PACKED/3)+256)return null;
  const {envelope,asset}=JSON.parse(await fs.readFile(filename));
  const manifest=verifyHexStatisticsEnvelope(envelope,{keys});
  if(manifest.patch!==data.patch||typeof asset!=='string'||asset.length!==4*Math.ceil(manifest.file.bytes/3))return null;
  const bytes=Buffer.from(asset,'base64');
  if(bytes.toString('base64')!==asset)return null;
  return active({manifest,payload:await decodeHexStatisticsAsset(bytes,manifest,data)});
 }catch{return null;}
}
export async function fetchHexStatisticsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=(file,limit)=>downloadSignedFeed(file,{fetcher,limit,label:'国服海克斯统计'});
 const envelope=JSON.parse(await download(HEX_STATISTICS_FEED_PATH,HEX_STATISTICS_MAX_MANIFEST));
 const manifest=verifyHexStatisticsEnvelope(envelope,{keys});
 if(manifest.patch!==data.patch)return null;
 if(!fresh(manifest,Date.parse(clock())))throw Error('国服海克斯统计复查时间无效');
 const prior=data.hexStatistics;
 if(prior?.patch===data.patch&&(manifest.sequence<prior.sequence||Date.parse(manifest.checkedAt)<Date.parse(prior.checkedAt)||
  manifest.sequence===prior.sequence&&manifest.release!==prior.release))throw Error('国服海克斯统计拒绝回退或同序号冲突');
 if(prior?.release===manifest.release&&prior.checkedAt===manifest.checkedAt)return null;
 const asset=await download('/hex-statistics/v1/assets/'+manifest.file.file,manifest.file.bytes);
 return {envelope,manifest,asset,payload:await decodeHexStatisticsAsset(asset,manifest,data)};
}

export function createHexStatisticsFeedSync({root,getData,fetcher=fetch,keys=DATA_FEED_KEYS,clock=()=>new Date().toISOString(),write,onUpdate=()=>{},canActivate=()=>false}){
 const context=createReferenceContext(getData),filename=path.join(root,cacheName);
 const deferred=Error('等待空闲'),expired=Error('候选已过期');
 let candidate=null,attempt=null;
 const hasPending=()=>!!candidate&&candidate.key===context().key&&fresh(candidate.result.manifest,Date.parse(clock()));
 const summary=()=>{
  const data=getData(),value=data.hexStatistics;
  return {phase:hasPending()?'pending':attempt?.key===context().key&&attempt.failed?'offline':value?'ready':'idle',
   checkedAt:value?.checkedAt,publishedAt:value?.publishedAt,sequence:value?.sequence,coverage:value?.coverage};
 };
 async function check({force=false,pendingOnly=false}={}){
  const request=context(),{data,key}=request,now=Date.parse(clock());
  if(attempt?.key===key&&attempt.inFlight)return attempt.inFlight;
  if(candidate&&!hasPending()){candidate=null;attempt=null;}
  if(candidate){
   if(!canActivate())return null;
  }else if(pendingOnly||!force&&attempt?.key===key&&now<attempt.next)return null;
  const pending=candidate?.result;
  candidate=null;
  const run=attempt={key,next:now+15*60000};
  const current=()=>attempt===run&&request.current();
  run.inFlight=(async()=>{
   const result=pending??await fetchHexStatisticsFeed(data,{keys,fetcher,clock});
   if(!result||!current())return null;
   const permit=canActivate.capture?.()||canActivate;
   const allowed=()=>{
    if(!current())return false;
    if(!fresh(result.manifest,Date.parse(clock())))throw expired;
    if(!permit())throw deferred;
    return true;
   };
   try{
    const value=active(result);
    await commitReferenceCache(filename,{envelope:result.envelope,asset:result.asset.toString('base64')},{
     write,current:allowed,beforePromote:permit.refresh?async()=>{if(!await permit.refresh())throw deferred;}:null,
     commit:()=>{data.hexStatistics=value;onUpdate(value);},
    });
    run.next=Date.parse(clock())+12*3600000;
    return value;
   }catch(error){
    if(!current())return null;
    if(error===deferred)candidate={key,result};
    else if(error===expired)run.next=0;
    else throw error;
    return null;
   }
  })();
  try{return await run.inFlight;}catch(error){run.failed=true;throw error;}finally{run.inFlight=null;}
 }
 return {check,flushPending:()=>check({pendingOnly:true}),hasPending,summary};
}
