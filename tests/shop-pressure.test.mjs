import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import rift from '../data/builds.json' with {type:'json'};
import {selectBuildSource} from '../src/core/build-source.mjs';
import {createGuideModel} from '../src/core/guide.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {isFootwear,resolvePurchasableItem,itemConflicts} from '../src/core/mechanics.mjs';
import {inventoryFulfillsItem,situationItemIssue,inventoryView} from '../src/core/shop-inventory.mjs';
import {assessSituation} from '../src/core/live-situation.mjs';
import {verifiedEquipmentEffect} from '../src/core/equipment-notes.mjs';

const data={...game,builds:rift.entries};
selectBuildSource(data);
const select=(id,role,options={})=>({id,role,mode:'rift',coreAuto:true,...options});
const build=s=>getBuild(data.champions.find(h=>h.id===s.id),s.role,data,s);
const bag=(...items)=>items.map((id,slot)=>({id:String(id),count:1,slot}));
const player=(side,champion,...ids)=>({side,champion,itemsKnown:true,inventory:bag(...ids)});
const enemy=(...r)=>player('enemy',...r),ally=(...r)=>player('ally',...r);
function live(s,extra={}){
 return {available:true,mode:'rift',mapId:11,queueId:420,teamKnown:true,inventoryKnown:true,
  champion:s.id,level:9,gold:800,inventory:[],roster:[],position:s.role,scores:{kills:1},at:Date.now(),...extra};
}
const model=(selection,obs={},state={})=>createGuideModel(data,{selection,...state},live(selection,obs));
const ahri=select('Ahri','mid'),armor=[enemy('Ornn',3110,3143)],resist=[enemy('Garen',2504,3065)];
const spell=[enemy('Veigar',3089,3157),enemy('Brand',6653)];
const candidates=m=>m.situation.candidates.map(c=>c.id);
const route=m=>m.completeGear.route.map(r=>r.id);
const signals=m=>m.situation.signals.filter(s=>s.source==='scoreboard').map(s=>s.kind);

test('duplicate rows, one armor purchase, unlike modes and support AP do not count as two threats',()=>{
 for(const roster of [
  [enemy('Brand',6653),enemy('Brand',6653)], [enemy('Ornn',3110,3110)], [enemy('Ornn',3110)],
  [enemy('Sona',6617),enemy('Lulu',3107)], [enemy('unknown',3110,3143)],
  [{...enemy('Veigar',3089),scores:{kills:7},itemsKnown:false}], [{...enemy('Veigar',3089),self:true}],
 ]){
  const m=model(ahri,{roster});assert.deepEqual(signals(m),[]);assert.equal(m.automaticTarget,false);
  assert.deepEqual(m.completeGear.updates,[]);
 }
 const focused=model({...ahri,threatId:'Olaf',combatFocus:'lane'},{roster:spell});
 assert.deepEqual(signals(focused),[]);
 const ahead={...enemy('Veigar',3089),scores:{kills:5}};
 assert.deepEqual(signals(model(ahri,{roster:[ahead]})),['magic']);
 assert.deepEqual(signals(model(ahri,{roster:[ahead],scores:{}})),[]);
});

test('scoreboard and focus support measured choices while manual targets and paid cores prevail',()=>{
 const s={...ahri,threatId:'Veigar'},obs={roster:spell};
 const visible=model(s,obs);
 assert.equal(visible.automaticTarget,true);assert.equal(visible.next.id,'1033');
 assert(candidates(visible).includes('1033'));assert(route(visible).includes('3102'));
 const ordinary=model(ahri,obs);
 assert.deepEqual(signals(ordinary),['magic']);assert.equal(ordinary.automaticTarget,false);
 const first=route(ordinary)[0];
 assert.equal(model(s,obs,{purchaseTarget:first}).next.id,first);
 assert.equal(model(s,{...obs,gold:5000}).next.id,first);
 const held=model(s,{...obs,inventory:bag(1033)});
 assert(!candidates(held).includes('1033'));assert.equal(held.automaticTarget,false);
 const manual=model(s,obs,{purchaseTarget:'1029',purchaseTargetKind:'situation'});
 assert.equal(manual.next.id,'1029');assert.equal(manual.automaticTarget,false);
});

test('single secondary purchases stay optional, public multi-item and physical builds remain usable',()=>{
 const covered=ally('Jinx',3123);
 const outlier=model({...ahri,threatId:'Brand'},{roster:[enemy('Brand',3074),covered]});
 assert(candidates(outlier).includes('1029'));assert.equal(outlier.automaticTarget,false);
 const invested=model({...ahri,threatId:'Brand'},{roster:[enemy('Brand',3074,3142),covered]});
 const expected=model({...ahri,threatId:'Zed'},{roster:[enemy('Zed',3074),covered]});
 for(const m of [invested,expected]){
  assert(signals(m).includes('healing'));assert.equal(m.next.id,'1029');assert.equal(m.automaticTarget,true);
 }
});

