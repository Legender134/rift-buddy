import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {DATA_FEED_KEYS} from '../services/data-feed.mjs';
import {loadServerData} from '../services/server-data-store.mjs';
import {publishHexStatisticsFeed} from '../services/hex-statistics-publish.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';

export async function collectServerHexStatistics({root,publicRoot,keyFile,keyId}){
 const current=await loadServerData(root);
 if(!current)throw Error('请先运行主采集服务生成有效基础资料');
 const {patch,sequence,coverage,checkedAt,publishedAt}=await publishHexStatisticsFeed({data:current.bundle.game,publicRoot,keyFile,keyId});
 return {patch,sequence,coverage,checkedAt,publishedAt};
}

if(import.meta.main){
 const {values}=parseArgs({options:{root:{type:'string'},'public-root':{type:'string'},key:{type:'string'},'key-id':{type:'string',default:'data-20261014'}}});
 const {root,'public-root':publicRoot,key:keyFile,'key-id':keyId}=values;
 if(!root||!publicRoot||!keyFile)throw Error('需要 --root、--public-root 和 --key');
 if(!Object.hasOwn(DATA_FEED_KEYS,keyId))throw Error('未知的资料签名密钥标识');
 try{
  console.log(JSON.stringify({hexStatistics:await collectServerHexStatistics({root,publicRoot,keyFile,keyId})}));
 }catch{
  console.error('国服海克斯统计更新未完成，请核对基础资料、发布目录与来源状态');
  process.exitCode=1;
 }finally{
  const status=JSON.parse(await fs.readFile(path.join(root,'status.json'),'utf8'));
  await writeServerDataHealth({status,publicRoot});
 }
}
