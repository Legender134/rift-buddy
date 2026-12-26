export const ITEM_FAMILIES=[
 [3036,3033,6694,3071,3302], [3135,3137,3302],
 [3053,3156,6673,2525], [3004,3003,3119,3040,3042,3121,2526,2530],
 [3078,3100,3508,6662,2510],
];
const itemId=item=>Number(item?.id??item);
export function isItemMutuallyExclusive(itemA,itemB){
 const a=itemId(itemA),b=itemId(itemB);
 return a===b||!!(itemA?.tags?.includes('Boots')&&itemB?.tags?.includes('Boots'))||
  ITEM_FAMILIES.some(group=>group.includes(a)&&group.includes(b));
}
export function itemConflicts(id,selected){return selected.some(other=>isItemMutuallyExclusive(id,other));}
export function filterMutuallyExclusiveItems(items,heldItems=[]){
 const result=[];
 for(const item of items)if(!itemConflicts(item,heldItems)&&!itemConflicts(item,result))result.push(item);
 return result;
}

// Keep the final form for display. The shop and recipe planner need the actual purchase.
export function resolvePurchasableItem(itemId,data,mode='rift',champion){
 const map=mode==='hex'||String(mode)==='12'?'12':mode==='rift'||String(mode)==='11'?'11':null;
 let item=data.items?.[itemId];
 const seen=new Set();
 while(map&&item?.maps?.[map]&&!seen.has(item.id)&&seen.size<10){
  if(item.requiredAlly||item.requiredChampion&&item.requiredChampion.toLowerCase()!==String(champion?.id??champion).toLowerCase())return null;
  seen.add(item.id);
  const questBoot=item.tags?.includes('Boots')&&item.gold?.base===0&&item.from?.length===1&&data.items[item.from[0]]?.tags?.includes('Boots');
  const base=item.specialRecipe||(questBoot&&item.from[0]);
  if(!base)return item.inStore&&item.gold?.purchasable!==false&&Number(item.id)!==3865?item:null;
  item=data.items[base];
 }
 return null;
}
export function resolveGearTarget(id,data,mode,champion){
 const base=resolvePurchasableItem(id,data,mode,champion);
 if(!base)return null;
 const item=data.items[id];
 return base===item?item:{...item,purchaseBase:base};
}
const noHardCC=new Set('DrMundo Garen MasterYi Tryndamere KogMaw Lucian Sivir Ezreal Kaisa Katarina Talon Zed Akali Nidalee Rumble Zeri Samira'.split(' '));
export function runeMechanicIssue(champion,page){
 return noHardCC.has(champion)&&[8439,8351].includes(page?.selectedPerkIds?.[0])?'缺少自身硬控，无法稳定触发这套基石符文':null;
}
export function loadoutMechanicIssues(loadout,runes){
 const problems=[],selected=[];
 for(const id of [...loadout.items,loadout.boots,...loadout.late]){if(itemConflicts(id,selected))problems.push('成装重复或互斥：'+id);selected.push(id);}
 for(const id of loadout.champions)for(const key of loadout.runes){if(id==='DrMundo'&&loadout.base==='tank')continue;const issue=runeMechanicIssue(id,runes[key]?.page);if(issue)problems.push(`${id}：${issue}`);}
 return [...new Set(problems)];
}
