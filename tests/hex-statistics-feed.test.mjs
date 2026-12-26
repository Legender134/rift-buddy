import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {feedHash,createFeedObservation} from '../services/data-feed.mjs';
import {fetchAramHexSource,parseAramHexSource} from '../services/aramhex-source.mjs';
import {publishHexStatisticsFeed} from '../services/hex-statistics-publish.mjs';
import {createHexStatisticsFeedSync,decodeHexStatisticsAsset,hexStatisticsFeedRelease,loadCachedHexStatisticsFeed,verifyHexStatisticsEnvelope} from '../services/hex-statistics-feed.mjs';
import {buildServerDataHealth,validateServerDataHealth} from '../services/server-data-health.mjs';
import {readOptionalStatistics} from '../services/game-data-prepare.mjs';
import {buildDataChannelsSummary} from '../src/core/data-channels-status.mjs';

const patch='16.24',data={patch,champions:[{id:'Annie',key:1},{id:'Olaf',key:2}],augments:[{id:1002},{id:1004}]};
const fetchedAt='2026-12-23T04:00:00.000Z',clock=()=>fetchedAt;
function fixture(seq=29){
 const window={start:'2026-12-10T05:28:51.401+08:00',end_exclusive:'2026-12-23T11:00:00+08:00'};
 const shared={schema_version:1,mode:'normal',patch,window,snapshot_at:window.end_exclusive};
 const latest={...shared,path:'patches/'+patch+'/normal',matches:1000,seq,files:{}};
 const meta={...shared,license:'CC BY-NC 4.0',regions:['艾欧尼亚'],regions_combined:true,low_sample_threshold:3000,
  matches:{valid:1000},hero_participations:10000,heroes:2,augment_exposure:'对局结束时持有，同人去重',files:{}};
 const heroes={1:{games:5000,wins:2600,win_rate:0.52},2:{games:5000,wins:2400,win_rate:0.48}};
 const augments={1002:{name:'测试金',rarity:'gold'},1004:{name:'测试银',rarity:'silver'}};
 const heroAugments={1:{1002:{games:4000,wins:2000,win_rate:0.5,low_sample:false}},2:{1004:{games:100,wins:40,win_rate:0.4,low_sample:true}}};
 const files={};
 for(const [name,content] of Object.entries({'heroes.json':heroes,'augments.json':augments,'hero_augments.json':heroAugments,'meta.json':meta})){
  const bytes=Buffer.from(JSON.stringify(content));
  files[name]=bytes;latest.files[name]={sha256:feedHash(bytes),size:bytes.length};
  if(name!=='meta.json')meta.files[name]=feedHash(bytes);
 }
 files['latest.json']=Buffer.from(JSON.stringify(latest));
 const requests=[];
 const fetcher=async(url,options)=>{
  assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.ok(options.signal);
  const name=url.split('/').at(-1);requests.push(name);
  assert.equal(url,'https://raw.githubusercontent.com/czgreat/aramhex-data/main/'+(name==='latest.json'?'':latest.path+'/')+name);
  return new Response(files[name]);
 };
 return {source:{latest,meta,heroes,augments,heroAugments},fetcher,files,requests};
}
const parse=source=>parseAramHexSource(source,data,{fetchedAt});

