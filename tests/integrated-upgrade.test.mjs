import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};
import {createSlots,createRecommendationSearch} from '../src/core/recommend.mjs';
import {orderRecommendationPage} from '../src/core/recommendation-policy.mjs';
import {compositionFit} from '../src/core/composition-fit.mjs';
import {createCooperationGraph} from '../src/core/cooperation.mjs';
import {profile} from '../src/core/rules.mjs';
import {buildHexOwnedEquipmentPlan,evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {hexDecision} from '../src/core/hex-decisions.mjs';
import {hexOverlayState} from '../src/hex-overlay.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {itemConflicts} from '../src/core/mechanics.mjs';
import {hexChampionStatistics} from '../src/core/hex-champion-statistics.mjs';
import {hexAugmentStatistics} from '../src/core/hex-augment-statistics.mjs';
import {hexStatIndex} from '../src/core/hex-stat-index.mjs';
import {hexHeroPool} from '../src/core/hex-pool.mjs';
import {createBuildCache} from '../services/build-cache.mjs';
import {attachHexObservations} from '../services/data-generation.mjs';
import {feedHash} from '../services/data-feed.mjs';
import {publishHexStatisticsFeed} from '../services/hex-statistics-publish.mjs';
import {createHexStatisticsFeedSync} from '../services/hex-statistics-feed.mjs';
import {readOptionalStatistics} from '../services/game-data-prepare.mjs';

const data={...game,hexBuilds:builds.entries};
const champion=id=>game.champions.find(c=>c.id===id);
const bag=(...ids)=>ids.map(id=>({id,count:1}));
const hud=(hero,owned,extra)=>buildHexOwnedEquipmentPlan({data,hero,owned,...extra});
const ids=plan=>plan.items.map(i=>Number(i.id));

function jinxObservations(){
 const {poolEvidence,augmentStats}=builds.entries.Jinx;
 return attachHexObservations({},{entries:{},observations:{Jinx:{poolEvidence,augmentStats}}},game).Jinx;
}

test('a same-patch OP.GG refresh replaces a statistics-only entry and persists both Mayhem datasets',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rb-hex-refresh-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const placeholder=jinxObservations(),current={...game,hexBuilds:{Jinx:placeholder}};
 const {poolEvidence,augmentStats,...ref}=builds.entries.Jinx;
 assert.equal(placeholder.observationsOnly,true);
 assert.equal(ref.parserVersion,3);
 const refresh=createBuildCache({root,getData:()=>current,fetchHex:async()=>ref,interval:0});
 assert.equal(await refresh('Jinx','hex'),ref);
 const stored=JSON.parse(await fs.readFile(path.join(root,'hex-builds.json'),'utf8')).entries.Jinx;
 assert.deepEqual(stored,{...ref,poolEvidence,augmentStats});
 assert.deepEqual(current.hexBuilds.Jinx,stored);
 const newer={...placeholder,patch:'99.1'};
 current.hexBuilds={Jinx:newer};
 assert.equal(await refresh('Jinx','hex'),newer);
});

test('the handbook and statistics index accept the same independent Mayhem evidence without OP.GG',()=>{
 const ref=jinxObservations(),hero='Jinx';
 const pool=(entry,hexPoolObservations={})=>hexHeroPool({data:{...game,hexBuilds:{Jinx:entry},hexPoolObservations},hero});
 const row=model=>model.rows.find(r=>r.id===1077);
 const model=pool(ref);
 assert.equal(row(model).status,'observed');
 assert.equal(row(model).games,2667);
 assert.equal(model.evidence.source,'Mayhem:Meta');
 assert.equal(row(model).sourceUrl,ref.poolEvidence.sourceUrl);
 assert.equal(hexStatIndex({...game,hexBuilds:{Jinx:ref}}).poolSources.get(hero),ref.poolEvidence);
 for(const invalid of [{champion:'Ahri'},{patch:'1.1'},{source:'OP.GG'},{augmentStats:{}},
  {poolEvidence:{...ref.poolEvidence,champion:'Ahri'}}]){
  assert.equal(row(pool({...ref,...invalid,augmentIds:[1077]})).status,'unknown');
 }
 const newer={...ref.poolEvidence,fetchedAt:'2030-01-01T00:00:00Z',rows:[{id:1077,games:0,withheld:false}]};
 assert.equal(row(pool(ref,{schema:1,kind:newer.kind,patch:game.patch,entries:{Jinx:newer}})).status,'unobserved');
});

