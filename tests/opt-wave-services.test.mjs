import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
import game from '../data/game.json' with {type:'json'};
import hex from '../data/hex-builds.json' with {type:'json'};
import {createFeedObservation,applyFeedBundle,feedHash} from '../services/data-feed.mjs';
import {createDataGenerationCache} from '../services/data-generation-cache.mjs';
import {prepareGameSnapshot,generationBaseIdentity,verifyGenerationEnvelope} from '../services/data-generation.mjs';
import {loadSnapshot,readStartupSnapshot} from '../services/data.mjs';
import {readManualBase} from '../services/game-data-prepare.mjs';
import {createServerDataFetch,requiredDataInterrupted} from '../services/server-data-fetch.mjs';
import {collectServerData,loadServerSeed} from '../services/server-data-collector.mjs';
import {buildServerDataHealth} from '../services/server-data-health.mjs';
import {publishServerData} from '../services/server-data-publish.mjs';
import {publishHexItemsFeed} from '../services/hex-items-publish.mjs';
import {syncLiveServerSnapshot} from '../services/live-snapshot-sync.mjs';
import {completeHexSeed} from './helpers/complete-seed.mjs';
import {buildSourceKey,DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {clientSnapshot,writeRunePage} from '../services/lcu.mjs';
import {createLcuEventSubscriber} from '../services/lcu-events.mjs';
import {createMatchHistoryService} from '../services/match-history.mjs';
import {createChampionUsageCollector} from '../services/champion-usage-collector.mjs';
import {liveSnapshot} from '../services/live-client.mjs';
import {createPostGameLifecycle} from '../services/post-game-lifecycle.mjs';
import {createRoomService} from '../services/room.mjs';
import {ROOM_PROTOCOL,encodeFrame} from '../src/core/room.mjs';
import {fuseCardRecognition,computeBandSignature,bandSignatureChanged,loadAugmentTemplates,matchHexCardsFromImage,quickDetectHexCards,defaultHexCardSlots,decodePng} from '../services/hex-card-matcher.mjs';
import {importItemSet} from '../services/item-sets.mjs';
import {fetchOpponentBuild} from '../services/opponent-build-source.mjs';
import {loadOpponentBuildSources} from '../services/opponent-build-cache.mjs';
import {OPPONENT_SCOPE_EVIDENCE,opponentBuildKey} from '../src/core/opponent-build-source.mjs';
import {createFeedbackStore,validateFeedback} from '../relay/feedback-server.mjs';

async function temporary(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-services-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return root;
}
const idle={connected:true,phase:'Lobby'};
const absent={connected:false,clientAbsent:true,gameProcessPresent:false};

test('signed wrappers accept confirmed absence while a manual session demands fresh evidence after collection',async()=>{
 let at=0,status=absent,writer=true,helper=false;
 const observation=createFeedObservation({clock:()=>at,readStatus:async()=>status,helperActive:()=>helper});
 observation.observe(absent,0);
 const wrapper=()=>writer&&observation.signed();
 for(const options of [undefined,{kind:'signed'}]){
  const permit=observation.capture(wrapper,options);
  assert.equal(await permit.refresh(),true);
  writer=false;assert.equal(permit(),false);writer=true;
 }
 const offline=observation.captureManualSession();
 at+=103200;
 assert.equal(offline.valid(),true);
 const offlinePermit=await offline.confirmActivation();
 assert.equal(offlinePermit(),true);
 at+=15001;assert.equal(offlinePermit(),false);
 status=idle;observation.observe(status,observation.epoch());
 const long=observation.captureManualSession();
 at+=103200;
 assert.equal(long.valid(),true);
 const final=await long.confirmActivation();
 assert.equal(final(),true);
 at+=15001;assert.equal(final(),false);
 status=absent;assert.equal(await long.confirmActivation(),null);
 assert.equal(long.valid(),false);
 status=idle;observation.observe(status,observation.epoch());
 const changed=observation.captureManualSession();
 helper=true;assert.equal(changed.valid(),false);
 helper=false;observation.native({game:true});
 assert.equal(await changed.confirmActivation(),null);
});

test('manual confirmation cannot revive an epoch revoked during its final read',async()=>{
 const gate=Promise.withResolvers(),observation=createFeedObservation({readStatus:()=>gate.promise});
 observation.observe(idle,0);
 const session=observation.captureManualSession(),pending=session.confirmActivation();
 observation.observe({connected:true,phase:'ChampSelect'},0);
 gate.resolve(idle);assert.equal(await pending,null);assert.equal(session.valid(),false);
});

test('managed startup roots share immutable identity until the actual file changes',async t=>{
 const root=await temporary(t),file=path.join(root,'game.json');
 await fs.copyFile('data/game.json',file);
 const first=await loadSnapshot(root,path.join(root,'missing')),second=await readStartupSnapshot(root);
 assert.equal(first.champions,second.data.champions);
 assert.equal((await readManualBase(root)).baseHash,generationBaseIdentity(first));
 assert.ok(Object.isFrozen(first.champions[0]));
 const modified=structuredClone(game);modified.champions[0].name+=' changed';
 await fs.writeFile(file,JSON.stringify(modified));
 const next=await readStartupSnapshot(root);
 assert.notEqual(next.token,second.token);assert.notEqual(generationBaseIdentity(next.data),generationBaseIdentity(first));
 await fs.writeFile(file,'{}');assert.equal(await readStartupSnapshot(root),null);
});

test('optional pauses preserve required coverage, defer signed metadata and recheck optional feeds independently',async t=>{
 const temp=await temporary(t),root=path.join(temp,'round'),publicRoot=path.join(temp,'public');
 const seed=completeHexSeed(await loadServerSeed('data'));
 const paused=createServerDataFetch({intervalMs:0,transport:async url=>new Response('',{status:url.includes('mayhemmeta')?403:429})});
 const providers={
  game:async()=>structuredClone(seed.game),
  rankings:async(data,source)=>seed.rankings.entries[rankingKey(data.patch,source)],
  builds:async(hero,role)=>seed.builds.entries[buildSourceKey(hero.id,role,DEFAULT_BUILD_SOURCE,game.patch)],
  hex:async hero=>seed['hex-builds'].entries[hero.id],
  patchNotes:()=>paused.fetcher('https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-1-notes/'),
  hexPoolIndex:()=>paused.fetcher('https://mayhemmeta.com/'),
 };
 const round=await collectServerData({root,seedRoot:'data',network:paused,providers,collectHexPools:true});
 assert.equal(round.state,'ok');assert.ok(round.publishableV3&&round.degraded);
 assert.equal(round.datasets['hex-pools'].interruption,'SOURCE_PAUSED');
 assert.equal(round.datasets['patch-notes'].interruption,'SOURCE_PAUSED');
 assert.equal(requiredDataInterrupted({...round,network:{blocked:{'OP.GG':'HTTP 403'}}}),true);
 assert.equal(requiredDataInterrupted({...round,interruption:'ROUND_LIMIT'}),true);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keyFile=path.join(temp,'key.pem'),keyId='test';
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}));
 const keys={test:publicKey.export({type:'spki',format:'pem'})};
 const published=await publishServerData({root,publicRoot,keyFile,keyId,keys,expectedPublicKey:publicKey,generations:true});
 const health=await buildServerDataHealth({status:round,publicRoot,keys});
 assert.equal(health.overall,'degraded');
 const manifest=published.generationV3.manifest;
 const read=relative=>fs.readFile(path.join(publicRoot,relative.slice(1)));
 let latest=await read('/v3/latest.json'),active=prepareGameSnapshot(game),idle=true,preparations=0,assets=0;
 const cacheRoot=path.join(temp,'desktop');
 const cache=await createDataGenerationCache({root:cacheRoot,getData:()=>active,replace:value=>active=value,keys,
  canActivate:()=>idle,download:async relative=>{if(relative==='/v3/latest.json')return latest;assets++;return read(relative);},
  prepare:async(bundle,m)=>{preparations++;const next=prepareGameSnapshot(bundle.game);applyFeedBundle(next,bundle,m);return next;},
 });
 await cache.check();assert.equal(cache.isActive(),true);
 const previous=active,checkedAt=new Date(Date.now()+1000).toISOString();
 const payload=Buffer.from(JSON.stringify({...manifest,checkedAt,sequence:manifest.sequence+1}));
 latest=Buffer.from(JSON.stringify({keyId,payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')}));
 idle=false;assert.equal((await cache.check({force:true})).phase,'pending');assert.equal(active,previous);
 idle=true;assert.equal(await cache.activate(),true);
 assert.equal(preparations,1);assert.equal(assets,4);assert.equal(active.champions,previous.champions);
 assert.ok(Object.values(active.rankings).some(r=>r.serverCheckedAt===checkedAt));
 const disk=JSON.parse(await fs.readFile(path.join(cacheRoot,'data-generation.json')));
 assert.equal(verifyGenerationEnvelope(disk.envelope,{keys}).sequence,manifest.sequence+1);
 latest=await read('/v3/latest.json');assert.equal((await cache.check({force:true})).phase,'offline');

 let now=Date.now(),optionalChecks=0,offline=false;
 t.mock.method(Date,'now',()=>now);
 const publishItems=games=>publishHexItemsFeed({data:game,publicRoot,keyFile,keyId,keys,clock:()=>new Date(now).toISOString(),
  champions:{Ahri:{champion:'Ahri',patch:game.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com/champions/ahri?patch='+game.patch,
   fetchedAt:new Date(now).toISOString(),firstItems:[{id:6655,games,winRate:51,pickRate:20,baselineWinRate:50}],coreBuilds:[]}}});
 const fetcher=async url=>{
  const route=new URL(url).pathname;
  if(route==='/hex-items/v1/latest.json')optionalChecks++;
  if(offline||route.startsWith('/pairs/'))return new Response('',{status:404});
  return new Response(await read(route));
 };
 const sync=()=>syncLiveServerSnapshot({cacheDir:path.join(temp,'live'),keys,fetcher});
 await publishItems(10);
 const first=await sync();assert.equal(first.data.hexItemStats.champions.Ahri.firstItems[0].games,10);
 await sync();assert.equal(optionalChecks,1);
 now+=7*3600_000;await publishItems(20);
 const next=await sync();assert.equal(next.release,first.release);assert.equal(next.data.hexItemStats.champions.Ahri.firstItems[0].games,20);
 offline=true;assert.ok((await sync()).data.hexItemStats);
 now+=37*3600_000;assert.equal((await sync()).data.hexItemStats,null);
});

const own={puuid:'fixture-public-account',gameName:'Fixture',summonerId:1};
const discover=async()=>({port:12345,password:'mock',region:'KR'});
const raw=id=>({gameId:id,queueId:420,gameDuration:1200,gameCreation:1700000000000,gameVersion:game.version,
 participantIdentities:[{participantId:1,player:own}],participants:[{puuid:own.puuid,participantId:1,championId:22,teamId:100,stats:{kills:1,win:true}}]});
const waitAbort=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));

