import {hexCatalogDisabled} from './hex-catalog.mjs';
import {hexEffectText,requiresHexUltimate,disablesHexUltimate} from './hex-mechanics.mjs';
import {hexStatIndex,hexPosterior,hexComboStat} from './hex-stat-index.mjs';
import {hexMechanismContext,evaluateHexMechanism,hexPairInteractions} from './hex-mechanism-profile.mjs';
import {explainHexCard,explainHexDecision,compareHexScores} from './hex-explanation.mjs';
export {HEX_NO_CLEAR_CHOICE} from './hex-explanation.mjs';
import {describeRadarEvidenceScope,getRadarEvidenceAugmentIds,getRadarGameplayNote} from './community-radar.mjs';
import {prepareHexEquipmentPlan,computeHexNextItemHint as nextMayhemItem} from './equipment-plan.mjs';
import {prepareEquipmentAugmentFit,ownedAugmentIds} from './augment-equipment-impact.mjs';
export {formatHexPoints} from './hex-format.mjs';
import {situationItemIssue} from './live-situation.mjs';
import {itemConflicts} from './mechanics.mjs';
import {hexQuestReward} from './hex-equipment-quests.mjs';
import {hexInventoryRoute} from './hex-inventory-route.mjs';
import communityRoutes from './hex-community-routes.json' with {type:'json'};

export const HEX_RARITY_ORDER=Object.freeze(['kPrismatic','kGold','kSilver']);
export const HEX_RARITY_LABELS=Object.freeze({kPrismatic:'棱彩',kGold:'黄金',kSilver:'白银'});
const STAT_RARITY_TO_KEY=Object.freeze({Prismatic:'kPrismatic',Gold:'kGold',Silver:'kSilver'});
const TIER_LABELS=Object.freeze({S:'优先',A:'稳健',B:'可用',C:'慎选',D:'偏弱','—':'待核对'});
const RADAR_EVIDENCE_RANK=Object.freeze({'stat-backed':2,'community-trending':1,'conflict-warning':0});


const purchasableHexItem=(data,id)=>{const item=data.items?.[id];return !!(item&&item.maps?.['12']&&item.inStore&&item.gold?.purchasable!==false&&!hexQuestReward(item));};
const round1=value=>Math.round(value*10)/10;

function currentHexItemChoices(data,hero){
 const stats=data?.patch&&data.hexItemStats?.patch===data.patch?data.hexItemStats.champions?.[hero]:null;
 const firstItems=new Map((stats?.firstItems||[]).filter(row=>purchasableHexItem(data,row.id)).map(row=>[row.id,row]));
 const coreBuilds=(stats?.coreBuilds||[]).map(build=>(build.items||[]).filter(id=>purchasableHexItem(data,id)));
 return {firstItems,coreBuilds};
}

function confirmedInventory(liveInventory,inventoryKnown){
 if(!Array.isArray(liveInventory)||inventoryKnown===false)return null;
 return liveInventory.flatMap(item=>{
  if(!Number.isInteger(item?.count)||item.count<=0||!['string','number'].includes(typeof item.id))return [];
  const id=Number(item.id);
  return Number.isSafeInteger(id)&&id>0?[{id:String(id),count:item.count}]:[];
 });
}

// Check candidates against both the confirmed bag and earlier purchases.
// situationItemIssue allows an item's own ordinary or earned upgrade.
function compatibleItems(data,candidates,inventory,limit){
 const planned=[...(inventory||[])],items=[];
 for(const item of candidates){
  if(itemConflicts(item,items)||situationItemIssue({data,id:item.id,inventory:planned}))continue;
  items.push(item);planned.push({id:item.id,count:1});
  if(items.length===limit)break;
 }
 return items;
}

function currentHeroRadarPlays(data,hero){
 const radar=data?.communityRadar;
 return hero&&data?.patch&&radar?.patch===data.patch
  ?(radar.plays||[]).filter(play=>play.hero===hero):[];
}

