export const ITEM_FAMILIES=[
 [3036,3033,6694,3071,3302], [3135,3137,3302],
 [3053,3156,6673,2525], [3004,3003,3119,3040,3042,3121,2526,2530],
 [3078,3100,3508,6662,2510],
];
const itemId=item=>Number(item?.id??item);
const alternatives=new Map();
for(const group of ITEM_FAMILIES)for(const id of group){
 if(!alternatives.has(id))alternatives.set(id,new Set());
 for(const other of group)if(id!==other)alternatives.get(id).add(other);
}
export function isItemMutuallyExclusive(itemA,itemB){
 const a=itemId(itemA),b=itemId(itemB);
 return a===b||!!(itemA?.tags?.includes('Boots')&&itemB?.tags?.includes('Boots'))||
  alternatives.get(a)?.has(b)===true;
}

// Return direct exclusions only. Two families can overlap without making
// every member of one incompatible with every member of the other.
export function conflictingItems(item,items){
 const id=itemId(item);
 if(item?.tags?.includes('Boots'))return Object.values(items).filter(i=>i.id!==id&&isItemMutuallyExclusive(i,item));
 const ids=alternatives.get(id);
 return ids?[...ids].map(key=>items[key]).filter(Boolean):[];
}
export function itemConflicts(id,selected){return selected.some(other=>isItemMutuallyExclusive(id,other));}
export function filterMutuallyExclusiveItems(items,heldItems=[]){
 const result=[];
 for(const item of items)if(!itemConflicts(item,heldItems)&&!itemConflicts(item,result))result.push(item);
 return result;
}

// A role reward can lack the Boots tag (e.g. 3172). Require a direct,
// zero-combine-cost transition from a boot, not a shared movement stat.
export function earnedBootBase(item,items){
 if(item?.gold?.base!==0||item.from?.length!==1)return null;
 const parent=items?.[item.from[0]];
 return parent?.tags?.includes('Boots')?parent:null;
}
export const isFootwear=(item,items)=>!!(item?.tags?.includes('Boots')||earnedBootBase(item,items));

// Keep the final form for display. The shop and recipe planner need the actual purchase.
export function resolvePurchasableItem(itemId,data,mode='rift',champion){
 const map=mode==='hex'||String(mode)==='12'?'12':mode==='rift'||String(mode)==='11'?'11':null;
 let item=data.items?.[itemId];
 let seen;
 while(map&&item?.maps?.[map]){
  if(item.requiredAlly||item.requiredChampion&&item.requiredChampion.toLowerCase()!==String(champion?.id??champion).toLowerCase())return null;
  const base=item.specialRecipe||earnedBootBase(item,data.items)?.id;
  if(seen&&(seen.has(item.id)||seen.size>=10))return null;
  if(!base)return item.inStore&&item.gold?.purchasable!==false&&Number(item.id)!==3865?item:null;
  (seen??=new Set()).add(item.id);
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
