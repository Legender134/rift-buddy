import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import rift from '../data/builds.json' with {type:'json'};
import hex from '../data/hex-builds.json' with {type:'json'};
import {selectBuildSource} from '../src/core/build-source.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {createItemSet} from '../src/core/item-sets.mjs';
import {createGuideModel} from '../src/core/guide.mjs';
import {resolveEquipmentPlan,buildUnifiedHexEquipmentPlan,computeHexNextItemHint} from '../src/core/equipment-plan.mjs';
import {evaluateHexOffers,buildHexOwnedEquipmentPlan} from '../src/core/hex-augment-tiers.mjs';
import {contextualPreparationChoices} from '../src/core/matchup-preparation.mjs';
import {itemConflicts,filterMutuallyExclusiveItems,resolvePurchasableItem} from '../src/core/mechanics.mjs';
import {evaluateEquipmentAugmentFit} from '../src/core/augment-equipment-impact.mjs';
import {hexItemConversions} from '../src/core/hex-item-conversions.mjs';
import {hexItemSynergies} from '../src/core/hex-item-synergies.mjs';
import {itemSetControls} from '../src/item-sets-view.mjs';
import {renderGuide} from '../src/guide-view.mjs';

const data={...game,builds:rift.entries,hexBuilds:hex.entries};
selectBuildSource(data);
const hero=id=>data.champions.find(c=>c.id===id);
const build=(id,role,options={})=>getBuild(hero(id),role,data,options);
const ids=items=>items.map(i=>Number(i.id));
const shop=b=>createItemSet(hero(b.champion),b,data);
const bag=(...items)=>items.map(id=>({id,count:1}));
const solve=(hero,owned,extra={})=>buildUnifiedHexEquipmentPlan({data,hero,owned,...extra});

for(const [id,coreIndex,archetype,banned] of [['Varus',1,'lethality',[3087,3124]],['KogMaw',2,'ap-burst',[3006,6675,3085]],['KogMaw',6,'ap-burst',[3006,6675,3085]]]){
 test(id+' core '+coreIndex+' isolates subsequent items and shop purchases',()=>{
  const b=build(id,'bottom',{coreIndex}),plan=resolveEquipmentPlan({data,build:b});
  assert.equal(b.routeProfile.archetype,archetype);
  assert.equal(Object.keys(b.routeProfile.vector).length,9);
  const exported=shop(b).blocks.flatMap(block=>ids(block.items));
  for(const n of banned){assert(!ids(plan.route).includes(n));assert(!exported.includes(n));}
  if(id==='Varus'){assert(ids(plan.route).includes(6694));assert(exported.includes(3004));}
  else assert.equal(b.boots,3020);
 });
}

test('adaptive replacements preserve a crit engine and disclose a displaced shield',()=>{
 const jinx=build('Jinx','bottom',{conditions:['heal']});
 assert(ids(jinx.items).includes(3031));assert(ids(jinx.early).includes(3123));
 const yasuo=build('Yasuo','mid',{conditions:['ap']});
 assert(ids(yasuo.items).includes(3156));assert(!ids(yasuo.items).includes(6673));
 const text=yasuo.adjustments.map(a=>a.text).join(' ');
 assert.match(text,/盾弓.*→.*玛莫提乌斯/);assert.doesNotMatch(text,/保留前两件/);
});

test('current item properties enable a named live MR diversion and isolate invalidated effects',()=>{
 const selection={id:'Lux',role:'mid',mode:'rift'},live={available:true,at:Date.now(),champion:'Lux',mode:'rift',level:7,skills:{Q:4,W:1,E:1,R:1},queueId:420,inventoryKnown:true,teamKnown:true,gold:0,inventory:bag(6655,4646),
  roster:[{champion:'DrMundo',side:'enemy',itemsKnown:true,inventory:bag(2504,3065)}]};
 const model=createGuideModel(data,{selection},live);
 assert.equal(model.next.id,'3135');assert.match(model.next.trigger,/蒙多.*败魔.*振奋/);assert.match(model.next.tradeoff,/影焰/);
 assert.match(renderGuide({model},'overview',false,()=>''),/蒙多.*败魔.*振奋/);
 for(const changed of [{inStore:false},{maps:{12:true}},{tags:[]},{description:'95法术强度'},{stats:{}}]){
  const copy={...data,items:{...data.items,3135:{...data.items[3135],...changed}}};
  const next=createGuideModel(copy,{selection},live);
  assert.notEqual(next.next.id,'3135');assert(next.situation.candidates.some(i=>i.id==='4630'));
 }
 for(const change of [{inventoryKnown:false},{teamKnown:false},{roster:[]},{queueId:480}]){
  const next=createGuideModel(data,{selection},{...live,...change});
  assert.equal(next.completeGear.updates.length,0);
 }
});

