import test from 'node:test';
import assert from 'node:assert/strict';
import {createHexRoundStore,hexRoundForHero,hexRoundSelection} from '../src/core/hex-round.mjs';
import {validatePreparation} from '../src/core/preparation.mjs';
const data={patch:'16.21',version:'16.21.1',sources:{augmentDescriptions:'https://raw.communitydragon.org/16.21/game/maps/modespecificdata/kiwi.bin.json'},champions:[{id:'Ashe'},{id:'Sona'}],augments:[1002,1047,1048,1141,1205,2072,2005].map(id=>({id}))};
const fixture=()=>{let token=0;return createHexRoundStore({newToken:()=>String(++token)});};
const active={connected:true,phase:'ChampSelect',mode:'hex',gameId:'100',hero:'Ashe'};
const change=(store,operation,id,record=store.snapshot().live||store.snapshot().manual)=>store.change({...record,operation,id},data);

test('one bounded owner rejects late windows and keeps manual preview independent of the active game',()=>{
 const store=fixture();store.observe(active,data);const original=store.snapshot().live;
 change(store,'compare',1048);assert.throws(()=>change(store,'own',1047,original),/已变化/);
 const current=store.snapshot().live;store.select('Sona',data);change(store,'own',1141,store.snapshot().manual);
 assert.equal(store.snapshot().live.context,current.context);assert.deepEqual(store.snapshot().live.options,[1048]);
 assert.deepEqual(hexRoundForHero(store.snapshot(),'Sona').owned,[1141]);
 assert.equal(store.select('Ashe',data).context,current.context);
 store.observe({...active,gameId:'101'},data);const next=store.snapshot().live;
 assert.notEqual(next.context,current.context);assert.deepEqual(next.owned,[]);assert.deepEqual(next.options,[]);
 assert.throws(()=>change(store,'own',1047,current),/已变化/);
 assert.deepEqual(store.snapshot().manual.owned,[1141]);
});

test('same-round loading and transient disconnects preserve notes; known new hero or idle resets live notes',()=>{
 const store=fixture();store.observe(active,data);change(store,'own',1047);const before=store.snapshot();
 store.observe({...active,connected:false,phase:'Offline'},data);assert.deepEqual(store.snapshot(),before);
 store.observe({...active,phase:'GameStart',hero:null},data);assert.deepEqual(store.snapshot(),before);
 store.observe({...active,phase:'InProgress'},data);assert.deepEqual(store.snapshot(),before);
 store.observe({...active,hero:'Sona'},data);assert.deepEqual(store.snapshot().live.owned,[]);
 assert.notEqual(store.snapshot().live.context,before.live.context);
 store.observe({...active,phase:'Lobby'},data);assert.equal(store.snapshot().live,null);
});

test('round actions validate operations, current catalog and limits; missing previously-owned records remain removable',()=>{
 const store=fixture();store.select('Ashe',data);for(const id of [1002,1047,1048,1141])change(store,'compare',id);
 assert.throws(()=>change(store,'compare',1205),/最多比较/);assert.throws(()=>change(store,'own',9999),/没有/);
 assert.throws(()=>change(store,'overwrite',1002),/不正确/);change(store,'own',1047);
 assert.deepEqual(store.snapshot().manual.options,[]);
 const projected=hexRoundSelection({id:'Ashe',mode:'hex'},store.snapshot().manual);assert.deepEqual(projected.ownedAugmentIds,[1047]);
 assert.deepEqual(hexRoundSelection({id:'Sona',mode:'hex',ownedAugmentIds:[1047]},store.snapshot().manual).ownedAugmentIds,[]);
 const removed={...data,augments:data.augments.filter(a=>a.id!==1047)},record=store.snapshot().manual;
 assert.deepEqual(store.snapshot().manual.owned,[1047]);store.change({...record,operation:'remove',id:1047},removed);assert.deepEqual(store.snapshot().manual.owned,[]);
});

test('reusable preparations retain wishlists but omit live round choices',()=>{
 const saved=validatePreparation({id:'Ashe',role:'bottom',mode:'hex',augmentIds:[1048],compareIds:[1002],ownedAugmentIds:[1047]});
 assert.deepEqual(saved.augmentIds,[1048]);assert.equal(saved.compareIds,undefined);assert.equal(saved.ownedAugmentIds,undefined);
});

test('an explicit guide reset invalidates old clicks and leaves the other context intact',()=>{
 const store=fixture();store.observe(active,data);store.select('Sona',data);
 change(store,'own',1141,store.snapshot().manual);change(store,'own',1047,store.snapshot().live);
 const old=store.snapshot().manual,next=store.reset(old);
 assert.notEqual(next.context,old.context);assert.deepEqual(next.options,[]);assert.deepEqual(next.owned,[]);
 assert.deepEqual(store.snapshot().live.owned,[1047]);assert.throws(()=>store.reset(old),/已变化/);
 change(store,'own',2005,next);assert.deepEqual(store.snapshot().manual.owned,[2005]);
 assert.throws(()=>store.reset({...next,revision:next.revision+100}),/已变化/);
});

test('RB-04 locks a recorded offer across OCR refreshes and restores candidates only on current-round undo',()=>{
 const store=fixture();store.observe({...active,phase:'InProgress'},data);
 const result=store.replaceOptions('Ashe',[1002,1047,1048],data,{trackOffer:true});
 change(store,'own',1048,result.live);
 const recorded=store.snapshot();
 assert.equal(recorded.live.recordedId,1048);
 assert.deepEqual(recorded.live.options,[]);
 assert.deepEqual(recorded.live.owned,[1048]);
 assert.throws(()=>change(store,'own',1002),/本轮已记录/);
 assert.throws(()=>change(store,'compare',1002),/本轮已记录/);
 assert.deepEqual(store.replaceOptions('Ashe',[1047,2005],data,{trackOffer:true}),recorded);
 change(store,'remove',1048);
 assert.deepEqual(store.snapshot().live.options,[1002,1047,1048]);
 change(store,'own',1047);
 store.closeOffer('Ashe');
 change(store,'remove',1047);
 assert.deepEqual(store.snapshot().live.options,[]);
 assert.equal(store.snapshot().live.recordedId,undefined);
 store.replaceOptions('Ashe',[1002,1141,2005],data,{trackOffer:true});
 change(store,'own',2005);
 assert.deepEqual(store.snapshot().live.owned,[2005]);
});

test('RB-04 an old game close cannot unlock the same hero’s new round or erase unrelated manual notes',()=>{
 const store=fixture();
 store.select('Ashe',data);
 store.replaceOptions('Ashe',[1002,1047,1048],data,{trackOffer:true,gameId:'99'});
 change(store,'own',1048);
 store.observe({...active,phase:'InProgress'},data);
 store.replaceOptions('Ashe',[1002,1047,2005],data,{trackOffer:true,gameId:'100'});
 change(store,'own',2005);
 assert.equal(store.closeOffer('Ashe','99'),true);
 assert.deepEqual(store.snapshot().manual.owned,[1048]);
 assert.equal(store.snapshot().manual.recordedId,undefined);
 assert.equal(store.snapshot().live.recordedId,2005);
 assert.equal(store.closeOffer('Ashe','99'),false);
 assert.equal(store.closeOffer('Ashe','100'),true);
 assert.deepEqual(store.snapshot().live.owned,[2005]);
});
