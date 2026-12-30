import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};

import {hexStatIndex} from '../src/core/hex-stat-index.mjs';
import {evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {currentHexChampionStatistics,currentHexAugmentStatistics} from '../src/core/hex-current-statistics.mjs';
import {hexDraftProfile} from '../src/core/hex-draft-profiles.mjs';
import {isCurrentHexData,isReadableHexData,isHexStatisticalDataReady,HEX_DATA_PENDING} from '../src/core/hex-data-current.mjs';
import {hexHandbookAugments,hexCurrentAugmentIds,hexManualAugments} from '../src/core/hex-acquisition.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {createGuideModel,selectGuide} from '../src/core/guide.mjs';
import {createHexRoundStore} from '../src/core/hex-round.mjs';
import {companionPlanView} from '../src/companion-view.mjs';
import vm from 'node:vm';
import fs from 'node:fs/promises';
const data={...game,hexBuilds:builds.entries},hero=data.champions.find(c=>c.id==='Sona'),id=hexManualAugments(data)[0].id;
const unavailable=[
 {...data,version:'99.1.1'},
 {...data,augmentVersion:'16.20.1'},
 {...data,augmentError:'offline'},
 {...data,sources:{...data.sources,augmentDescriptions:'https://other.invalid/kiwi.bin.json'}},
 {...data,sources:{...data.sources,augments:'https://other.invalid/augment-lists.json'}}
];
test('current raw source is readable without renewing archived mechanism authority',()=>{
 assert(isReadableHexData(data));assert.equal(isCurrentHexData(data),false);
 for(const bad of unavailable){
  assert.equal(isReadableHexData(bad),false);assert.deepEqual(hexHandbookAugments(bad),[]);assert.deepEqual(hexCurrentAugmentIds(bad,[id]),[]);
  const before=JSON.stringify(bad),build=getBuild(hero,'support',bad,{mode:'hex'});assert.equal(build.unavailable,true);assert.deepEqual(build.items,[]);
  const model=createGuideModel(bad,selectGuide(null,{id:hero.id,role:'support',mode:'hex',ownedAugmentIds:[999999]}));
  assert.deepEqual(model.hexMicroRoutes,[]);assert.deepEqual(model.route,[]);assert.equal(model.sourceUrl,null);assert.equal(model.nextSkill,null);assert.equal(model.ownedAugments[0].status,'missing');
  assert.equal(JSON.stringify(bad),before);
 }
});
test('missing current source leaves saved preparation intact and never invents a default or level-six ultimate',()=>{
 const saved={id:hero.id,role:'support',mode:'hex',coreIndex:2,coreId:'saved-core'},before=structuredClone(saved),missing={...data,hexBuilds:{}};
 const build=getBuild(hero,'support',missing,saved);assert.equal(build.unavailable,true);assert.deepEqual(build.items,[]);assert.equal(build.skillOrder,null);
 for(const surface of ['companion','build'])assert.match(companionPlanView(missing,{selection:saved,build},[],{surface}),/data-configuration-unavailable/);
 const live={available:true,at:Date.now(),champion:hero.id,mode:'hex',mapId:12,level:6,skills:{Q:2,W:2,E:1,R:0},inventory:[],inventoryKnown:true,gameTime:360,enemies:[],allies:[]};
 const model=createGuideModel(missing,selectGuide(null,saved),live);assert.equal(model.nextSkill,null);assert.equal(model.priority,null);assert.deepEqual(saved,before);
});
test('unreadable updates reject additions while old owned and comparison records remain removable',()=>{
 const store=createHexRoundStore({newToken:()=> 'withdrawn'});store.select(hero.id,data);store.change({...store.snapshot().manual,operation:'own',id},data);
 store.change({...store.snapshot().manual,operation:'compare',id},data);const bad={...unavailable[2],augments:[]};
 for(const operation of ['own','compare'])assert.throws(()=>store.change({...store.snapshot().manual,operation,id},bad),/4.0资料尚未就绪/);
 store.change({...store.snapshot().manual,operation:'remove',id},bad);store.change({...store.snapshot().manual,operation:'clear'},bad);
 assert.deepEqual(store.snapshot().manual.owned,[]);assert.deepEqual(store.snapshot().manual.options,[]);
});
test('actual handbook entry withdraws incoherent sources without clearing persistent records',async()=>{
 const app=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8'),favorites=[{id:'old',type:'hex',version:'16.20.1',augments:[id]}],before=structuredClone(favorites);
 const context=vm.createContext({data:unavailable[0],saved:{favorites},hexSelected:[id],hexCurrentAugmentIds,isCurrentHexData,isReadableHexData,HEX_DATA_PENDING,e:String,button:()=>''});
 vm.runInContext(app.match(/^function renderHex\(\).*$/m)[0],context);const html=context.renderHex();
 assert(html.includes(HEX_DATA_PENDING));assert(!html.includes('augment-card'));assert.deepEqual(favorites,before);
});

test('statistical readiness, readable catalogue and archived review are independent',()=>{
 assert.equal(isHexStatisticalDataReady(data),true);
 assert.equal(isHexStatisticalDataReady(data,'Evelynn'),false);
 assert.equal(isHexStatisticalDataReady({...data,hexBuilds:{}}),false);
 for(const bad of unavailable){
  assert.equal(isHexStatisticalDataReady(bad),false);
  assert.equal(hexStatIndex(bad),null);
 }
 for(const fn of [currentHexChampionStatistics,currentHexAugmentStatistics])
  assert.equal(fn(data).regionScope,'EUW 统计（Mayhem:Meta）');
});

test('independent AramHex counts take precedence only for the corresponding patch and scope',()=>{
 const hero='Jinx',id=1077,offers=[id,3078,1328];
 const hexStatistics={source:'AramHex',region:'CN',regionScope:'国服七区合并',patch:data.patch,
  heroes:[{hero,wins:540,games:1000}],validMatches:1000,validPlayerAppearances:10000,
  augments:[{id,wins:300,games:500}],snapshotAt:'2026-12-13T00:00:00Z'};
 const bundle={...data,hexStatistics};
 assert.equal(currentHexChampionStatistics(bundle).rows[0].winRate,.54);
 assert.equal(currentHexAugmentStatistics(bundle).rows[0].winRate,.6);
 const run=()=>evaluateHexOffers({data:bundle,hero,offers});
 assert.equal(run().cards[0].winRate,52.64,'global holdings cannot masquerade as local picks');
 const eu=hexStatIndex(bundle);
 bundle.hexStatistics={...hexStatistics,heroAugments:[{hero,id,games:100,wins:51}]};
 const cn=hexStatIndex(bundle);
 assert.notEqual(cn,eu);
 assert.equal(run().cards[0].winRate,51);
 assert.equal(run().cards[0].baselineWinRate,54);
 assert.equal(run().cards[1].winRate,null);
 assert.match(run().source,/国服/);
 for(const change of [{patch:'16.21'},{region:'other'},{rules:'ranked'},{heroes:[{hero,games:1,wins:2}]}]){
  bundle.hexStatistics={...hexStatistics,...change};
  assert.equal(currentHexChampionStatistics(bundle).source,'Mayhem:Meta');
 }
});

test('three positive holdings on a marksman cannot inherit a top grade from other heroes',()=>{
 const hero='Jinx',offers=[2104,1081,1115];
 const champions=data.champions.map(c=>({hero:c.id,wins:50000,games:100000}));
 const heroAugments=champions.map(({hero:id})=>id===hero
  ?{hero,id:2104,games:3,wins:3,lowSample:true}
  :{hero:id,id:2104,games:10000,wins:5900});
 heroAugments.push({hero,id:1081,games:50000,wins:26200},{hero,id:1115,games:50000,wins:25400});
 const bundle={...data,hexBuilds:{},hexStatistics:{source:'AramHex',region:'CN',patch:data.patch,heroes:champions,heroAugments}};
 const run=cards=>evaluateHexOffers({data:bundle,hero,offers:cards});
 const result=run(offers),bomb=result.cards[0];
 assert.equal(bomb.winRate,100,'retain the actual reported rate in the detail view');
 assert.equal(bomb.games,3);
 assert.equal(bomb.confidence,'偏少');
 assert.ok(bomb.posterior.mean>3,'the other heroes give this card a strong prior');
 assert.equal(bomb.supported,false);
 assert.ok(bomb.cautions.some(note=>note.includes('友军')));
 assert.equal(result.bestId,1081);
 assert.equal(run([...offers].reverse()).bestId,1081);
 assert.equal(run([2104,1103,1115]).cards[0].recommended,false);
});

test('confirmed shielding, an owned heal and an unrelated team item do not get the same advice',()=>{
 const bundle={...data,hexBuilds:{}};
 const card=(hero,owned=[],liveInventory=[])=>evaluateHexOffers({data:bundle,hero,offers:[2104],owned,liveInventory}).cards[0];
 const basic=card('Jinx'),healer=card('Soraka'),paired=card('Jinx',[1420]),shield=card('Jinx',[],[{id:3190,count:1}]);
 assert.equal(basic.supported,false);
 assert.ok(healer.score>basic.score);
 assert.match(healer.why.join(' '),/友军/);
 assert.ok(paired.score>basic.score);
 assert.match(paired.synergies.join(' '),/咏叹奏鸣/);
 assert.match(shield.why.join(' '),/钢铁烈阳之匣/);
 assert.ok(shield.score>basic.score);
 assert.equal(card('Jinx',[],[{id:6617,count:1}]).score,basic.score,'a multiplier is not a source of healing by itself');
 assert.equal(card('Jinx',[],[{id:3190,count:0}]).score,basic.score);
});

test('one unconfirmed three-game option cannot turn two weak cards into a first pick',()=>{
 const hero='Jhin',offers=[2104,1081,1115];
 const hexStatistics={source:'AramHex',region:'CN',patch:data.patch,heroes:[{hero,wins:50000,games:100000}],
  heroAugments:[{hero,id:2104,games:3,wins:3,lowSample:true},
   {hero,id:1081,games:50000,wins:23200},{hero,id:1115,games:50000,wins:23950}]};
 const result=evaluateHexOffers({data:{...data,hexBuilds:{},hexStatistics},hero,offers});
 assert.equal(result.bestId,null);
 assert.ok(result.cards.every(c=>!c.recommended));
 assert.match(result.summary,/样本不足.*两项历史偏弱/);
 assert.equal(result.comparison,null);
});

test('a feed-flagged low sample cannot be labelled a clear winner just because it exceeds 100 games',()=>{
 const hero='Jinx',offers=[1081,1115,1062];
 const hexStatistics={source:'AramHex',region:'CN',patch:data.patch,heroes:[{hero,games:10000,wins:5000}],
  heroAugments:offers.map((id,i)=>({hero,id,games:500,wins:i?250:320,lowSample:true}))};
 const result=evaluateHexOffers({data:{...data,hexStatistics},hero,offers});
 assert.equal(result.bestId,1081);
 assert.equal(result.decisionLabel,'优先参考');
 assert.equal(result.cards[0].confidence,'偏少');
});

test('standalone Mayhem observations can score a card without granting an OP.GG build',()=>{
 const hero='Jinx',id=1077,{poolEvidence,augmentStats}=data.hexBuilds[hero];
 const ref={champion:hero,patch:data.patch,source:'Mayhem:Meta',observationsOnly:true,poolEvidence,augmentStats};
 const sample=variant=>({...data,hexBuilds:{[hero]:variant}});
 const run=variant=>evaluateHexOffers({data:sample(variant),hero,offers:[id]});
 const verdict=run(ref);
 assert.equal(verdict.cards[0].winRate,augmentStats.rows.find(row=>row.id===id).winRate);
 assert.equal(verdict.cards[0].opggFeatured,false);
 assert.equal(hexStatIndex(sample(ref)).refs.has(hero),false);
 assert.equal(run({...ref,augmentStats:undefined}).mode,'popularity');
 assert.equal(run({...ref,poolEvidence:{...poolEvidence,champion:'Lux'}}).cards[0].winRate,null);
});

test('leave-one-hero-out field and family priors respond to a replaced build snapshot',()=>{
 const id=1077;
 const make=(hero,games,winRate)=>{
  const ref=data.hexBuilds[hero];
  return {...ref,augmentStats:{...ref.augmentStats,combos:[],rows:[
   {id,games,winRate,baselineWinRate:50,pickRate:4,rarity:'Gold',withheld:false}
  ]}};
 };
 const bundle={...game,hexBuilds:{Jinx:make('Jinx',39,58),Ashe:make('Ashe',1000,54),Zed:make('Zed',1000,46)}};
 const run=()=>evaluateHexOffers({data:bundle,hero:'Jinx',offers:[id]}).cards[0];
 const before=run(),index=hexStatIndex(bundle);
 assert.equal(before.posterior.global,0);
 assert.ok(before.posterior.similar>0);
 assert.equal(before.confidence,'偏少');
 bundle.hexBuilds={...bundle.hexBuilds,Jinx:make('Jinx',40,58)};
 const after=run();
 assert.notEqual(index,hexStatIndex(bundle));
 assert.equal(after.posterior.mean,before.posterior.mean);
 assert.ok(after.score>before.score&&after.score-before.score<1);
 bundle.hexBuilds={Jinx:make('Jinx',40,58)};
 assert.equal(run().posterior.mean,0);
});

test('base-kit profiles tolerate asset changes but withdraw on spell, stats or source mismatch',()=>{
 assert.ok(data.champions.filter(c=>hexDraftProfile(c,data.patch)).length>140);
 const changed=structuredClone(hero);
 changed.mechanicSource.character.sha256='a'.repeat(64);
 assert.ok(hexDraftProfile(changed,data.patch));
 changed.stats.hp++;
 assert.equal(hexDraftProfile(changed,data.patch),null);
 changed.stats.hp--;
 changed.mechanicSource.spells[0].description='已替换技能';
 assert.equal(hexDraftProfile(changed,data.patch),null);
 assert.equal(hexDraftProfile(hero,'17.1'),null);
});
