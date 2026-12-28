import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import {purchasePlan,purchaseProgress,purchaseAction} from '../src/core/purchase.mjs';
import {resolveGearTarget} from '../src/core/mechanics.mjs';

const bag=(...ids)=>ids.map((id,slot)=>({id:String(id),count:1,slot}));
const compact=({id,owned,credit,remaining})=>({id,owned,credit,remaining});
function verify(route,items,inventory){
 const before=structuredClone(inventory);
 const plans=purchasePlan(route,items,inventory,700);
 assert.deepEqual(purchaseProgress(route,items,inventory),plans.map(compact));
 assert.deepEqual(inventory,before);
 return plans;
}

test('investment checks allocate the same copies as the detailed planner for every regular recipe',()=>{
 for(const item of Object.values(game.items)){
  if(!item.from?.length||!item.gold?.total)continue;
  const target=resolveGearTarget(item.id,game,item.maps[11]?'rift':'hex','Ashe');
  if(!target)continue;
  const route=[target,{id:item.from[0]},target];
  verify(route,game.items,bag(item.from[0],item.from[0],item.id));
  verify(route,game.items,bag(...item.from));
 }
});

test('independent recipe quotes do not spend the same component twice across a route',()=>{
 const item=(id,total,...from)=>({id,name:id,gold:{total,purchasable:true},from});
 const items={a:item('a',300),b:item('b',700,'a','a'),c:item('c',500,'a'),d:item('d',1500,'b','c')};
 const inventory=bag('a','a');
 const [first,second]=verify([items.d,items.c],items,inventory);
 assert.equal(first.credit,600);assert.equal(first.remaining,900);
 // The two ingredients have been assigned to b. Its combine cost is still due.
 assert.deepEqual(first.components,[{id:'b',name:'b',cost:700,count:1},{id:'a',name:'a',cost:300,count:1}]);
 assert.equal(second.credit,0);assert.equal(second.remaining,500);
 // Either component can be purchased next using what is in the bag now.
 assert.deepEqual(first.choices.map(c=>[c.id,c.cost]),[['b',100],['a',300],['c',200],['d',900]]);
 const action=purchaseAction(first,items.d,250,inventory);
 assert.equal(action.id,'c');assert.equal(action.cost,200);
});

test('earned upgrades count once, with independent quotes and bounded cyclic fallback',()=>{
 const a=resolveGearTarget(3172,game,'rift','Ahri'),base=game.items[3006];
 const [first,second,last]=verify([base,base,a],game.items,bag(3172,3006));
 assert(first.owned);assert(second.owned);assert(!last.owned);assert(!last.baseOwned);
 const cycle={x:{id:'x',from:['y'],gold:{total:20}},y:{id:'y',from:['x'],gold:{total:10}}};
 const [safe]=verify([cycle.x],cycle,[]);
 assert.equal(safe.credit,0);assert.equal(safe.remaining,20);assert.equal(safe.choices.length,2);
});