test('all bundled role cores, footwear and automatic continuations have distinct structured explanations',()=>{
 for(const {champion,role} of Object.values(data.builds)){
  const b=build(champion,role,{coreAuto:true}),plan=resolveEquipmentPlan({data,build:b,enabled:false});
  assert.equal(new Set(plan.route.map(i=>i.reason)).size,plan.route.length,champion);
  for(const i of plan.route)assert(i.why&&i.tradeoff&&i.trigger&&i.reason.includes(i.name),champion+' '+i.name);
  assert(!plan.route.some((i,k)=>itemConflicts(i,plan.route.slice(0,k))),champion);
 }
});

test('a small current sample can support an explicit mechanism comparison',()=>{
 const b=build('Lux','mid'),core=b.reference.core.find(r=>r.items.includes(3157));
 const preview={...b,reference:{...b.reference,core:[b.reference.core[0],{...core,samples:12}]}};
 const result=contextualPreparationChoices({data,selection:{id:'Lux',role:'mid',mode:'rift'},build:preview,enemies:[{champion:'Zed',role:'mid'}]}).find(row=>row.kind==='core');
 assert.equal(result.samples,12);assert(result.confidence>0&&result.confidence<.5);assert.equal(result.hits[0].enemy,'Zed');
});

test('special recipes resolve to legal purchases and do not double count ownership',()=>{
 for(const [target,base] of [[3042,3004],[2530,2526]]){
  assert.equal(resolvePurchasableItem(target,data,'hex').id,base);
  const fallbackItems=[{id:target}];
  assert.equal(computeHexNextItemHint(data,{},[],[],{fallbackItems,inventory:[]}).id,base);
  assert.equal(computeHexNextItemHint(data,{},[],[],{fallbackItems,inventory:bag(base)}),null);
 }
 assert.deepEqual(filterMutuallyExclusiveItems([3100,6662,2510,3157,3135,3137],[3078]),[3157,3135]);
});

test('Jeweled Gauntlet respects Lux and Jinx damage routes and multiple augments commute',()=>{
 const mage=solve('Lux',[1048]),marksman=solve('Jinx',[1048]);
 assert.deepEqual(ids(mage.items).slice(0,2),[4645,3089]);assert.match(mage.nextItem.reason,/法强.*暴击几率/);
 assert(!ids(marksman.items).some(i=>[4645,3089].includes(i)));assert.match(marksman.nextItem.reason,/普攻.*技能/);
 assert.deepEqual(solve('Lux',[1048,1030]),solve('Lux',[1030,1048,1048]));
 assert.match(solve('Lux',[1048,1030]).nextItem.reason,/尤里卡.*珠光护手/);
});

test('Infernal Conduit makes room for both burn and frontline survival',()=>{
 const plan=solve('Amumu',[1045]);assert.deepEqual(ids(plan.items).slice(0,2),[6653,3157]);
 assert.match(plan.nextItem.reason,/开团.*存活/);
});

