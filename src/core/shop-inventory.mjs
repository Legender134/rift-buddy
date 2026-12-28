import {itemConflicts,isFootwear} from './mechanics.mjs';

function contains(items,root,wanted,seen=new Set()){
 if(root===wanted)return true;
 if(seen.has(root)||seen.size>30)return false;seen.add(root);
 const record=items[root],children=[...(record?.from||[]),...(record?.specialRecipe?[record.specialRecipe]:[])];
 return children.some(id=>contains(items,String(id),wanted,seen));
}
export function inventoryFulfillsItem({data,id,inventory=[]}){
 return inventory.some(i=>Number.isInteger(i.count)&&i.count>0&&contains(data.items,String(i.id),String(id)));
}

function issue(items,id,held){
 // Same-family alternatives are incompatible. Buying the parent of an
 // upgrade or upgrading an owned base is a legal transition in that family.
 const boots=isFootwear(items[id],items);
 for(const owned of held){
  if(owned===id)continue;
  const conflict=itemConflicts(Number(id),[Number(owned)]);
  if(!conflict&&(!boots||owned==='1001'||!isFootwear(items[owned],items)))continue;
  if(contains(items,id,owned)||contains(items,owned,id))continue;
  return conflict?'与已持有装备互斥，请先在商店确认替换方案。':'已持有另一双成鞋，请先在商店确认卖出与换鞋成本，不能直接购买。';
 }
 return null;
}

const heldIds=rows=>rows.filter(i=>Number.isInteger(i.count)&&i.count>0).map(i=>String(i.id));
export function situationItemIssue({data,id,inventory=[]}){
 return issue(data.items,String(id),heldIds(inventory));
}

// One local projection per confirmed bag. Repeated checks for the route,
// alternatives and current target share the same ownership graph. Credit for
// consuming individual copies remains the purchase planner's responsibility.
export function inventoryView(data,inventory){
 const held=heldIds(inventory),covered=new Set(),issues=new Map();
 const visit=(id,seen)=>{
  if(seen.has(id)||seen.size>30)return;
  seen.add(id);
  covered.add(id);
  const row=data.items[id];
  for(const component of row?.from||[])visit(String(component),seen);
  if(row?.specialRecipe)visit(String(row.specialRecipe),seen);
 };
 for(const id of held)visit(id,new Set());
 return {held,owns:id=>covered.has(String(id)),issue(id){
  id=String(id);
  if(!held.length)return null;
  if(!issues.has(id))issues.set(id,issue(data.items,id,held));
  return issues.get(id);
 }};
}