test('normal CN tables retain attribution, ID keys, low samples and exact window, never raw records',async()=>{
 const f=fixture(),result=await fetchAramHexSource(data,{fetcher:f.fetcher,clock});
 assert.deepEqual(result,parse(f.source));assert.equal(result.sequence,29);
 assert.equal(result.license,'CC BY-NC 4.0');assert.match(result.attribution,/czgreat\/aramhex-data/);
 assert.match(result.measure,/结算持有.*不代表三选一/);assert.equal(result.heroAugments[2][1004].lowSample,true);
 assert.equal(result.windowEnd,f.source.meta.window.end_exclusive);
 assert.equal(result.coverage.positivePairs,2);
 const rows=buildDataChannelsSummary({...data,hexStatistics:{...result,checkedAt:fetchedAt,publishedAt:fetchedAt}});
 assert.match(rows.find(r=>r.id==='hex-statistics').detail,/29 期.*2\/2.*正样本配对 2.*CC BY-NC.*最后检查.*最后内容变化/);
 for(const edit of [
  s=>s.latest.path='../special',s=>s.latest.patch='16.23',s=>s.latest.mode='first-prismatic',s=>s.meta.mode='event',
  s=>s.meta.license='unknown',s=>s.latest.seq=0,s=>s.meta.seq=30,s=>s.meta.window.start=s.meta.window.end_exclusive,
  s=>s.meta.files['heroes.json']='0'.repeat(64),s=>s.heroes[1].wins=6000,s=>s.heroes[1].win_rate=0,
  s=>s.heroes[9]=s.heroes[1],s=>s.augments[1020]=s.augments[1002],s=>s.heroAugments[1][999]=s.heroAugments[1][1002],
  s=>s.heroAugments[2][1004].low_sample=false,s=>delete s.heroAugments[2],s=>s.heroAugments[2][1004].wins=101,
 ]){const {source}=fixture();edit(source);assert.throws(()=>parse(source),/AramHex/);}
});
test('bounded fixed HTTPS source rejects redirects, oversized streams, malicious paths and mismatched hashes',async()=>{
 const f=fixture();f.files['heroes.json'][2]^=1;
 await assert.rejects(fetchAramHexSource(data,{fetcher:f.fetcher,clock}),/文件校验/);
 for(const response of [new Response(null,{status:302}),new Response('x',{headers:{'content-length':999999}}),new Response(Buffer.alloc(131073))]){
  await assert.rejects(fetchAramHexSource(data,{fetcher:async()=>response,clock}),/过大/);
 }
 const bad=fixture();bad.source.latest.path='https://example.org';
 bad.files['latest.json']=Buffer.from(JSON.stringify(bad.source.latest));
 await assert.rejects(fetchAramHexSource(data,{fetcher:bad.fetcher,clock}),/规则/);
 assert.deepEqual(bad.requests,['latest.json']);
});