function findRadarOffer(data,hero,offerId,ownedIds){
 const owned=new Set(ownedIds);
 const matches=currentHeroRadarPlays(data,hero).filter(play=>play.augmentIds.includes(offerId)).map(play=>{
  const matchedOwnedIds=play.augmentIds.filter(id=>id!==offerId&&owned.has(id));
  const evidenceIds=getRadarEvidenceAugmentIds(play,data);
  const backsOffer=evidenceIds.includes(offerId);
  const backsPair=backsOffer&&evidenceIds.some(id=>id!==offerId&&owned.has(id));
  return {play,matchedOwnedIds,evidenceRank:backsPair?2:Number(backsOffer)};
 });
 matches.sort((a,b)=>Number(b.matchedOwnedIds.length>0)-Number(a.matchedOwnedIds.length>0)
  ||(RADAR_EVIDENCE_RANK[b.play.evidenceTier]??0)-(RADAR_EVIDENCE_RANK[a.play.evidenceTier]??0)
  ||b.evidenceRank-a.evidenceRank||b.matchedOwnedIds.length-a.matchedOwnedIds.length);
 return matches[0];
}

function describeRadarOffer(data,match){
 if(!match)return null;
 const {play,matchedOwnedIds}=match;
 const {title,source,evidenceTier,summary,url,stats,itemIds}=play;
 return {
  title,source,evidenceTier,completesCombo:matchedOwnedIds.length>0,matchedOwnedIds,
  evidenceScope:describeRadarEvidenceScope(play,data),summary,url,stats,itemIds,
 };
}

export function matchHexRadarOffers({data,hero,offerId,ownedIds=[]}){
 return describeRadarOffer(data,findRadarOffer(data,hero,offerId,ownedIds));
}

function augmentRarityKey(augment,statRow){
 if(augment?.rarity&&HEX_RARITY_LABELS[augment.rarity])return augment.rarity;
 if(statRow?.rarity&&STAT_RARITY_TO_KEY[statRow.rarity])return STAT_RARITY_TO_KEY[statRow.rarity];
 return 'kGold';
}

export function hasHexAugmentConflict(offerId,ownedIds,catalog){
 if(!disablesHexUltimate(catalog?.get(1004)))return false;
 const requires=id=>requiresHexUltimate(catalog?.get(id),id);
 return offerId===1004?ownedIds.some(requires):ownedIds.includes(1004)&&requires(offerId);
}

export function compatibleRadarPlay(play,ownedIds,catalog){
 return play.evidenceTier!=='conflict-warning'&&!play.augmentIds.some(id=>hasHexAugmentConflict(id,ownedIds,catalog));
}

function matchedOwnedRadarPlays(data,hero,ownedIds){
 return currentHeroRadarPlays(data,hero).flatMap(play=>{
  const matchCount=play.augmentIds.filter(id=>ownedIds.includes(id)).length;
  return matchCount&&compatibleRadarPlay(play,ownedIds,hexStatIndex(data)?.catalog)?[{play,matchCount}]:[];
 }).sort((a,b)=>b.matchCount-a.matchCount).map(({play})=>play);
}

function radarItemChoices(plays){
 return plays.flatMap(play=>(play.itemIds||[]).map(id=>({id,reason:`社区套路「${play.title}」装备参考`})));
}

function tierFor(score){
 return score>=62?'S':score>=54?'A':score>=45?'B':score>=36?'C':'D';
}