test('100 Ahri games put her first with Lee Sin while engage stays bounded',t=>{
 const slots=createSlots().map(s=>({...s,party:s.role==='mid',...(s.role==='jungle'?{locked:true,champion:'LeeSin'}:{})}));
 const input={slots,scope:'party',champions:game.champions,patch:game.patch,minimumFitScore:60,randomSeed:'integrated',
  familiarityByRole:{mid:{member:'fixture',mass:.85,usage:{sampled:100,counts:{Ahri:100}}}}};
 const rows=orderRecommendationPage(createRecommendationSearch(input).advance({limit:6}).rows);
 assert.equal(rows.length,6);
 assert.equal(rows[0].slots.find(s=>s.role==='mid').champion,'Ahri');
 assert.equal(rows[0].recommendationFit.score,rows[0].compositionFit.score);
 const graph=createCooperationGraph(game.champions,{links:[],currentPatch:game.patch});
 const member=(id,role)=>({champion:id,role,c:champion(id),p:profile(champion(id),role)});
 const lee=member('LeeSin','jungle'),galio=member('Galio','mid');
 const fit=mid=>compositionFit({members:[lee,mid]},graph).rawScore;
 const before=fit(galio),after=fit({...galio,p:{...galio.p,engage:false}});
 assert.ok(before>=after&&before-after<=12);
 t.diagnostic('Ahri #1, fit '+rows[0].recommendationFit.score+', utility '+rows[0].utility.score+', Galio '+before+' -> '+after+', gap '+(before-after));
});

test('confirmed inventory changes the four-way decision and manual and OCR agree',t=>{
 const offers=[1048,1030,1068,1996],input={data,hero:'Camille',offers,expectedCount:4};
 const initial=evaluateHexOffers(input);
 const live={...input,liveInventory:bag(3078)};
 const {verdict}=hexOverlayState({slots:offers.map(id=>({id})),verdict:evaluateHexOffers(live)});
 const manual=hexDecision({...live,options:offers});
 assert.equal(initial.bestId,1048);
 assert.equal(verdict.bestId,1996);
 assert.equal(manual.bestId,verdict.bestId);
 assert.equal(manual.summary,verdict.summary);
 const project=({id,score,why,recommended})=>({id,score,why,recommended});
 assert.deepEqual(manual.rows.map(project),verdict.cards.map(project));
 assert.ok(verdict.cards[3].equipmentFit.synergy>0);
 assert.match(verdict.cards[3].why.join(' '),/三相之力/);
 assert.deepEqual(evaluateHexOffers({...live,inventoryKnown:false}),initial);
 assert.equal(evaluateHexOffers({...live,offers:offers.slice(0,3)}).bestId,null);
 const ahri={data,hero:'Ahri',offers:[1004,1048,1030]};
 const pivot=evaluateHexOffers({...ahri,liveInventory:bag(3118)}).cards[0];
 assert.ok(pivot.equipmentFit.transitionCost>0&&pivot.score<evaluateHexOffers(ahri).cards[0].score);
 assert.match(pivot.why.join(' '),/转型成本.*残疫/);
 const routeProfile=getBuild(champion('Jinx'),'bottom',data,{mode:'hex'}).routeProfile;
 const route=evaluateHexOffers({data,hero:'Jinx',offers:[1048,1205,1068],routeProfile});
 assert.ok(route.cards[0].equipmentScore>0&&route.cards[1].equipmentScore<0);
 assert.match(route.cards[1].why.join(' '),/转型成本/);
 assert.doesNotMatch(route.cards[0].why.join(' '),/已购/);
 t.diagnostic('Camille '+initial.bestId+' -> '+verdict.bestId+', synergy '+verdict.cards[3].equipmentScore+', Malignance '+pivot.equipmentScore);
});

test('owned augments change guide and HUD together and order never changes the plan',()=>{
 const build=ownedAugmentIds=>getBuild(champion('Lux'),'mid',data,{mode:'hex',ownedAugmentIds});
 const owned=[1048,1030],plan=hud('Lux',owned);
 assert.notDeepEqual(ids(plan),ids(build([])));
 assert.deepEqual(ids(plan),ids(build(owned)));
 assert.equal(plan.nextItem.id,build(owned).hexEquipmentPlan.nextItem.id);
 assert.deepEqual(plan,hud('Lux',[1030,1048,1048]));
 for(const [hero,augments,inventory,excluded] of [
  ['Camille',[1996],bag(3078,3057),3100],['Jinx',[1048],[],4645],['Ahri',[1004],[],3118],
 ]){
  const result=hud(hero,augments,{liveInventory:inventory});
  assert.ok(!ids(result).includes(excluded));
  assert.ok(result.nextItem&&result.nextItem.id!==excluded);
  const card=evaluateHexOffers({data,hero,offers:augments,liveInventory:inventory}).cards[0];
  assert.ok(!card.keyItems.some(item=>item.id===excluded));
  assert.equal(card.nextItemHint.id,result.nextItem.id);
 }
});

test('every measured bundled hero-augment pair produces a conflict-free HUD plan',t=>{
 let samples=0,conflicts=0;
 for(const [hero,ref] of Object.entries(data.hexBuilds)){
  for(const row of ref.augmentStats?.rows||[]){
   if(!row.games||row.withheld)continue;
   const plan=hud(hero,[row.id]);
   assert.equal(plan.ownedAugments[0]?.id,row.id,hero+' '+row.id);
   assert.ok(plan.items.length>0&&plan.items.length<=6,hero+' '+row.id);
   if(plan.items.some((item,i)=>itemConflicts(item,plan.items.slice(0,i))))conflicts++;
   samples++;
  }
 }
 t.diagnostic(samples+' measured pairs, '+conflicts+' conflicts');
 assert.equal(samples,22518);
 assert.equal(conflicts,0);
});

