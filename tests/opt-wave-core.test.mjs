import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import rift from '../data/builds.json' with {type:'json'};
import hex from '../data/hex-builds.json' with {type:'json'};
import conversions from '../src/core/hex-item-conversions.json' with {type:'json'};
import {createHexRoundStore,hexRoundSelection} from '../src/core/hex-round.mjs';
import {createGuideModel,selectGuide,validateGuideSelection} from '../src/core/guide.mjs';
import {createPreparationStore,validatePreparation} from '../src/core/preparation.mjs';
import {captureRoomConfigurations} from '../src/core/room-configuration.mjs';
import {hexDecision} from '../src/core/hex-decisions.mjs';
import {compareAugments} from '../src/core/hex-compare.mjs';
import {hexRecommendations} from '../src/core/hex-recommendations.mjs';
import {hexItemConversions} from '../src/core/hex-item-conversions.mjs';
import {hexItemSynergies} from '../src/core/hex-item-synergies.mjs';
import {createSlots,mergeClientSession,validateSlots,createRecommendationSearch,createRecommendationResources} from '../src/core/recommend.mjs';
import {clearManualPlayerPosition,moveChampion,reconcileClientDraft,selectManualChampion} from '../src/core/draft.mjs';
import {clientRecommendationDraft} from '../src/core/draft-intents.mjs';
import {buildHexOwnedEquipmentPlan,evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {itemConflicts} from '../src/core/mechanics.mjs';
import {configurationChoices} from '../src/core/configuration-choices.mjs';
import {DEFAULT_BUILD_SOURCE,projectBuildSources} from '../src/core/build-source.mjs';
import {getBuild,validReference,validReferenceForUse,validHexReference} from '../src/core/builds.mjs';
import {normalizeMatch,normalizeTimeline} from '../src/core/match-history/model.mjs';
import {normalizeAkariMatch,analyzeAkariHistory} from '../src/core/akari/bridge.mjs';
import {opponentFit,opponentAdjustment,summarizeEnemyTraits} from '../src/core/strategy.mjs';
import {profile} from '../src/core/rules.mjs';
import {identifyMode} from '../src/core/game-mode.mjs';
import {currentHexChampionStatistics} from '../src/core/hex-current-statistics.mjs';
import {buildHexRankings} from '../src/core/hex-rankings.mjs';
import {combatWindow} from '../src/core/live-estimate.mjs';
import {purchasePlan} from '../src/core/purchase.mjs';
import {hexCatalogDisabled} from '../src/core/hex-catalog.mjs';

const data={...game,hexBuilds:hex.entries,builds:projectBuildSources(rift.entries,DEFAULT_BUILD_SOURCE,game.patch)};
const champion=id=>data.champions.find(c=>c.id===id);
const hero='Ahri',ahri=champion(hero),selection={id:hero,role:'top',mode:'hex'};
const ids=rows=>rows.map(r=>r.id);
const offers=[1047,1029,1311,1996];
const reviewed={...data,patch:'16.21',version:'16.21.1',augmentVersion:'16.21.1',
 sources:{...data.sources,augmentDescriptions:conversions.source.binUrl,augments:'https://raw.communitydragon.org/16.21/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',items:'https://ddragon.leagueoflegends.com/cdn/16.21.1/data/zh_CN/item.json'},
 hexBuilds:{Ahri:{...hex.entries.Ahri,patch:'16.21',augmentStats:undefined,poolEvidence:undefined}}};

test('C-P0-01 four live offers survive guide projection and expire independently of the saved wishlist',()=>{
 const store=createHexRoundStore();
 const round=store.replaceOptions(hero,offers,data).manual;
 const current=hexRoundSelection({...selection,augmentIds:[1156]},round);
 assert.deepEqual(current.compareIds,offers.slice(0,3));
 assert.deepEqual(current.liveOfferIds,offers);
 assert.throws(()=>validateGuideSelection({...selection,compareIds:offers}));
 for(const liveOfferIds of [[1,2,3,4,5],[1,1],[1,0],[-1],[1.5],['1'],{},null]){
  assert.throws(()=>validateGuideSelection({...selection,liveOfferIds}));
 }
 assert.equal(hexRoundSelection(current,{...round,options:[1047]}).liveOfferIds,undefined);
 assert.equal(hexRoundSelection(current,null).liveOfferIds,undefined);
 const manual=selectGuide(null,{...selection,compareIds:offers});
 assert.deepEqual(manual.selection.liveOfferIds,offers);
 assert.deepEqual(manual.selection.compareIds,offers.slice(0,3));
 const guide=selectGuide(null,current);
 const model=createGuideModel(data,guide);
 assert.deepEqual(model.selection.liveOfferIds,offers);
 assert.deepEqual(ids(model.hexMicroRoutes.find(r=>r.kind==='reference').augments),offers);
 const many=selectGuide(null,{...current,ownedAugmentIds:[1156,1002,1112,1056,1048]});
 const reference=createGuideModel(data,many).hexMicroRoutes.find(r=>r.kind==='reference');
 assert.deepEqual(ids(reference.augments).filter(id=>offers.includes(id)),offers);
 assert.deepEqual(ids(createGuideModel(reviewed,guide).comparison),offers);
 const saved=validatePreparation(current);
 assert.deepEqual(saved.augmentIds,[1156]);
 const room=captureRoomConfigurations([{role:'top',champion:hero}],data,createPreparationStore(),{current,mode:'hex'});
 assert.equal(room.length,1);
 for(const key of ['ownedAugmentIds','compareIds','liveOfferIds']){
  assert.ok(!(key in saved));assert.ok(!JSON.stringify(room).includes(key));
 }
});

test('C-P0-01 every reviewed option participates in ranking, conversions and reroll coverage',()=>{
 const args={data:reviewed,hero,champion:ahri,augments:data.augments,patch:reviewed.patch,owned:[1004]};
 const conflicts=[1011,1088,1112,1194];
 for(const input of [{options:conflicts},{options:conflicts.slice(0,3),liveOfferIds:conflicts}]){
  const a={...args,...input};
  assert.deepEqual(ids(compareAugments(a)),conflicts);
  assert.deepEqual(ids(hexRecommendations(a).rows),conflicts);
  assert.deepEqual(ids(hexDecision(a).rows),conflicts);
  assert.equal(hexDecision(a).reroll.recommended,true);
 }
 for(const options of [[1011,1088,1112,1047],[1011,1088,1112,999999],[1011,1088,1112,1112],[...conflicts,1047]]){
  assert.equal(hexDecision({...args,options}).reroll.recommended,false);
 }
 // The reviewed test fixture must supply the matching historical source hash.
 const rule=conversions.rules.find(r=>r.id===3058);
 const fixture={...reviewed,augments:data.augments.map(a=>a.id===rule.id?{...a,effectSourceHash:rule.effectSourceHash}:a)};
 for(const fn of [hexItemConversions,hexItemSynergies]){
  const options=[1011,1088,1112],liveOfferIds=[...options,rule.id];
  const input={hero,data:fixture,preparedItems:[3031],options};
  assert.deepEqual(fn(input),[]);
  assert.equal(fn({...input,liveOfferIds})[0].augment.id,rule.id);
  assert.equal(fn({...input,options:liveOfferIds})[0].state,'offered');
 }
});

const player=(cellId,id,assignedPosition)=>({cellId,championId:champion(id).key,assignedPosition,pickState:'locked'});
const session={gameId:42,localPlayerCellId:0,myTeam:[player(0,'Ashe','BOTTOM'),player(1,'Lux','MIDDLE')]};
const merge=(slots,myTeam=session.myTeam,options={})=>mergeClientSession(slots,{...session,myTeam},data.champions,options);
const byRole=(slots,role)=>slots.find(s=>s.role===role);

test('C-P0-02 explicit client placement reconciles a prospective manual pick and preserves lane ownership',()=>{
 const slots=selectManualChampion(createSlots(),'mid','Ashe');
 Object.assign(byRole(slots,'mid'),{party:false,partyManual:true});
 const options={playerPosition:{cellId:0,role:'bottom'}};
 const result=merge(slots,[session.myTeam[0]],options);
 validateSlots(result.slots,data.champions);
 assert.deepEqual(byRole(result.slots,'mid'),{role:'mid',party:false,partyManual:true,champion:null,locked:false});
 assert.equal(byRole(result.slots,'bottom').clientCellId,0);
 assert.equal(byRole(result.slots,'bottom').champion,'Ashe');
 assert.equal(byRole(slots,'mid').champion,'Ashe');
 const duplicate=merge(result.slots,[session.myTeam[0],player(1,'Ashe','MIDDLE')],options);
 validateSlots(duplicate.slots,data.champions);
 assert.equal(duplicate.unassigned[0].cellId,1);
 assert.equal(byRole(duplicate.slots,'bottom').clientCellId,0);
});

test('a duplicate mid-trade pick preserves both manual lanes and projects only the canonical champion',()=>{
 const ashe=player(1,'Ashe','BOTTOM'),lux=player(2,'Lux','MIDDLE');
 const initial=merge(createSlots(),[ashe,lux]).slots;
 const manual=moveChampion(moveChampion(initial,'bottom','jungle'),'mid','support');
 // The traded roster row arrives before the original pick stops filling the empty row.
 const trade={...session,myTeam:[{...lux,championId:ashe.championId},{...ashe,championId:0}],
  actions:[[{type:'pick',actorCellId:1,championId:ashe.championId,completed:true}]]};
 const {slots}=mergeClientSession(manual,trade,data.champions);
 const projection=clientRecommendationDraft(slots,trade,data.champions);
 for(const board of [slots,projection.slots]){
  validateSlots(board,data.champions);
  const jungle=byRole(board,'jungle'),support=byRole(board,'support');
  assert.equal(jungle.clientCellId,1);assert.equal(jungle.champion,'Ashe');assert.equal(jungle.manualPosition,true);
  assert.equal(support.clientCellId,2);assert.equal(support.manualPosition,true);
  assert.equal(support.champion,null);assert.equal(support.locked,false);
 }
 assert.deepEqual(projection.session.myTeam.map(p=>p.championId),[0,ashe.championId]);
 const settled=merge(slots,[player(1,'Lux','BOTTOM'),player(2,'Ashe','MIDDLE')]).slots;
 validateSlots(settled,data.champions);
 assert.equal(byRole(settled,'jungle').champion,'Lux');assert.equal(byRole(settled,'support').champion,'Ashe');
 assert.equal(byRole(settled,'support').manualPosition,true);
});

test('C-P0-03 same-game partial snapshots reserve an empty manual lane until release or transition',()=>{
 const initial=moveChampion(merge(createSlots()).slots,'mid','support');
 const partial=merge(initial,session.myTeam.slice(0,1)).slots;
 const reserved=byRole(partial,'support');
 assert.equal(reserved.clientCellId,1);assert.equal(reserved.manualPosition,true);
 assert.equal(reserved.champion,null);assert.equal(reserved.locked,false);
 const conflict=merge(partial,[session.myTeam[0]],{playerPosition:{cellId:0,role:'support'}});
 assert.equal(conflict.positionConflict,'support');
 assert.equal(byRole(conflict.slots,'support').clientCellId,1);
 const restored=merge(conflict.slots).slots;
 assert.equal(byRole(restored,'support').champion,'Lux');
 assert.equal(byRole(restored,'support').manualPosition,true);
 validateSlots(restored,data.champions);
 assert.equal(byRole(merge(clearManualPlayerPosition(partial,1)).slots,'mid').champion,'Lux');
 const next=reconcileClientDraft({slots:partial,clientGameId:'42'},43);
 assert.ok(next.newGame&&next.draft.slots.every(s=>s.clientCellId===undefined&&!s.manualPosition));
});

test('C-P0-04 plans, offers, community and statistical fallbacks respect exclusive families and upgrades',()=>{
 const stats={firstItems:[3004,3100,3089].map(id=>({id,winRate:51,games:100})),coreBuilds:[{items:[3004,3100,3157]}]};
 const fixture={...data,hexItemStats:{patch:data.patch,champions:{Ahri:stats}},
  communityRadar:{patch:data.patch,plays:[{hero,title:'fixture',augmentIds:[1311],itemIds:[3100,3004],evidenceTier:'community-trending'}]}};
 const held=(...ids)=>ids.map(id=>({id,count:1}));
 for(const snapshot of [data,fixture])for(const liveInventory of [[],held(3003,3078),held(3040,3078),held(3004,3100)]){
  const args={data:snapshot,hero,liveInventory};
  const plan=buildHexOwnedEquipmentPlan({...args,owned:[1311,1996]});
  const cards=evaluateHexOffers({...args,offers:[1311,1996,1056]}).cards;
  for(const [items,next] of [[plan.items,plan.nextItem],...cards.map(card=>[card.keyItems,card.nextItemHint])]){
   assert.ok(items.length>0);
   const route=ids(items);
   for(const [i,id] of route.entries())assert.equal(itemConflicts(id,route.slice(0,i)),false);
   if(next)assert.equal(itemConflicts(next.id,route.filter(id=>id!==next.id)),false);
   if(liveInventory.length){
    const excluded=liveInventory[0].id===3004?[3003,3078]:[3004,3100];
    assert.ok(![...route,next?.id].some(id=>excluded.includes(id)));
    assert.ok(!ids(liveInventory).includes(next?.id));
   }
  }
 }
 const transformed=buildHexOwnedEquipmentPlan({data,hero,owned:[1311],liveInventory:held(3040)});
 assert.equal(transformed.items.find(row=>row.id===3003).owned,true);
 assert.ok(![3003,3004].includes(transformed.nextItem?.id));
});

test('C-P0-05 / C-P2-08 only alternatives are reused across data wrappers and live selections',()=>{
 let enumerations=0;
 const buildSources=new Proxy(rift.entries,{ownKeys(target){enumerations++;return Reflect.ownKeys(target);}});
 const snapshot={...data,buildSources,flashSlot:'d'};
 const first=getBuild(ahri,'top',snapshot,selection);
 const plain=configurationChoices(snapshot,selection,first);
 const before=configurationChoices(snapshot,{...selection,augmentIds:[1047],compareIds:[1029],ownedAugmentIds:[1156]},first);
 assert.notStrictEqual(plain[1].build,before[1].build);
 assert.deepEqual(before[1].build.hexEquipmentPlan.ownedAugments.map(a=>a.id),[1156]);
 const current={...selection,augmentIds:[1311],compareIds:[1996],ownedAugmentIds:[1156],liveOfferIds:offers};
 const build={...first};
 const after=configurationChoices({...snapshot},current,build);
 assert.strictEqual(after[0].selection,current);assert.strictEqual(after[0].build,build);
 assert.ok(after.length>1);assert.strictEqual(after[1].build,before[1].build);
 createGuideModel({...snapshot},selectGuide(null,current));
 assert.equal(enumerations,0);
 const changed=configurationChoices({...snapshot,flashSlot:'f'},current,build);
 assert.notStrictEqual(changed.at(-1).build,after.at(-1).build);
 assert.equal(changed.at(-1).build.summoners[1],'SummonerFlash');
 const fresh=configurationChoices({...snapshot,hexBuilds:{...snapshot.hexBuilds}},current,build);
 assert.notStrictEqual(fresh[1].build,before[1].build);
});

test('C-P0-06 malformed equipment rows fail on strict, obsolete and Hex paths without throwing',()=>{
 const ref=data.builds['Ahri:mid'],hexRef=hex.entries.Ahri;
 const patch=(ref,changes)=>({...ref,core:[{...ref.core[0],...changes}]});
 for(const changes of [{early:1},{early:[0]},{early:Array(13).fill(1)},{samples:1.5},{samples:-1},{wins:ref.core[0].samples+1},{winRate:130},{wins:0,winRate:25},{pickRate:-1},{wins:NaN}]){
  const bad=patch(ref,changes);
  assert.equal(validReference(bad,ahri,'mid',data),false);
  assert.equal(validReferenceForUse(bad,ahri,'mid',data),false);
  assert.equal(validReferenceForUse(patch(bad,{items:[999999,3003,3089]}),ahri,'mid',data),false);
  assert.equal(validHexReference(patch(hexRef,changes),ahri,data),false);
 }
 for(const row of [null,1,[],{items:null}]){
  for(const key of ['core','start','boots','later'])assert.equal(validHexReference({...hexRef,[key]:key==='later'?[[row]]:[row]},ahri,data),false);
 }
 assert.equal(validReference(patch(ref,{samples:0,wins:0,winRate:null,pickRate:null}),ahri,'mid',data),true);
 assert.equal(validReference(patch(ref,{wins:undefined,winRate:51}),ahri,'mid',data),true);
 assert.doesNotThrow(()=>getBuild(ahri,'mid',{...data,builds:{'Ahri:mid':patch(ref,{early:1})}},{mode:'rift'}));
});

const puuid='synthetic_jungle_player';
function rawGame(gameId=42){
 return {json:{gameId,gameMode:'CLASSIC',mapId:11,queueId:420,gameType:'MATCHED_GAME',gameDuration:1237,
  participants:Array.from({length:10},(_,i)=>({participantId:i+1,teamId:i<5?100:200,championId:22+i,
   puuid:i===0?puuid:'synthetic_other_player_'+i,teamPosition:i?'MIDDLE':'JUNGLE',win:i<5,
   kills:2,deaths:2,assists:3,totalDamageDealtToChampions:5000+i,physicalDamageDealtToChampions:2000,
   totalMinionsKilled:0,neutralMinionsKilled:100,spell1Id:4,spell2Id:11}))}};
}
const normalize=raw=>normalizeAkariMatch(raw,'sgp',puuid);
function timeline(events=[]){
 const frames=Array.from({length:21},(_,i)=>({timestamp:i*60000,events:i===5?events:[],
  participantFrames:{1:{participantId:1,level:i===3?3:4,minionsKilled:0,jungleMinionsKilled:16,position:{x:3900,y:11000}}}}));
 frames.push({timestamp:1237000,participantFrames:{},events:[]});
 return normalizeTimeline({frames});
}
const analyze=(t,raw=rawGame())=>analyzeAkariHistory([normalize(raw)],{timelines:{42:t}});

test('C-P0-07 malformed LCU and SGP rows drop only their own game without shifting participant indices',()=>{
 for(const source of ['sgp','lcu']){
  const good=rawGame().json;
  if(source==='lcu'){
   good.participantIdentities=good.participants.map(p=>({participantId:p.participantId,player:{puuid:p.puuid}}));
   good.participants=good.participants.map(p=>({...p,stats:{...p}}));
  }
  const wrap=g=>source==='sgp'?{json:g}:g;
  const stub=normalizeAkariMatch(wrap({...good,participants:[]}),source,puuid);
  assert.deepEqual(stub.participants,[]);assert.equal(stub.self,null);
  for(const mutate of [g=>g.participants[2]=null,g=>g.participants[4]=[],g=>g.participants='bad',
   g=>g.teams=[null],g=>g.teams={},g=>g.teams=[{teamId:100,bans:[null]}],g=>g.teams=[{bans:1}],
   g=>g.participantIdentities=[null],g=>g.participantIdentities=[{player:3}],
   ...(source==='lcu'?[g=>g.participants[2].stats=null,g=>g.participants[2].stats=1]:[])]){
   const bad=structuredClone(good);mutate(bad);
   assert.equal(normalizeMatch(wrap(bad),source,puuid),null);
   const page=[bad,good].map(g=>normalizeAkariMatch(wrap(g),source,puuid)).filter(Boolean);
   assert.equal(page.length,1);assert.equal(page[0].participants[4].damage,5004);
  }
 }
});

test('C-P0-08 the terminal frame, 1/3/4 minute samples, 14-minute prefix and end coverage are independent',()=>{
 const full=timeline(),actual=analyze(full),aligned=analyze({...full,frames:full.frames.slice(0,-1)});
 assert.deepEqual(actual.jungle,aligned.jungle);
 assert.equal(actual.map[42].details.jungle.minutePositions.length,14);
 assert.ok(actual.jungle.firstClearCamp);
 assert.equal(actual.jungle.earlyGank.level3GankCount,0);
 assert.equal(actual.jungle.objectives.avgDragons,0);
 for(const minute of [1,3,4,10,18]){
  const shifted=structuredClone(full);shifted.frames[minute].timestamp+=3000;
  const result=analyze(shifted);
  assert.equal(result.jungle.firstClearCamp!==null,minute!==1);
  assert.equal(result.jungle.earlyGank.level3GankCount!==null,![3,4].includes(minute));
  assert.equal(result.jungle.minutePositions!==null,minute>14);
 }
 const prefix=analyze({...full,frames:full.frames.slice(0,15)});
 assert.equal(prefix.jungle.objectives.avgDragons,null);
 assert.deepEqual(prefix.jungle.minutePositions,actual.jungle.minutePositions);
 assert.equal(analyze({...full,frames:full.frames.slice(0,14)}).jungle.minutePositions,null);
 full.frames[16].eventsKnown=false;
 const lateGap=analyze(full);
 assert.equal(lateGap.jungle.earlyGank.level3GankCount,0);
 assert.equal(lateGap.jungle.objectives.avgDragons,null);
});

test('C-P2-03 unresolved dragon participants remove solo credit while keeping independently verified team totals',()=>{
 const event={type:'ELITE_MONSTER_KILL',timestamp:300000,killerTeamId:100,killerId:1,assistingParticipantIds:[],monsterType:'DRAGON'};
 assert.equal(analyze(timeline([event])).jungle.objectives.soloDragonRate,1);
 for(const changes of [{killerId:99},{assistingParticipantIds:[99]},{assistingParticipantIds:[2,99]},{assistingParticipantIds:undefined}]){
  const out=analyze(timeline([{...event,...changes}]));
  assert.equal(out.availability.timelines[42].soloObjectives,false);
  assert.equal(out.map[42].details.objectives.soloDragons,null);
  assert.equal(out.jungle.objectives.soloDragonRate,null);
  assert.equal(out.jungle.objectives.avgDragons,1);
 }
});

test('C-P2-04 undefined kill-to-damage ratios never count as samples or leak into champion summaries',()=>{
 for(const kills of [0,3]){
  const raw=rawGame();Object.assign(raw.json.participants[0],{kills,totalDamageDealtToChampions:0});
  const out=analyzeAkariHistory([normalize(raw),normalize(rawGame(43))]);
  assert.equal(out.map[42].summary.killDamageEfficiency,null);
  for(const group of [out,out.champions[22]]){
   assert.equal(group.summary.avgKillDamageEfficiency,null);
   assert.equal(group.availability.summary.avgKillDamageEfficiency,1);
  }
  for(const p of raw.json.participants)p.totalDamageDealtToChampions=0;
  assert.equal(analyzeAkariHistory([normalize(raw)]).summary.avgKillDamageEfficiency,1);
 }
});

test('C-P2-01 reject positive mode contradictions but allow absent fields and the ARAM alias',()=>{
 for(const value of [{queueId:2400,gameMode:'CLASSIC',mapId:11},{queueId:450,gameMode:'KIWI',mapId:12},
  {queueId:2400,mapId:11},{queueId:2400,gameMode:'KIWI',mapId:11},{queueId:420,gameMode:'KIWI'},{gameMode:'KIWI',mapId:11}]){
  assert.equal(identifyMode(value).supported,false);
 }
 const switching={queueId:2400,gameMode:'KIWI',gameTime:300,mapNumber:11,mapId:11};
 assert.equal(identifyMode(switching).id,'hex');
 assert.equal(identifyMode({...switching,modeConflict:true}).supported,false);
 assert.equal(identifyMode({...switching,gameMode:'CLASSIC'}).supported,false);
 for(const value of [{queueId:2400,gameMode:'ARAM',mapId:12},{queueId:2400},{gameMode:'KIWI'}]){
  assert.equal(identifyMode(value).id,'hex');
 }
});

test('C-P2-02 all current Mayhem draft baselines agree with rankings after withheld rows are excluded',()=>{
 const current=currentHexChampionStatistics(data);
 const ranking=buildHexRankings({game,hexBuilds:data.hexBuilds,publishedAt:'2026-12-26T00:00:00Z'});
 const rates=new Map(ranking.champions.map(c=>[c.champion,c.winRate]));
 assert.equal(current.rows.length,rates.size);
 for(const row of current.rows)assert.equal(row.winRate,Math.round(rates.get(row.hero)*100)/10000,row.hero);
});

test('C-P2-05 exact inclusive attack boundaries preserve autos and on-hit applications',()=>{
 for(const [windowSeconds,atkSpeed,n] of [[6,2.5,15],[2,2.5,5],[6,2.499,14],[2,3.5,7]]){
  const damage=combatWindow(ahri,champion('Lux'),10,{ad:100,crit:0,atkSpeed,onHit:[{type:'physical',dmg:10}]},
   {armor:0,mr:0,hp:10000},null,{windowSeconds});
  assert.equal(damage.autos,n*100);assert.equal(damage.items,n*10);
 }
});

test('C-P2-06 only a matched current queue can override confirmed bottom-quest planning',()=>{
 const state={...selectGuide(null,{id:'Ashe',mode:'rift',role:'bottom',bottomQuestPlan:true}),bottomQuestConfirmed:true};
 const live={available:true,at:Date.now(),champion:'Ashe',queueId:480,mode:'rift',mapId:11,inventoryKnown:false};
 for(const input of [null,{...live,at:live.at-60000},{...live,champion:'Lux'},{...live,available:false}]){
  const result=createGuideModel(data,state,input);
  assert.equal(result.route.length,7);assert.ok(result.bottomQuest.confirmed);
 }
 assert.equal(createGuideModel(data,state,live).route.length,6);
 assert.equal(createGuideModel(data,state,{...live,queueId:420,position:'support'}).bottomQuest.eligible,false);
});

test('C-P2-07 each earned boot upgrade satisfies its own parent once, with no generic recipe refund',()=>{
 for(const [held,id] of [[3170,3009],[3171,3158],[3172,3006],[3173,3111],[3174,3047],[3175,3020],[3176,3013]]){
  const [first,second]=purchasePlan([{id},{id}],data.items,[{id:held,count:1}]);
  assert.equal(first.owned,true);assert.equal(first.remaining,0);
  assert.equal(second.owned,false);assert.equal(second.remaining,data.items[id].gold.total);
 }
 const [part]=purchasePlan([{id:1001}],data.items,[{id:3006,count:1}]);
 assert.equal(part.owned,false);assert.ok(part.remaining>0);
});

test('C-P2-09 catalogue membership indexes both ID and key once per snapshot, preserving disabled flags',()=>{
 let reads=0;
 const rows=data.augments.map(row=>({...row,get key(){reads++;return row.key;}}));
 const snapshot={...data,augments:rows};
 for(const row of data.augments)assert.equal(hexCatalogDisabled(snapshot,{...row,catalogEnabled:false}),true);
 assert.equal(reads,rows.length);
 const candidate={...data.augments[0],catalogEnabled:false};
 assert.equal(hexCatalogDisabled(snapshot,{...candidate,key:'missing'}),false);
 assert.equal(hexCatalogDisabled(snapshot,{...candidate,catalogEnabled:true}),false);
 assert.equal(hexCatalogDisabled({...snapshot,augments:[]},candidate),false);
 assert.equal(hexCatalogDisabled({...snapshot,augmentError:true},candidate),false);
});

test('C-P1-01 unordered evidence preserves hero priority, stable ties, thresholds, weights and snapshot invalidation',()=>{
 const pair=(a,b,delta,pickRate,winRate=50+delta)=>({a,b,delta,pickRate,winRate});
 const reference=(id,combos)=>({...hex.entries[id],augmentStats:{...hex.entries[id].augmentStats,combos}});
 const builds={
  Ahri:reference('Ahri',[pair(1047,1180,1,0.5),pair(1056,1180,1,0.7,52)]),
  Lux:reference('Lux',[pair(1029,1180,20,1),pair(1029,1390,4,0),pair(1047,1390,10,0.8),
   pair(1056,3081,5,0.79),pair(1056,1311,6,0.8),pair(1029,1311,6,0.8)]),
  Ashe:reference('Ashe',[pair(1029,1390,-2,0.01)]),
  Jinx:reference('Jinx',[pair(1056,3081,10,1),null]),
 };
 const evaluate=hexBuilds=>evaluateHexOffers({data:{...data,hexBuilds},hero,offers:[1180,1390,3081,1311],owned:[1029,1047,1056]}).cards.map(c=>c.comboStat);
 const [local,global,thin,tie]=evaluate(builds);
 assert.equal(local.scope,'hero');
 assert.deepEqual(local.matches.map(m=>m.partnerId),[1056,1047]);
 assert.equal(global.scope,'global');
 assert.deepEqual(global.matches.map(m=>[m.partnerId,m.heroCount,m.winRate,m.delta]),[[1029,2,51.4,1.4],[1047,1,60,10]]);
 assert.equal(thin,null);
 assert.deepEqual(tie.matches.map(m=>m.partnerId),[1029,1056]);
 assert.equal(evaluate({...builds,Ashe:undefined})[1].partnerId,1047);
 assert.equal(evaluate(builds)[1].partnerId,1029);
});

function benchmark(t,label,fn){
 for(let i=0;i<3;i++)fn();
 const times=[];
 for(let i=0;i<7;i++){
  const start=performance.now();fn();times.push(performance.now()-start);
 }
 // Rely on deterministic work bounds and parity for CI. Wall time depends
 // on the number of other concurrent test processes on the host.
 t.diagnostic(label+' warmed median '+times.sort((a,b)=>a-b)[3].toFixed(3)+' ms (7 runs)');
}

test('C-P1-01 bundled three-by-three offers validate the snapshot once, with exact baseline scores',t=>{
 let scans=0;
 const builds=new Proxy(data.hexBuilds,{ownKeys(target){scans++;return Reflect.ownKeys(target);}});
 const run=()=>evaluateHexOffers({data:{...data,hexBuilds:builds},hero,offers:[1180,1390,3081],owned:[1047,1029,1056]});
 const result=run();
 assert.equal(result.bestId,1180);
 // Bundled Ahri, three positive posteriors. With no pair or item bonus,
 // raw = 4.3*d*(1-80/(400+n)) + f*160/(160+n), for f = 2, 4, 0.
 // 100/(1+exp(-raw/25)) gives 64.130119, 59.271971 and 60.462757.
 assert.deepEqual(result.cards.map(c=>[c.id,c.games,c.posterior.delta,c.equipmentScore]),[
  [1180,573,3.57,0],[1390,1122,2.18,0],[3081,1088,2.61,0]]);
 assert.deepEqual(result.cards.map(c=>[c.id,c.score,c.rankingScore,c.comboStat]),[
  [1180,64.13,64.13,null],[1390,59.27,59.27,null],[3081,60.46,60.46,null]]);
 assert.equal(scans,1);
 benchmark(t,'Hex offers',run);
 assert.equal(scans,1);
 assert.deepEqual(run(),result);
});

const enemies=['Malphite','Vi','Lux','Ashe','Nautilus'];
test('C-P1-02 compact scoring equals full explanations across all bundled champions and enemy trait counts',()=>{
 for(const enemy of [[],['Ornn'],['Ashe','Jinx','KogMaw'],['Lux','Lux','unknown'],enemies]){
  const traits=summarizeEnemyTraits(enemy,data.champions);
  const members=data.champions.map(c=>({champion:c.id,c,p:profile(c)}));
  for(let index=0;index<members.length;index++)for(const size of [1,3,5]){
   const a={members:members.slice(index,index+size)};
   assert.equal(opponentAdjustment(a,traits),opponentFit(a,traits).adjustment);
  }
 }
});

test('C-P1-02 worker search preserves exact scores and ordering for multiple scopes and styles',t=>{
 // Public pressure now contributes once per distinct opponent. These
 // 16.24.1 rows were checked against eager rendering and independent sums.
 const cases=[
  ['party','fun',enemies,[['Seraphine,Varus,Rakan',66.430666],['Malzahar,Senna,Galio',65.527644],['Diana,Caitlyn,Brand',64.907236],
   ['Vex,Samira,Morgana',64.699862],['Cassiopeia,Corki,TahmKench',65.222196],['Yone,Twitch,Blitzcrank',64.015706]]],
  ['bot','balanced',['Jinx','Zed'],[['Ashe,Seraphine',64.42947],['MissFortune,Morgana',63.823027],['Seraphine,Pyke',63.949137],
   ['Tristana,Amumu',62.236147],['Ezreal,Lux',63.339897],['Yunara,Rakan',64.412147]]],
  ['context','wild',['Ornn','Ashe','Sona'],[['Viktor,Corki,Rakan',66.128807],['Zyra,Jhin,Janna',64.711599],['Gragas,Nilah,Xerath',64.420145],
   ['Brand,Yunara,Thresh',65.104385],['Diana,Caitlyn,Maokai',62.662325],['Syndra,Samira,Zyra',63.245918]]],
  ['solo','balanced',[],[['Darius',57.8],['Fiora',57.8],['Sett',57.2],
   ['Camille',57.8],['Zaahen',57.2],['Renekton',57.8]]],
 ];
 for(const [scope,style,enemy,expected] of cases){
  const input={slots:createSlots(),champions:data.champions,patch:data.patch,enemy,scope,style,soloRole:scope==='solo'?'top':''};
  const resources=createRecommendationResources(input,{workerSnapshot:true});
  const run=()=>createRecommendationSearch(input,resources).advance({limit:6}).rows;
  const rows=run();
  assert.deepEqual(rows.map(row=>[row.slots.filter(s=>s.champion).map(s=>s.champion).join(','),row.score]),expected);
  if(scope==='party')benchmark(t,'Six-result worker search',run);
 }
});
