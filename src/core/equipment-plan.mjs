import {completeGearPlan} from './complete-gear.mjs';
import {resolveGearTarget,itemConflicts} from './mechanics.mjs';
import {profile as heroProfile} from './rules.mjs';
import {equipmentRoute,fitsEquipmentRoute,fixedEngine,itemFeatures} from './route-profile.mjs';
import {inventoryFulfillsItem,situationItemIssue} from './live-situation.mjs';
import {inventorySlotsFull,purchaseProgress} from './purchase.mjs';
import {hexQuestState} from './hex-equipment-quests.mjs';
import {explainEquipment} from './equipment-explanations.mjs';
import {augmentMechanism,equipmentContext,itemImpact,ownedAugmentIds,requiresUltimate,spentEquipmentScalings} from './augment-equipment-impact.mjs';
import {validCurrentHexReference} from './gear-choices.mjs';
import {disablesHexUltimate} from './hex-mechanics.mjs';
import {isReadableHexData} from './hex-data-current.mjs';
import {hexInventoryRoute} from './hex-inventory-route.mjs';

// A raw Hex request returns the HUD projection. For both modes the guide and
// shop supply the player's prepared build, including all manual choices.
export function resolveEquipmentPlan(input){
 const {data,build,selection={},live}=input;
 if(!build)return buildUnifiedHexEquipmentPlan(input);
 const next={id:build.champion,role:build.role,mode:build.mode,bottomQuestPlan:build.bottomQuestPlan,...selection};
 const supplied=selection.ownedAugmentIds??selection.hexOwned??selection.ownedAugments??input.owned;
 const previous=(build.hexEquipmentPlan?.ownedAugments||[]).map(a=>a.id);
 const owned=supplied===undefined?previous:ownedAugmentIds({owned:supplied});
 let prepared=build;
 if(build.mode==='hex'&&!build.unavailable&&owned.join()!==previous.join()){
  const plan=buildUnifiedHexEquipmentPlan({...input,selection:{...next,coreIndex:build.selectedCoreIndex},owned,
   liveInventory:live?.matched?live.inventory:input.liveInventory,inventoryKnown:live?.inventoryKnown});
  const items=plan.items.map(i=>resolveGearTarget(i.id,data,'hex',build.champion)).filter(Boolean);
  prepared={...build,items,boots:plan.boot?.id||null,hexEquipmentPlan:plan};
 }
 return completeGearPlan({...input,build:prepared,selection:next});
}

const idOf=value=>Number(value?.id??value);
const confirmed=inventory=>Array.isArray(inventory)?inventory.filter(i=>Number.isInteger(i?.count)&&i.count>0&&Number.isSafeInteger(Number(i.id))):null;
// Compact HUD snapshots may carry the numeric ID only as the table key.
function hexTarget(data,id,hero){
 const target=resolveGearTarget(id,data,'hex',hero);
 return target&&target.id==null?{...target,id:Number(id)}:target;
}
const ownedItem=(data,item,inventory)=>inventoryFulfillsItem({data,id:item.purchaseBase?.id??item.id,inventory});

// Also accepts the five positional arguments used by nextMayhemItem. When a
// plan is supplied the statistics annotate its next target, never displace it.
export function computeHexNextItemHint(data,{firstItems=new Map(),coreBuilds=[]}={},preferred=[],communityItems=[],{inventory=null,fallbackItems=[],bootId,hero,planned=false,noUltimate=false,routeProfile,ownedAugments=[],questState}={}){
 const bag=confirmed(inventory)||[];
 const rules=questState??hexQuestState(data,ownedAugments,bag);
 const full=inventorySlotsFull(bag);
 const committed=[...bag,...fallbackItems.map(({id})=>({id,count:1}))];
 const stats=[...firstItems.keys(),...coreBuilds.flat()].map(id=>({id}));
 const measured=rows=>[...rows.filter(i=>firstItems.has(i.id)),...rows.filter(i=>coreBuilds.some(build=>build.includes(i.id)))];
 const choices=planned?fallbackItems:[...measured(preferred),...measured(communityItems),...stats,...preferred,...communityItems,...fallbackItems];
 for(const choice of choices){
  const target=hexTarget(data,choice.id,hero);
  if(!target||noUltimate&&requiresUltimate(target)||ownedItem(data,target,bag)||!rules.canAdd(target.id,fallbackItems))continue;
  if(full&&!purchaseProgress([target],data.items,bag)[0]?.credit)continue;
  if(!fallbackItems.some(i=>i.id===target.id)&&(itemConflicts(target,fallbackItems)||routeProfile&&!fitsEquipmentRoute(target,routeProfile)))continue;
  if(situationItemIssue({data,id:target.id,inventory:committed}))continue;
  const item=target.purchaseBase||target,first=firstItems.get(item.id);
  const reason=choice.reason||(target.id===bootId?'当前路线鞋子':first?'Mayhem:Meta 当版热门首件':'当版装备路线参考');
  return {id:item.id,name:item.name,winRate:first?.winRate??null,games:first?.games??null,reason};
 }
 return null;
}

