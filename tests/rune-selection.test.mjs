import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createSharedPreparationController} from '../src/controllers/shared-preparation.mjs';
import {createPreparationLedger,preservePreparationResult} from '../electron/preparation-ledger.cjs';
import {runeWriteContext} from '../src/core/rune-context.mjs';
import {runeApplicationKey} from '../src/preparation-view.mjs';
import {writeRunePage,lcuRequest} from '../services/lcu.mjs';import {getBuild} from '../src/core/builds.mjs';
import {createRuneApplicationState} from '../src/core/preparation.mjs';
const data=JSON.parse(await fs.readFile('data/game.json')),page=getBuild(data.champions.find(c=>c.id==='Ashe'),'bottom',data).runePage;
const draft=(change={})=>({connected:true,phase:'ChampSelect',mode:{id:'rift'},game:{gameId:1501},session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:106,assignedPosition:'top'}]},...change});
test('a checked rune click survives ordinary polls but not a different public client context',()=>{
 for(const next of [draft({connected:false}),draft({phase:'Lobby',session:null}),draft({phase:'InProgress',session:null}),draft({game:{gameId:1502}}),draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:22,assignedPosition:'bottom'}]}}),draft({mode:{id:'hex'}})]){
  const state=createRuneApplicationState();state.observe(draft());assert.equal(state.confirm(state.begin('Volibear:top:page')),true);
  state.observe({...draft(),receivedAt:Date.now()});assert.equal(state.has('Volibear:top:page'),true,'Ordinary polling erased this click');
  state.observe(next);state.observe(draft());assert.equal(state.has('Volibear:top:page'),false,'A previous context was treated as current');
 }
});
test('late or failed writes cannot confirm a newer session or supersede a newer click',()=>{
 const state=createRuneApplicationState();state.observe(draft());const old=state.begin('old');state.observe(draft({game:{gameId:1502}}));assert.equal(state.confirm(old),false);
 const pending=state.begin('first'),current=state.begin('second');assert.equal(state.confirm(pending),false);assert.equal(state.confirm(current),true);assert.equal(state.has('second'),true);
 state.clear();assert.equal(state.has('second'),false);assert.equal(state.confirm(current),false);
 state.observe(draft({connected:false}));assert.equal(state.confirm(state.begin('offline')),false);
});

