import {resolveGearTarget} from './mechanics.mjs';
import {equipmentRoute,fitsEquipmentRoute,itemFeatures,routeLabels} from './route-profile.mjs';
import {hexStatIndex} from './hex-stat-index.mjs';

const excluded=new Set(['Boots','Consumable','Trinket','Lane','Jungle']);
const evidence=['tank','crit','onhit','ap','utility','lethality','bruiser'];

// Use completed purchases only. Duplicates, components, boots and recipe
// transformations must not cast multiple votes or commit a player to a build.
function completedItems(data,hero,bag){
 const items=new Map(),resolve=id=>resolveGearTarget(id,data,'hex',hero);
 for(const entry of bag){
  if(!Number.isInteger(entry?.count)||entry.count<=0)continue;
  const item=resolve(entry.id);
  if(!item||!(item.gold?.total>=1800)||item.tags?.some(tag=>excluded.has(tag))||
     item.into?.some(id=>resolve(id)&&!data.items[id].specialRecipe))continue;
  const key=item.purchaseBase?.id??item.id;
  if(!items.has(key)||item.purchaseBase)items.set(key,item);
 }
 return [...items.values()].sort((a,b)=>a.id-b.id);
}

function coreEvidence(items){
 const records=items.map(item=>({item,features:itemFeatures(item)}));
 const groups=evidence.map(key=>records.filter(r=>r.features[key])).sort((a,b)=>b.length-a.length);
 if(groups[0].length<=records.length/2||groups[0].length<2)return [];
 if(groups.some(group=>group.length===groups[0].length&&groups[0].some(row=>!group.includes(row))))return [];
 return groups[0].map(row=>row.item);
}

// Only a fallback when this hero has no compatible continuation. Count a
// shared item once per champion, without attributing any other hero's rates.
function sharedChoices(index,held,compatible){
 const support=new Map();
 for(const ref of index.refs.values()){
  const seen=new Set();
  for(const {items} of ref.core){
   if(!items.some(id=>held.has(id)))continue;
   for(const id of items)if(!held.has(id))seen.add(id);
  }
  for(const id of seen)support.set(id,(support.get(id)||0)+1);
 }
 return [...support].filter(([id,n])=>n>=2&&compatible(id))
  .sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,3).map(([id])=>id);
}

export function hexInventoryRoute({data,hero,liveInventory,inventoryKnown,selection={},purchaseTarget,lockedIds,lockedItemIds}){
 if(inventoryKnown===false||!Array.isArray(liveInventory)||liveInventory.length<2||
    selection.coreId||selection.coreIndex>0||selection.bootsId||selection.sharedEquipment||selection.laterIds?.length||
    selection.lockedIds?.length||selection.lockedItemIds?.length||lockedIds?.length||lockedItemIds?.length||
    selection.purchaseTarget||purchaseTarget)return null;
 const index=hexStatIndex(data),kit=index?.profiles.get(hero);
 if(!kit||!kit.tags.length)return null;
 const completed=completedItems(data,hero,liveInventory);
 if(completed.length<2)return null;
 const ref=index.refs.get(hero);
 const feed=data.hexItemStats?.patch===data.patch?data.hexItemStats.champions?.[hero]:null;
 // Keep the hero's curated cores. A supplemental statistical route needs
 // at least 100 observations before it can change an existing plan.
 const cores=[...(ref?.core||[]),...(feed?.coreBuilds||[]).filter(row=>row.games>=100)];
 const route=items=>equipmentRoute({data,champion:hero,key:kit.build,items});
 const initial=cores[0]?.items||[];
 const purchase=id=>data.items[id]?.specialRecipe||id;
 const contains=(items,item)=>items.some(id=>purchase(id)===purchase(item.id));
 if(completed.every(item=>contains(initial,item)))return null;
 // Match the pair before inferring a broad playstyle. Two AP attack-speed
 // items, for example, can be part of an entirely magic three-item build.
 // Use support to break ties between actual cores, never a borrowed win rate.
 const exact=completed.length===2?cores.filter(c=>c.items.length===3&&completed.every(i=>contains(c.items,i)))
  .sort((a,b)=>(b.games||b.samples||0)-(a.games||a.samples||0))[0]:null;
 const witnesses=exact?completed:coreEvidence(completed);
 if(!witnesses.length||witnesses.every(item=>contains(initial,item)))return null;
 const held=new Set(witnesses.map(item=>item.id));
 const isHeld=id=>held.has(id)||witnesses.some(item=>purchase(id)===purchase(item.id));
 const profile=route(exact?.items||witnesses),original=route(initial);
 // A third item in this hero's exact trio can be a utility item on a
 // damage build. Do not extend this exception to the rest of the shop.
 const third=exact?.items.find(id=>!isHeld(id));
 if(!exact&&(profile.kind==='unknown'||profile.archetype===original.archetype||
    profile.kind==='magic'&&original.kind==='magic'))return null;
 const compatible=id=>{
  const item=resolveGearTarget(id,data,'hex',hero);
  return item&&!isHeld(id)&&!item.tags?.some(tag=>excluded.has(tag))&&(id===third||fitsEquipmentRoute(item,profile));
 };
 const overlap=items=>items.filter(isHeld).length;
 const ordered=cores.map(c=>c.items).sort((a,b)=>overlap(b)-overlap(a));
 if(exact)ordered.unshift(exact.items);
 let choices=[...new Set([...ordered.flat(),...(feed?.firstItems||[]).map(row=>row.id)])].filter(compatible);
 if(exact&&(!third||choices[0]!==third))return null;
 const shared=!choices.length;
 if(shared)choices=sharedChoices(index,held,compatible);
 const boot=ref?.boots?.flatMap(row=>row.items).find(id=>{
  const item=data.items[id];
  return item?.tags?.includes('Boots')&&fitsEquipmentRoute(item,profile)&&
   (profile.kind==='magic'||!item.tags.includes('MagicPenetration'));
 });
 const reason='已购'+witnesses.map(i=>i.name).join('、')+'，'+(exact?'匹配本英雄同版核心出装，':'')+'按'+routeLabels[profile.archetype]+'路线继续'+
  (shared&&choices.length?'，后续装备参考同版其他英雄的相似出装':'');
 return {baseItems:[...held,...choices,...(boot?[boot]:[])],routeProfile:{...profile,reason},inventoryReason:reason};
}
