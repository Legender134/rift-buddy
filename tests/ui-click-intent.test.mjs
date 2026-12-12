import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import vm from 'node:vm';
import {companionHeroAction} from '../src/core/companion-action.mjs';
import {localConfigurationPreview,configurationReadOnly,companionPickIntent} from '../src/core/companion-plan.mjs';
import {CLIENT_POSITION_ROLES,draftRoleOwnedByOther,confirmedManualRole,localDraftPosition,manualPlayerSlot,publicClientGameId,moveChampion,unassignedPublicPicks} from '../src/core/draft.mjs';
import {currentPlayerSelection} from '../src/core/guide.mjs';
import {clientPreparationPlan,clientPreparationKey,preparationGameId} from '../src/client-preparation-view.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {catalogContextRevision} from '../src/core/catalog-choice.mjs';
import {canonicalJSON,fingerprint} from '../src/core/content-fingerprint.mjs';
import {createPreparationStore,recallPreparation,CONFIGURATION_FIELDS,configurationKey,validatePreparation,configurationPatch,storedPreparation} from '../src/core/preparation.mjs';
import {heroClickSelection} from '../src/core/configuration-choices.mjs';
import {prepareHeroWithSource} from '../src/core/hero-source-preparation.mjs';
import {createSlots,currentCombo} from '../src/core/recommend.mjs';
import {creativeComboContext} from '../src/core/creative-plan.mjs';
import {localPickLocked} from '../src/core/draft-intents.mjs';
import {pregamePhase,pregameLobbyContext,pregameHeroRoleChange,pregameIntentChoice,validatePregameIntent} from '../src/core/pregame-intent.mjs';
import {movePartyMark,reconcilePartyRange} from '../src/core/party-range.mjs';
import {rankedDraftPolicy} from '../src/core/ranked-draft.mjs';
import {renderPickerView} from '../src/controllers/picker-view.mjs';
import {selectedBuildFields} from '../src/core/build-favorites.mjs';
import {createPreparationContext} from '../src/core/preparation-context.mjs';
import {ROLES} from '../src/core/rules.mjs';
import {escape as e,button} from '../src/ui.mjs';
import {normalizeBuildSource,selectBuildSource,buildSourcePendingKey,buildSourceKey,sameBuildSource} from '../src/core/build-source.mjs';
import {awaitDataOperation,hasDataRevision} from '../src/renderer-data-state.mjs';
import {rebaseWindowState} from '../src/core/window-state.mjs';
import {preparationIdentity,recommendationKey} from '../src/core/preparation.mjs';
import {createReferenceActionHandler} from '../src/controllers/reference-actions.mjs';
import {createRoomActionHandler} from '../src/controllers/room-actions.mjs';
import {runeWriteContext} from '../src/core/rune-context.mjs';
import {championReferenceView} from '../src/champion-reference-view.mjs';
import {preselectionPicker} from '../src/preselection-picker-view.mjs';
import {profile} from '../src/core/rules.mjs';
import {validateClientPreparation} from '../services/client-preparation.mjs';
import ledger from '../electron/preparation-ledger.cjs';
const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const data=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url),'utf8'));
const bundledBuilds=JSON.parse(await fs.readFile(new URL('../data/builds.json',import.meta.url),'utf8')).entries;
const slice=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+1);assert(i>=0&&j>i);return source.slice(i,j);};
const hero=data.champions.find(c=>c.id==='Lux');
const line=prefix=>source.split('\n').find(value=>value.startsWith(prefix));
const riftQueue={queueId:430,mapId:11,gameMode:'CLASSIC'};
// Real click, lane selection, default build, source change and dispatch. Only
// the client, persistence and unrelated window painting are outside this VM.
function renderer(phase='ChampSelect'){
 const requests=[],saves=[],updates=[],hover=Promise.withResolvers();
 const own={cellId:0,championId:0,championPickIntent:0,assignedPosition:'BOTTOM'};
 const client={connected:phase!=='offline',phase,mode:{id:'rift'},...(phase==='ChampSelect'?{session:{gameId:'77',localPlayerCellId:0,myTeam:[own]}}:{})};
 const local={...data,buildSource:normalizeBuildSource()};
 const c=vm.createContext({client,data:local,structuredClone,setTimeout,CLIENT_POSITION_ROLES,confirmedManualRole,localDraftPosition,manualPlayerSlot,publicClientGameId,currentPlayerSelection,
  companionHeroAction,localConfigurationPreview,configurationReadOnly,clientPreparationPlan,clientPreparationKey,preparationGameId,getBuild,catalogContextRevision,fingerprint,
  preparations:createPreparationStore(),recallPreparation,CONFIGURATION_FIELDS,buildChoiceKey:configurationKey,validatePreparation,configurationPatch,
  heroClickSelection,prepareHeroWithSource,currentCombo,creativeComboContext,localPickLocked,pregamePhase,pregameLobbyContext,runeWriteContext,normalizeBuildSource,
  windowLayout:{docked:false},saved:{draft:{},preferences:{clickPrepare:true}},slots:createSlots(),soloRole:'',activeCreativePlan:null,externalState:null,stateRevision:0,
  selectionUiRevision:0,dataState:{baseGeneration:()=>1,selectSource:()=>selectBuildSource(local,c.saved.preferences.buildSource),
   local:update=>{Object.assign(local,update);selectBuildSource(local,local.buildSource);}},
  route:'draft',buildSourcePendingKey,buildSourceKey,sameBuildSource,awaitDataOperation,hasDataRevision,recommendationKey,recommendationInput:()=>({}),
  refreshingBuilds:new Map(),buildErrors:new Map(),refreshAttempts:new Map(),
  buildSourceEpoch:0,pendingBuildSourceEpoch:null,buildSourceDraft:null,drainExternalState(){},invalidate(){},render(){},closeOverlay(){},toast(){},
  buildView:null,guideSelection:null,clientPreparing:false,runeApplying:false,itemSetPending:null,clientPreparationStatuses:new Map(),preparationTarget:null,preparationPendingKey:'',
  lastTaskSelection:null,companionPreview:null,companionTab:'recommend',draftComparing:false,positionClaim:null,clickedHeroPreparation:null,
  restoringSave:false,saveChain:Promise.resolve(),guideSyncChain:Promise.resolve(),persist:async()=>{saves.push(true);},sync:async()=>{},
  api:{prepareSelection:async value=>{
   requests.push(structuredClone(value));
   if(!value.preselectOnly)throw Error('mock client received full build');
   await hover.promise;own.championPickIntent=local.champions.find(ch=>ch.id===value.champion).key;
   return {steps:{hover:{status:'done'}}};
  },updateGuide:async value=>{updates.push(value);return {};}}});
 vm.runInContext([line('const champ='),line('const assignedPlayerRole='),line('const selectionRequestContext='),line('function rememberedPreparation('),
  slice('function taskOwnRole(','function publicDraftContext('),slice('function ownManualRole(','function afterPositionChange('),
  slice('function rememberPreparation(','function invalidate('),slice('async function changeWindowBuildSource(','const historyRequest='),
  slice('function renderedHeroAction(','function refreshClickedResult('),slice('async function prepareCandidate(','function renderRoom('),
  slice('function selectedClientPreparation(','async function claimPosition('),
  line('const buildKey='),line('const dataOperation='),slice('async function refreshConfiguration(','const savedBuild='),
  "async function build(el){const action='build';if(false){}"+slice("else if(action==='build'){","else if(action==='build-partner'")+"}"].join('\n'),c);
 const click=(id='Ashe',role='bottom',candidate=true,extra={})=>{
  const action=c.renderedHeroAction(id,role);
  return c.build({hasAttribute:key=>candidate&&key==='data-result-index',dataset:{id,role,prepareClick:String(action.prepare),heroContext:action.stamp,...extra}});
 };
 return {c,requests,saves,updates,click,hover,own};
}
test('a pending lane conflict cannot select a teammate lane for an avatar click or the following hover',async()=>{
 const f=renderer(),{c,own}=f;
 Object.assign(own,{championId:81,pickState:'selecting'});
 c.client.session.myTeam.push({cellId:1,championId:103,assignedPosition:'MIDDLE',pickState:'locked'});
 Object.assign(c.slots.find(s=>s.role==='mid'),{clientCellId:1,champion:'Ahri',locked:true});
 Object.assign(c.slots.find(s=>s.role==='bottom'),{clientCellId:0,champion:'Ezreal'});
 c.saved.draft.playerPosition={role:'mid',cellId:0};
 assert.equal(c.currentLocalPosition().conflictRole,'mid');
 const click=f.click('Ashe','mid');
 own.championId=0;
 f.hover.resolve();
 await assert.rejects(click,/mock client received full build/);
 assert.deepEqual(f.requests.map(r=>[r.intent||'hover',r.role]),[['hover','bottom'],['configure','bottom']]);
 const intent=companionPickIntent(c.client,c.data.champions,c.slots,c.saved.draft);
 assert.equal(intent.selection.role,'bottom');
 assert.equal(c.saved.draft.playerPosition.role,'mid');
});
for(const change of ['source','source round trip','review','fingerprint','during sync','during refresh','during queue','none']){
 test('RB-00B avatar authorizes only its original configuration: '+change,async()=>{
  const f=renderer(),{c,requests}=f,kr={region:'kr',tier:'emerald_plus'};
  if(change==='during sync')c.sync=()=>c.changeWindowBuildSource(kr);
  const queue=Promise.withResolvers();
  if(change==='during queue'){c.previous=queue.promise;vm.runInContext('riftHeroConfigurationFlight=previous',c);}
  if(change==='during refresh')c.api.refreshBuild=async()=>{await c.changeWindowBuildSource(kr);await c.changeWindowBuildSource(normalizeBuildSource());throw Error('provider offline');};
  const result=f.click().catch(error=>error.message);
  assert.equal(requests.length,1);assert.equal(requests[0].preselectOnly,true);
  if(change.startsWith('source'))await c.changeWindowBuildSource(kr);
  if(change==='source round trip')await c.changeWindowBuildSource(normalizeBuildSource());
  if(change==='review')c.saved.draft.catalogChoice={id:'changed'};
  if(change==='fingerprint')c.data.flashSlot='d';
  f.hover.resolve();
  if(change==='during queue'){
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(c.lastTaskSelection.id,'Ashe');await c.changeWindowBuildSource(kr);queue.resolve();
  }
  const message=await result;
  if(change==='during refresh')assert.equal(c.buildSourceEpoch,2);
  if(change==='none'){
   assert.equal(message,'mock client received full build');assert.equal(requests.length,2);
   assert.equal(requests[1].intent,'configure');assert.equal(requests[1].page.selectedPerkIds.length,9);
   assert.equal(requests[1].summoners.length,2);assert.ok(requests[1].itemSet);assert.equal(requests[1].buildSource.region,'global');
  }else{
   assert.deepEqual(requests.map(value=>value.intent||'hover'),['hover'],message);
   assert.match(message,/变化/);
  }
 });
}
test('RB-00B a later hero click invalidates an earlier pending source refresh before either can write',async()=>{
 const f=renderer(),{c,requests}=f,refresh=Promise.withResolvers(),started=Promise.withResolvers(),second=Promise.withResolvers();
 c.api.refreshBuild=async()=>{started.resolve();return refresh.promise;};
 f.hover.resolve();
 const first=f.click().catch(error=>error.message);await started.promise;
 const prepare=c.api.prepareSelection;
 c.api.prepareSelection=async value=>{
  if(!value.preselectOnly)return prepare(value);
  requests.push(structuredClone(value));return second.promise;
 };
 const next=f.click('Jinx');refresh.reject(Error('provider offline'));
 const message=await first;second.resolve({superseded:true});await next;
 assert.deepEqual(requests.map(v=>[v.champion,v.preselectOnly]),[['Ashe',true],['Jinx',true]],message);
});
test('RB-00B a real cache fill cannot replace the role default authorized before the hover',async()=>{
 const f=renderer(),{c,requests}=f;
 const ref=bundledBuilds[buildSourceKey('Ashe','bottom',c.data.buildSource,c.data.patch)];
 assert.ok(ref);c.api.refreshBuild=async()=>ref;
 f.hover.resolve();await assert.rejects(f.click(),/变化/);
 assert.equal(c.data.builds['Ashe:bottom'],ref);assert.equal(requests.length,1);
});
function drawer(phase,locked=false,shortcut=true){
 const f=renderer(phase),{c}=f;
 c.saved.preferences.clickPrepare=shortcut;
 if(locked)Object.assign(c.client.session.myTeam[0],{championId:22,pickState:'locked'});
 Object.assign(c,{e,button,ROLES,canonicalJSON,profile,selectedBuildFields,rankedDraftPolicy,pregameHeroRoleChange,renderPickerView,route:'draft',requestAnimationFrame(){},
  picker:null,comboView:null,detailResult:null,buildReturn:null,activeOverlaySelect:null,renderedBuildContext:null,pendingBuildRender:false,
  overlay:{querySelector:()=>null},buildRenderInteraction:{defer:()=>false},preserveOverlay:()=>()=>{},boot:{desktop:false},
  itemSetStatuses:new Map(),runeAppliedKeys:new Set(),SHARDS:{},preparationEquipment:()=>[],
  rebaseWindowState,preparationIdentity,initialSlots:()=>[],validPartyCount:()=>false,pendingIntentPreparation:null,
  guideSyncBase:null,lastGuideSyncKey:'',guideRevision:0,guideSyncPending:0,
  ...Object.fromEntries(('roleName portrait rankedCurveLink buildSourceControls sourceOpponentNotice loadoutSelector clientPreparationControls '+
   'preparationSummary runeApplicationKey gearSelector coreRouteChoices bottomQuestPlanControl laterItemSelector itemSetControls runeSelector asset gameDescription '+
   'runeTargetNotice skillSelector summonerSelector comboSourceLinks foldConfigurationSections reflectRunePending savedBuild buildKey readOnlyConfigurationMarkup '+
   'rankedConfigurationAdvice championStatisticsView companionPlanView matchupTargetView publicMatchupIds chosenMatchupOpponent matchupFocusStatus matchupPreparationView matchupPreparation matchupPreparationContext '+
   'opponentRefreshStatus heroCoachView heroCoach matchupView queueCompanionRecommendation').split(' ').map(name=>[name,()=>'']))});
 c.api.stageSelection=async value=>{f.requests.push(structuredClone(value));return {};};
 vm.runInContext([slice('function openPicker(','function pickerTiles('),slice('let pregameIntentRevision=','function setCompanionRole('),
  slice('function showBuild(','function editBuildSummoners('),slice('function buildSelection(){','function acceptGuideSelection('),
  slice('function syncPreparedGuide(','async function openPreparedGuide('),slice('function maybeRefreshBuild(','async function refreshConfiguration('),
  slice('function acceptSavedState(','function drainExternalState('),
  "function toggleCondition(condition){const action='build-condition',el={dataset:{condition}};if(false){}"+line(" else if(action==='build-condition')")+"}",
  slice('function renderBuild(){','function showResult(')].join('\n'),c);
 return f;
}
for(const shortcut of [false,true]){
 test('RB-00A lobby previews never stage or upgrade across phase changes, shortcut '+shortcut,async()=>{
  const f=drawer('Lobby',false,shortcut),{c}=f,button={combo:'sample',prepareClick:'false'};
  assert.equal(c.client.session,undefined);await f.click('Lux','support',true,button);
  assert.equal(c.buildView.comboId,'sample');assert.match(c.overlay.innerHTML,/符文与出装/);
  Object.assign(c.client,renderer().c.client);await f.click('Lux','support',true,button);
  assert.equal(c.buildView.id,'Lux');assert.deepEqual(f.requests,[]);assert.deepEqual(f.saves,[]);
 });
 for(const locked of [false,true])test('RB-00B ordinary builds only browse, locked '+locked+', shortcut '+shortcut,async()=>{
  const f=drawer('ChampSelect',locked,shortcut),{c}=f;
  c.guideSelection={id:'Lux',role:'support',mode:'rift'};
  await f.click('Lux','support',false,{combo:'sample'});c.renderBuild();await c.guideSyncChain;
  assert.equal(c.buildView.role,'support');assert.equal(c.buildView.comboId,'sample');assert.match(c.overlay.innerHTML,/符文与出装/);
  assert.deepEqual(f.requests,[]);assert.deepEqual(f.saves,[]);assert.deepEqual(f.updates,[]);assert.deepEqual(c.preparations.snapshot(),[]);
  c.toggleCondition('ap');await c.guideSyncChain;
  assert.equal(f.saves.length,1);assert.deepEqual(c.preparations.snapshot()[0].conditions,['ap']);assert.equal(f.updates.length,1);
 });
}
test('RB-00A an accepted background preparation is still only a preview until an actual edit',async()=>{
 const f=drawer('Lobby'),{c}=f;
 c.saved.preparations=[];c.savedBase=structuredClone(c.saved);
 await f.click('Lux','support',false);
 const incoming={id:'Lux',role:'support',mode:'rift',conditions:['ap']};
 c.acceptSavedState({...c.savedBase,preparations:[incoming],guide:{selection:incoming}},1);
 await c.guideSyncChain;assert.deepEqual([...c.buildView.conditions],['ap']);
 assert.deepEqual(f.saves,[]);assert.deepEqual(f.updates,[]);
 c.toggleCondition('ap');await c.guideSyncChain;assert.equal(f.saves.length,1);assert.equal(f.updates.length,1);
});
test('RB-00A/B viewing a room member’s local reference for my lane only browses',async()=>{
 const f=drawer('ChampSelect',true),{c}=f,notices=[];
 c.guideSelection={id:'Ashe',role:'bottom',mode:'rift'};
 const room=createRoomActionHandler({state:{},api:c.api,overlay:c.overlay,closeOverlay:c.closeOverlay,
  showBuild:c.showBuild,taskOwnRole:c.taskOwnRole,toast:value=>notices.push(value)});
 assert.equal(await room.handleAction('room-local-reference',{dataset:{id:'Ashe',role:'bottom',mode:'rift'}}),true);
 c.renderBuild();await c.guideSyncChain;
 assert.equal(c.buildView.id,'Ashe');assert.equal(c.buildView.role,'bottom');assert.equal(c.buildView.readOnly,false);
 assert.match(c.overlay.innerHTML,/符文与出装/);assert.match(notices[0],/本机配置参考/);
 assert.deepEqual([f.requests.length,f.saves.length,f.updates.length],[0,0,0],'client writes, configuration saves and guide updates');
 assert.deepEqual(c.preparations.snapshot(),[]);
});
test('RB-00B a locked avatar applies the displayed lane default even with an older saved spell override',async()=>{
 const f=drawer('ChampSelect',true),{c,requests}=f;
 c.preparations.remember({id:'Ashe',role:'bottom',mode:'rift',summonerIds:['SummonerTeleport','SummonerFlash']});
 f.hover.resolve();await assert.rejects(f.click(),/mock client received full build/);
 assert.equal(requests[1].intent,'configure');assert.equal(requests[1].selection.summonerIds,undefined);
 assert.equal(c.buildView.summonerIds,undefined);
});
test('RB-00A executable candidate rechecks the rendered context, current preference and eligibility',async()=>{
 const f=renderer(),button={prepareClick:'true',heroContext:f.c.renderedHeroAction('Lux','support').stamp};
 const click=value=>f.click('Lux','support',true,value);
 await assert.rejects(click({...button,heroContext:'expired'}),/变化/);
 f.c.saved.preferences.clickPrepare=false;await assert.rejects(click(button),/变化/);f.c.saved.preferences.clickPrepare=true;
 f.c.client.session.bans=[hero.key];await assert.rejects(click(button),/变化/);assert.equal(f.requests.length,0);
 f.c.client.session.bans=[];f.hover.resolve();await assert.rejects(click(button),/mock client received full build/);
 assert.equal(f.requests[1].role,'bottom');assert.equal(f.requests[1].champion,'Lux');
});
test('RB-00A picker keeps its explicit configuration notice alongside the current selection',()=>{
 assert.match(preselectionPicker({current:hero,hint:'进入选人后预选并应用配置'}),/进入选人后预选并应用配置/);
});
test('RB-00B reference builds inherit a valid filtered role and default otherwise',()=>{
 const role=profile(hero).roles.find(r=>r!==profile(hero).roles[0]);assert(role);
 for(const filter of [role,'all','bogus'])assert.match(championReferenceView(data,{id:hero.id,role:filter}),new RegExp('data-action="build"[^>]+data-role="'+(filter===role?role:profile(hero).roles[0])+'"'));
});
test('RB-00C draft lane change revokes the staged hero before sync even if the hover fails',async()=>{
 const {c}=renderer(),events=[],gate=Promise.withResolvers();
 const staged={kind:'hero',champion:'Nami',role:'support'};
 c.client.lobbyContext='party';c.saved.draft={playerPosition:{cellId:0,role:'mid'},preselection:structuredClone(staged)};
 Object.assign(c,{roleClaimChoice:()=>({champion:'Ahri'}),queueCompanionRecommendation(){},
  sync:async()=>events.push('sync')});
 c.api.revokeStagedConfiguration=async value=>{events.push(structuredClone(value));await gate.promise;return {beforeDispatch:true,preselection:staged,lobbyActionRevision:12};};
 c.api.prepareSelection=async value=>{events.push(structuredClone(value));return {steps:{hover:{status:'failed',message:'占位失败'}}};};
 vm.runInContext(slice('let pregameIntentRevision=','async function stagePregameIntent(')+
  slice('async function claimPosition(','function displayedPreselection('),c);
 const attempt=assert.rejects(c.claimPosition('mid'),/占位失败/);
 const first=events.slice();gate.resolve();await attempt;
 assert.deepEqual(first,[{lobbyContext:'party',replace:true,preselection:staged}]);
 assert.equal(events[1],'sync');assert.equal(events[2].champion,'Nami');assert.equal(events[2].lobbyActionRevision,12);
 assert.equal(events[2].preselectOnly,true);assert.equal(events[2].page,undefined);assert.deepEqual(c.saved.draft.preselection,staged);
});
for(const method of ['swap','room','room before selection','room in lobby'])test('RB-00C only an own role change revokes the lobby grant via '+method,()=>{
 const locked=method==='swap'||method==='room';
 const {c}=drawer(method==='room in lobby'?'Lobby':'ChampSelect',locked),revoked=[];
 c.client.lobbyContext='party';c.saved.draft.preselection={kind:'hero',champion:'Ashe',role:'bottom'};
 c.slots=[{role:'bottom',clientCellId:0,champion:'Ashe',locked:true},{role:'mid'},{role:'top',clientCellId:1,champion:'Lux'},{role:'support'}];
 if(!locked)c.slots[0]={role:'bottom'};
 Object.assign(c,{moveChampion,draftRoleOwnedByOther,unassignedPublicPicks,pendingIntentPlanId:'',roomRoleChoice:null,unassigned:[]});
 c.api.revokeStagedConfiguration=async value=>revoked.push(structuredClone(value));
 vm.runInContext([slice('function afterPositionChange(','function ownTaskPreparation('),slice('function roomRoleContext(','for(const type of [\'focusout\''),
  slice('function revokeDraftConfiguration(','function displayedPreselection('),slice('function setCompanionRole(','function changeConfigurationRole('),
  "function swap(from,role){const action='move-confirm',el={dataset:{from,role}};if(false){}"+slice("else if(action==='move-confirm'){","else if(action==='style')")+"}"].join('\n'),c);
 c.swap('top','support');assert.equal(revoked.length,0);
 if(method==='swap')c.swap('bottom','mid');else c.chooseRoomRole('mid');
 assert.equal(locked?c.ownManualRole():c.roomOwnRole(),'mid');
 assert.deepEqual(revoked,[{lobbyContext:'party',replace:true,preselection:c.saved.draft.preselection}]);
});
test('RB-00C claiming a lane sends exactly one minimal hover request',async()=>{
 const {c}=renderer(),requests=[];
 Object.assign(c,{pregamePhase:()=>false,pendingBuildSourceEpoch:null,clientPreparing:false,runeApplying:false,itemSetPending:null,preparationTarget:null,positionClaim:null,draftComparing:false,companionTab:'recommend',companionPreview:null,lastTaskSelection:null,creativePlanNotice:'',preparationGameId:()=>'77',sync:async()=>{},render(){},queueCompanionRecommendation(){},
  roleClaimChoice:()=>({champion:'Lux'}),runeWriteContext,slots:[],saved:{draft:{}},taskOwnRole:()=>'support',localPickLocked:()=>false,toast(){},
  api:{prepareSelection:async value=>{requests.push(structuredClone(value));return {steps:{hover:{status:'done'}}};}}});
 vm.runInContext(slice('let pregameIntentRevision=','async function stagePregameIntent(')+
  slice('async function claimPosition(','function displayedPreselection('),c);
 await c.claimPosition('support');
 assert.deepEqual(requests,[{champion:'Lux',role:'support',mode:'rift',sessionGameId:'77',context:runeWriteContext(c.client),preselectOnly:true,claimPosition:true}]);
});