test('same-page reads join, while fresh supersedes an older list and its detail bindings',async()=>{
 const gate=Promise.withResolvers(),started=Promise.withResolvers();let pages=0;
 const service=createMatchHistoryService({discover,request:async(_,route)=>{
  if(route.includes('current-summoner'))return own;
  if(route.includes('/matches?')){
   const n=++pages;
   if(n===2){started.resolve();await gate.promise;}
   return {games:{games:[raw(n)]}};
  }
  return raw(Number(route.split('/').at(-1)));
 }});
 const {handle}=await service.execute('page',{source:'lcu'}),params={handle,start:20};
 const older=service.execute('page',params);await started.promise;
 const ordinary=service.execute('page',params);await tick();assert.equal(pages,2);
 const newest=await service.execute('page',{...params,fresh:true});gate.resolve();
 assert.equal(newest.games[0].id,3);
 for(const result of await Promise.all([older,ordinary,service.execute('page',params)]))assert.equal(result.games[0].id,3);
 await assert.rejects(service.execute('detail',{handle,id:2}),/请先加载/);
 assert.equal(pages,3);
});

test('evicted associations reload pages; five parallel summaries share one token and cancel the tail',async()=>{
 let tokens=0,requests=0,aborted=0,short=false;
 const service=createMatchHistoryService({discover,request:async(_,route)=>{
  if(route.includes('current-summoner'))return own;
  tokens++;await tick();return {accessToken:'mock'};
 },sgp:async({route,signal})=>{
  if(!route.includes('startIndex'))return {json:raw(1)};
  requests++;const start=Number(new URL(route,'https://fixture.test').searchParams.get('startIndex'));
  if(short&&start>600){try{await waitAbort(signal);}finally{aborted++;}}
  return {games:Array.from({length:short?1:20},(_,i)=>({json:raw(start+i+1)}))};
 }});
 const {handle}=await service.execute('page',{source:'sgp',count:100});assert.equal(tokens,1);
 for(let i=1;i<=5;i++)await service.execute('page',{handle,start:i*100,count:100});
 assert.equal(requests,30);
 await service.execute('page',{handle,count:100});assert.equal(requests,35);
 assert.equal((await service.execute('detail',{handle,id:1})).game.id,1);
 short=true;
 assert.equal((await service.execute('page',{handle,start:600,count:100})).games.length,1);
 await tick();assert.equal(aborted,4);
});