function prepareEvaluation(input){
 const {data,hero,owned=[],liveInventory,inventoryKnown,round,allies,enemies,routeProfile}=input;
 const index=hexStatIndex(data);
 const champion=index?.profiles.has(hero)&&data.champions.find(c=>c.id===hero);
 if(!champion)return null;
 const ref=index.refs.get(hero),stats=index.sources.get(hero),poolSource=index.poolSources.get(hero);
 const inventory=confirmedInventory(liveInventory,inventoryKnown);
 const context=hexMechanismContext({profiles:index.profiles,catalog:index.catalog,data,hero,owned,inventory,round,allies,enemies});
 const mode=stats?'winrate':poolSource||ref?.augmentIds.length?'popularity':'catalog';
 const source=stats?.source==='Mayhem:Meta'?'EUW 统计（Mayhem:Meta）':stats?'国服统计（AramHex）':
  poolSource?'EUW 选取记录（Mayhem:Meta）':ref?'OP.GG':'当前目录';
 const metadata={hero:{id:hero,name:champion.name},patch:data.patch,mode,source,
  sourceUrl:stats?stats.sourceUrl??null:poolSource?.sourceUrl||ref?.sourceUrl||null,
  fetchedAt:stats?stats.fetchedAt??null:poolSource?.fetchedAt||ref?.fetchedAt||null};
 const opggIds=new Set(ref?.augmentIds||[]);
 const liveRoute=routeProfile||input.baseItems?null:hexInventoryRoute({...input,liveInventory:inventory});
 const equipmentFitFor=prepareEquipmentAugmentFit({data,hero,owned,liveInventory:inventory,routeProfile:routeProfile||liveRoute?.routeProfile});
 function evaluate(id){
  const aug=index.catalog.get(id);
  if(!aug||index.disabled.has(id)&&!owned.includes(id))return null;
  const stat=index.heroAugmentStats.get(hero)?.get(id);
  const pool=stats?null:index.pools.get(hero)?.get(id);
  const games=stat?.games??pool?.games??0;
  const withheld=stat?.withheld??pool?.withheld??false;
  const posterior=hexPosterior(index,hero,stat);
  const winRate=posterior?stat.winRate:null,baselineWinRate=posterior?stat.baselineWinRate:null;
  const delta=posterior?round1(winRate-baselineWinRate):null;
  const rarity=augmentRarityKey(aug,stat);
  const equipmentFit=equipmentFitFor(aug);
  const equipmentScore=Math.max(-15,Math.min(12,equipmentFit.score));
  const mechanism=evaluateHexMechanism(aug,context,equipmentFit);
  const {synergies,conflicts,cautions,fit,contextScore}=mechanism;
  const comboStat=conflicts.length?null:hexComboStat(index,hero,id,owned);
  // A few end-of-game holdings can inherit a strong prior from unrelated
  // heroes. Keep their measured rates, but require independent evidence
  // before recommending an option on single-digit local observations.
  const limitedSample=!!posterior&&games<10;
  const supported=!conflicts.length&&!!(posterior&&!limitedSample||fit>0||contextScore>0||equipmentScore>0||comboStat?.scope==='hero');
  // Center at neutral, then smoothly compress extreme lifts. Catalogue
  // popularity, radar matches and the displayed letter never enter scoring.
  // Temper a sparse upside and any downside driven by peers alone. For
  // negative estimates, ease back to full weight as the reported local
  // difference passes through the ±1 percentage point overlap around zero.
  const discount=posterior&&posterior.delta<0?160*Math.max(0,Math.min(1,(1+winRate-baselineWinRate)/2)):80;
  const measuredLift=posterior?posterior.delta*4.3*(1-discount/(games+400)):-4;
  // Fade in the statistical term from the existing no-sample baseline.
  // A confirmed skill, purchase or partner retains its own contribution.
  const lift=games<30?-4+(measuredLift+4)*games/30:measuredLift;
  // Generic skill affinity is already reflected in frequently observed
  // options. Live inventory, round and actual partners remain independent.
  const affinity=Math.min(9,fit)*(posterior&&!mechanism.directFit?160/(games+160):1);
  const raw=lift+affinity+contextScore+equipmentScore+(comboStat?.bonus||0);
  const score=supported?Math.round((50+50*Math.tanh(raw/50))*100)/100:0;
  const tier=conflicts.length?'D':supported?tierFor(score):'—';
  const card={
   id,name:aug.name,rarity,rarityLabel:HEX_RARITY_LABELS[rarity],tier,tierLabel:conflicts.length?'冲突':TIER_LABELS[tier],
   winRate,baselineWinRate,delta,smoothedDelta:posterior?.delta??null,posterior,games,pickRate:stat?.pickRate??null,withheld,
   opggFeatured:opggIds.has(id),owned:owned.includes(id),comboStat,synergies,conflicts,cautions,score,rankingScore:score,
   equipmentFit,equipmentScore,lowSample:stat?.lowSample===true,limitedSample,supported,recommended:false,description:hexEffectText(aug).display,
  };
  return {...card,...explainHexCard(card,{source,mechanism,hasPartner:owned.some(other=>other!==id)})};
 }
 return {metadata,index,ref,inventory,liveRoute,evaluate};
}