test('held Trinity prevents another spellblade, and disabling R removes Malignance from every recommendation',()=>{
 const plan=solve('Camille',[1996],{liveInventory:bag(3078)});
 assert(!ids(plan.items).includes(3100));assert.notEqual(plan.nextItem.id,3078);assert(plan.items.find(i=>i.id===3078).owned);
 const b=build('Ahri','mid',{mode:'hex',ownedAugmentIds:[1004]});
 assert(!ids(b.items).includes(3118));assert(!shop(b).blocks.some(block=>ids(block.items).includes(3118)));
 const guide=createGuideModel(data,{selection:{id:'Ahri',role:'mid',mode:'hex',hexOwned:[1004]}});
 assert(!guide.hexMicroRoutes.some(r=>ids(r.items).includes(3118)));
 assert(evaluateEquipmentAugmentFit({data,hero:'Ahri',augmentId:1004,liveInventory:bag(3118)}).score<0);
 assert(evaluateEquipmentAugmentFit({data,hero:'Camille',augmentId:1996,liveInventory:bag(3078)}).score>0);
});

test('committed components, explicit core and unknown inventory are distinct',()=>{
 const committed=solve('Lux',[1048],{liveInventory:bag(3802,3145)});
 assert.equal(committed.nextItem.id,6655);
 const locked=build('Lux','mid',{mode:'hex',coreId:'core-6655-4646-4645',ownedAugmentIds:[1048]});
 assert.deepEqual(ids(locked.items).slice(0,3),[6655,4646,4645]);
 const unknown=solve('Lux',[1048],{liveInventory:bag(4645),inventoryKnown:false});
 assert.equal(unknown.nextItem.id,4645);assert(unknown.items.every(i=>!Object.hasOwn(i,'owned')));
});

test('a tank Malphite bag changes the offered route and the confirmed next purchase together',()=>{
 const liveInventory=bag(3068,3084),args={data,hero:'Malphite',liveInventory};
 const proposed=evaluateHexOffers({...args,offers:[1081,3265,1041]}).cards;
 for(const card of proposed){
  const hud=buildHexOwnedEquipmentPlan({...args,owned:[card.id]});
  assert.equal(hud.routeProfile.archetype,'tank');
  assert.deepEqual(ids(hud.items).slice(0,2),[3068,3084]);
  assert.ok(hud.nextItem&&!ids(liveInventory).includes(hud.nextItem.id));
  assert.equal(card.nextItemHint.id,hud.nextItem.id);
  assert.ok(card.keyItems.some(item=>item.id===hud.nextItem.id));
  assert.ok(!card.keyItems.some(item=>ids(liveInventory).includes(item.id)));
  for(const id of [3118,4646,4645,3020]){
   assert.ok(!ids(hud.items).includes(id),'no default AP purchase '+id);
   assert.ok(!ids(card.keyItems).includes(id));
  }
 }
 const full=build('Malphite','top',{mode:'hex',liveInventory,ownedAugmentIds:[1081]});
 assert.equal(full.routeProfile.archetype,'tank');
 assert.equal(full.hexEquipmentPlan.nextItem.id,proposed[0].nextItemHint.id);
 assert.match(full.hexEquipmentPlan.nextItem.reason,/已购|承伤/);
 assert.ok(!ids(full.items).includes(3118));
});

test('two purchases can identify a different core even within the same damage type',()=>{
 for(const [hero,items,next] of [
  ['Jhin',[6676,3094],3031], // Collector + RFC into Infinity Edge, not a fresh lethality opener.
  ['Gwen',[3115,2510],4633], // Two AP on-hit items do not require switching to physical damage.
  ['Azir',[2503,6653],3115], // Nashor's Tooth belongs to his burn core despite the attack speed.
  ['MissFortune',[3042,3153],6676],
 ]){
  const args={data,hero,liveInventory:bag(...items)};
  const plan=buildHexOwnedEquipmentPlan(args);
  assert.equal(plan.nextItem.id,next,hero);
  assert.match(plan.nextItem.reason,/本英雄/);
  assert.equal(buildHexOwnedEquipmentPlan({...args,liveInventory:bag(...items.toReversed())}).nextItem.id,next);
  const preview=evaluateHexOffers({...args,offers:[1081,1115,1041]}).cards[0];
  assert.equal(preview.nextItemHint.id,next);
  assert.ok(preview.keyItems.some(item=>item.id===next));
 }
});