test('a timed-out token read cannot expire another query or put healthy SGP pages on cooldown',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout']});
 t.mock.method(performance,'now',()=>Date.now());
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 let reads=0,calls=0;
 const service=createMatchHistoryService({operationDeadlineMs:400,discover:async()=>{await delay(285);return discover();},
  request:async(_,route)=>{
   if(route.includes('current-summoner'))return own;
   assert.equal(route,'/entitlements/v1/token');
   reads++;await delay(180);return {accessToken:'mock'};
  },
  sgp:async()=>({games:[{json:raw(++calls)}]})});
 const page=()=>service.execute('page',{source:'sgp',queue:420});
 const first=assert.rejects(page(),/超时/);
 t.mock.timers.tick(285);await tick();assert.equal(reads,1);
 const second=page();await tick();
 t.mock.timers.tick(115);await first;
 t.mock.timers.tick(65);
 assert.equal((await second).source,'sgp');
 assert.equal((await page()).source,'sgp');
 assert.equal(calls,2);assert.equal(reads,2);
});

test('absolute deadlines abort SGP and alias reads, releasing all scheduler slots',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const signals=[];
 const hold=signal=>{signals.push(signal);return waitAbort(signal);};
 const service=createMatchHistoryService({discover,request:async(_,route)=>route.includes('current-summoner')?own:{accessToken:'mock'},
  aliases:(_auth,_query,{signal})=>hold(signal),sgp:({signal})=>hold(signal)});
 const ended=Promise.allSettled([service.execute('search',{query:'Fixture'}),service.execute('page',{source:'sgp'}),service.execute('page',{source:'sgp'})]);
 await tick();assert.equal(signals.length,3);t.mock.timers.tick(8001);
 assert.ok((await ended).every(row=>row.status==='rejected'&&/超时/.test(row.reason.message)));
 assert.ok(signals.every(s=>s.aborted));await tick();
 const [a,b]=await Promise.all([service.execute('own-summary-context',{fresh:false}),service.execute('own-summary-context',{fresh:false})]);
 assert.equal(a.session,b.session);
});