function combinedImpact(hits){
 return {score:hits.reduce((sum,h)=>sum+h.score,0),ids:hits.map(h=>h.augmentId),specificIds:hits.filter(h=>h.mechanism!=='haste').map(h=>h.augmentId),reason:hits.map(h=>h.reason).join('，'),tradeoff:hits.find(h=>h.tradeoff)?.tradeoff};
}

// Purchases that unlock a specific interaction can change the opening.
// Plain stat multipliers are follow-ups. They do not turn one augment into
// a shopping list of every item with that stat.
const unlocks=new Set(['spell-crit','burn','spellblade','upgrade','item-haste']);
function appendHexCore({source,chosen,limit,profile,candidates,append,additions}){
 if(!candidates.size){
  for(const item of source)append(item);
  return;
 }
 const original=new Set(source.map(i=>i.id));
 const rank=({impact,item})=>impact.score+Number(original.has(item.id))*.5;
 const ranked=[...candidates.values()].sort((a,b)=>rank(b)-rank(a)||a.item.id-b.item.id);
 const reserved=source.filter(i=>profile&&fixedEngine(i.id,profile)&&!itemConflicts(i,chosen)).slice(0,limit-chosen.length);
 const canPlace=item=>!reserved.some(i=>i.id!==item.id&&itemConflicts(item,[i]))&&
  chosen.length+reserved.filter(i=>i.id!==item.id&&!itemConflicts(i,chosen)).length<limit;
 for(const {item,direct} of ranked){
  if(additions>=(source.length?2:4))break;
  if(!direct||!canPlace(item))continue;
  // Prefer the existing opener to a pure multiplier before any other
  // completed item. Quests, actual purchases and explicit locks come first.
  if(!chosen.length&&[3031,3089].includes(item.id)&&source[0]&&source[0].id!==item.id&&
     canPlace(source[0]))append(source[0]);
  if(append(item))additions++;
 }
 if(source.length&&canPlace(source[0]))append(source[0]);
 // A matching core component already supplies its scaling. If the core is
 // missing it, insert one compatible source, leaving the rest of the route
 // free for other needs. Recompute coverage per hand, including held items.
 const covered=new Set();
 const cover=item=>{for(const effect of candidates.get(item.id)?.scalings||[])covered.add(effect);};
 for(const i of chosen)cover(i);
 for(const i of source)if(!itemConflicts(i,chosen))cover(i);
 for(const {item,scalings} of ranked){
  if(additions>=(source.length?2:4))break;
  if(!scalings?.some(s=>!covered.has(s))||itemConflicts(item,source)||!canPlace(item))continue;
  if(append(item)){cover(item);additions++;}
 }
 for(const i of source)if(canPlace(i))append(i);
 // A catalogue-only hero may have no valid reference core at all. Keep
 // supplemental suggestions conditional on the selected effects and vary
 // their function (e.g. penetration, sustain, defense), not just raw power.
 if(!source.length&&chosen.length<4){
  const categories=new Set(chosen.map(equipmentFunction));
  for(const {item} of ranked){
   if(chosen.length>=4)break;
   const category=equipmentFunction(item);
   if(category&&!categories.has(category)&&append(item))categories.add(category);
  }
 }
}
function equipmentFunction(item){
 const tags=item.tags||[];
 return ['ArmorPenetration','MagicPenetration','Armor','SpellBlock','Mana','LifeSteal','Health','AttackSpeed','Active']
  .find(tag=>tags.includes(tag));
}