export function hexHeroAugmentTiers(args){
 const {data}=args,model=prepareEvaluation(args);
 const tiers={kPrismatic:[],kGold:[],kSilver:[]},byId=new Map();
 const empty={hero:null,patch:data?.patch||null,mode:'unavailable',source:null,sourceUrl:null,fetchedAt:null,tiers,all:[],byId};
 if(!model)return empty;
 const all=[...model.index.catalog.keys()].map(model.evaluate).filter(Boolean).sort(compareHexScores);
 for(const row of all){tiers[row.rarity].push(row);byId.set(row.id,row);}
 return {...model.metadata,tiers,all,byId};
}

// Repeated OCR frames share the same static item projections. Never cache a
// live bag, a custom route, the player's verdict or a mutable renderer card.
const offerPlans=new WeakMap();
function offerEquipmentPlanner(index,{data,hero,liveInventory,routeProfile,baseItems,inventoryReason}){
 if(routeProfile){
  const plan=prepareHexEquipmentPlan({data,hero,routeProfile,baseItems,inventoryReason});
  return owned=>plan({owned,liveInventory});
 }
 let cache=offerPlans.get(index);
 if(!cache||cache.stats!==data.hexItemStats){
  cache={stats:data.hexItemStats,planners:new Map(),plans:new Map()};
  offerPlans.set(index,cache);
 }
 if(!cache.planners.has(hero)){
  if(cache.planners.size>=12)cache.planners.delete(cache.planners.keys().next().value);
  cache.planners.set(hero,prepareHexEquipmentPlan({data,hero}));
 }
 const plan=cache.planners.get(hero);
 if(liveInventory)return owned=>plan({owned,liveInventory});
 return owned=>{
  const key=hero+':'+ownedAugmentIds({owned}).join(',');
  if(!cache.plans.has(key)){
   if(cache.plans.size>=128)cache.plans.delete(cache.plans.keys().next().value);
   cache.plans.set(key,plan({owned}));
  }
  return cache.plans.get(key);
 };
}

// Unconfirmed bags can use first-item evidence. Once a purchase is confirmed,
// keep the engine's committed target, including component and recipe credit.
function offerItemHint({data,hero,plan,mayhemItems,preferred,communityItems,inventory,fallbackItems}){
 const measured=mayhemItems.firstItems.size||mayhemItems.coreBuilds.some(row=>row.length);
 if(!measured&&inventory===null&&data.hexItemStats&&data.hexItemStats.patch!==data.patch)return null;
 // A bare quest list is not a chosen core. Without a base route or any
 // purchases, keep the exact first-item reference alongside the quest.
 if(plan.routeProfile&&plan.items.length&&(inventory&&!plan.uncommitted||!measured)){
  if(!plan.nextItem)return null;
  if(plan.nextItem.id!==plan.boot?.id||!communityItems.length)return {...plan.nextItem};
 }
 const noUltimate=plan.ownedAugments.some(a=>a.id===1004&&disablesHexUltimate(data.augments.find(row=>row.id===a.id)));
 return nextMayhemItem(data,mayhemItems,preferred,communityItems,
  {hero,inventory,fallbackItems,bootId:plan.boot?.id,noUltimate,ownedAugments:plan.ownedAugments,
   routeProfile:plan.items.length&&!plan.uncommitted?plan.routeProfile:null});
}