test('failed eligibility still rechecks phase and clears stale draft data',async()=>{
 let phase='ChampSelect';
 const snapshot=await clientSnapshot('',{discover,request:async(_,route)=>{
  if(route.endsWith('gameflow-phase'))return phase;
  if(route.includes('champ-select/v1/session'))return {gameId:123,localPlayerCellId:0,myTeam:[{cellId:0,championId:22}]};
  if(route.endsWith('champion-ids')){phase='InProgress';throw Object.assign(Error('missing'),{status:404});}
  return route.endsWith('current-summoner')?own:{};
 }});
 assert.equal(snapshot.phase,'InProgress');assert.equal(snapshot.session,null);assert.equal(snapshot.eligibility,null);
});

test('current rune page must still be selected with identical styles and perks at the last read',async()=>{
 const page=getBuild(game.champions.find(c=>c.id==='Ashe'),'bottom',game).runePage;
 for(const change of [{current:false},{subStyleId:0},{selectedPerkIds:[]},{id:13}]){
  let saved,reads=0,writes=0;
  const result=await writeRunePage({page,trees:game.runes},{discover,request:async(_,route,method='GET',body)=>{
   if(route.endsWith('gameflow-phase'))return 'Lobby';
   if(method==='PUT'){assert.equal(route,'/lol-perks/v1/pages/12');writes++;saved={...body,id:12};return saved;}
   assert.equal(route,'/lol-perks/v1/pages');
   return [!saved?{id:12,isEditable:true,current:true}:++reads===1?saved:{...saved,...change}];
  }});
  assert.equal(writes,1);assert.equal(result.complete,false);assert.equal(result.selected,false);assert.equal(result.savedPageId,12);
 }
});

