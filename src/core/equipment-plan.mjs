import {completeGearPlan} from './complete-gear.mjs';
import {resolveGearTarget,itemConflicts} from './mechanics.mjs';
import {profile as heroProfile} from './rules.mjs';
import {equipmentRoute,fitsEquipmentRoute,fixedEngine} from './route-profile.mjs';
import {inventoryFulfillsItem,situationItemIssue} from './live-situation.mjs';
import {purchasePlan} from './purchase.mjs';
import {explainEquipment} from './equipment-explanations.mjs';
import {augmentMechanism,equipmentContext,itemImpact,ownedAugmentIds,requiresUltimate} from './augment-equipment-impact.mjs';
import {validCurrentHexReference} from './gear-choices.mjs';
import {disablesHexUltimate} from './hex-mechanics.mjs';
import {isReadableHexData} from './hex-data-current.mjs';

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
export function computeHexNextItemHint(data,{firstItems=new Map(),coreBuilds=[]}={},preferred=[],communityItems=[],{inventory=null,fallbackItems=[],bootId,hero,planned=false,noUltimate=false,routeProfile}={}){
 const bag=confirmed(inventory)||[];
 const committed=[...bag,...fallbackItems.map(({id})=>({id,count:1}))];
 const stats=[...firstItems.keys(),...coreBuilds.flat()].map(id=>({id}));
 const measured=rows=>[...rows.filter(i=>firstItems.has(i.id)),...rows.filter(i=>coreBuilds.some(build=>build.includes(i.id)))];
 const choices=planned?fallbackItems:[...measured(preferred),...measured(communityItems),...stats,...preferred,...communityItems,...fallbackItems];
 for(const choice of choices){
  const target=hexTarget(data,choice.id,hero);
  if(!target||noUltimate&&requiresUltimate(target)||ownedItem(data,target,bag))continue;
  if(!fallbackItems.some(i=>i.id===target.id)&&(itemConflicts(target,fallbackItems)||routeProfile&&!fitsEquipmentRoute(target,routeProfile)))continue;
  if(situationItemIssue({data,id:target.id,inventory:committed}))continue;
  const item=target.purchaseBase||target,first=firstItems.get(item.id);
  const reason=choice.reason||(target.id===bootId?'当前路线鞋子':first?'Mayhem:Meta 当版热门首件':'当版装备路线参考');
  return {id:item.id,name:item.name,winRate:first?.winRate??null,games:first?.games??null,reason};
 }
 return null;
}

function combinedImpact(context,item,effects){
 const hits=effects.map(({augment,mechanism})=>itemImpact(context,item,augment,mechanism)).filter(Boolean);
 if(!hits.length)return null;
 return {score:hits.reduce((sum,h)=>sum+h.score,0),ids:hits.map(h=>h.augmentId),specificIds:hits.filter(h=>h.mechanism!=='haste').map(h=>h.augmentId),reason:hits.map(h=>h.reason).join('，'),tradeoff:hits.find(h=>h.tradeoff)?.tradeoff};
}

