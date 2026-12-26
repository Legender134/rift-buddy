import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,sign} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,feedHash} from './data-feed.mjs';
import {readServerDataSigningKey} from './server-data-publish.mjs';
import {compareBuildPatches} from '../src/core/builds.mjs';
import {fetchAramHexSource,validateHexStatisticsPayload} from './aramhex-source.mjs';
import {HEX_STATISTICS_FEED_PATH,HEX_STATISTICS_MAX_MANIFEST,HEX_STATISTICS_MAX_RAW,HEX_STATISTICS_MAX_PACKED,
 decodeHexStatisticsAsset,hexStatisticsFeedRelease,verifyHexStatisticsEnvelope} from './hex-statistics-feed.mjs';

// Both entry points hold the collector flock. Promote the manifest last.
export async function publishHexStatisticsFeed({data,publicRoot,keyFile,keyId='data-20261014',keys=DATA_FEED_KEYS,
 clock=()=>new Date().toISOString(),fetcher=fetch,payload}){
 if(!Object.hasOwn(keys,keyId))throw Error('未知的资料签名密钥标识');
 const root=path.resolve(publicRoot),destination=path.join(root,HEX_STATISTICS_FEED_PATH.slice(1));
 const folder=path.dirname(destination),assets=path.join(folder,'assets');
 const keyPath=await fs.realpath(keyFile);
 const relative=path.relative(root,keyPath);
 if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))throw Error('签名密钥不可位于公开目录');
 const privateKey=await readServerDataSigningKey(keyPath,keys[keyId]);
 for(const dir of [root,path.dirname(folder),folder,assets]){
  await fs.mkdir(dir,{recursive:true,mode:0o755});
  if(!(await fs.lstat(dir)).isDirectory())throw Error('国服海克斯统计发布目录无效');
  if(dir!==root)await fs.chmod(dir,0o755);
 }
 let prior,previous;
 try{
  const stat=await fs.lstat(destination);
  if(!stat.isFile()||stat.size>HEX_STATISTICS_MAX_MANIFEST)throw Error('已发布统计清单无效');
  prior=verifyHexStatisticsEnvelope(JSON.parse(await fs.readFile(destination)),{keys});
 }catch(error){if(error.code!=='ENOENT')throw error;}
 if(prior&&compareBuildPatches(data.patch,prior.patch)<0)throw Error('拒绝统计补丁回退');
 if(prior?.patch===data.patch){
  const name=path.join(assets,prior.file.file);
  const stat=await fs.lstat(name).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(stat&&!stat.isFile())throw Error('统计资产路径无效');
  if(stat?.size===prior.file.bytes)previous=await decodeHexStatisticsAsset(await fs.readFile(name),prior,data);
 }
 const body=validateHexStatisticsPayload(payload??await fetchAramHexSource(data,{fetcher,clock,previous}),data);
 const checkedAt=clock(),sequence=body.sequence;
 if(prior&&(sequence<prior.sequence||Date.parse(checkedAt)<Date.parse(prior.checkedAt)))throw Error('拒绝统计序号或时间回退');
 if(previous&&(body.coverage.positivePairs<previous.coverage.positivePairs*0.8||Date.parse(body.windowEnd)<Date.parse(previous.windowEnd)))throw Error('统计覆盖骤降或窗口回退');
 const raw=Buffer.from(JSON.stringify(body));
 if(raw.length>HEX_STATISTICS_MAX_RAW)throw Error('统计内容过大');
 const rawSha256=feedHash(raw);
 // A zlib upgrade must not change the identity of an unchanged issue.
 const reuse=previous&&prior.file.rawSha256===rawSha256;
 const packed=reuse?null:gzipSync(raw);
 if(packed?.length>HEX_STATISTICS_MAX_PACKED)throw Error('统计压缩包过大');
 const sha256=reuse?prior.file.sha256:feedHash(packed);
 const file=reuse?prior.file:{file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256,rawBytes:raw.length};
 const manifest={schema:1,kind:'hex-statistics',provider:'AramHex',rules:'normal',patch:data.patch,sequence,coverage:body.coverage,
  checkedAt,publishedAt:prior?.sequence===sequence?prior.publishedAt:checkedAt,file};
 manifest.release=hexStatisticsFeedRelease(manifest);
 if(prior?.sequence===sequence&&prior.release!==manifest.release)throw Error('同序号统计内容冲突');
 const bytes=Buffer.from(JSON.stringify(manifest));
 const envelope={keyId,payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')};
 if(Buffer.byteLength(JSON.stringify(envelope))>HEX_STATISTICS_MAX_MANIFEST)throw Error('统计清单过大');
 verifyHexStatisticsEnvelope(envelope,{keys});
 const target=path.join(assets,file.file);
 if(!reuse){
  const temp=path.join(assets,'.'+randomUUID()+'.pending');
  try{
   await fs.writeFile(temp,packed,{flag:'wx',mode:0o644});
   await fs.chmod(temp,0o644);
   await decodeHexStatisticsAsset(await fs.readFile(temp),manifest,data);
   await fs.rename(temp,target);
  }finally{await fs.unlink(temp).catch(()=>{});}
 }
 await atomicJSON(destination,envelope,{mode:0o644});
 for(const entry of await fs.readdir(assets,{withFileTypes:true})){
  if(entry.isFile()&&entry.name!==file.file&&/^[a-f0-9]{64}\.json\.gz$/.test(entry.name))await fs.unlink(path.join(assets,entry.name));
 }
 return manifest;
}