test('normal in-game status reads verify stable IDs on loopback without repeated discovery or usage withdrawal',async()=>{
 let time=1000,contexts=0,account=own;
 const now=()=>time,events=[],transport={},gate=Promise.withResolvers();
 const collector=createChampionUsageCollector({now,champions:()=>game.champions,onChange:s=>events.push(s.status),request:async(_,op)=>{
  if(op==='own-summary-context'){
   contexts++;if(contexts===1)await gate.promise;
   return {session:'a'.repeat(32),server:'KR',cacheKey:'b'.repeat(64)};
  }
  return {session:'a'.repeat(32),cursor:'c'.repeat(32),source:'lcu',target:500,identified:1,scanned:1,complete:true,counts:{22:1}};
 }});
 const request=async(_,route)=>route.endsWith('gameflow-phase')?'InProgress':route.endsWith('current-summoner')?account:{};
 const status=()=>clientSnapshot('',{discover,request,now});
 const first=collector.observe(await status(),transport),second=collector.observe(await status(),transport);
 gate.resolve();await Promise.all([first,second]);assert.equal(contexts,1);
 events.length=0;
 for(let i=0;i<5;i++){
  time+=3000;const snapshot=await status();assert.equal(String(snapshot.own.summonerId),'1');
  await collector.observe(snapshot,transport);
 }
 assert.equal(contexts,1);assert.deepEqual(events,[]);assert.equal(collector.snapshot().usage.sampled,1);
 account=null;
 const verification=collector.observe(await status(),transport);
 assert.equal(collector.snapshot().usage.sampled,0);await verification;
});

test('optional live events abort after 450 ms without moving the mandatory acquisition time',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:12345});
 let eventSignal;
 const reading=liveSnapshot(game.champions,{gameId:1},async(route,options)=>{
  if(route.endsWith('eventdata')){eventSignal=options.signal;return waitAbort(eventSignal);}
  if(route.endsWith('playerlist'))return [{summonerName:'Me',rawChampionName:'Ashe',items:[],team:'ORDER'}];
  return route.endsWith('activeplayer')?{summonerName:'Me',currentGold:500,level:6}:{gameTime:12};
 });
 await tick();t.mock.timers.tick(451);
 const result=await reading;assert.ok(eventSignal.aborted);assert.equal(result.at,12345);assert.equal(result.gold,500);assert.equal(result.objectives.available,false);
});

