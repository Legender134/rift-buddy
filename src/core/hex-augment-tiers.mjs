import {isReadableHexData} from './hex-data-current.mjs';
import {hexCatalogDisabled} from './hex-catalog.mjs';
import {requiresHexUltimate,disablesHexUltimate} from './hex-mechanics.mjs';
import {hexStatIndex,hexPosterior,hexComboStat} from './hex-stat-index.mjs';
import {hexMechanismContext,evaluateHexMechanism,hexPairInteractions} from './hex-mechanism-profile.mjs';
import {explainHexCard,explainHexDecision,compareHexScores} from './hex-explanation.mjs';
export {HEX_NO_CLEAR_CHOICE} from './hex-explanation.mjs';
import {describeRadarEvidenceScope,getRadarEvidenceAugmentIds,getRadarGameplayNote} from './community-radar.mjs';
import {inventoryFulfillsItem} from './live-situation.mjs';
export {formatHexPoints} from './hex-format.mjs';
import communityRoutes from './hex-community-routes.json' with {type:'json'};

export const HEX_RARITY_ORDER=Object.freeze(['kPrismatic','kGold','kSilver']);
export const HEX_RARITY_LABELS=Object.freeze({kPrismatic:'棱彩',kGold:'黄金',kSilver:'白银'});
const STAT_RARITY_TO_KEY=Object.freeze({Prismatic:'kPrismatic',Gold:'kGold',Silver:'kSilver'});
const TIER_LABELS=Object.freeze({S:'优先',A:'稳健',B:'可用',C:'慎选',D:'偏弱','—':'待核对'});
const RADAR_EVIDENCE_RANK=Object.freeze({'stat-backed':2,'community-trending':1,'conflict-warning':0});

const cleanText=value=>String(value||'').replace(/<br\s*\/?>/gi,'；').replace(/<[^>]+>/g,'').replace(/@[^@]+@/g,'〔动态〕').replace(/\s+/g,' ').trim();
const purchasableHexItem=(data,id)=>{const item=data.items?.[id];return !!(item&&item.maps?.['12']&&item.inStore&&item.gold?.purchasable!==false);};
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

