import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import {isDeepStrictEqual} from 'node:util';
import vm from 'node:vm';
import {sanitizeSession} from '../services/lcu.mjs';
import * as storage from '../services/storage.mjs';
import {draftRoleOwnedByOther,moveChampion,publicClientGameId,reconcileClientDraft} from '../src/core/draft.mjs';
import {currentEnemyRoles} from '../src/core/enemy-roles.mjs';
import {createSlots,mergeClientSession} from '../src/core/recommend.mjs';

const {mergeSavedFields}=createRequire(import.meta.url)('../electron/kernel/state-merge.cjs');
const source=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
const handler=source.slice(source.indexOf(" guard('save-state'"),source.indexOf(' const {createClientSync}'));
const champions=[{id:'Ahri',key:103,tags:['Mage']},{id:'Garen',key:86,tags:['Fighter']}];
const rejection=/客户端已选英雄不能移除或解锁/;
const byCell=(state,cellId)=>state.draft.slots.find(slot=>slot.clientCellId===cellId);

function fixture({ownLocked=false,allyLocked=false}={}){
 const session=sanitizeSession({
  gameId:'4701',localPlayerCellId:1,
  myTeam:[{cellId:1,championId:103,assignedPosition:'MIDDLE'},{cellId:2,championId:86,assignedPosition:'TOP'}],
  actions:[...(ownLocked?[{type:'pick',actorCellId:1,championId:103,completed:true}]:[]),
   ...(allyLocked?[{type:'pick',actorCellId:2,championId:86,completed:true}]:[])],
 });
 const slots=mergeClientSession(createSlots(),session,champions).slots;
 const state=storage.validateState({...storage.defaultState(),draft:{slots,clientGameId:'4701',scope:'solo',soloRole:'mid'}});
 let save;
 const context=vm.createContext({
  state,stateRevision:0,mergeSavedFields,storage,structuredClone,isDeepStrictEqual,publicClientGameId,reconcileClientDraft,currentEnemyRoles,
  data:{champions},latestClient:{connected:true,phase:'ChampSelect',session},
  guard(name,callback){assert.equal(name,'save-state');save=callback;},
  async saveCurrentState(update){context.state=storage.validateState(update(context.state));context.stateRevision++;},
  closeAutoRoomIfRevoked(){},guide:{publish(){}},companion:{sync(){}},
 });
 vm.runInContext(handler,context);
 return {state,session,save:(next,base=state)=>save(next,base,undefined,undefined,{sender:{}})};
}

test('save-state accepts an unrelated preference and a lane move with an unchanged unlocked client pick',async()=>{
 const f=fixture(),preferences=structuredClone(f.state);
 assert.equal(byCell(f.state,1).locked,false);
 // The rune drawer persists the current snapshot before the explicit write.
 const unchanged=await f.save(structuredClone(f.state));
 assert.deepEqual(unchanged.state.draft,f.state.draft);
 preferences.preferences.autoCheck=false;
 const {state:afterPreference}=await f.save(preferences);
 assert.equal(afterPreference.preferences.autoCheck,false);

 const moved=structuredClone(f.state);
 moved.draft.slots=moveChampion(moved.draft.slots,'mid','support');
 moved.draft.playerPosition={role:'support',cellId:1};
 moved.draft.soloRole='support';
 const {state}=await f.save(moved);
 assert.equal(state.preferences.autoCheck,false);
 assert.equal(state.draft.soloRole,'support');
 assert.deepEqual(state.draft.playerPosition,{role:'support',cellId:1});
 assert.deepEqual(byCell(state,1),{...byCell(f.state,1),role:'support',manualPosition:true});
 assert.deepEqual(byCell(state,2),byCell(f.state,2));
});

test('an unlocked binding cannot disappear or override a lock received while a save was pending',async()=>{
 const f=fixture(),removed=structuredClone(f.state);
 byCell(removed,1).champion=null;
 await assert.rejects(f.save(removed),rejection);
 const moved=structuredClone(f.state);
 moved.draft.slots=moveChampion(moved.draft.slots,'mid','support');
 f.session.myTeam[0].pickState='locked';
 await assert.rejects(f.save(moved),rejection);
 byCell(moved,1).locked=true;
 const {state}=await f.save(moved);
 assert.equal(byCell(state,1).locked,true);
 assert.equal(byCell(state,1).role,'support');
});

test('save-state protects client ownership from slot removal or reassignment and preserves locked picks',async()=>{
 const f=fixture({ownLocked:true});
 assert.equal(byCell(f.state,1).locked,true);
 assert.equal(byCell(f.state,2).locked,false);
 assert.equal(draftRoleOwnedByOther(f.state.draft.slots,f.session,'top',1),true);
 for(const edit of [
  next=>{byCell(next,1).locked=false;},
  next=>{byCell(next,1).champion=null;},
  next=>{byCell(next,2).champion='Lux';},
  next=>{byCell(next,2).clientCellId=3;},
  next=>{next.draft=null;},
 ]){
  const next=structuredClone(f.state);
  edit(next);
  await assert.rejects(f.save(next),rejection);
 }
 const moved=structuredClone(f.state);
 moved.draft.slots=moveChampion(moved.draft.slots,'mid','support');
 moved.draft.soloRole='support';
 const {state}=await f.save(moved);
 assert.equal(byCell(state,1).role,'support');
 assert.equal(byCell(state,1).locked,true);
 assert.deepEqual(byCell(state,2),byCell(f.state,2));
});

test('save-state still allows changing an editable local hover reported by a single unfinished action',async()=>{
 const f=fixture({allyLocked:true});
 f.session.actions.push({actorCellId:1,type:'pick',championId:103,completed:false});
 const next=structuredClone(f.state);
 Object.assign(byCell(next,1),{champion:null,locked:false,manualPosition:true});
 const {state}=await f.save(next);
 assert.equal(byCell(state,1).champion,null);
 assert.equal(byCell(state,2).locked,true);
});