test('LAN hello and welcome precede application traffic; receiver accepts a room burst but remains bounded',async t=>{
 const writes=[],socket=Object.assign(new EventEmitter(),{
  setKeepAlive(){},write(line){writes.push(JSON.parse(line));},end(){},destroy(){this.destroyed=true;},
 });
 t.mock.method(net,'connect',()=>socket);
 const service=createRoomService({nick:'Client',discovery:false}),room='123456',v=ROOM_PROTOCOL;
 const joined=service.join({host:'localhost',port:18380,room,pin:'123456'});
 const send=frame=>socket.emit('data',Buffer.from(encodeFrame(frame)));
 const share={lineup:[],pick:null,at:100};
 assert.throws(()=>service.publish(share));assert.equal(writes.length,0);
 socket.emit('connect');assert.throws(()=>service.publish(share));
 send({kind:'welcome',v,room,members:[{nick:'Host'},{nick:'Guest'}]});await joined;
 service.publish(share);assert.deepEqual(writes.map(frame=>frame.kind),['hello','state']);
 const frame=i=>({v,kind:'state',from:i%2?'Host':'Guest',...share});
 for(let i=0;i<100;i++)send(frame(i));
 assert.ok(!socket.destroyed);assert.equal(service.snapshot().members.find(m=>m.nick==='Host').share.at,100);
 socket.emit('data',Buffer.from(encodeFrame(frame(1)).repeat(800)));
 assert.equal(socket.destroyed,true);service.leave();
});

test('brief LCU websocket opens increase retry delays until one remains stable',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const sockets=[];
 const watcher=createLcuEventSubscriber({webSocketFactory:()=>{
  const socket=Object.assign(new EventEmitter(),{send(){},close(){}});sockets.push(socket);return socket;
 }});
 watcher.sync({port:12345,password:'mock'});
 for(const delay of [1000,2000,4000]){
  const count=sockets.length;const socket=sockets.at(-1);
  socket.emit('open');socket.emit('close');t.mock.timers.tick(delay-1);assert.equal(sockets.length,count);
  t.mock.timers.tick(1);assert.equal(sockets.length,count+1);
 }
 sockets.at(-1).emit('open');t.mock.timers.tick(30000);sockets.at(-1).emit('close');
 t.mock.timers.tick(1000);assert.equal(sockets.length,5);watcher.disconnect();
});

test('changed queue, map or mode withdraws a displayed same-ID report and permits recovery',async()=>{
 const state={connected:true,phase:'EndOfGame',gameId:'12',account:'a',transport:{},game:{queueId:420,mapId:11,gameMode:'CLASSIC'}};
 let visible=null;
 const lifecycle=createPostGameLifecycle({current:()=>state,read:async c=>({gameId:c.gameId,...c.game}),show:v=>visible=v,hide:()=>visible=null});
 await lifecycle.observe();assert.equal(visible.queueId,420);
 for(const update of [{queueId:440},{mapId:12},{gameMode:'ARAM'}]){
  Object.assign(state.game,update);
  const pending=lifecycle.observe();assert.equal(visible,null);await pending;
  assert.equal(visible.gameId,'12');
 }
 lifecycle.dispose();
});