function nextMayhemItem(data,{firstItems,coreBuilds},preferred,communityItems,{inventory,fallbackItems,bootId}){
 const unowned=id=>inventory===null||!inventoryFulfillsItem({data,id:String(id),inventory});
 const findMatch=items=>items.find(({id})=>firstItems.has(id)&&unowned(id))
  ||items.find(({id})=>coreBuilds.some(build=>build.includes(id))&&unowned(id));
 const match=findMatch(preferred)||findMatch(communityItems);
 const id=match?.id??[...firstItems.keys()].find(unowned)??coreBuilds.flat().find(unowned);
 if(id===undefined){
  if(inventory===null)return null;
  const reference=[...preferred,...communityItems].find(item=>purchasableHexItem(data,item.id)&&unowned(item.id));
  if(reference)return {id:reference.id,name:data.items[reference.id].name,winRate:null,games:null,reason:reference.reason};
  const remaining=fallbackItems.filter(item=>unowned(item.id));
  const fallback=remaining.find(item=>item.id!==bootId&&!item.isBoot&&!data.items[item.id]?.tags?.includes('Boots'))||remaining[0];
  return fallback?{id:fallback.id,name:fallback.name,winRate:null,games:null,reason:'当版装备路线参考'}:null;
 }
 const first=firstItems.get(id);
 return {
  id,name:data.items[id].name,winRate:first?.winRate??null,games:first?.games??null,
  reason:match?.reason||(first?'Mayhem:Meta 当版热门首件':'Mayhem:Meta 当版核心出装参考'),
 };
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

function prepareEvaluation({data,hero,owned=[],liveInventory,inventoryKnown,round,allies,enemies}){
 const index=hexStatIndex(data);
 const champion=index?.profiles.has(hero)&&data.champions.find(c=>c.id===hero);
 if(!champion)return null;
 const ref=index.refs.get(hero),stats=index.sources.get(hero);
 const inventory=confirmedInventory(liveInventory,inventoryKnown);
 const context=hexMechanismContext({profiles:index.profiles,catalog:index.catalog,data,hero,owned,inventory,round,allies,enemies});
 const mode=stats?'winrate':ref?.poolEvidence||ref?.augmentIds.length?'popularity':'catalog';
 const source=stats?.source==='Mayhem:Meta'?'EUW 统计（Mayhem:Meta）':stats?'国服统计（AramHex）':
  ref?.poolEvidence?'EUW 选取记录（Mayhem:Meta）':ref?'OP.GG':'当前目录';
 const metadata={hero:{id:hero,name:champion.name},patch:data.patch,mode,source,
  sourceUrl:stats?stats.sourceUrl??null:ref?.poolEvidence?.sourceUrl||ref?.sourceUrl||null,
  fetchedAt:stats?stats.fetchedAt??null:ref?.poolEvidence?.fetchedAt||ref?.fetchedAt||null};
 const opggIds=new Set(ref?.augmentIds||[]);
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
  const mechanism=evaluateHexMechanism(aug,context);
  const {synergies,conflicts,cautions,fit,contextScore}=mechanism;
  const comboStat=conflicts.length?null:hexComboStat(index,hero,id,owned);
  const supported=!conflicts.length&&!!(posterior||fit>0||contextScore>0||comboStat?.scope==='hero');
  // Center at neutral, then smoothly compress extreme lifts. Catalogue
  // popularity, radar matches and the displayed letter never enter scoring.
  const lift=posterior?posterior.delta*4.3:-4;
  const raw=lift+Math.min(9,fit)+contextScore+(comboStat?.bonus||0);
  const score=supported?Math.round((50+50*Math.tanh(raw/50))*100)/100:0;
  const tier=conflicts.length?'D':supported?tierFor(score):'—';
  const card={
   id,name:aug.name,rarity,rarityLabel:HEX_RARITY_LABELS[rarity],tier,tierLabel:conflicts.length?'冲突':TIER_LABELS[tier],
   winRate,baselineWinRate,delta,smoothedDelta:posterior?.delta??null,posterior,games,pickRate:stat?.pickRate??null,withheld,
   opggFeatured:opggIds.has(id),owned:owned.includes(id),comboStat,synergies,conflicts,cautions,score,rankingScore:score,
   supported,recommended:false,description:cleanText(aug.description||aug.tooltip?.description),
  };
  return {...card,...explainHexCard(card,{source,mechanism,hasPartner:owned.some(other=>other!==id)})};
 }
 return {metadata,index,ref,inventory,evaluate};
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

// Augment-specific current-patch item affinities (only items purchasable on map 12 in current data.items are surfaced).
const AUGMENT_ITEM_AFFINITY={
 1156:[3089,3157], // 沃格勒特的巫师帽：帽子 + 中娅
 1318:[3157],      // 中娅凝滞强化
 1129:[3115,3089], // 神射法师：纳什 + 帽子
 1996:[3078,3100], // 咒刃强化：三相 / 巫妖
 1118:[6617,3504], // 会心治疗护盾：月石 + 香炉
 1141:[6617,3504], // 全心为你：月石 + 香炉
 1045:[6653,2503,3116], // 炼狱导管：大面具 + 黯炎火炬 + 冰杖
 1133:[6653,2503,3116], // 魔法飞弹：大面具 + 黯炎火炬 + 冰杖
 1311:[3003,3004], // 法力流：大天使 / 魔宗
 1056:[3003,3004], // 心灵转化：大天使 / 魔宗
 1180:[3003,3089], // 大脑强化/法强护盾：大天使 + 帽子
 1030:[6655,4645,3089], // 尤里卡：高法强转急速
 1048:[4645,3089,3031], // 珠光护手：影焰 / 帽子 / 无尽
 3150:[4646,4645], // 升级风暴狂涌：风暴狂涌 + 影焰
 1002:[3157,3107,3190], // 顶尖发明家：主动/冷却装备
 1047:[3031,3036], // 暴击强化：无尽 + 多米尼克
 1328:[3031,3085], // 暴击律动：无尽 + 飓风
 1029:[3153,3091,3124], // 虚幻武器：破败 + 智慧末刃 + 羊刀
 1077:[3031,3072], // 暴击吸血：无尽 + 饮血剑
 1071:[3085,3031], // 攻速/暴击强化：飓风 + 无尽
 1181:[3084,3075], // 巨像/坦度强化：心之钢 + 反甲
 1353:[3084,3068], // 生命/灼烧坦装：心之钢 + 日炎
};


export function buildHexOwnedEquipmentPlan({data,hero,owned=[],liveInventory=null,inventoryKnown}={}){
 const inventory=confirmedInventory(liveInventory,inventoryKnown);
 const hasLiveInventory=inventory!==null;
 const empty={hero:null,patch:data?.patch||null,ownedAugments:[],items:[],boot:null,reason:'',nextItem:null,cue:null,inventoryKnown:hasLiveInventory};
 if(!hero||!isReadableHexData(data))return empty;
 const model=prepareEvaluation({data,hero,owned});
 if(!model)return empty;
 const catalog=model.index.catalog;
 const ref=data.hexBuilds?.[hero];
 const validRef=ref&&ref.patch===data.patch?ref:null;
 const opggCoreIds=(validRef?.core?.[0]?.items||[]).filter(id=>purchasableHexItem(data,id));
 const mayhemItems=currentHexItemChoices(data,hero);
 const coreIds=opggCoreIds.length?opggCoreIds:mayhemItems.coreBuilds[0]||[];
 const bootId=(validRef?.boots?.[0]?.items||[]).find(id=>purchasableHexItem(data,id))||null;
 const laterIds=(validRef?.later||[]).flat().flatMap(r=>r?.items||[]).filter(id=>id&&purchasableHexItem(data,id));

 const ownedAugments=[];
 const sigItems=[];
 const seenSig=new Set();
 const matchedReasons=[];
 for(const id of [...new Set((owned||[]).map(Number).filter(n=>Number.isSafeInteger(n)&&n>0))]){
  const entry=model.evaluate(id);
  const raw=catalog.get(id);
  if(!entry&&!raw)continue;
  const name=entry?.name||raw.name;
  ownedAugments.push({
   id,name,
   rarity:entry?.rarity||raw?.rarity||'kGold',
   tier:entry?.tier||'—',
   winRate:entry?.winRate??null,
   delta:entry?.delta??null,
  });
  const affinity=(AUGMENT_ITEM_AFFINITY[id]||[]).filter(itemId=>purchasableHexItem(data,itemId));
  if(affinity.length){
   matchedReasons.push(name);
   for(const itemId of affinity){
    if(seenSig.has(itemId))continue;
    seenSig.add(itemId);
    sigItems.push({id:itemId,name:data.items[itemId].name,signature:true,fromAugmentName:name});
   }
  }
 }
 const items=[...sigItems];
 const seen=new Set(items.map(i=>i.id));
 const itemLimit=bootId?5:6;
 for(const itemId of [...coreIds,...laterIds]){
  if(items.length>=itemLimit)break;
  if(seen.has(itemId)||itemId===bootId)continue;
  seen.add(itemId);
  items.push({id:itemId,name:data.items[itemId].name,signature:false,fromAugmentName:null});
 }
 const boot=bootId&&!seen.has(bootId)?{id:bootId,name:data.items[bootId].name,signature:false,isBoot:true}:null;
 if(boot)items.push(boot);
 const reason=matchedReasons.length
  ?`已按【${matchedReasons.slice(0,2).join('、')}】优先适配`
  :validRef?`当前 ${data.patch} 英雄核心出装`:'';
 const ownedIds=ownedAugments.map(({id})=>id);
 const conflict=ownedIds.includes(1004)?hexPairInteractions(catalog.get(1004)||{id:1004},{catalog,owned:ownedIds}).conflicts[0]:null;
 const radarPlays=conflict?[]:matchedOwnedRadarPlays(data,hero,ownedIds);
 const signatureChoices=sigItems.map(({id,fromAugmentName})=>({
  id,reason:`适配已选【${fromAugmentName}】`,
 }));
 if(hasLiveInventory){
  for(const item of items)item.owned=inventoryFulfillsItem({data,id:String(item.id),inventory});
 }
 const visibleItems=items.slice(0,6);
 const nextItem=ownedIds.length||hasLiveInventory
  ?nextMayhemItem(data,mayhemItems,signatureChoices,radarItemChoices(radarPlays),{inventory,fallbackItems:items,bootId})
  :null;
 const cue=conflict||radarPlays.map(getRadarGameplayNote).find(Boolean)||null;
 return {hero:model.metadata.hero,patch:data.patch,ownedAugments,items:visibleItems,boot,reason,nextItem,cue,inventoryKnown:hasLiveInventory};
}

// Strictly current-patch combos by default (no cross-patch stale routes unless opted in).
export function hexAdaptiveCombos({data,hero,owned=[],options=[],limit=8,allowCrossPatch=false}={}){
 if(!hero||!isReadableHexData(data))return [];
 const community=data.communityHexRoutes||communityRoutes;
 if(!allowCrossPatch&&community.patch&&community.patch!==data.patch)return [];
 const champion=data.champions.find(c=>c.id===hero);
 if(!champion)return [];
 const catalog=new Map((data.augments||[]).map(a=>[a.id,a]));
 const ownedSet=new Set(owned),offeredSet=new Set(options);
 const noUltimate=ownedSet.has(1004)&&disablesHexUltimate(catalog.get(1004));
 const rawRoutes=(community?.routes||[]).filter(r=>r.hero===hero&&(allowCrossPatch||r.patch===data.patch));
 if(!rawRoutes.length)return [];
 const tierModel=hexHeroAugmentTiers({data,hero,owned});
 const seenCore=new Set(),results=[];
 for(const r of rawRoutes){
  const coreAug=catalog.get(r.augment);
  if(!coreAug?.name?.trim())continue;
  if(hexCatalogDisabled(data,coreAug)&&!ownedSet.has(r.augment))continue;
  if((noUltimate&&r.requiresUltimate)||hasHexAugmentConflict(r.augment,owned,catalog))continue;
  if((r.excludedAugments||[]).some(id=>ownedSet.has(id)))continue;
  const gearGroups=(r.gear||[]).map(([when,ids,why])=>{
   const items=(ids||[]).filter(id=>purchasableHexItem(data,id)).map(id=>({id,name:data.items[id].name,core:(r.coreItems||[]).includes(id)}));
   return items.length?{when,why,items}:null;
  }).filter(Boolean);
  if(!gearGroups.length)continue;
  const optional=(r.optional||[]).filter(id=>{const a=catalog.get(id);return a?.name?.trim()&&(!hexCatalogDisabled(data,a)||ownedSet.has(id))&&!hasHexAugmentConflict(id,owned,catalog);}).map(id=>({id,name:catalog.get(id).name,owned:ownedSet.has(id),offered:offeredSet.has(id)}));
  const coreTier=tierModel.byId.get(r.augment)||null;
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

export function evaluateHexOffers({data,hero,offers=[],owned=[],round=null,expectedCount=null,liveInventory=null,inventoryKnown,allies,enemies}={}){
 owned=[...new Set((owned||[]).map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))];
 const uniqueOffers=[...new Set((offers||[]).map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))].slice(0,4);
 const model=prepareEvaluation({data,hero,owned,round,liveInventory,inventoryKnown,allies,enemies});
 const inventory=model?.inventory??null;
 const combos=model?hexAdaptiveCombos({data,hero,owned,options:uniqueOffers,limit:12,allowCrossPatch:false}):[];
 const validRef=model?.ref;
 const mayhemItems=currentHexItemChoices(model?data:{},hero);
 const coreItemIds=(validRef?.core?.[0]?.items||[]).filter(id=>purchasableHexItem(data,id));
 const bootId=(validRef?.boots?.[0]?.items||[]).find(id=>purchasableHexItem(data,id));
 const defaultItemIds=[...coreItemIds,...(bootId?[bootId]:[]),...mayhemItems.firstItems.keys(),...(mayhemItems.coreBuilds[0]||[])];

 const itemsForAugment=(id,combo)=>{
  const affinity=(AUGMENT_ITEM_AFFINITY[id]||[]).filter(itemId=>purchasableHexItem(data,itemId));
  const merged=[...new Set([...affinity,...defaultItemIds])].slice(0,4);
  const items=combo?.items?.length?combo.items.slice(0,4)
   :merged.map(itemId=>({id:itemId,name:data.items[itemId].name,signature:affinity.includes(itemId)}));
  return items.map(item=>{
   const first=mayhemItems.firstItems.get(item.id);
   return first?{...item,winRate:first.winRate,games:first.games}:item;
  });
 };

 const catalog=model?.index.catalog||new Map();
 const cards=uniqueOffers.map((id,index)=>{
  const entry=model?.evaluate(id);
  const rawAug=catalog.get(id);
  const combo=combos.find(c=>c.augment.id===id)||combos.find(c=>c.optionalAugments.some(o=>o.id===id))||null;
  const matchedOffer=entry&&findRadarOffer(data,hero,id,owned);
  const radarMatch=describeRadarOffer(data,matchedOffer);
  const keyItems=entry?itemsForAugment(id,combo):[];
  const name=entry?.name||rawAug?.name||`未知强化 #${id}`;
  const hasRouteItems=!!combo?.items.length;
  const itemReason=hasRouteItems?`适配套路「${combo.title}」`:`适配【${name}】`;
  const preferredItems=keyItems.filter(item=>item.signature||hasRouteItems).map(item=>({id:item.id,reason:itemReason}));
  const conflicts=entry?.conflicts||[];
  const compatible=matchedOffer&&!conflicts.length&&compatibleRadarPlay(matchedOffer.play,owned,catalog);
  const communityItems=compatible?radarItemChoices([matchedOffer.play]):[];
  const nextItemHint=nextMayhemItem(data,mayhemItems,preferredItems,communityItems,{inventory,fallbackItems:keyItems,bootId});
  const synergies=[...(entry?.synergies||[]),...(combo&&combo.augment.id===id?[`当版套路「${combo.title}」`]:[])];
  if(compatible&&radarMatch.completesCombo){
   synergies.push(`社区套路成型「${radarMatch.title}」`);
  }
  return {
   slot:index,id,name,rarity:rawAug?.rarity||'kGold',rarityLabel:'强化',tier:'—',tierLabel:'待核对',
   games:0,winRate:null,baselineWinRate:null,delta:null,smoothedDelta:null,comboStat:null,
   score:0,rankingScore:0,supported:false,recommended:false,owned:owned.includes(id),
   conflicts,cautions:[],why:['当前目录无法核实'],whenToPick:'请核对局内选项',description:cleanText(rawAug?.description),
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
 return {...metadata,ownedAugments,cards,expectedCount:targetCount,incompleteOffers,comparison,...decision};
}