async function setup(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-cn-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const publicRoot=path.join(root,'public'),keyFile=path.join(root,'test.pem'),keyId='fixture';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keys={[keyId]:publicKey.export({type:'spki',format:'pem'})};
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}));
 const options={data,publicRoot,keyFile,keyId,keys,clock};
 const manifest=await publishHexStatisticsFeed({...options,fetcher:fixture().fetcher});
 const folder=path.join(publicRoot,'hex-statistics/v1'),latest=path.join(folder,'latest.json');
 const envelope=JSON.parse(await fs.readFile(latest)),asset=await fs.readFile(path.join(folder,'assets',manifest.file.file));
 const requests=[];
 const fetcher=async(url,opts)=>{
  assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
  requests.push(new URL(url).pathname);
  return new Response(await fs.readFile(path.join(publicRoot,new URL(url).pathname)));
 };
 return {root,publicRoot,options,keys,manifest,latest,folder,envelope,asset,fetcher,requests};
}
test('atomic publish, recheck without rewriting content, signed health and bounded asset retention',async t=>{
 const f=await setup(t),{options,manifest,latest,folder}=f;
 assert.deepEqual(verifyHexStatisticsEnvelope(f.envelope,options),manifest);
 const later=()=>new Date(Date.parse(fetchedAt)+3600000).toISOString(),check=fixture();
 const refreshed=await publishHexStatisticsFeed({...options,clock:later,fetcher:check.fetcher});
 assert.deepEqual(check.requests,['latest.json']);assert.equal(refreshed.release,manifest.release);
 assert.equal(refreshed.publishedAt,fetchedAt);assert.equal(refreshed.checkedAt,later());
 const prior=await fs.readFile(latest);
 await assert.rejects(publishHexStatisticsFeed({...options,publicRoot:f.root,fetcher:fixture().fetcher}),/公开目录/);
 await assert.rejects(publishHexStatisticsFeed({...options,payload:{...parse(fixture().source),gamesLog:[]}}),/来源/);
 await assert.rejects(publishHexStatisticsFeed({...options,clock:later,fetcher:fixture(28).fetcher}),/回退/);
 await assert.rejects(publishHexStatisticsFeed({...options,fetcher:async()=>new Response(null,{status:503})}));
 await assert.rejects(publishHexStatisticsFeed({...options,keys:{fixture:generateKeyPairSync('ed25519').publicKey},fetcher:fixture().fetcher}),/公钥/);
 assert.deepEqual(await fs.readFile(latest),prior);
 const keep=path.join(folder,'assets','keep.txt');await fs.writeFile(keep,'keep');
 const next=await publishHexStatisticsFeed({...options,clock:later,fetcher:fixture(30).fetcher});
 assert.deepEqual((await fs.readdir(path.dirname(keep))).sort(),[next.file.file,'keep.txt'].sort());
 const health=await buildServerDataHealth({...options,status:{state:'ok',patch},clock:later});
 assert.equal(health.channels.hexStatistics.coverage.positivePairs,2);
 health.channels.hexStatistics.coverage.positivePairs=-1;
 assert.throws(()=>validateServerDataHealth(health),/Invalid/);
 await fs.writeFile(path.join(folder,'assets',next.file.file),Buffer.alloc(next.file.bytes));
 assert.equal((await buildServerDataHealth({...options,status:{state:'ok',patch},clock:later})).channels.hexStatistics.present,false);
});
test('both hashes, envelope signature and manifest/asset identity are mandatory',async t=>{
 const {envelope,manifest,asset,keys}=await setup(t);
 assert.throws(()=>verifyHexStatisticsEnvelope(envelope),/签名/);
 assert.throws(()=>verifyHexStatisticsEnvelope({...envelope,signature:Buffer.alloc(64).toString('base64')},{keys}),/签名/);
 const damaged=Buffer.from(asset);damaged[10]^=1;
 await assert.rejects(decodeHexStatisticsAsset(damaged,manifest,data),/下载校验/);
 const raw=structuredClone(manifest);raw.file.rawSha256='0'.repeat(64);raw.release=hexStatisticsFeedRelease(raw);
 await assert.rejects(decodeHexStatisticsAsset(asset,raw,data),/解压校验/);
 const other={...manifest,sequence:1};other.release=hexStatisticsFeedRelease(other);
 await assert.rejects(decodeHexStatisticsAsset(asset,other,data),/不匹配/);
});
test('draft and live game defer activation, lobby promotes once and offline cache is revalidated',async t=>{
 const f=await setup(t),game={...data};
 const obs=createFeedObservation();const observe=phase=>obs.observe({connected:true,phase},obs.epoch());
 const gate=()=>obs.signed();gate.capture=()=>obs.capture(gate);
 const sync=createHexStatisticsFeedSync({...f,getData:()=>game,clock,canActivate:gate});
 observe('ChampSelect');await sync.check();
 assert.equal(sync.hasPending(),true);assert.equal(sync.summary().phase,'pending');
 observe('InProgress');await sync.flushPending();assert.equal(game.hexStatistics,undefined);
 assert.equal(await loadCachedHexStatisticsFeed(f.root,data,f),null);
 observe('Lobby');await sync.flushPending();assert.equal(game.hexStatistics.sequence,29);
 assert.equal(sync.hasPending(),false);assert.equal(f.requests.length,2);
 assert.deepEqual((await readOptionalStatistics(f.root,data,f)).hexStatistics,game.hexStatistics);
 assert.equal(await loadCachedHexStatisticsFeed(f.root,{...data,patch:'16.25'},f),null);
 const file=path.join(f.root,'hex-statistics-feed.json');
 const cache=JSON.parse(await fs.readFile(file));cache.asset=Buffer.alloc(f.asset.length).toString('base64');
 await fs.writeFile(file,JSON.stringify(cache));assert.equal(await loadCachedHexStatisticsFeed(f.root,data,f),null);
});
test('staging revocation, expiry and base replacement never promote stale candidates',async t=>{
 const f=await setup(t);let game={...data},idle=true,now=fetchedAt;
 const sync=createHexStatisticsFeedSync({...f,getData:()=>game,clock:()=>now,canActivate:()=>idle,write:async(file,value)=>{
  await fs.writeFile(file,JSON.stringify(value));idle=false;
 }});
 await sync.check();assert.ok(sync.hasPending());assert.equal(game.hexStatistics,undefined);
 idle=true;now='2026-12-26T04:00:00Z';await sync.flushPending();assert.equal(sync.hasPending(),false);
 now=fetchedAt;idle=false;await sync.check({force:true});game={...data};idle=true;await sync.flushPending();
 assert.equal(sync.hasPending(),false);assert.equal(game.hexStatistics,undefined);
 assert.equal(await loadCachedHexStatisticsFeed(f.root,data,f),null);
});