// Two champions and four cards are enough to exercise numeric IDs, a missing
// hero/card row, uneven sample sizes, and the signed offline cache boundary.
test('signed AramHex tables reach the champion view, aggregate, index, offers and HUD',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rb-integrated-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const offers=[1048,1030,1068,1004],hero='Ahri',patch=game.patch;
 const local={...data,champions:['Ahri','Jinx'].map(champion),augments:game.augments.filter(a=>offers.includes(a.id)),
  hexBuilds:{Ahri:builds.entries.Ahri,Jinx:builds.entries.Jinx}};
 const original=hexStatIndex(local);
 const clock=()=>'2026-12-23T04:00:00Z',window={start:'2026-12-10T01:00:00Z',end_exclusive:'2026-12-23T01:00:00Z'};
 const shared={schema_version:1,mode:'normal',patch,window,snapshot_at:'2026-12-23T02:00:00Z'};
 const latest={...shared,path:'patches/'+patch+'/normal',matches:1000,seq:1,files:{}};
 const meta={...shared,license:'CC BY-NC 4.0',regions:['艾欧尼亚'],regions_combined:true,low_sample_threshold:500,
  matches:{valid:1000},hero_participations:10000,heroes:2,augment_exposure:'对局结束时持有，同人去重',files:{}};
 const counts=(games,wins)=>({games,wins,win_rate:wins/games});
 const pair=(games,wins)=>({...counts(games,wins),low_sample:games<meta.low_sample_threshold});
 const files={
  'heroes.json':{103:counts(5000,2600),222:counts(5000,2400)},
  'augments.json':Object.fromEntries(local.augments.map(a=>[a.id,{name:a.name,rarity:a.rarity.slice(1).toLowerCase()}])),
  'hero_augments.json':{103:{1048:pair(1000,600),1030:pair(400,200),1068:pair(900,450)},222:{1048:pair(200,60),1004:pair(600,300)}},
  'meta.json':meta,
 };
 for(const [name,value] of Object.entries(files)){
  const bytes=Buffer.from(JSON.stringify(value)),sha256=feedHash(bytes);
  latest.files[name]={size:bytes.length,sha256};
  if(name!=='meta.json')meta.files[name]=sha256;
 }
 const publicRoot=path.join(root,'public'),keyFile=path.join(root,'fixture.pem');
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),keys={fixture:publicKey.export({type:'spki',format:'pem'})};
 await fs.writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}));
 const fetcher=async url=>Response.json(url.endsWith('/latest.json')?latest:files[url.split('/').at(-1)]);
 await publishHexStatisticsFeed({data:local,publicRoot,keyFile,keyId:'fixture',keys,clock,fetcher});
 const sync=createHexStatisticsFeedSync({root,keys,clock,getData:()=>local,canActivate:()=>true,
  fetcher:async url=>new Response(await fs.readFile(path.join(publicRoot,new URL(url).pathname)))});
 await sync.check();
 assert.notEqual(hexStatIndex(local),original);
 const cached={...local,...await readOptionalStatistics(root,local,{keys})};
 assert.deepEqual(cached.hexStatistics,local.hexStatistics);
 assert.equal(cached.hexStatistics.heroAugments[103][1048].wins,600);
 const heroes=hexChampionStatistics(cached),totals=hexAugmentStatistics(cached);
 assert.equal(heroes.source,'AramHex');
 assert.equal(heroes.windowEndExclusive,window.end_exclusive);
 assert.deepEqual(heroes.rows.find(r=>r.hero===hero),{hero,winRate:.52,samples:5000,date:'2026-12-23'});
 const total=totals.rows.find(r=>r.id===1048);
 assert.equal(total.winRate,.55);
 assert.equal(total.holdingShare,.12);
 const verdict=evaluateHexOffers({data:cached,hero,offers});
 assert.match(verdict.source,/国服.*AramHex/);
 assert.equal(verdict.fetchedAt,shared.snapshot_at);
 assert.equal(verdict.bestId,1048);
 assert.equal(verdict.cards[0].winRate,60);
 assert.equal(verdict.cards[0].baselineWinRate,52);
 assert.equal(verdict.cards[0].pickRate,null);
 assert.equal(verdict.cards[1].confidence,'偏少');
 assert.equal(verdict.cards[3].winRate,null);
 const plan=buildHexOwnedEquipmentPlan({data:cached,hero,owned:[1004,1048]});
 assert.deepEqual(plan.ownedAugments.map(a=>a.winRate),[null,60]);
 assert.equal(evaluateHexOffers({data:{...cached,hexStatistics:null},hero,offers}).cards[0].winRate,55.4);
 t.diagnostic('CN Ahri 52%, 1048 held 60% (1000), aggregate 55% (1200)');
});
