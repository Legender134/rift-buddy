import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import hex from '../data/hex-builds.json' with {type:'json'};
import {buildUnifiedHexEquipmentPlan,computeHexNextItemHint,resolveEquipmentPlan} from '../src/core/equipment-plan.mjs';
import {buildHexOwnedEquipmentPlan,evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {equipmentQuest,hexQuestState} from '../src/core/hex-equipment-quests.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {createItemSet} from '../src/core/item-sets.mjs';
import {isItemMutuallyExclusive,conflictingItems} from '../src/core/mechanics.mjs';

const data={...game,hexBuilds:hex.entries};
const bag=(...ids)=>ids.map(id=>({id,count:1}));
const itemIds=items=>items.map(i=>Number(i.id));
const solve=(hero,owned,items=[],extra={})=>buildUnifiedHexEquipmentPlan({data,hero,owned,liveInventory:bag(...items),...extra});
const cases=[
 ['Sion',1152,[3084]],
 ['Lux',1156,[3089,3157],228002],
 ['Ornn',1361,[3068,6664],223069],
 ['Aatrox',2141,[3074,6698,3748],226668],
];

for(const [hero,quest,required,reward] of cases)test('quest purchases, hints and confirmed completion agree for '+hero,()=>{
 const p=solve(hero,[quest]);
 const ids=itemIds(p.items);
 for(const id of required){
  assert.ok(ids.includes(id),id);
  assert.ok(p.items.find(i=>i.id===id).impact.specificIds.includes(quest));
 }
 assert.ok(required.includes(p.nextItem.id));
 assert.ok(!ids.includes(reward));
 const partial=solve(hero,[quest],[required[0]]);
 assert.notEqual(partial.nextItem?.id,required[0]);
 if(!reward){
  assert.match(partial.cue,/300层.*局内核对/);
  assert.doesNotMatch(partial.cue,/已完成/);
  return;
 }
 assert.ok(required.slice(1).includes(partial.nextItem.id));
 const held={data,hero,owned:[quest],liveInventory:bag(reward)};
 const done=buildHexOwnedEquipmentPlan(held);
 assert.ok(done.items.some(i=>i.id===reward&&i.owned));
 assert.ok(!itemIds(done.items).some(id=>required.includes(id)));
 assert.ok(![...required,reward].includes(done.nextItem?.id));
 const hidden=buildHexOwnedEquipmentPlan({...held,inventoryKnown:false});
 assert.ok(required.includes(hidden.nextItem.id));
 assert.ok(hidden.items.every(i=>!Object.hasOwn(i,'owned')));
 const champion=game.champions.find(c=>c.id===hero);
 const selection={id:hero,mode:'hex',role:'top',ownedAugmentIds:[quest]};
 const build=getBuild(champion,'top',data,selection);
 const planned=resolveEquipmentPlan({data,build,selection,live:{matched:true,inventory:bag(reward),inventoryKnown:true}});
 assert.ok(!itemIds(planned.route).some(id=>required.includes(id)));
 const preview=createItemSet(champion,build,data,selection);
 const offered=preview.blocks.flatMap(b=>itemIds(b.items));
 assert.ok(!offered.includes(reward));
 for(const id of required)assert.ok(offered.includes(id),id);
});

test('catalog ids do not revive a changed or mismatched quest, and grant-only items cannot become a shop hint',()=>{
 for(const [,id,,reward] of cases){
  const augment=data.augments.find(a=>a.id===id);
  assert.equal(equipmentQuest({...augment,key:'other'},data.items),null);
  assert.equal(equipmentQuest({...augment,description:'任务：持有其他装备。奖励：随机效果。'},data.items),null);
  if(!reward)continue;
  const firstItems=new Map([[reward,{id:reward,winRate:80,games:10000}]]);
  assert.equal(computeHexNextItemHint(data,{firstItems},[{id:reward}],[{id:reward}]),null);
 }
});

test('only matching quests unlock combined purchases, and Stridebreaker remains separate',()=>{
 const check=(held,owned,target)=>hexQuestState(data,owned,bag(held)).canAdd(target);
 assert.equal(check(3074,[],3748),false);
 assert.equal(check(3074,[1361],3748),false);
 assert.equal(check(3074,[2141],3748),true);
 assert.equal(check(6631,[2141],3748),false);
 assert.equal(check(3074,[2141],6631),false);
 assert.equal(check(3068,[2141],6664),false);
 assert.equal(check(3068,[1361],6664),true);
 const mixed=solve('Ornn',[1319],[3068]);
 assert.ok(!itemIds(mixed.items).includes(6664));
});

test('a full bag cannot grow a boot slot, but may still complete a credited recipe',()=>{
 const held=[3074,6698,3053,3078,3084,3031];
 const full=solve('Aatrox',[2141],held);
 assert.deepEqual(itemIds(full.items),held);
 assert.equal(full.nextItem,null);
 assert.equal(full.boot,null);
 assert.match(full.cue,/装备位/);
 const route={fallbackItems:[{id:3084},{id:3089}]};
 assert.equal(computeHexNextItemHint(data,{},[],[],{...route,inventory:bag(3031,3087,3111,6698,3078,3053)}),null);
 assert.equal(computeHexNextItemHint(data,{},[],[],{...route,inventory:bag(3031,3087,3111,6698,3078,1058)}).id,3089);
});

test('stat-only benefits preserve the opener, locked slots and mutually exclusive core',()=>{
 for(const [hero,augment] of [['Ahri',1068],['Jinx',1047],['Yasuo',3264],['Ornn',3265],['Ryze',1311],['Lux',1180]]){
  const before=solve(hero,[]),after=solve(hero,[augment]);
  const core=itemIds(before.items).slice(0,3);
  const result=itemIds(after.items);
  assert.equal(after.nextItem.id,before.items[0].id,hero);
  assert.deepEqual(result.filter(i=>core.includes(i)),core,hero);
  assert.ok(after.items.filter(i=>i.signature&&!core.includes(i.id)).length<=1,hero);
 }
 const run=solve('Yasuo',[3264],[],{baseItems:[3153,6673,3031,3006]});
 assert.ok(itemIds(run.items).includes(6673));
 assert.ok(!itemIds(run.items).includes(3156));
});

test('an explicitly selected quest may displace automatic suggestions, never a locked core',()=>{
 const core=[3078,3042,3031],parts=[3074,6698,3748];
 const baseItems=[...core,3111];
 const flexible=solve('Corki',[2141],[],{baseItems});
 assert.deepEqual(itemIds(flexible.items).slice(0,3),parts);
 assert.deepEqual(itemIds(flexible.items).slice(3),[3078,3042,3111]);
 for(const selection of [{coreId:'core-'+core.join('-')},{lockedIds:core}]){
  const pinned=solve('Corki',[2141],[],{selection,baseItems});
  assert.deepEqual(itemIds(pinned.items).slice(0,3),core);
  assert.ok(!itemIds(pinned.items).some(id=>parts.includes(id)));
  assert.match(pinned.cue,/已保留/);
 }
});

test('late live holdings take precedence over an unbought boot without modifying an offline build',()=>{
 const held=[3075,3065,3084,3031,3078,3053],inventory=bag(...held);
 const hero='Aatrox',selection={id:hero,mode:'hex',role:'top',ownedAugmentIds:[1152]};
 const build=getBuild(game.champions.find(c=>c.id===hero),'top',data,selection);
 const initial=itemIds(build.items);
 const consider=known=>resolveEquipmentPlan({data,build,selection,live:{matched:true,inventory,inventoryKnown:known}});
 const online=consider(true);
 assert.deepEqual(itemIds(online.route).sort(),[...held].sort());
 assert.ok(online.route.every(i=>i.owned));
 assert.equal(online.next,null);
 assert.deepEqual(itemIds(build.items),initial);
 assert.deepEqual(itemIds(consider(false).route),itemIds(resolveEquipmentPlan({data,build,selection}).route));
});

test('prospective routes never reuse an earlier bag or a caller-modified hint',()=>{
 const input={data,hero:'Aatrox',offers:[2141,1152,1361,1156]};
 const card=items=>evaluateHexOffers({...input,liveInventory:bag(...items)}).cards[0];
 const first=card([]),expected=structuredClone(first.nextItemHint);
 first.nextItemHint.id=-10;
 assert.notEqual(card([expected.id]).nextItemHint.id,expected.id);
 assert.deepEqual(card([]).nextItemHint,expected);
 assert.ok(!card([226668]).keyItems.some(i=>[3074,6698,3748].includes(i.id)));
});

test('exclusive families overlap only at the bridge item and boots remain exclusive',()=>{
 const candidates=id=>itemIds(conflictingItems(data.items[id],data.items));
 assert.ok(candidates(3302).includes(3135));
 assert.ok(candidates(3302).includes(3036));
 assert.equal(isItemMutuallyExclusive(3135,3036),false);
 assert.ok(!candidates(3036).includes(3135));
 assert.ok(candidates(3111).includes(3006));
});