export function buildHexOwnedEquipmentPlan(input={}){
 const {data,liveInventory,inventoryKnown}=input;
 const hero=input.hero?.id??input.hero??input.selection?.id,owned=ownedAugmentIds({...input.selection,...input});
 const model=prepareEvaluation({...input,hero,owned});
 const inventory=model?model.inventory:confirmedInventory(liveInventory,inventoryKnown);
 const byId=new Map(owned.map(id=>[id,model?.evaluate(id)]));
 const planFor=prepareHexEquipmentPlan({...input,hero,...model?.liveRoute});
 const plan=planFor({...input,owned,liveInventory:inventory,tierModel:{byId}});
 if(!model||!plan.ownedAugments.length)return plan;
 const catalog=model.index.catalog,ids=plan.ownedAugments.map(a=>a.id);
 const conflict=ids.includes(1004)?hexPairInteractions(catalog.get(1004),{catalog,owned:ids}).conflicts[0]:null;
 const radar=conflict?[]:matchedOwnedRadarPlays(data,hero,ids);
 const stale=inventory===null&&data.hexItemStats&&data.hexItemStats.patch!==data.patch;
 const cue=conflict||radar.map(getRadarGameplayNote).find(Boolean)||(!stale&&plan.questCue)||null;
 const preferred=plan.items.filter(i=>i.impact?.specificIds.length)
  .map(i=>({id:i.id,reason:'适配已选【'+i.fromAugmentName+'】'}));
 const nextItem=offerItemHint({data,hero,plan,mayhemItems:currentHexItemChoices(data,hero),preferred,
  communityItems:radarItemChoices(radar),inventory,fallbackItems:plan.items});
 return {...plan,nextItem,cue};
}

// Strictly current-patch combos by default (no cross-patch stale routes unless opted in).
export function hexAdaptiveCombos(args={}){
 return adaptiveCombos(args,prepareEvaluation(args));
}
function adaptiveCombos({data,hero,owned=[],options=[],limit=8,allowCrossPatch=false},model){
 if(!model)return [];
 const community=data.communityHexRoutes||communityRoutes;
 if(!allowCrossPatch&&community.patch&&community.patch!==data.patch)return [];
 const {inventory,index:{catalog}}=model;
 const ownedSet=new Set(owned),offeredSet=new Set(options);
 const noUltimate=ownedSet.has(1004)&&disablesHexUltimate(catalog.get(1004));
 const rawRoutes=(community?.routes||[]).filter(r=>r.hero===hero&&(allowCrossPatch||r.patch===data.patch));
 if(!rawRoutes.length)return [];
 const seenCore=new Set(),results=[];
 for(const r of rawRoutes){
  const coreAug=catalog.get(r.augment);
  if(!coreAug?.name?.trim())continue;
  if(hexCatalogDisabled(data,coreAug)&&!ownedSet.has(r.augment))continue;
  if((noUltimate&&r.requiresUltimate)||hasHexAugmentConflict(r.augment,owned,catalog))continue;
  if((r.excludedAugments||[]).some(id=>ownedSet.has(id)))continue;
  const gearGroups=(r.gear||[]).map(([when,ids,why])=>{
   const candidates=(ids||[]).filter(id=>purchasableHexItem(data,id)).map(id=>({id,name:data.items[id].name,core:(r.coreItems||[]).includes(id)}));
   const items=compatibleItems(data,candidates,inventory,6);
   return items.length?{when,why,items}:null;
  }).filter(Boolean);
  if(!gearGroups.length)continue;
  const optional=(r.optional||[]).filter(id=>{const a=catalog.get(id);return a?.name?.trim()&&(!hexCatalogDisabled(data,a)||ownedSet.has(id))&&!hasHexAugmentConflict(id,owned,catalog);}).map(id=>({id,name:catalog.get(id).name,owned:ownedSet.has(id),offered:offeredSet.has(id)}));
  const coreTier=model.evaluate(r.augment);
  const crossPatch=!!(r.patch&&r.patch!==data.patch);
  const key=`${r.augment}:${r.title}`;
  if(seenCore.has(key))continue;
  seenCore.add(key);
  const ownedMatch=ownedSet.has(r.augment)?1:0;
  const offeredMatch=offeredSet.has(r.augment)?1:0;
  const optionalOwned=optional.filter(o=>o.owned).length;
  const rankScore=ownedMatch*1000+offeredMatch*500+optionalOwned*120+(coreTier?.score||0);
  results.push({
   id:`adaptive:${hero}:${r.augment}:${results.length}`,
   hero,title:r.title,summary:r.summary,
   play:noUltimate&&r.basicPlay?.length?r.basicPlay:r.play||[],
   caution:r.caution||'',
   augment:{id:coreAug.id,name:coreAug.name,rarity:coreAug.rarity,core:true,owned:ownedSet.has(coreAug.id),offered:offeredSet.has(coreAug.id),tier:coreTier?.tier||'—',delta:coreTier?.delta??null},
   optionalAugments:optional.slice(0,5),
   items:gearGroups[0].items.slice(0,4),
   gearGroups,
   crossPatch,sourcePatch:r.patch||community?.patch||null,
   sourceLabel:r.communitySource?.label||r.communitySource?.author||'社区思路',
   sourceUrl:r.communitySource?.url||null,
   rankScore,
  });
 }
 return results.sort((a,b)=>b.rankScore-a.rankScore).slice(0,Math.max(1,Math.min(30,limit)));
}