// A route shares only static item properties between options. Special
// grants and historical map copies may be evaluated when explicitly
// selected, but are never generated as shop recommendations.
function equipmentImpacts(data,context,resolve){
 const regular=new Map(),byAugment=new Map();
 let prepared=false;
 return (augment,mechanism)=>{
  if(byAugment.has(augment.id))return byAugment.get(augment.id);
  if(!prepared){
   prepared=true;
   for(const row of Object.values(data.items||{})){
    if(row.id>=10000&&row.id!==124011||row.gold?.total<2000||!row.inStore||!row.maps?.['12']||row.specialRecipe||
     row.into?.some(id=>resolve(id)&&!data.items[id].specialRecipe))continue;
    const item=resolve(row.id);
    if(item&&!item.tags?.includes('Boots'))regular.set(item,itemFeatures(item));
   }
  }
  const hits=new Map();
  for(const [item,features] of regular){
   const impact=itemImpact(context,item,augment,mechanism,features);
   if(impact)hits.set(item,impact);
  }
  byAugment.set(augment.id,hits);
  return hits;
 };
}

export function buildUnifiedHexEquipmentPlan(input={}){
 const hero=input.hero?.id??input.hero??input.selection?.id;
 const live=!input.baseItems&&!input.routeProfile?hexInventoryRoute({...input,hero}):null;
 return prepareHexEquipmentPlan(live?{...input,...live}:input)(input);
}

// One static projection can serve all four options. Ownership, recipe credit,
// locks and the chosen replacements are rebuilt for each prospective hand.
export function prepareHexEquipmentPlan({data,hero:requested,selection={},baseItems,routeProfile,inventoryReason}){
 const hero=requested?.id??requested??selection.id;
 const champion=hero&&isReadableHexData(data)&&data.champions.find(c=>c.id===hero);
 if(!champion)return ({liveInventory,inventoryKnown})=>({
  hero:null,patch:data?.patch||null,ownedAugments:[],items:[],boot:null,reason:'',nextItem:null,cue:null,
  inventoryKnown:inventoryKnown!==false&&Array.isArray(liveInventory)
 });
 const raw=data.hexBuilds?.[hero],compact=!champion.tags;
 const compactRef=compact&&raw?.patch===data.patch&&Array.isArray(raw.core)&&raw.core.length;
 const ref=compactRef||validCurrentHexReference(raw,champion,data)?raw:null;
 const stats=data.hexItemStats?.patch===data.patch?data.hexItemStats.champions?.[hero]:null;
 const firstItems=new Map((stats?.firstItems||[]).map(row=>[row.id,row]));
 const coreBuilds=(stats?.coreBuilds||[]).map(row=>row.items);
 const core=ref?.core.find(row=>'core-'+row.items.join('-')===selection.coreId)||ref?.core[selection.coreIndex||0]||ref?.core[0];
 const targets=new Map();
 const resolve=id=>{
  if(!data.items?.[id])return null;
  if(!targets.has(id))targets.set(id,hexTarget(data,id,hero));
  return targets.get(id);
 };
 const base=(baseItems||core?.items||coreBuilds[0]||[]).map(idOf).map(resolve).filter(Boolean);
 const profile=routeProfile||(compact?null:equipmentRoute({data,champion:hero,items:base,key:heroProfile(champion).build}));
 const context=equipmentContext(data,hero,profile);
 const impacts=equipmentImpacts(data,context,resolve);
 const route={data,hero,champion,compact,ref,firstItems,coreBuilds,base,context,profile,selection,resolve,impacts,inventoryReason,
  uncommitted:!base.length&&!routeProfile};
 return input=>solveHexEquipmentPlan(route,input);
}