export function buildUnifiedHexEquipmentPlan(input={}){
 const {data,selection={},liveInventory,inventoryKnown}=input;
 const hero=input.hero?.id??input.hero??selection.id;
 const inventory=inventoryKnown===false?null:confirmed(liveInventory),bag=inventory||[];
 const empty={hero:null,patch:data?.patch||null,ownedAugments:[],items:[],boot:null,reason:'',nextItem:null,cue:null,inventoryKnown:inventory!==null};
 if(!hero||!isReadableHexData(data))return empty;
 const champion=data.champions.find(c=>c.id===hero);
 if(!champion)return empty;
 const raw=data.hexBuilds?.[hero],compact=!champion.tags;
 const compactRef=compact&&raw?.patch===data.patch&&Array.isArray(raw.core)&&raw.core.length;
 const ref=compactRef||validCurrentHexReference(raw,champion,data)?raw:null;
 const stats=data.hexItemStats?.patch===data.patch?data.hexItemStats.champions?.[hero]:null;
 const firstItems=new Map((stats?.firstItems||[]).map(row=>[row.id,row]));
 const coreBuilds=(stats?.coreBuilds||[]).map(row=>row.items);
 const core=ref?.core.find(row=>'core-'+row.items.join('-')===selection.coreId)||ref?.core[selection.coreIndex||0]||ref?.core[0];
 const resolve=id=>hexTarget(data,id,hero);
 const base=(input.baseItems||core?.items||coreBuilds[0]||[]).map(idOf).map(resolve).filter(Boolean);
 const profile=input.routeProfile||(compact?null:equipmentRoute({data,champion:hero,items:base,key:heroProfile(champion).build}));
 const context=equipmentContext(data,hero,profile);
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
 const effects=augments.map(augment=>({augment,mechanism:augmentMechanism(augment)})).filter(row=>row.mechanism);
 const noUltimate=augments.some(a=>a.id===1004&&disablesHexUltimate(a));
 const allowed=item=>item&&(compact||item.gold?.total>0)&&(!noUltimate||!requiresUltimate(item))&&!situationItemIssue({data,id:item.id,inventory:bag});
 const isBoot=item=>item?.tags?.includes('Boots');
 let shoes=base.find(isBoot)||resolve(ref?.boots?.[0]?.items[0]);
 if(shoes&&profile&&!fitsEquipmentRoute(shoes,profile)&&!selection.bootsId)shoes=resolve(profile.kind==='magic'?3020:3158);
 const held=bag.map(i=>resolve(i.id)).filter(i=>i&&i.gold?.total>=650&&
  !i.tags?.some(t=>['Consumable','Trinket','Lane'].includes(t))&&!i.into?.some(id=>resolve(id)&&!data.items[id].specialRecipe));
 shoes=held.find(isBoot)||shoes;
 const boot=allowed(shoes)?shoes:null,limit=boot?5:6;
 const source=base.filter(i=>!isBoot(i)&&allowed(i));
 const locked=new Set([...(input.lockedIds||input.lockedItemIds||selection.lockedIds||selection.lockedItemIds||[]),...(selection.laterIds||[]),input.purchaseTarget].map(idOf));
 if(selection.coreId||selection.coreIndex>0)for(const item of source.slice(0,3))locked.add(item.id);
 const invested=purchasePlan(source,data.items,bag).filter(p=>p.credit>0&&p.credit>=p.remaining).map(p=>Number(p.id));
 const chosen=[];
 const append=item=>{
  if(!allowed(item)||isBoot(item)||chosen.length>=limit||itemConflicts(item,chosen))return false;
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
 const consider=item=>{
  if(!allowed(item)||isBoot(item)||candidates.has(item.id))return;
  const impact=combinedImpact(context,item,effects);
  if(impact?.score>0)candidates.set(item.id,{item,impact});
 };
 if(effects.length){
  for(const item of [...source,...chosen])consider(item);
  // Limit generated candidates to regular completed shop items, excluding
  // historic variants, special grants and map-specific copies outside source rows.
  for(const item of Object.values(data.items||{})){
   if(item.id>=10000&&item.id!==124011||item.gold?.total<2000||!item.inStore||!item.maps?.['12']||item.specialRecipe||item.into?.some(id=>resolve(id)&&!data.items[id].specialRecipe))continue;
   consider(resolve(item.id));
  }
 }
 const rank=({impact,item})=>impact.score+Number(source.some(i=>i.id===item.id))*.5;
 const ranked=[...candidates.values()].sort((a,b)=>rank(b)-rank(a)||a.item.id-b.item.id);
 // Make room for gameplay engines even if two effects favor other items.
 const engines=source.filter(i=>profile&&fixedEngine(i.id,profile)&&!itemConflicts(i,chosen));
 let additions=0;
 for(const {item} of ranked){
  if(additions>=(base.length?2:4)||chosen.length>=limit-engines.filter(i=>!itemConflicts(i,chosen)).length)break;
  if(engines.some(i=>i.id!==item.id&&itemConflicts(item,[i])))continue;
  if(append(item))additions++;
 }
 if(ranked.length)for(const item of engines)append(item);
 for(const item of source)append(item);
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
 const nextItem=ids.length||inventory?computeHexNextItemHint(data,{firstItems},[],[],{hero,inventory,fallbackItems:items,bootId:boot?.id,planned:true}):null;
 const cue=noUltimate?'回归基本功禁用终极技能，跳过依赖大招的装备。':null;
 const reason=items.some(i=>i.signature)?'按已选强化与英雄机制调整，无联合胜率':cue||data.patch+' 英雄出装参考';
 return {...empty,hero:{id:hero,name:champion.name},ownedAugments,items,routeProfile:profile,boot:items.find(i=>i.isBoot)||null,reason,nextItem,cue};
}