test('a checked shared write survives its own receipt while newer operations and context changes reject it',()=>{
 const make=()=>{const state=createRuneApplicationState();state.observe(draft());return state;};
 const state=make(),ticket=state.begin('mine');state.clear();state.confirm(state.begin('mine'));
 assert.equal(state.confirm(ticket),false);assert.equal(state.confirmShared(ticket,12,12),true);assert.equal(state.has('mine'),true);
 const newer=make(),old=newer.begin('old');newer.clear();assert.equal(newer.confirmShared(old,12,13),false);assert.equal(newer.has('old'),false);
 for(const revision of [undefined,null,0,NaN])assert.equal(newer.confirmShared(old,revision,0),false);
 for(const change of [s=>s.observe(draft({game:{gameId:1502}})),s=>{s.observe(draft({game:{gameId:1502}}));s.observe(draft());},s=>s.clear(true)]){
  const changed=make(),prior=changed.begin('old');change(changed);assert.equal(changed.confirmShared(prior,20,20),false);assert.equal(changed.has('old'),false);
 }
});
test('confirming the same hovered hero retains an already checked rune page but invalidates pending writes',()=>{
 for(const championPickIntent of [0,22]){
  const hover=draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:0,championPickIntent:22,assignedPosition:'bottom'}]}}),picked=draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:22,championPickIntent,assignedPosition:'bottom'}]}});
  const applied=createRuneApplicationState();applied.observe(hover);assert(applied.confirm(applied.begin('Ashe:bottom:page')));applied.observe(picked);assert(applied.has('Ashe:bottom:page'));
  const pending=createRuneApplicationState();pending.observe(hover);const ticket=pending.begin('Ashe:bottom:page');pending.observe(picked);assert.equal(pending.confirm(ticket),false);
  for(const next of [draft({game:{gameId:1502},session:picked.session}),draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:21,championPickIntent:22,assignedPosition:'bottom'}]}}),draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:22,championPickIntent:22,assignedPosition:'middle'}]}})]){
   const changed=createRuneApplicationState();changed.observe(hover);changed.confirm(changed.begin('Ashe:bottom:page'));changed.observe(next);assert.equal(changed.has('Ashe:bottom:page'),false);
  }
 }
});
function fixture({selectOnWrite=false,switchFailure=false,switchIgnored=false,phaseChanged=false,corruptOnSwitch=false,create=false,failReadBack=false,personalPage=false,deletable=true}={}){
 const preset={id:8000,isEditable:false,current:!personalPage,selectedPerkIds:[1]},editable={id:12,isEditable:true,isTemporary:false,isDeletable:deletable,current:personalPage,selectedPerkIds:[2]},personal={id:13,isEditable:true,isDeletable:true,current:false,name:'Personal B',selectedPerkIds:[3]};let pages=[preset,...(create?[]:[editable,...(personalPage?[personal]:[])])],written=false;const calls=[];
 return {calls,pages:()=>structuredClone(pages),selectPage:id=>{pages=pages.map(p=>({...p,current:p.id===id}));},allowSwitch:()=>{switchFailure=false;switchIgnored=false;},discover:async()=>({port:12345,password:'test-only'}),request:async(_auth,route,method='GET',body)=>{
  calls.push({route,method,body});
  if(route==='/lol-gameflow/v1/gameflow-phase')return phaseChanged&&written?'InProgress':'ChampSelect';
  if(route==='/lol-gameflow/v1/session')return {gameData:{gameId:1501}};
  if(route==='/lol-champ-select/v1/session')return {localPlayerCellId:1,myTeam:[{cellId:1,championId:22,assignedPosition:'bottom'}]};
  if(method==='GET'&&route==='/lol-perks/v1/pages')return failReadBack&&written?[]:structuredClone(pages);
  if(method==='PUT'&&route==='/lol-perks/v1/currentpage'){
   if(switchFailure){const error=Error('Selection refused');error.status=409;throw error;}
   if(!switchIgnored)pages=pages.map(p=>({...p,current:p.id===body,...(corruptOnSwitch&&p.id===body?{selectedPerkIds:[3]}:{})}));return null;
  }
  const id=method==='POST'?777:Number(route.split('/').at(-1));assert.ok(method==='POST'&&route==='/lol-perks/v1/pages'||method==='PUT'&&[12,13].includes(id),'Unexpected content mutation');
  written=true;if(selectOnWrite)pages=pages.map(p=>({...p,current:false}));pages=[...pages.filter(p=>p.id!==id),{...body,id,isEditable:true,current:selectOnWrite}];return {id};
 }};
}
test('saved rune content is explicitly selected when the client ignores the payload current flag',async()=>{
 const client=fixture();const result=await writeRunePage({page,ownedPageId:12,trees:data.runes},client);assert.equal(result.pageId,12);
 assert.deepEqual(client.calls.filter(c=>c.method!=='GET').map(c=>[c.route,c.body?.selectedPerkIds?null:c.body]),[['/lol-perks/v1/pages/12',null],['/lol-perks/v1/currentpage',12]]);
 assert.equal(client.pages().find(p=>p.id===12).current,true);assert.deepEqual(client.pages().find(p=>p.id===8000).selectedPerkIds,[1]);
});
test('a confirmed selected page does not cause another selection mutation',async()=>{
 const client=fixture({selectOnWrite:true});await writeRunePage({page,ownedPageId:12,trees:data.runes},client);assert.equal(client.calls.filter(c=>c.method!=='GET').length,1);
});
test('a non-temporary editable current page takes precedence over a deletable alternative unless another editable page is owned',async()=>{
 for(const [current,ownedPageId,target] of [[12,undefined,12],[12,8000,12],[12,13,13],[13,12,12]]){
  const client=fixture({personalPage:true,deletable:false,selectOnWrite:true});
  client.selectPage(current);
  const result=await writeRunePage({page,ownedPageId,trees:data.runes},client);
  assert.deepEqual(client.calls.filter(c=>c.method!=='GET').map(c=>[c.method,c.route]),[['PUT','/lol-perks/v1/pages/'+target]]);
  assert.equal(result.savedPageId,target);assert.equal(result.complete,true);
  assert.deepEqual(client.pages().find(p=>p.id===8000).selectedPerkIds,[1]);
  assert.deepEqual(client.pages().find(p=>p.id===(target===12?13:12)).selectedPerkIds,[target===12?3:2]);
 }
});
test('selection refusal or ignored selection is a partial-save failure rather than successful application',async()=>{
 for(const options of [{switchFailure:true},{switchIgnored:true}]){
  const client=fixture({...options,personalPage:true}),write=ownedPageId=>writeRunePage({page,ownedPageId,trees:data.runes},client);
  const result=await write();
  assert.equal(result.complete,false);assert.equal(result.selected,false);assert.equal(result.savedPageId,12);assert.equal(result.pageId,undefined);assert.match(result.message,/已保存.*选用/);
  assert.deepEqual(client.pages().find(p=>p.id===12).selectedPerkIds,page.selectedPerkIds);
  assert.equal(client.calls.filter(c=>c.method==='POST').length,0);
  assert.equal(client.calls.filter(c=>c.route==='/lol-perks/v1/currentpage').length,1);
  client.selectPage(13);const personal=client.pages().find(p=>p.id===13);client.allowSwitch();
  const next=await write(result.savedPageId);assert.equal(next.pageId,12);assert.equal(next.selected,true);
  assert.deepEqual(client.calls.filter(c=>c.method==='PUT'&&c.route.includes('/pages/')).map(c=>c.route),['/lol-perks/v1/pages/12','/lol-perks/v1/pages/12']);
  const after=client.pages().find(p=>p.id===13);assert.deepEqual({...after,current:personal.current},personal);
 }
});
test('a 409 after a verified save reaches #toast and a late shared receipt cannot mark the page applied',async()=>{
 const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const client=draft({session:{localPlayerCellId:1,myTeam:[{cellId:1,championId:22,assignedPosition:'bottom'}],actions:[]}});
 const mock=fixture({switchFailure:true,personalPage:true}),runeAppliedKeys=createRuneApplicationState();
 const key=runeApplicationKey('Ashe','bottom',page),ledger=createPreparationLedger(),toastNode={};
 runeAppliedKeys.observe(client);runeAppliedKeys.confirm(runeAppliedKeys.begin(key));ledger.observe(client);
 const refresh=Promise.withResolvers();let revision=0,receipt;
 const shared=createSharedPreparationController({
  getRevision:()=>revision,setRevision:value=>{revision=value;},getPositionClaim:()=>null,
  getClient:()=>client,getData:()=>data,getBuildView:()=>null,myPreparation:()=>({selection:{role:'bottom'}}),
  clientPreparationStatuses:new Map(),itemSetStatuses:new Map(),runeAppliedKeys,sync:()=>refresh.promise,render(){},
 });
 const renderer=vm.createContext({client,runeWriteContext,runeAppliedKeys,toastTimer:null,clearTimeout(){},setTimeout(){},
  document:{getElementById(id){assert.equal(id,'toast');return toastNode;}},
  api:{async applyRunes(page,context){
   const {token,event}=ledger.begin('runes',{context,page});await shared.acceptSharedPreparation(event);
   const written=await writeRunePage({page,context,ownedPageId:12,trees:data.runes},mock);
   assert.equal(written.savedPageId,12);assert.equal(written.selected,false);
   const result=await preservePreparationResult(written,[['刷新客户端',()=>{throw Error('同步失败');}]]);
   const completed=ledger.finish(token,{result});receipt=shared.acceptSharedPreparation(completed);
   return {...result,preparationRevision:completed.revision};
  }},
 });
 vm.runInContext(source.slice(source.indexOf('function toast('),source.indexOf('function restoreRejectedSave('))+
  source.slice(source.indexOf('async function applyPreparedRunes('),source.indexOf('async function checkAppUpdate(')),renderer);
 assert.equal(await renderer.applyPreparedRunes(page,runeAppliedKeys.begin(key)),false);
 refresh.resolve();await receipt;
 assert.match(toastNode.textContent,/符文已保存.*未能选用.*同步失败/);assert.match(toastNode.className,/show error/);
 assert.equal(runeAppliedKeys.has(key),false);
 assert.deepEqual(mock.calls.filter(c=>c.method==='PUT').map(c=>c.route),['/lol-perks/v1/pages/12','/lol-perks/v1/currentpage']);
});
test('entering a game after saving cancels the selection fallback',async()=>{
 for(const selectOnWrite of [true,false]){
  const client=fixture({phaseChanged:true,selectOnWrite}),result=await writeRunePage({page,ownedPageId:12,trees:data.runes},client);
  assert.equal(result.complete,false);assert.equal(result.savedPageId,12);assert.equal(result.selected,false);assert.equal(result.preparationAbort,true);assert.match(result.message,/已保存.*选用/);
  assert.equal(client.calls.filter(c=>c.route==='/lol-perks/v1/currentpage').length,0);
 }
});
test('selection readback also rechecks the complete rune content',async()=>{
 const client=fixture({corruptOnSwitch:true}),result=await writeRunePage({page,ownedPageId:12,trees:data.runes},client);
 assert.equal(result.savedPageId,12);assert.equal(result.complete,false);assert.equal(result.selected,false);assert.match(result.message,/未确认完整符文页/);
});
test('failed initial content read-back does not grant page ownership',async()=>{
 const client=fixture({failReadBack:true});
 await assert.rejects(writeRunePage({page,ownedPageId:12,trees:data.runes},client),error=>/未确认完整符文页/.test(error.message)&&error.savedPageId===undefined);
 assert.equal(client.calls.filter(c=>c.method!=='GET').length,1);
});
test('a newly created page is selected without replacing a read-only preset',async()=>{
 const client=fixture({create:true});const result=await writeRunePage({page,trees:data.runes},client);assert.equal(result.pageId,777);assert.equal(client.pages().find(p=>p.id===777).current,true);assert.deepEqual(client.pages().find(p=>p.id===8000).selectedPerkIds,[1]);
});
test('the selection route only accepts a positive numeric page id',()=>{
 for(const body of ['12',0,-1,Infinity,null,{}])assert.throws(()=>lcuRequest({port:12345,password:'test-only'},'/lol-perks/v1/currentpage','PUT',body),/不支持/);
});
test('temporary recommended pages are skipped in favor of persistent editable pages and swapped secondary perks still confirm',async()=>{
 const temp={id:9001,isEditable:true,isTemporary:true,isDeletable:false,current:true,selectedPerkIds:[1]},custom={id:12,isEditable:true,isTemporary:false,isDeletable:true,current:false,selectedPerkIds:[2]};
 let pages=[temp,custom];const calls=[];
 const result=await writeRunePage({page,trees:data.runes},{discover:async()=>({port:12345,password:'test-only'}),request:async(_auth,route,method='GET',body)=>{
  calls.push({route,method,body});
  if(route==='/lol-gameflow/v1/gameflow-phase')return 'ChampSelect';
  if(route==='/lol-champ-select/v1/session')return {localPlayerCellId:1,myTeam:[{cellId:1,championId:22,assignedPosition:'bottom'}]};
  if(method==='GET'&&route==='/lol-perks/v1/pages')return structuredClone(pages);
  if(method==='PUT'&&route==='/lol-perks/v1/pages/12'){
   const reordered=[...body.selectedPerkIds];[reordered[4],reordered[5]]=[reordered[5],reordered[4]];
   pages=pages.map(p=>p.id===12?{...p,...body,selectedPerkIds:reordered,current:true}:{...p,current:false});return {id:12};
  }
  throw Error('Unexpected route '+method+' '+route);
 }});
 assert.equal(result.pageId,12);
 assert.ok(!calls.some(c=>c.route.endsWith('/9001')));
});