function solveHexEquipmentPlan(route,input){
 const {data,hero,champion,compact,ref,firstItems,coreBuilds,base,context,profile,selection,resolve,impacts}=route;
 const {liveInventory,inventoryKnown}=input;
 const inventory=inventoryKnown===false?null:confirmed(liveInventory),bag=inventory||[];
 const ids=ownedAugmentIds({...selection,...input});
 const augments=ids.map(id=>data.augments.find(a=>a.id===id)).filter(Boolean);
 // Optional tier metadata comes from the caller. The equipment engine does
 // not independently classify cards or turn missing samples into zero wins.
 const ownedAugments=augments.map(({id,name,rarity})=>{
  const info=input.tierModel?.byId?.get(id);
  const row=ref?.augmentStats?.rows.find(r=>r.id===id&&r.games>0&&!r.withheld);
  const delta=row&&Number.isFinite(row.winRate)&&Number.isFinite(row.baselineWinRate)?Math.round((row.winRate-row.baselineWinRate)*10)/10:null;
  return {id,name,rarity:info?.rarity||rarity||'kGold',tier:info?.tier||'—',winRate:info?info.winRate:row?.winRate??null,delta:info?info.delta:delta};
 });
 const mapped=augments.map(augment=>({augment,mechanism:augmentMechanism(augment)})).filter(row=>row.mechanism);
 const blocked=spentEquipmentScalings(mapped.map(row=>row.mechanism));
 const effects=blocked.size?mapped.filter(row=>!blocked.has(row.mechanism)):mapped;
 const noUltimate=augments.some(a=>a.id===1004&&disablesHexUltimate(a));
 const quests=hexQuestState(data,augments,bag);
 const allowed=item=>item&&(compact||item.gold?.total>0)&&(!noUltimate||!requiresUltimate(item))&&
  quests.canAdd(item.id)&&!situationItemIssue({data,id:item.id,inventory:bag});
 const isBoot=item=>item?.tags?.includes('Boots');
 let shoes=base.find(isBoot)||(!route.inventoryReason&&resolve(ref?.boots?.[0]?.items[0]));
 if(shoes&&profile&&!fitsEquipmentRoute(shoes,profile)&&!selection.bootsId)shoes=resolve(profile.kind==='magic'?3020:3158);
 const held=bag.map(i=>resolve(i.id)).filter(i=>i&&i.gold?.total>=650&&
  !i.tags?.some(t=>['Consumable','Trinket','Lane'].includes(t))&&!i.into?.some(id=>resolve(id)&&!data.items[id].specialRecipe));
 shoes=held.find(isBoot)||(held.length>=6?null:shoes);
 const boot=allowed(shoes)?shoes:null,limit=boot?5:6;
 const source=base.filter(i=>!isBoot(i)&&allowed(i));
 const locked=new Set([...(input.lockedIds||input.lockedItemIds||selection.lockedIds||selection.lockedItemIds||[]),...(selection.laterIds||[]),input.purchaseTarget].map(idOf));
 if(selection.coreId||selection.coreIndex>0)for(const item of source.slice(0,3))locked.add(item.id);
 const invested=purchaseProgress(source,data.items,bag).filter(p=>p.credit>0&&p.credit>=p.remaining).map(p=>Number(p.id));
 const chosen=[];
 const append=item=>{
  if(!allowed(item)||isBoot(item)||chosen.length>=limit||itemConflicts(item,chosen)||!quests.canAdd(item.id,chosen))return false;
  chosen.push(item);return true;
 };
 // A completed base satisfies the planned transformation. It is never
 // counted as a second slot or purchased again while waiting for the upgrade.
 for(const item of held){
  // Keep the route's target when either side of a transformation is held.
  // Without a selected target, show the fulfilled shop purchase once.
  const target=source.find(i=>i.id===item.id||i.purchaseBase?.id===item.id||i.id===item.purchaseBase?.id);
  append(target||item.purchaseBase||item);
 }
 for(const item of source)if(locked.has(item.id)||invested.includes(item.id))append(item);
 const candidates=new Map();
 // With only a compact catalogue, retain the named quest pair as a
 // reference. No stats, combat effects or class are inferred from it.
 const quest=compact&&augments.find(a=>a.id===1156&&a.name.includes('巫师帽'));
 if(quest)for(const id of [3089,3157]){
  const item=resolve(id);
  if(append(item))candidates.set(id,{item,impact:{ids:[quest.id],specificIds:[quest.id],reason:quest.name+'任务装备',score:0}});
 }
 if(effects.length){
  const consider=(item,hits)=>{
   if(!hits.length||isBoot(item)||candidates.has(item.id))return;
   const impact=combinedImpact(hits);
   if(impact.score<=0||!allowed(item))return;
   const direct=hits.some(hit=>unlocks.has(hit.mechanism)||
    hit.mechanism==='onhit'&&hit.augmentId===1029);
   candidates.set(item.id,{item,impact,direct,scalings:hits.map(hit=>hit.mechanism)});
  };
  const generated=new Map();
  for(const {augment,mechanism} of effects){
   for(const [item,hit] of impacts(augment,mechanism)){
    if(!generated.has(item))generated.set(item,[]);
    generated.get(item).push(hit);
   }
  }
  for(const item of new Set([...source,...chosen])){
   const hits=generated.get(item)??effects.map(({augment,mechanism})=>itemImpact(context,item,augment,mechanism)).filter(Boolean);
   consider(item,hits);
   generated.delete(item);
  }
  for(const [item,hits] of generated)consider(item,hits);
 }
 // Respect finished purchases, explicit slots and investment before considering
 // a quest. Never drop a protected item to start an incomplete shopping list.
 const questNotes=[];
 let additions=0;
 for(const q of quests.pending){
  const parts=q.required.map(resolve);
  const missing=parts.filter(i=>i&&!itemConflicts(i,chosen));
  // Automatic core suggestions may yield to the selected quest. Held,
  // explicitly locked and invested slots are already present in chosen.
  if(parts.some(i=>!allowed(i)||!quests.canAdd(i.id,chosen)||
   !chosen.some(used=>used.id===i.id)&&itemConflicts(i,chosen))||chosen.length+missing.length>limit){
   questNotes.push('【'+q.name+'】需要'+q.names+'，当前装备位或已保留的装备限制了任务路线。');
   continue;
  }
  for(const item of parts){
   if(append(item))additions++;
   const prior=candidates.get(item.id)?.impact;
   if(prior?.ids.includes(q.id))continue;
   const reason='【'+q.name+'】任务要求'+q.condition;
   candidates.set(item.id,{item,impact:{
    ids:[q.id,...(prior?.ids||[])],specificIds:[q.id,...(prior?.specificIds||[])],
    reason:prior?reason+'；'+prior.reason:reason,tradeoff:prior?.tradeoff,score:prior?.score??0
   }});
  }
  questNotes.push('【'+q.name+'】'+q.condition+'。');
 }
 appendHexCore({source,chosen,limit,profile,candidates,append,additions});
 const alternatives=[...(ref?.later||[]).flat().flatMap(r=>r.items),...coreBuilds.flat()];
 if(noUltimate)alternatives.push(...(ref?.core||[]).flatMap(r=>r.items));
 for(const id of alternatives){
  const item=resolve(id);
  if(compact||fitsEquipmentRoute(item,profile))append(item);
 }
 if(boot)chosen.push(boot);
 const removed=base.filter(i=>!chosen.some(c=>c.id===i.id));
 const items=chosen.map(item=>{
  const impact=candidates.get(item.id)?.impact;
  if(impact&&!base.some(i=>i.id===item.id)&&removed.length)impact.replaces=removed.shift().id;
  const owned=ownedItem(data,item,bag),isLocked=locked.has(item.id);
  const explanation=explainEquipment({data,hero:champion,profile,item,impact,owned,locked:isLocked,slot:isBoot(item)?'鞋子':'核心'});
  return {id:item.id,name:item.name,signature:!!impact,fromAugmentName:impact?augments.filter(a=>impact.ids.includes(a.id)).map(a=>a.name).join('、'):null,
   ...(impact?{impact}:{}),...(item===boot?{isBoot:true}:{}),...(inventory?{owned}:{}),...explanation};
 });
 const nextItem=ids.length||inventory?computeHexNextItemHint(data,{firstItems},[],[],{hero,inventory,fallbackItems:items,bootId:boot?.id,planned:true,questState:quests}):null;
 if(nextItem&&route.inventoryReason)nextItem.reason=route.inventoryReason+'。'+nextItem.reason;
 if(!nextItem&&inventorySlotsFull(bag)&&items.some(i=>!i.owned))questNotes.push('背包已满，先确认空位或能继续合成的组件。');
 const questCue=questNotes.join('')||null;
 const cue=[noUltimate?'回归基本功禁用终极技能，跳过依赖大招的装备。':'',questCue].filter(Boolean).join('')||null;
 const reason=route.inventoryReason||(items.some(i=>i.signature)?'按已选强化与英雄机制调整，无联合胜率':cue||data.patch+' 英雄出装参考');
 return {hero:{id:hero,name:champion.name},patch:data.patch,ownedAugments,items,boot:items.find(i=>i.isBoot)||null,reason,nextItem,cue,
  inventoryKnown:inventory!==null,routeProfile:profile,...(questCue?{questCue}:{}),
  ...(route.uncommitted&&!bag.length&&questCue?{uncommitted:true}:{})};
}