// Selected-game statistics describe past outcomes. Neither the eligible draw
// pool nor its sampling distribution is known, even for a confirmed round.
function historicalComparison({model,cards,reference,round,owned}){
 if(!reference||reference.games<40||reference.delta===null)return null;
 const {index,metadata}=model;
 const rows=index.heroAugmentStats.get(metadata.hero.id),rarity=reference.rarity;
 const reported=id=>STAT_RARITY_TO_KEY[rows?.get(id)?.rarity]===rarity;
 if(!rows||!cards.every(c=>c.rarity===rarity&&(index.catalog.get(c.id)?.rarity===rarity||reported(c.id))))return null;
 const excluded=new Set([...owned,...cards.map(c=>c.id)]);
 const delta=reference.winRate-reference.baselineWinRate;
 const blockedR=index.sealsUltimate&&owned.includes(1004);
 const blockedBasics=index.sealsUltimate&&owned.some(id=>index.ultimateIds.has(id));
 let comparedCount=0,higherCount=0;
 // The historical panel compares raw rates only in the established sample
 // cohort. This reporting cutoff has no influence on the posterior or rank.
 for(const row of index.history.get(metadata.hero.id)?.get(rarity)||[]){
  if(excluded.has(row.id)||blockedR&&index.ultimateIds.has(row.id)||blockedBasics&&row.id===1004)continue;
  comparedCount++;
  if(row.winRate-row.baselineWinRate>delta)higherCount++;
 }
 if(comparedCount<6)return null;
 return {kind:'historical-comparison',rarity,referenceId:reference.id,comparedCount,higherCount,
  round:Number.isInteger(round)&&round>=1&&round<=4?round:null};
}