test('health counts published Mayhem pairs separately from OP.GG coverage and flags missing stats',async t=>{
 const {publicRoot,options,keys}=await setup(t);
 const {sign,createPrivateKey}=await import('node:crypto');
 const {loadServerSeed,serverBuildJobs}=await import('../services/server-data-collector.mjs');
 const {createGenerationRecipe,createGenerationCoverage,projectGenerationBundle,packGenerationBundle,generationRelease}=await import('../services/data-generation.mjs');
 const seed=await loadServerSeed('data'),recipe=createGenerationRecipe(seed,serverBuildJobs(seed));
 const missing=recipe.hex.filter(id=>!seed['hex-builds'].entries[id]);
 const coverage=createGenerationCoverage(recipe,{'hex-builds':missing});
 const folder=path.join(publicRoot,'v3'),privateKey=createPrivateKey(await fs.readFile(options.keyFile));
 await fs.mkdir(path.join(folder,'assets'),{recursive:true});
 const inspect=async()=>{
  const {files,assets}=packGenerationBundle(projectGenerationBundle(seed,recipe,{coverage}),recipe,{coverage});
  const manifest={schema:3,version:seed.game.version,patch:seed.game.patch,sequence:1,publishedAt:fetchedAt,checkedAt:fetchedAt,files,coverage,recipe};
  manifest.release=generationRelease(manifest);
  const bytes=Buffer.from(JSON.stringify(manifest));
  const envelope={keyId:options.keyId,payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')};
  await fs.writeFile(path.join(folder,'latest.json'),JSON.stringify(envelope));
  for(const name of ['game','hex-builds'])await fs.writeFile(path.join(folder,'assets',files[name].file),assets[files[name].sha256]);
  return buildServerDataHealth({keys,publicRoot,clock,status:{state:'ok',patch:seed.game.patch}});
 };
 const doc=await inspect();
 assert.equal(doc.channels.coreV3.coverage.hex.collected,recipe.hex.length-missing.length);
 assert.ok(doc.channels.hexAugmentStats.coverage.usablePairs>0);
 assert.equal(doc.overall,'ok');
 for(const ref of Object.values(seed['hex-builds'].entries))delete ref.augmentStats;
 const empty=await inspect();
 assert.equal(empty.channels.hexAugmentStats.coverage.positivePairs,0);
 assert.equal(empty.overall,'degraded');
 assert.deepEqual(empty.channels.coreV3.coverage,doc.channels.coreV3.coverage);
});

test('offline same-patch rankings yield to newer actual observations, not a base-file timestamp',async t=>{
 const {buildHexRankings}=await import('../src/core/hex-rankings.mjs');
 const {sign}=await import('node:crypto');
 const {default:game}=await import('../data/game.json',{with:{type:'json'}});
 const {default:hex}=await import('../data/hex-builds.json',{with:{type:'json'}});
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-rank-age-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keys={test:publicKey.export({type:'spki',format:'pem'})};
 const latest=Math.max(...Object.values(hex.entries).map(r=>Date.parse(r.augmentStats?.fetchedAt)||0));
 for(const offset of [-1000,1000]){
  const publishedAt=new Date(latest+offset).toISOString();
  const bytes=Buffer.from(JSON.stringify(buildHexRankings({game,hexBuilds:hex.entries,publishedAt})));
  await fs.writeFile(path.join(root,'hex-rankings-feed.json'),JSON.stringify({keyId:'test',payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')}));
  const result=await readOptionalStatistics(root,{...game,checkedAt:'2099-01-01T00:00:00Z',hexBuilds:hex.entries},{keys});
  assert.equal(result.hexRankingsSource,offset>0?'signed':'local');
  assert.equal(result.hexRankings.publishedAt,offset>0?publishedAt:new Date(latest).toISOString());
 }
});