test('a same-hero mixed core can supply its third item without borrowing data from another patch',()=>{
 const run=(games,patch=data.patch)=>{
  const stats={patch,champions:{Ashe:{coreBuilds:[{items:[3118,4005,4628],games}]}}};
  return buildHexOwnedEquipmentPlan({data:{...data,hexItemStats:stats},hero:'Ashe',liveInventory:bag(3118,4628)});
 };
 assert.equal(run(2981).nextItem.id,4005,'Imperial Mandate is the observed continuation of this AP pair');
 assert.notEqual(run(2).nextItem.id,4005);
 assert.notEqual(run(2981,'15.6').nextItem.id,4005);
});

test('the same alternate core is recognized before and after an automatic item upgrade',()=>{
 for(const id of [3004,3042]){
  const plan=buildHexOwnedEquipmentPlan({data,hero:'Varus',liveInventory:bag(id,126697)});
  assert.equal(plan.routeProfile.archetype,'lethality');
  assert.equal(plan.nextItem.id,6699);
  assert.equal(plan.items.filter(row=>[3004,3042].includes(row.id)).length,1);
 }
});

test('confirmed alternate AP cores stay on that hero’s route across inventory changes',()=>{
 const run=(items,extra={})=>solve('Twitch',[1081],{liveInventory:bag(...items),...extra});
 const ap=run([3115,3089]);
 assert.equal(ap.routeProfile.archetype,'ap-burst');
 assert.ok([4645,4633].includes(ap.nextItem.id));
 assert.ok(!ids(ap.items).includes(3006));
 assert.equal(run([3089,3115]).nextItem.id,ap.nextItem.id);
 const original=run([]);
 assert.equal(original.routeProfile.archetype,'crit');
 for(const items of [[3115],[3115,3115],[3115,3802],[3089,3031],[3115,3020],[3115,2003]]){
  assert.equal(run(items).routeProfile.archetype,'crit',items.join(','));
 }
 assert.equal(run([3115,3089],{inventoryKnown:false}).routeProfile.archetype,'crit');
 const locked={selection:{coreId:'core-'+data.hexBuilds.Twitch.core[0].items.join('-')}};
 assert.equal(run([3115,3089],locked).routeProfile.archetype,'crit');
 assert.equal(run([3115,3089],{lockedIds:[3031]}).routeProfile.archetype,'crit');
 assert.equal(run([3115,3089],{purchaseTarget:3031}).routeProfile.archetype,'crit');
 assert.equal(run([3031,3085]).routeProfile.archetype,'crit');
 assert.equal(run([3115,3089]).nextItem.id,ap.nextItem.id);
});

test('owned augments propagate through build, guide, micro-pairing and explicit shop preview',()=>{
 const selection={mode:'hex',id:'Lux',role:'mid',ownedAugmentIds:[1048]};
 const b=build('Lux','mid',selection),guide=createGuideModel(data,{selection});
 assert.deepEqual(ids(b.items),ids(guide.route));assert.equal(+guide.next.id,b.hexEquipmentPlan.nextItem.id);
 assert.notDeepEqual(shop(b),shop(build('Lux','mid',{mode:'hex'})));
 assert.deepEqual(ids(b.items),ids(build('Lux','mid',{mode:'hex',hexOwned:[1048]}).items));
 assert.match(itemSetControls(hero('Lux'),b,data),/珠光护手/);
 assert(guide.hexMicroRoutes.some(r=>r.augments.some(a=>a.id===1048&&a.owned)&&ids(r.items).includes(4645)));
});

test('the fourth offered augment uses current item properties and card coefficients',()=>{
 const input={data,hero:'Lux',options:[1004,1045,1030,1048],preparedItems:[4645,6655]};
 assert(hexItemSynergies(input).some(r=>r.augment.id===1048));
 const hand={...input,liveOfferIds:[1004,1045,1030,3059]};
 assert.deepEqual(hexItemConversions({...input,options:[...input.options,3059]}),[]);
 const conversion=hexItemConversions(hand).find(r=>r.augment.id===3059);
 assert.equal(conversion.gear[0].items[0].conversion.output,60);
 const changed={...data,augments:data.augments.map(a=>a.id===3059?{...a,tooltip:{description:'不再换算'}}:a)};
 assert.deepEqual(hexItemConversions({...hand,data:changed}),[]);
});