export function evaluateHexOffers({data,hero,offers=[],owned=[],round=null,expectedCount=null,liveInventory=null,inventoryKnown,allies,enemies,routeProfile}={}){
 owned=[...new Set((owned||[]).map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))];
 const uniqueOffers=[...new Set((offers||[]).map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))].slice(0,4);
 const model=prepareEvaluation({data,hero,owned,round,liveInventory,inventoryKnown,allies,enemies,routeProfile});
 const inventory=model?.inventory??null;
 const combos=model?adaptiveCombos({data,hero,owned,options:uniqueOffers,limit:12},model):[];
 const mayhemItems=currentHexItemChoices(model?data:{},hero);
 const catalog=model?.index.catalog||new Map();
 const planFor=model&&uniqueOffers.length&&offerEquipmentPlanner(model.index,{data,hero,liveInventory:inventory,routeProfile,...model.liveRoute});
 const cards=uniqueOffers.map((id,index)=>{
  const entry=model?.evaluate(id);
  const rawAug=catalog.get(id);
  const combo=combos.find(c=>c.augment.id===id)||combos.find(c=>c.optionalAugments.some(o=>o.id===id))||null;
  const matchedOffer=entry&&findRadarOffer(data,hero,id,owned);
  const radarMatch=describeRadarOffer(data,matchedOffer);
  const plan=entry?planFor([...owned,id]):null;
  // A compact, unclassified catalogue has only the original reference
  // slots. Do not promote a later alternative into a purchase signal.
  const remaining=plan?.items.filter(item=>!plan.routeProfile||!item.owned)||[];
  const visible=plan?.boot&&remaining.includes(plan.boot)?[...remaining.filter(i=>!i.isBoot).slice(0,3),plan.boot]:remaining.slice(0,4);
  const keyItems=visible.map(({id,name,signature})=>{
   const item={id,name,signature};
   const first=mayhemItems.firstItems.get(id);
   return first?{...item,winRate:first.winRate,games:first.games}:item;
  });
  const name=entry?.name||rawAug?.name||`未知强化 #${id}`;
  const hasRouteItems=!!combo?.items.length;
  const itemReason=hasRouteItems?`适配套路「${combo.title}」`:`适配【${name}】`;
  const preferredItems=visible.filter(item=>item.impact?.specificIds.includes(id)||combo?.items.some(i=>i.id===item.id))
   .map(item=>({id:item.id,reason:itemReason}));
  const conflicts=entry?.conflicts||[];
  const compatible=matchedOffer&&!conflicts.length&&compatibleRadarPlay(matchedOffer.play,owned,catalog);
  const communityItems=compatible?radarItemChoices([matchedOffer.play]):[];
  const nextItemHint=plan?offerItemHint({data,hero,plan,mayhemItems,preferred:preferredItems,communityItems,
   inventory,fallbackItems:keyItems}):null;
  const synergies=[...(entry?.synergies||[]),...(combo&&combo.augment.id===id?[`当版套路「${combo.title}」`]:[])];
  if(compatible&&radarMatch.completesCombo){
   synergies.push(`社区套路成型「${radarMatch.title}」`);
  }
  return {
   slot:index,id,name,rarity:rawAug?.rarity||'kGold',rarityLabel:'强化',tier:'—',tierLabel:'待核对',
   games:0,winRate:null,baselineWinRate:null,delta:null,smoothedDelta:null,comboStat:null,
   score:0,rankingScore:0,supported:false,recommended:false,owned:owned.includes(id),
   conflicts,cautions:[],why:['当前目录无法核实'],whenToPick:'请核对局内选项',description:rawAug?hexEffectText(rawAug).display:'',
   ...entry,synergies,radarMatch,radarConflict:!!matchedOffer&&!compatible,
   comboTitle:combo?.title||null,comboTip:combo?.summary||null,comboCrossPatch:false,keyItems,nextItemHint,
  };
 });
 const targetCount=expectedCount===4?4:expectedCount===3?3:offers?.length===4?4:3;
 const recognized=cards.filter(c=>catalog.has(c.id)&&!model.index.disabled.has(c.id)&&!c.owned).length;
 const incompleteOffers=offers?.length!==targetCount||cards.length!==targetCount||recognized!==targetCount;
 const {reference,...decision}=explainHexDecision({cards,incompleteOffers,recognized,targetCount});
 const comparison=historicalComparison({model,cards,reference,round,owned});
 const ownedAugments=owned.flatMap(id=>catalog.has(id)?[{id,name:catalog.get(id).name}]:[]);
 const metadata=model?.metadata||{hero:null,patch:data?.patch||null,mode:'unavailable',source:null};
 return {...metadata,ownedAugments,cards,inventoryKnown:inventory!==null,expectedCount:targetCount,incompleteOffers,comparison,...decision};
}
