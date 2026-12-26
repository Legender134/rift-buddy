import fs from 'node:fs/promises';
import {publishCommunityData} from '../services/community-data-publish.mjs';
import {parseArgs} from 'node:util';
import {DATA_FEED_KEYS} from '../services/data-feed.mjs';
try{
 const {values}=parseArgs({options:{'public-root':{type:'string'},key:{type:'string'},'key-id':{type:'string',default:'data-20261014'},'minimum-app':{type:'string'}}});
 const {'public-root':publicRoot,key:keyFile,'key-id':keyId,'minimum-app':minimumApp}=values;
 if(!publicRoot||!keyFile)throw Error('需要 --public-root 和非公开 --key；必须在既有 collect.lock 下执行');
 if(!Object.hasOwn(DATA_FEED_KEYS,keyId))throw Error('未知的资料签名密钥标识');
 const game=JSON.parse(await fs.readFile('data/game.json')),catalog=JSON.parse(await fs.readFile('src/core/catalog-data.json')),hexRoutes=JSON.parse(await fs.readFile('src/core/hex-community-routes.json'));
 const manifest=await publishCommunityData({publicRoot,keyFile,keyId,game,catalog,hexRoutes,minimumApp});
 console.log(JSON.stringify({published:true,...manifest}));
}catch(e){console.error(e.message);process.exitCode=1;}