test('team wounds discourage duplicate automatic detours without removing explicit choices',()=>{
 const s={...ahri,conditions:['heal']},covered=ally('Jinx',3123);
 const m=model(s,{roster:[covered]});
 assert(candidates(m).includes('3916'));assert.equal(m.automaticTarget,false);
 assert.match(m.situation.candidates.find(c=>c.id==='3916').caution,/队友/);
 assert(!m.completeGear.updates.some(c=>c.kind==='healing'));
 assert.equal(model(s,{roster:[covered]},{purchaseTarget:'3916',purchaseTargetKind:'situation'}).next.id,'3916');
 for(const row of [{...covered,itemsKnown:false},ally('Ahri',3123),{...covered,self:true},ally('unknown',3123)]){
  const unconfirmed=model(s,{roster:[row]});assert.equal(unconfirmed.next.id,'3916');assert(unconfirmed.automaticTarget);
 }
 for(const id of [3123,3916,3076,3033,3165,3075,6609]){
  const self=model(s,{inventory:bag(id)});
  assert(!candidates(self).includes('3916'));assert(!self.completeGear.updates.some(c=>c.kind==='healing'));
 }
 const fighter=model(select('Aatrox','top',{conditions:['heal']}));
 assert.equal(fighter.next.id,'3123');assert(route(fighter).includes('6609'));
});

test('incomplete, stale and unsupported live states keep a visible manual alternative',()=>{
 const s={...ahri,conditions:['heal']};
 for(const patch of [{teamKnown:false},{inventory:null,inventoryKnown:undefined},{inventoryKnown:false},{queueId:null},{queueId:900},{queueId:490},{queueId:480}]){
  const m=model(s,{roster:spell,...patch});
  assert.deepEqual(signals(m),[]);assert(candidates(m).includes('3916'));
  assert(!m.automaticTarget);assert(!m.situation.automatic);assert(!m.completeGear.automatic);
  assert.equal(m.completeGear.updates.length,0);
 }
 const stale=assessSituation({data,selection:s,champion:s.id,build:{...build(s),referenceStale:true},live:live(s,{roster:spell})});
 assert(!stale.automatic);assert.equal(stale.preferred,null);
 const full=model(s,{roster:spell,inventory:bag(1036,1028,1042,1052,1029,1056)});
 assert(!full.automaticTarget);assert(!full.completeGear.automatic);assert(!full.situation.automatic);
 assert(full.completeGear.notes.some(n=>n.includes('背包已满')));assert.deepEqual(full.completeGear.updates,[]);
});

test('armor options use the selected recipe, preserve custom core and never add a second penetration family',()=>{
 for(const [id,role] of [['Kaisa','bottom'],['Zed','mid'],['Irelia','top'],['Aatrox','top'],['Twitch','bottom']]){
  const s=select(id,role),choice=build(s),preset=choice.items.filter(i=>!isFootwear(i,data.items));
  for(const opts of [s,{...s,coreId:choice.selectedCoreId}]){
   const m=model(opts,{roster:armor}),ids=route(m);
   if(opts.coreId)for(const item of preset.slice(0,3))assert(ids.includes(String(item.id)));
   const pen=ids.find(i=>[3036,3033,6694,3071,3302].includes(+i));
   assert(pen);assert.equal(candidates(m).includes('3035'),data.items[pen].from.includes('3035'));
   for(const [index,item] of ids.entries())assert(!itemConflicts(item,ids.slice(0,index)));
   if(id==='Kaisa'||id==='Irelia')assert.equal(pen,'3302');
   const existing=preset.find(i=>[3036,3033,6694,3071,3302].includes(i.id));
   if(existing)assert.equal(pen,String(existing.id));
  }
 }
 const mage=model(ahri,{roster:resist});
 assert(candidates(mage).includes('4630'));assert(route(mage).includes('3135'));
 for(const id of [3302,3137]){
  assert(verifiedEquipmentEffect(data.items[id]));assert(!verifiedEquipmentEffect({...data.items[id],description:''}));
 }
});

test('quest boots without a Boots tag count once, cover their recipe and respect a manual shoe',()=>{
 const s=select('Kaisa','bottom'),inventory=bag(3172),view=inventoryView(data,inventory);
 assert.equal(resolvePurchasableItem(3172,data,'rift',s.id).id,3006);
 for(const id of [3172,3006,1001]){
  assert(view.owns(id));assert(inventoryFulfillsItem({data,id,inventory}));assert.equal(view.issue(id),null);
 }
 assert(view.issue(3047));assert.equal(view.issue(3047),situationItemIssue({data,id:3047,inventory}));
 const m=model({...s,conditions:['ad']},{inventory});
 assert.equal(route(m).filter(i=>isFootwear(data.items[i],data.items)).length,1);
 assert(!candidates(m).includes('3047'));assert.deepEqual(m.autoCompletedItems,['3172']);
 const matching=model(s,{inventory});assert.deepEqual(matching.autoCompletedItems,['3006']);
 assert.equal(matching.completeGear.route.find(i=>i.id==='3006').owned,true);
 const choice=build(ahri).bootsOptions.find(o=>o.ids[0]!==3047);
 const pinned=model({...ahri,bootsId:choice.id,conditions:['ad']});
 assert(route(pinned).includes(String(choice.ids[0])));assert(!candidates(pinned).includes('3047'));
});