async function lobbyWithMain(){
 const {c,requests}=drawer('Lobby'),handlers=new Map(),writes=[];
 const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const mainSection=(start,end)=>{const i=main.indexOf(start),j=main.indexOf(end,i+1);assert(i>=0&&j>i);return main.slice(i,j);};
 const saveState=async(update,_exclude,onCommit)=>{mainContext.state=update(mainContext.state);mainContext.stateRevision++;onCommit?.(mainContext.state);return mainContext.state;};
 const mockService={validateClientPreparation,prepareClientSelection:async({value})=>{writes.push(value);return {complete:false,steps:{hover:{status:'failed'}}};}};
 const mainContext=vm.createContext({state:{draft:{slots:createSlots()},preferences:{},preparations:[]},stateRevision:0,storeRoot:null,
  latestClient:c.client,data:c.data,structuredClone,normalizeBuildSource,requireBuildSource:normalizeBuildSource,pregamePhase,validatePregameIntent,
  guard:(name,fn)=>handlers.set(name,fn),rendererLobbyContext:()=>c.client.lobbyContext,stagedPartyIdentity:()=>c.client.lobbyContext,
  isDeepStrictEqual:(a,b)=>isDeepStrictEqual(a,b,{skipPrototype:true}),noteWindowSource:()=>({entry:{epoch:1},epoch:1}),sourceBindingCurrent:()=>true,
  selectionWriteRevision:0,heroSelectionRevision:0,stagedLobbyActionRevision:0,stagedSelectionParty:'',stagedSourceBinding:null,
  stagedSelectionRunning:false,applyingRunes:false,importingItemSet:false,status:async()=>{},saveTask:Promise.resolve(),saveCurrentState:saveState,
  partyRangeCount:()=>1,partyRangeMode:()=> 'auto',validPartyCount:()=>false,reconcilePartyRange,
  publicClientGameId,pregameIntentChoice,projectPreparationData:()=>c.data,preparationData:()=>c.data,storedPreparation,preparationIdentity,CONFIGURATION_FIELDS,
  selectionReviewStamp:c.selectionReviewStamp,heroClickSelection,profile,getBuild,clientPreparationPlan,helper:{active:()=>false},stagedCatalogChoice:()=>null,derivedCatalogState:()=>({required:false}),
  loadModules:async()=>[{getBuild},{clientPreparationPlan},{runeWriteContext},mockService],
  beginPreparation:()=>({}),finishPreparation(){},preservePreparationResult:ledger.preservePreparationResult,
  publishWindows(){},rememberSelectionHover:async()=>{},selectHeroOnly:async()=>({complete:true,steps:{hover:{status:'done'}}})});
 vm.runInContext(mainSection(' let lastVerifiedRunePageId=',' async function rememberSelectionHover(')+mainSection(" guard('stage-selection',"," guard('authorize-client',")+
  mainSection(' async function applyStagedSelection(){',' const automaticReadOptions=').replace(/await Promise\.all\(\[import\([\s\S]*?\]\)/,'await loadModules()'),mainContext);
 Object.assign(c.client,{lobbyContext:'party',game:riftQueue});
 return {c,requests,handlers,mainContext,writes};
}

for(const change of ['none','read','save'])test('RB-00B lobby picker rechecks configuration across main-process waits: '+change,async()=>{
 const {c,handlers,mainContext}=await lobbyWithMain();
 c.saved.draft.preselection={kind:'position',role:'bottom',champion:null};
 c.data.flashSlot=mainContext.state.preferences.flashSlot='f';
 c.api.stageSelection=async value=>{await handlers.get('stage-selection')(value,{sender:{}});return {};};
 if(change==='read')mainContext.status=async()=>{mainContext.state.preferences.flashSlot='d';};
 if(change==='save'){
  const save=mainContext.saveCurrentState;
  mainContext.saveCurrentState=(update,exclude,commit)=>save(update,exclude,state=>{c.data.patch='changed';commit(state);});
 }
 c.openPicker('preselection','bottom');
 const click=c.pickPreselectionHero('Ashe');
 if(change==='read'){
  await assert.rejects(click,/变化/);
  assert.equal(mainContext.stagedSourceBinding,null);
  assert.equal(mainContext.state.draft.preselection,undefined);
 }else if(change==='save'){
  await click;
  assert.equal(mainContext.stagedSourceBinding,null,'a disk write cannot grant a stale click permission');
 }else{
  await click;
  const intent=mainContext.stagedSourceBinding.authorization.intent;
  assert.equal(intent.champion,'Ashe');
  assert.equal(intent.selection,undefined,'a picker default must still follow the assigned lane');
  assert.equal(intent.pickerSnapshot,undefined,'click validation must stay out of saved state');
 }
});

test('RB-00C loading a solo favorite revokes an earlier lobby grant only when the lane changes',async()=>{
 const {c}=drawer('Lobby'),revoked=[];
 Object.assign(c,{soloRole:'support',scope:'solo',hexFavoriteIsCurrent:()=>true,preservePlayerPosition(){},
  localPickEligibility:()=>({}),restoreTeamFavorite:()=>({slots:[],conflicts:[],configurations:[],loadedMembers:0})});
 c.client.lobbyContext='party';
 c.saved.draft.preselection={kind:'hero',champion:'Nami',role:'support'};
 c.saved.favorites=[{type:'team',scope:'solo',soloRole:'support'}];
 c.api.revokeStagedConfiguration=async request=>revoked.push(structuredClone(request));
 vm.runInContext(slice('function changeRoute(', 'let ongoingObservedPhase=')+
  slice('function revokeDraftConfiguration(','function displayedPreselection(')+
  "async function restore(){const action='open-favorite',el={dataset:{index:0}};if(false){}"+
  slice("else if(action==='open-favorite'){","else if(action==='auto-sync')")+"}",c);
 await c.restore();
 assert.deepEqual(revoked,[]);
 c.saved.favorites[0].soloRole='mid';
 const restored=c.restore();
 assert.equal(c.soloRole,'mid');
 assert.deepEqual(revoked,[{lobbyContext:'party',replace:true,preselection:c.saved.draft.preselection}]);
 await restored;
});

for(const offline of [false,true])test('RB-00C the member dialog immediately revokes the full configuration '+(offline?'during a brief disconnect':'in the lobby'),async()=>{
 const {c,requests,handlers,mainContext,writes}=await lobbyWithMain(),changes=new Map(),revocations=[];
 const previous={role:'support',champion:'Nami',kind:'hero',buildSource:normalizeBuildSource()};
 await handlers.get('stage-selection')({...previous,intent:'configure'},{sender:{}});
 assert.equal(mainContext.stagedSourceBinding.authorization.intent.champion,'Nami');
 c.saved.draft=structuredClone(mainContext.state.draft);c.slots=structuredClone(c.saved.draft.slots);
 const waiting=Promise.withResolvers();
 Object.assign(c,{movePartyMark,draftRoleOwnedByOther,unassignedPublicPicks,renderTaskMembers(){},queueCompanionRecommendation(){},sync:()=>waiting.promise,
  roleClaimChoice:()=>({champion:'Nami'}),
  document:{addEventListener:(type,handler)=>changes.set(type,handler)}});
 c.api.revokeStagedConfiguration=async request=>{revocations.push(structuredClone(request));return handlers.get('revoke-staged-configuration')(request);};
 c.api.prepareSelection=async request=>{requests.push(structuredClone(request));return {steps:{hover:{status:'failed',message:'模拟占位未完成'}}};};
 vm.runInContext(slice('async function claimPosition(','function displayedPreselection(')+
  slice('function setCompanionRole(','function changeConfigurationRole(')+line("document.addEventListener('change',event=>{const el=event.target;if(el.id==='hex-mechanism')"),c);
 if(offline)Object.assign(c.client,{connected:false,lobbyContext:null,phase:'Offline'});
 const pending=changes.get('change')({target:{id:'task-own-role',value:'mid',dataset:{},hasAttribute:()=>false}});
 const revoked=mainContext.stagedSourceBinding.authorization==null;
 if(offline){
  assert.equal(c.soloRole,'mid');
  Object.assign(c.client,{connected:true,lobbyContext:'party'});
 }
 const namiKey=data.champions.find(hero=>hero.id==='Nami').key;
 c.client.phase='ChampSelect';c.client.session={gameId:'77',localPlayerCellId:0,myTeam:[{cellId:0,championId:0,championPickIntent:0,assignedPosition:'UTILITY'}]};
 c.client.eligibility={pickable:[namiKey],disabled:[]};
 try{await mainContext.applyStagedSelection();}finally{waiting.resolve();}
 await pending;
 assert.deepEqual(writes,[],'the original Nami support configuration reached the mock client');
 assert.equal(revoked,true,'the change handler must revoke permission before waiting for sync or persistence');
 assert.deepEqual(revocations,[offline?previous:{lobbyContext:'party',replace:true,preselection:previous}]);
 if(offline){assert.deepEqual(requests,[]);return;}
 assert.equal(c.taskOwnRole(),'mid');
 assert.deepEqual(requests.map(({champion,role,preselectOnly,page,summoners,itemSet})=>[champion,role,preselectOnly,page,summoners,itemSet]),
  [['Nami','mid',true,undefined,undefined,undefined]]);
});

for(const [phase,update,boundary='sync'] of [
 ['Lobby','source'],['ChampSelect','source'],['Lobby','round trip'],['Lobby','configuration'],
 ['Lobby','source','revocation'],['ChampSelect','source','save'],['Lobby','none'],['ChampSelect','none'],['ChampSelect','client flash'],
]){
 test('RB-00B a lobby picker binds the clicked configuration through '+phase+' ('+update+' during '+boundary+')',async()=>{
  const f=drawer('Lobby'),{c}=f,gate=Promise.withResolvers(),started=Promise.withResolvers();
  const global=normalizeBuildSource(),kr={region:'kr',tier:'emerald_plus'},key=buildSourceKey('Ashe','bottom',global,c.data.patch),hero=c.data.champions.find(hero=>hero.id==='Ashe');
  assert.ok(bundledBuilds[key]);c.data.buildSources={[key]:bundledBuilds[key]};selectBuildSource(c.data,global);c.data.flashSlot='f';
  if(update==='client flash'){
   c.saved.preferences.flashSlot='current';
   vm.runInContext(slice('function bindPlayerBuildPreferences(','function rememberFlashPreference(')+'bindPlayerBuildPreferences();',c);
  }
  const selection=heroClickSelection(c.data,{id:'Ashe',role:'bottom',mode:'rift'});
  const plan=()=>clientPreparationPlan(c.data,{selection,build:getBuild(hero,'bottom',c.data,selection)});
  const original=plan();
  Object.assign(c.client,{lobbyContext:'party',game:riftQueue});
  c.saved.draft.preselection={kind:'position',role:'bottom',champion:null};
  const wait=()=>{started.resolve();return gate.promise;};
  if(boundary==='sync')c.sync=wait;
  if(boundary==='revocation')c.api.revokeStagedConfiguration=async()=>{await wait();return {lobbyActionRevision:7};};
  if(boundary==='save')c.saveChain={then:resolve=>{started.resolve();gate.promise.then(resolve);}};
  f.hover.resolve();
  c.openPicker('preselection','bottom');
  const clicked=c.pickPreselectionHero('Ashe').catch(error=>error.message);
  assert.equal(await Promise.race([started.promise.then(()=>true),clicked]),true,'the click must reach its asynchronous sync');
  if(update==='source'||update==='round trip'){await c.changeWindowBuildSource(kr);assert.notEqual(plan().fingerprint,original.fingerprint);}
  if(update==='round trip')await c.changeWindowBuildSource(global);
  if(update==='configuration'){c.data.flashSlot='d';assert.notEqual(plan().fingerprint,original.fingerprint);}
  if(phase==='ChampSelect'){
   c.client.phase=phase;
   if(update==='client flash'){
    const flash=Number(c.data.spells.SummonerFlash.key);
    Object.assign(f.own,original.value.summoners[0]==='SummonerFlash'?{spell1Id:21,spell2Id:flash}:{spell1Id:flash,spell2Id:21});
   }
   c.client.session={gameId:'77',localPlayerCellId:0,myTeam:[f.own]};
  }
  gate.resolve();const message=await clicked;
  if(update==='none'&&phase==='Lobby'){
   assert.equal(f.requests.length,1,message);
   assert.equal(f.requests[0].champion,'Ashe');assert.equal(f.requests[0].intent,'configure');
   assert.equal(f.requests[0].buildSource.region,'global');
  }else if(update==='none'||update==='client flash'){
   assert.equal(message,'mock client received full build');
   assert.deepEqual(f.requests.map(request=>request.intent||'hover'),['hover','configure']);
   const applied=f.requests[1];
   for(const field of ['page','itemSet'])assert.deepEqual(applied[field],original.value[field]);
   assert.deepEqual(applied.summoners,update==='client flash'?[...original.value.summoners].reverse():original.value.summoners);
   assert.equal(applied.buildSource.region,'global');
  }else{
   assert.deepEqual(f.requests,[],message);
   assert.match(message,/变化/);
  }
 });
}

for(const phase of ['offline','Lobby'])test('RB-00A opens the '+phase+' picker without a session and rejects a changed party',async()=>{
 const {c,requests}=drawer(phase);
 assert.equal(c.client.session,undefined);assert.equal(c.saved.draft.playerPosition,undefined);
 c.client.lobbyContext='one';c.openPicker('preselection','support');
 assert.match(c.overlay.innerHTML,phase==='Lobby'?/进入选人后预选并应用配置/:/保存本机选择/);
 c.client.connected=true;c.client.phase='Lobby';c.client.lobbyContext='two';await assert.rejects(c.pickPreselectionHero('Lux'),/变化/);
 assert.deepEqual(requests,[]);c.openPicker('preselection','support');await c.pickPreselectionHero('Lux');
 assert.equal(requests.length,1);assert.equal(requests[0].champion,'Lux');assert.equal(requests[0].intent,'configure');
});
test('RB-00A ranking clicks retain the rendered view or configure action and teammate read-only status',async()=>{
 const f=drawer('ChampSelect');
 const ctx={state:{data,slots:[],saved:{draft:{}}},currentCombo:()=>null,champ:()=>hero,rankingReference:()=>({boards:{support:[{champion:hero.id}]}}),prepareCandidate:f.c.prepareCandidate};
 const handler=createReferenceActionHandler(ctx),dataset={id:hero.id,role:'support',prepareClick:'false',readonly:'true'};
 await handler.handleClick('ranking-hero',{dataset});assert.equal(f.c.buildView.readOnly,true);assert.deepEqual(f.requests,[]);
 f.hover.resolve();f.c.buildView=null;
 await assert.rejects(handler.handleClick('ranking-hero',{dataset:{...dataset,readonly:'false',prepareClick:'true',heroContext:f.c.renderedHeroAction(hero.id,'support').stamp}}),/mock client received full build/);
 assert.deepEqual(f.requests.map(v=>v.intent||'hover'),['hover','configure']);
});
test('P2-02 adoption points to a configuration only when the player has one',async()=>{
 const {c}=renderer(),notices=[];
 Object.assign(c,{createPreparationContext,companionPickIntent,scope:'party',pendingIntentPreparation:null,pendingIntentPlanId:'',
  adoptResult:async()=>{},publishRoomShare:async()=>{},toast:value=>notices.push(value)});
 vm.runInContext(slice('function preparationContext(','function companionPreparation(')+line('function ownTaskPreparation(')+
  "async function adopt(){const action='use-result',el={dataset:{index:'0'}};if(false){}"+line(" else if(action==='use-result')")+"}",c);
 c.slots=[{role:'bottom',champion:null},{role:'support',champion:'Lux'}];
 await c.adopt();assert.doesNotMatch(notices[0],/我的配置/);assert.match(notices[0],/选择英雄/);
 c.slots[0].champion='Ashe';await c.adopt();assert.match(notices[1],/我的配置/);
 c.client.session.myTeam[0].assignedPosition='';await c.adopt();assert.match(notices[2],/确认本人位置/);
});