test('exact conversion titles beat weak icons both ways, strong conflicts abstain, agreement uses the selected score',()=>{
 const augments=[{id:1205,name:'物理转魔法'},{id:1206,name:'魔法转物理'}];
 for(const [i,aug] of augments.entries()){
  const other=augments[1-i],icon=score=>({candidates:[{...other,score}]});
  const hit=fuseCardRecognition(icon(.5),'【'+aug.name+'】',augments);
  assert.equal(hit.id,aug.id);assert.equal(hit.ocrScore,1);
  const conflict=fuseCardRecognition(icon(.95),aug.name,augments);
  assert.equal(conflict.id,null);assert.equal(conflict.confidence,'low');assert.equal(conflict.ocrScore,null);
 }
 const chosen=fuseCardRecognition({candidates:[{id:1206,score:.94}]},'物理转木法',augments);
 assert.equal(chosen.id,1206);assert.equal(chosen.ocrScore,.25);
});

test('full BGRA search remains synchronous on shifted cards and sees changes across every thumbnail column',async()=>{
 const base=Buffer.alloc(24*8*4),before=computeBandSignature(base,24,8);
 for(let x=0;x<24;x++){
  const changed=Buffer.from(base);
  for(let y=0;y<8;y++)changed.fill(30,(y*24+x)*4,(y*24+x+1)*4);
  assert.equal(bandSignatureChanged(before,computeBandSignature(changed,24,8)),true);
 }
 const width=1920,height=1080,data=Buffer.alloc(width*height*4),image={width,height,data,format:'bgra'};
 const imageDir='data/images/augment',templates=await loadAugmentTemplates({imageDir,augments:game.augments});
 // The smaller first card loses its correct scale if only two global
 // seeds survive the coarse pass.
 const ref=hex.entries.Aatrox,preferIds=new Set([...ref.augmentIds,...(ref.augmentStats?.rows||ref.poolEvidence.rows).filter(r=>r.games>0).map(r=>r.id)]);
 for(const cards of [
  [[1237,0,-11,96],[1048,9,-9],[1004,9,-9]],
  [[1048,0,0],[1013,9,0],[1004,0,0]],
 ]){
  data.fill(0);
  for(const [i,slot] of defaultHexCardSlots(width,height).entries()){
   const rect=slot.iconRect,[id,dx,dy,side=rect.width]=cards[i];
   const img=decodePng(await fs.readFile(path.join(imageDir,id+'.png')));
   for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const src=(Math.floor(y*img.height/side)*img.width+Math.floor(x*img.width/side))*4;
    const dst=((rect.y+y+dy)*width+rect.x+x+dx)*4;
    for(let c=0;c<4;c++)data[dst+c]=img.data[src+(c===3?3:2-c)];
   }
  }
  const results=matchHexCardsFromImage(image,templates);
  assert.equal(results.length,3);assert.equal(typeof quickDetectHexCards(image,templates).visible,'boolean');
  for(const hit of results)assert.ok(hit.candidates.some(c=>c.id===cards[hit.slot][0]&&c.score>.8));
  // Only 1237 needs title evidence to break a three-way icon tie.
  const recognized=results.map(hit=>fuseCardRecognition(hit,cards[hit.slot][0]===1237?'质变：黄金阶':'',game.augments,{preferIds}).id);
  assert.deepEqual(recognized,cards.map(([id])=>id));
 }
});

async function itemSetFixture(t){
 const root=await temporary(t);await fs.writeFile(path.join(root,'LeagueClient.exe'),'fixture');
 const data={champions:[{id:'Ashe',key:22,name:'Ashe'}],items:{1001:{inStore:true,maps:{11:true}}}};
 const itemSet={uid:'rift-buddy-22-top-rift',title:'开黑搭子 · Ashe · 上路 · 峡谷 · 1',type:'custom',map:'SR',mode:'any',
  associatedChampions:[22],associatedMaps:[11],blocks:[{type:'Boots',items:[{id:'1001',count:1}]}]};
 return {root,data,itemSet,target:path.join(root,'Config','Champions','Ashe','Recommended')};
}

