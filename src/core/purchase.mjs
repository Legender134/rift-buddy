import {earnedBootBase} from './mechanics.mjs';

// Allocate each component once across the route. The full plan also offers
// individually priced steps for the next shop visit. For an investment check
// the same traversal can omit display names and independent subtree quotes.
export function purchasePlan(route,items,inventory=[],gold=null){
 return allocate(route,items,inventory,gold,true);
}
export function purchaseProgress(route,items,inventory=[]){
 return allocate(route,items,inventory,null,false);
}

// Only earned transformations can pay for an earlier item as if it were
// still in the bag. A normal completed recipe cannot be dismantled for credit.
function upgradeBases(bag,items){
 let byBase;
 for(const held of bag.keys()){
  let id=held,seen;
  while(items[id]){
   const item=items[id],base=item.specialRecipe||earnedBootBase(item,items)?.id;
   if(!base||seen&&(seen.has(id)||seen.size>=12))break;
   (seen??=new Set()).add(id);
   id=String(base);
   byBase??=new Map();
   if(!byBase.has(id))byBase.set(id,[]);
   byBase.get(id).push(held);
  }
 }
 return byBase;
}

function allocate(route,items,inventory,gold,details){
 const bag=new Map();
 for(const entry of inventory){
  const id=String(entry.id),count=Number(entry.count);
  if(items[id]&&Number.isInteger(count)&&count>0)bag.set(id,(bag.get(id)||0)+Math.min(6,count));
 }
 const upgrades=upgradeBases(bag,items);
 function takeOwned(id,available){
  let held=id;
  if(!(available.get(id)>0)){
   held=upgrades?.get(id)?.find(key=>available.get(key)>0);
   if(!held)return false;
  }
  available.set(held,available.get(held)-1);return true;
 }
 const path=[];
 function recipe(id,available,detail){
  const record=items[id];
  if(!record||path.length>12||path.includes(id))return {credit:0,owned:false};
  const total=Number(record.gold?.total)||0;
  if(takeOwned(id,available))return {credit:total,owned:true};
  let credit=0;
  if(Array.isArray(record.from)&&record.from.length){
   path.push(id);
   for(const component of record.from){
    const part=String(component),before=detail?.parts.length;
    const child=recipe(part,available,detail);credit+=child.credit;
    if(detail&&!child.owned&&detail.parts.length===before)detail.parts.push(part);
   }
   path.pop();
  }
  credit=Math.min(total,credit);
  if(detail&&record.gold?.purchasable!==false&&total>0)
   detail.choices.push({id,name:record.name,cost:Math.max(0,total-credit),fullCost:total,depth:path.length});
  return {credit,owned:false};
 }
 function subtreeCredit(id,entryBag){
  const components=items[id].from;
  if(!entryBag||!Array.isArray(components)||!components.length)return 0;
  // Buying another copy only credits ingredients, not an existing copy.
  const available=new Map(entryBag);
  path.push(id);
  let credit=0;
  for(const component of components)credit+=recipe(String(component),available,null).credit;
  path.pop();
  return credit;
 }
 return route.map(entry=>{
  const upgraded=!!entry.purchaseBase&&takeOwned(String(entry.id),bag);
  const entryBag=details&&!upgraded&&bag.size?new Map(bag):null;
  const id=String(upgraded?entry.id:entry.purchaseBase?.id||entry.id),record=items[id];
  const cost=Number(record?.gold?.total??entry.cost)||0;
  const detail=details?{parts:[],choices:[]}:null;
  const result=upgraded?{credit:cost,owned:true}:recipe(id,bag,detail);
  const remaining=Math.max(0,cost-result.credit);
  const progress={id:String(entry.id),owned:result.owned&&(!entry.purchaseBase||upgraded),remaining,credit:result.credit};
  if(!details)return progress;
  for(const choice of detail.choices)if(choice.depth>0)
   choice.cost=Math.max(0,choice.fullCost-subtreeCredit(choice.id,entryBag));
  const counts=new Map();
  for(const id of detail.parts)counts.set(id,(counts.get(id)||0)+1);
  const components=Array.from(counts,([id,count])=>({id,name:items[id]?.name||id,cost:Number(items[id]?.gold?.total)||0,count}));
  return {...progress,baseOwned:result.owned&&!upgraded,components,choices:detail.choices,
   shortfall:Number.isFinite(gold)?Math.max(0,remaining-Math.floor(gold)):null,upgrade:!!entry.purchaseBase};
 });
}
export function liveGuideStatus(live,selection,now=Date.now()){
 if(!live?.available)return {matched:false,reason:live?.reason||'尚未读取局内装备，手动参考可用'};
 if(!Number.isFinite(live.at)||now-live.at>12000||live.at-now>5000)return {matched:false,reason:'局内数据已过期，暂用手动参考',at:live.at};
 if(live.champion!==selection.id)return {matched:false,kind:'champion',reason:'当前游戏英雄与这份方案不同，请换入当前英雄',champion:live.champion,at:live.at};
 if(!['rift','hex','aram'].includes(live.mode))return {matched:false,kind:'unconfirmed-mode',reason:'游戏模式尚未确认，暂用手动参考',at:live.at};
 if(live.mode==='rift'&&selection.mode!=='rift'||live.mode==='hex'&&selection.mode!=='hex'||live.mode==='aram'||live.mapId===11&&selection.mode!=='rift'||live.mapId===12&&selection.mode!=='hex')return {matched:false,kind:'mode',reason:'当前游戏模式与这份方案不同，请核对模式',at:live.at};
 return {matched:true,at:live.at};
}
export const liveMatchesGuide=(live,selection,now=Date.now())=>liveGuideStatus(live,selection,now).matched;

export function inventorySlotsFull(inventory){
 const bag=inventory.filter(i=>Number.isInteger(i.count)&&i.count>0&&!['3340','3363','3364'].includes(String(i.id)));
 if(bag.length<6)return false;
 return !bag.every(i=>Number.isInteger(i.slot))||new Set(bag.filter(i=>i.slot>=0&&i.slot<6).map(i=>i.slot)).size>=6;
}

// An affordable recipe step, not a claim that this is the optimal shop purchase.
export function purchaseAction(plan,target,gold,inventory=[]){
 if(!plan||!target)return null;
 if(plan.upgrade&&plan.baseOwned)return {id:target.purchaseBase.id,name:target.purchaseBase.name,cost:0,kind:'upgrade',target:target.name,shortfall:0};
 const full=inventorySlotsFull(inventory);
 // Consuming an existing recipe part frees its slot. A standalone component
 // without credit needs an empty slot even when its price is affordable.
 const choices=(plan.choices||[]).filter(c=>c.cost>=0&&(!full||c.fullCost>c.cost));
 if(full&&!choices.length)return {id:target.id,name:target.name,cost:plan.remaining,kind:'space',target:target.name,shortfall:null};
 const budget=Number.isFinite(gold)?Math.max(0,Math.floor(gold)):null;
 const affordable=budget===null?[]:choices.filter(c=>c.cost<=budget).sort((a,b)=>b.cost-a.cost||b.fullCost-a.fullCost||a.depth-b.depth||a.id.localeCompare(b.id));
 const chosen=affordable[0]||[...choices].sort((a,b)=>a.cost-b.cost||b.depth-a.depth||a.id.localeCompare(b.id))[0];
 if(!chosen)return null;
 return {...chosen,kind:affordable.length?(chosen.depth===0?'complete':'component'):'save',target:target.name,shortfall:budget===null?null:Math.max(0,chosen.cost-budget)};
}