test('UID and rank share the initial directory scan and a change during final traversal prevents the link',async t=>{
 const {root,data,itemSet,target}=await itemSetFixture(t);
 let scans=0,selected=true;
 const io={...fs,readdir:async(...args)=>{if(++scans===2)selected=false;return fs.readdir(...args);}};
 await assert.rejects(importItemSet({itemSet,data,ownershipRoot:root},{discover,request:async()=>root,io,
  beforeCommit:async()=>{if(!selected)throw Error('stale selection');}}),/stale selection/);
 assert.equal(scans,2);
 assert.deepEqual(await fs.readdir(target),[]);
});

test('a duplicate UID created during the second selection check blocks both champion and legacy imports',async t=>{
 for(const legacy of [false,true]){
  const {root,data,itemSet,target}=await itemSetFixture(t);
  const folder=legacy?path.join(root,'Config','Global','Recommended'):target;
  const other=path.join(folder,'my-loadout.json'),content=JSON.stringify({uid:itemSet.uid});
  let checks=0;
  await assert.rejects(importItemSet({itemSet,data,ownershipRoot:root},{discover,request:async()=>root,beforeCommit:async()=>{
   if(++checks!==2)return;
   if(legacy)await fs.mkdir(folder,{recursive:true});
   await fs.writeFile(other,content);
  }}),/相同 UID/);
  assert.equal(checks,2);
  assert.equal(await fs.readFile(other,'utf8'),content);
  assert.deepEqual(await fs.readdir(target),legacy?[]:['my-loadout.json']);
 }
});

test('opponent requests start together and abort their shared signal when either fails',async()=>{
 const gate=Promise.withResolvers(),requests=[];
 const fetcher=(url,{signal})=>{
  requests.push({url,signal});
  return url.startsWith('https://op.gg/')?gate.promise:waitAbort(signal);
 };
 const pending=fetchOpponentBuild(game.champions[0],'top',game.champions[1],game,{fetcher});
 assert.equal(requests.length,2);assert.equal(requests[0].signal,requests[1].signal);
 gate.resolve(new Response('',{status:503}));await assert.rejects(pending);
 assert.equal(requests[0].signal.aborted,true);
});

test('completed opponent references stay within serialized and entry budgets on restart',async t=>{
 const root=await temporary(t),builds=JSON.parse(await fs.readFile('data/builds.json'));
 const base=Object.values(builds.entries).find(x=>x.role==='top'&&x.patch===game.patch);
 const entries={};
 for(const hero of game.champions.filter(c=>c.id!==base.champion)){
  const ref={...base,opponent:hero.id,scope:'specific-opponent',scopeEvidence:OPPONENT_SCOPE_EVIDENCE,roleSamples:null};
  delete ref.matchups;
  const url=new URL(base.sourceUrl);url.searchParams.set('target_champion',hero.id.toLowerCase());ref.sourceUrl=url.href;
  entries[opponentBuildKey(base.champion,base.role,hero.id,ref,ref.patch)]=ref;
 }
 await fs.writeFile(path.join(root,'opponent-builds.json'),JSON.stringify({schema:1,entries}));
 const loaded=await loadOpponentBuildSources(root,game);
 assert.ok(Object.keys(loaded).length>0&&Object.keys(loaded).length<=128);
 assert.ok(Buffer.byteLength(JSON.stringify({schema:1,entries:loaded}))<=4*1024*1024);
});

test('feedback writes the sanitized payload with compatible hash and a single durable idempotent receipt',async t=>{
 const root=await temporary(t),store=await createFeedbackStore(root),key=randomUUID();
 const value={version:1,appVersion:'1.4.7',text:'引号 " 和换行\n第二行',images:[],other:'excluded'};
 await store.save(value,{key});assert.deepEqual(await store.save(value,{key}),{id:key});
 const receipt=JSON.parse(await fs.readFile(path.join(root,key+'.json')));
 assert.equal(receipt.contentHash,feedHash(JSON.stringify(validateFeedback(value))));
 assert.equal(receipt.other,undefined);assert.equal(receipt.text,value.text);
 await assert.rejects(store.save({...value,text:'different'},{key}),{status:409});
});
