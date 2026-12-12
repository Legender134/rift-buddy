import ledger from '../electron/preparation-ledger.cjs';
const {preservePreparationResult}=ledger;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import {validatePregameIntent,pregameIntentChoice,partyWithPregameIntents,restoredRoleClaim} from '../src/core/pregame-intent.mjs';
import {initialPartyCount,reconcilePartyRange,partyRoleConflicts} from '../src/core/party-range.mjs';
import {createSlots,mergeClientSession} from '../src/core/recommend.mjs';
import {recommendationDraft} from '../src/core/draft-intents.mjs';
import {reconcileClientDraft,publicClientGameId} from '../src/core/draft.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {clientPreparationPlan} from '../src/client-preparation-view.mjs';
import {runeWriteContext,validateRuneWriteContext} from '../src/core/rune-context.mjs';
import {upsertPreparation,storedPreparation,preparationIdentity,CONFIGURATION_FIELDS} from '../src/core/preparation.mjs';
import {DEFAULT_BUILD_SOURCE,normalizeBuildSource,requireBuildSource,selectBuildSource} from '../src/core/build-source.mjs';
import {catalogPlanGroups,catalogContextRevision} from '../src/core/catalog-choice.mjs';
import {projectCatalogAvailability} from '../src/core/catalog-availability.mjs';
import {prepareClientSelection,validateClientPreparation} from '../services/client-preparation.mjs';
import {createHexSelectionQueue} from '../services/hex-selection-queue.mjs';
import {writeRunePage} from '../services/lcu.mjs';
import {sanitizeShare,encodeFrame,decodeFrame} from '../src/core/room.mjs';
import {validateState,defaultState} from '../services/storage.mjs';
const data=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url),'utf8'));
const hero=id=>data.champions.find(champion=>champion.id===id);
const client=()=>({connected:true,phase:'ChampSelect',mode:{id:'rift'},game:{queueId:430,mapId:11,gameMode:'CLASSIC'},session:{gameId:'101',localPlayerCellId:0,myTeam:[{cellId:0,championId:0,championPickIntent:0,assignedPosition:''},{cellId:1,championId:0,championPickIntent:0}],theirTeam:[],bans:[],actions:[]},eligibility:{pickable:data.champions.map(champion=>champion.key),disabled:[]}});

test('pregame intent is bounded, defaults to no role, and strips unrelated data',()=>{
 assert.deepEqual(validatePregameIntent({role:'',champion:null,password:'ignored'}),{role:'',champion:null});
 assert.deepEqual(validatePregameIntent({role:'support',champion:'Nami',attemptedGameId:'101'}),{role:'support',champion:'Nami',attemptedGameId:'101'});
 for(const value of [{role:'all',champion:null},{role:'mid',champion:'../../x'},{role:'mid',champion:42}])assert.throws(()=>validatePregameIntent(value));
});

test('role preselection chooses a representative; explicit hero can use any chosen role',()=>{
 const c=client(),byRole=pregameIntentChoice({role:'support',champion:null},c,data);
 assert.equal(byRole.role,'support');assert.ok(byRole.champion);
 const byHero=pregameIntentChoice({role:'support',champion:'Garen'},c,data);
 assert.deepEqual(byHero,{champion:'Garen',role:'support',reason:''});
 assert.equal(pregameIntentChoice({role:'',champion:'Ashe'},c,data).role,'bottom');
});
test('lane representatives skip a completed ban and an enemy lock while preserving selecting and mirror cases',()=>{
 const intent={role:'support',champion:null,kind:'position'},initial=client(),first=pregameIntentChoice(intent,initial,data).champion,id=hero(first).key;
 for(const [allowDuplicatePicks,pickState,expected] of [[false,'locked',false],[false,'selecting',true],[true,'locked',true]]){
  const c=client();c.session.allowDuplicatePicks=allowDuplicatePicks;c.session.theirTeam=[{cellId:6,championId:id,pickState}];
  const choice=pregameIntentChoice(intent,c,data).champion;
  assert.ok(choice);assert.equal(choice===first,expected);
 }
 const c=client();c.session.actions=[[{type:'ban',actorCellId:6,championId:id,completed:true}]];
 const next=pregameIntentChoice(intent,c,data).champion;
 assert.ok(next);assert.notEqual(next,first);
});

test('a lobby avatar follows the assigned lane while a deliberately chosen configuration keeps its lane',()=>{
 const c=client();c.session.myTeam[0].assignedPosition='JUNGLE';
 const intent={kind:'hero',role:'support',champion:'Nami'};
 assert.equal(pregameIntentChoice(intent,c,data).role,'jungle');
 assert.equal(pregameIntentChoice({...intent,selection:{id:'Nami',role:'support',mode:'rift'}},c,data).role,'support');
});

test('only a confirmed placeholder for the same game, player and hero survives restart',()=>{
 const c=client();c.session.myTeam[0].championPickIntent=hero('Nami').key;
 const intent={role:'support',champion:'Nami',attemptedGameId:'101',hoveredCellId:0};
 const restored=validateState({...defaultState(),draft:{slots:createSlots(),preselection:intent}}).draft.preselection;
 assert.deepEqual(restored,intent);
 assert.deepEqual(restoredRoleClaim(restored,c,data.champions),{gameId:'101',cellId:0,championId:hero('Nami').key,role:'support',pending:false});
 for(const mutate of [next=>{next.connected=false;},next=>{next.phase='Lobby';},next=>{next.mode.id='hex';},next=>{next.session.gameId='102';},next=>{next.session.localPlayerCellId=1;},next=>{next.session.myTeam[0].championPickIntent=hero('Ashe').key;},next=>{next.session.myTeam[0].championPickIntent=0;},next=>{next.session.actions=[[{type:'pick',actorCellId:0,completed:true}]];}]){
  const next=structuredClone(c);mutate(next);assert.equal(restoredRoleClaim(restored,next,data.champions),null);
 }
 assert.equal(restoredRoleClaim({...intent,hoveredCellId:undefined},c,data.champions),null,'An attempted but unconfirmed write must not restore placeholder state');
 for(const invalid of [-1,30,'0',null])assert.equal(validatePregameIntent({...intent,hoveredCellId:invalid}).hoveredCellId,undefined);
 assert.equal(validatePregameIntent({...intent,attemptedGameId:undefined}).hoveredCellId,undefined);
 assert.equal(reconcileClientDraft({slots:createSlots(),clientGameId:'101',preselection:intent},'102').draft.preselection,undefined);
});

test('deferred hover preserves actual client choices and never selects unavailable heroes',()=>{
 for(const field of ['championId','championPickIntent']){const c=client();c.session.myTeam[0][field]=hero('Ahri').key;assert.equal(pregameIntentChoice({role:'mid',champion:'Lux'},c,data).champion,null);}
 for(const block of ['ban','completed-ban','disabled','ally','enemy']){
  const c=client(),id=hero('Ashe').key;c.session.allowDuplicatePicks=false;
  if(block==='ban')c.session.bans=[id];if(block==='completed-ban')c.session.actions=[{type:'ban',actorCellId:6,championId:id,completed:true}];if(block==='disabled')c.eligibility.disabled=[id];if(block==='ally')c.session.myTeam[1].championId=id;if(block==='enemy')c.session.theirTeam=[{cellId:6,championId:id,pickState:'locked'}];
  assert.equal(pregameIntentChoice({role:'bottom',champion:'Ashe'},c,data).champion,null,block);
 }
 for(const [allowDuplicatePicks,pickState] of [[false,'selecting'],[true,'locked']]){
  const c=client(),id=hero('Ashe').key;c.session.allowDuplicatePicks=allowDuplicatePicks;c.session.theirTeam=[{cellId:6,championId:id,pickState}];
  assert.equal(pregameIntentChoice({role:'bottom',champion:'Ashe'},c,data).champion,'Ashe');
 }
 const offline={...client(),connected:false};assert.equal(pregameIntentChoice({role:'mid',champion:'Lux'},offline,data).champion,null);
});

test('live shared lane hints require a locally confirmed room member and never change count',()=>{
 const party={status:'known',lobbyCount:3,members:[{local:true,cellId:1,displayName:'本人'},{cellId:2,displayName:'队友'},{cellId:3,displayName:'没装助手'}]};
 const memberId='a'.repeat(16),room={mode:'client',memberBindingGameId:'200',memberBindings:[{memberId,cellId:2}],members:[{self:true,nick:'本人#CN1',online:true},{nick:'队友-Alias',memberId,online:true,share:{intent:{role:'bottom',champion:'Ashe'}}},{nick:'没装助手#CN1',online:true,share:{intent:{role:'mid',champion:'Ahri'}}}]};
 const before=structuredClone(party),next=partyWithPregameIntents(party,room,{role:'bottom',champion:null},{gameId:'200'});
 assert.equal(initialPartyCount(next),3);assert.equal(next.members[0].firstPosition,'BOTTOM');assert.equal(next.members[1].firstPosition,'BOTTOM');assert.equal(next.members[2].firstPosition,undefined);
 assert.deepEqual(partyRoleConflicts(next),['bottom']);
 const slots=reconcilePartyRange(createSlots(),null,data.champions,{count:3,party:next,ownRole:'bottom',initial:true});
 assert.equal(slots.filter(slot=>slot.party).length,3);assert.ok(slots[3].party);assert.deepEqual(party,before);
 const duplicate={...room,members:[...room.members,{nick:'另一个别名',memberId,online:true,share:{intent:{role:'top',champion:null}}}]};
 assert.equal(partyWithPregameIntents(party,duplicate,null,{gameId:'200'}).members[1].firstPosition,undefined);
 assert.equal(partyWithPregameIntents({...party,status:'unknown'},room,null,{gameId:'200'}).members[1].firstPosition,undefined);
 assert.equal(partyWithPregameIntents(party,room,null,{gameId:'201'}).members[1].firstPosition,undefined);
});

test('shared intent survives room sanitation and framing without account or client metadata',()=>{
 const raw={kind:'state',v:1,from:'队友#CN1',lineup:[],pick:null,at:1000,intent:{role:'mid',champion:'Ahri',clientCellId:0,riotId:'hidden',attemptedGameId:'101'}};
 const clean=sanitizeShare(raw);assert.deepEqual(clean.intent,{role:'mid',champion:'Ahri'});
 assert.deepEqual(decodeFrame(encodeFrame(clean).trim()).intent,clean.intent);
 assert.equal(sanitizeShare({...raw,intent:{role:'unknown',champion:null}}),null);
 for(const champion of [undefined,['Ahri'],42,{}])assert.equal(sanitizeShare({...raw,intent:{role:'mid',champion}}),null);
});

test('unconsumed lobby choice persists; returning from a draft clears intent, count and old choices',()=>{
 const draft={slots:createSlots(),preselection:{role:'support',champion:'Nami'},scope:'party'};
 assert.deepEqual(validateState({...defaultState(),draft}).draft.preselection,draft.preselection);
 assert.deepEqual(reconcileClientDraft(draft,null,null,{phase:'Lobby',previousPhase:'Lobby'}).draft.preselection,draft.preselection);
 const fromPreviousGuide=reconcileClientDraft(draft,'202','101');assert.equal(fromPreviousGuide.newGame,true);assert.deepEqual(fromPreviousGuide.draft.preselection,draft.preselection,'A previous guide must not erase this lobby\'s new explicit choice');
 const entered=reconcileClientDraft(draft,'101').draft;entered.partyCount=3;entered.preselection.attemptedGameId='101';
 const reset=reconcileClientDraft(entered,null,null,{phase:'Lobby',previousPhase:'ChampSelect'}).draft;
 assert.equal(reset.preselection,undefined);assert.equal(reset.partyCount,undefined);
 assert.equal(reconcileClientDraft(entered,'202').draft.preselection,undefined);
});

test('blind-pick party lane intent keeps an unusual hero in the claimed lane through hover and pick',()=>{
 const c=client(),party={status:'known',lobbyCount:2,members:[{cellId:0,local:true,firstPosition:'TOP'},{cellId:1,firstPosition:'UTILITY',intentRole:'support'}]};
 c.session.myTeam[1].championPickIntent=hero('Ahri').key;
 const slots=reconcilePartyRange(createSlots(),c.session,data.champions,{count:2,party,initial:true});
 const visible=recommendationDraft(slots,c.session,data.champions,{party});
 assert.equal(visible.find(slot=>slot.champion==='Ahri')?.role,'support');
 assert.deepEqual(slots.filter(slot=>slot.party).map(slot=>slot.role),['top','support']);
 c.session.myTeam[1].championId=hero('Ahri').key;c.session.myTeam[1].championPickIntent=0;
 const picked=mergeClientSession(slots,c.session,data.champions,{autoParty:true,party,partyCount:2}).slots;
 assert.equal(picked.find(slot=>slot.champion==='Ahri').role,'support');assert.equal(picked.filter(slot=>slot.party).length,2);
});

test('duplicate party lane intentions retain both public hovers and fill another lane',()=>{
 const c=client(),party={status:'known',lobbyCount:2,members:[{cellId:0,local:true,firstPosition:'UTILITY',intentRole:'support'},{cellId:1,firstPosition:'UTILITY',intentRole:'support'}]};
 c.session.myTeam[0].championPickIntent=hero('Nami').key;c.session.myTeam[1].championPickIntent=hero('Ashe').key;
 const visible=recommendationDraft(createSlots(),c.session,data.champions,{party});
 assert.equal(visible.filter(slot=>slot.publicIntent).length,2);assert.equal(visible.find(slot=>slot.champion==='Nami').role,'support');assert.equal(visible.find(slot=>slot.champion==='Ashe').role,'bottom');
 const slots=reconcilePartyRange(createSlots(),c.session,data.champions,{count:2,party,initial:true});assert.deepEqual(slots.filter(slot=>slot.party).map(slot=>slot.role),['top','support']);
});

// Run the main-process scheduler itself, delaying only its module-loading
// boundary. Client writes remain a stub; this exercises an actual interleaving
// with a newer explicit configuration rather than a second implementation.
const mainSource=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
const stagedSource=mainSource.slice(mainSource.indexOf('async function applyStagedSelection(){'),mainSource.indexOf(' const status=createClientSync(',mainSource.indexOf('async function applyStagedSelection(){')));
const stagedWithLoader=stagedSource.replace(/await Promise\.all\(\[import\([\s\S]*?\]\)/,'await loadModules()');
assert.notEqual(stagedWithLoader,stagedSource,'The staged scheduler module boundary must be available');
const projectionSource=mainSource.slice(mainSource.indexOf(' const projectPreparationData='),mainSource.indexOf(' const {publicClientGameId,')).split('\n').filter(line=>!line.includes('const {confirmedClientDraft}=await import(')).join('\n');
const stagedCatalogSource=mainSource.slice(mainSource.indexOf(' function stagedCatalogChoice('),mainSource.indexOf(' async function applyStagedSelection(){'));
const savedRunePageSource=mainSource.slice(mainSource.indexOf(' let lastVerifiedRunePageId='),mainSource.indexOf(' async function rememberSelectionHover('));
function stagedScheduler(kind,{saveFailsAfterDispatch=false,authorize=kind==='hero',prepareClient}={}){
 let loaded,entered;const loading=new Promise(resolve=>{loaded=resolve;}),started=new Promise(resolve=>{entered=resolve;});
 const writes=[],hovers=[],messages=[],events=[],current=client();current.party={key:'synthetic-party'};
 const service={validateClientPreparation,prepareClientSelection:async(options,control)=>{assert.equal(control.isCurrent(),true);writes.push(options.value);return prepareClient?prepareClient(options,control):{complete:true,steps:{hover:{status:'done'},runes:{status:'done',pageId:44},spells:{status:'done'},items:{status:'done'}}};}};
 const modules=[{getBuild},{clientPreparationPlan},{runeWriteContext},service];
 // Imported helpers and VM literals use different prototypes; IPC data has
 // one realm in production. Keep exact field/value comparisons across the VM.
 const intent={role:'support',champion:'Nami',buildSource:DEFAULT_BUILD_SOURCE,...(kind?{kind,selection:{id:'Nami',role:'support',mode:'rift'}}:{})};
 const context=vm.createContext({state:{ownedPageId:55,preferences:defaultState().preferences,preparations:[],draft:{preselection:intent}},storeRoot:null,preservePreparationResult,upsertPreparation,storedPreparation,preparationIdentity,CONFIGURATION_FIELDS,normalizeBuildSource,requireBuildSource,selectBuildSource,catalogPlanGroups,catalogContextRevision,projectCatalogAvailability,structuredClone,appliedGuideSelection:null,latestClient:current,data,isDeepStrictEqual:(a,b)=>isDeepStrictEqual(a,b,{skipPrototype:true}),publicClientGameId,pregameIntentChoice,
  stagedSourceBinding:{entry:{source:DEFAULT_BUILD_SOURCE,epoch:1,destroyed:false},epoch:1,revision:0,...(authorize?{authorization:{intent:structuredClone(intent),party:current.party.key,revision:0}}:{})},selectionWriteRevision:0,saveTask:Promise.resolve(),
  heroSelectionRevision:0,stagedSelectionRunning:false,applyingRunes:false,importingItemSet:false,stagedSelectionParty:current.party.key,stagedPartyIdentity:()=>current.party.key,
  saveCurrentState:(update,_exclude,onCommitted)=>{const task=context.saveTask.catch(()=>{}).then(()=>{if(saveFailsAfterDispatch&&writes.length)throw Error('mock disk unavailable');context.state=update(context.state);onCommitted?.(context.state);return context.state;});context.saveTask=task;return task;},loadModules:()=>{entered();return loading;},
  rememberAppliedGuide:(gameId,selection,source)=>{context.appliedGuideSelection={gameId,selection:structuredClone(selection),source:requireBuildSource(source)};},
  selectHeroOnly:async(value,control)=>{assert.equal(control.isCurrent(),true);hovers.push(value);return {complete:true,preselectOnly:true,steps:{hover:{status:'done'},runes:{status:'skipped'},spells:{status:'skipped'},items:{status:'skipped'}}};},
  publishWindows:(_event,value)=>messages.push(value),beginPreparation:()=>({}),finishPreparation:(_operation,event)=>events.push(event),helper:{active:()=>false},status:async()=>{},rememberSelectionHover:async()=>{}});
 vm.runInContext(projectionSource+savedRunePageSource+stagedCatalogSource+stagedWithLoader,context);
 return {context,writes,hovers,messages,events,started,release:()=>loaded(modules),run:()=>vm.runInContext('applyStagedSelection()',context),bind(){context.stagedSourceBinding.authorization.intent=structuredClone(context.state.draft.preselection);}};
}
test('a newer explicit configuration owns the client while a staged hover is loading',async()=>{
 for(const busy of ['applyingRunes','importingItemSet']){
  const scheduler=stagedScheduler(),pending=scheduler.run();await scheduler.started;
  scheduler.context[busy]=true;scheduler.release();await pending;
  assert.equal(scheduler.writes.length,0,`${busy}: a staged hover overlapped the explicit operation`);
  assert.equal(scheduler.context[busy],true,'The deferred hover released another operation\'s lock');
 }
});

test('an incomplete first snapshot leaves the lobby avatar pending until it can use the assigned lane',async()=>{
 const f=stagedScheduler('hero'),c=f.context.latestClient,intent=f.context.state.draft.preselection;
 delete intent.selection;f.bind();c.session.myTeam[0].assignedPosition='MIDDLE';
 const eligible=c.eligibility,party=c.party.key;c.eligibility={...eligible,disabled:null};c.party.key='';
 await f.run();assert.deepEqual(f.context.state.draft.preselection,intent);c.party.key=party;
 await f.run();assert.equal(f.writes.length,0);assert.equal(f.context.state.draft.preselection.attemptedGameId,undefined);assert.equal(f.messages.length,0);
 c.eligibility=eligible;const pending=f.run();await f.started;f.release();await pending;
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].role,'mid');assert.equal(f.writes[0].preserveExistingPick,true);assert.equal(f.context.appliedGuideSelection.selection.loadoutId,'default');
});

test('a saved lobby avatar leaves a different hero already chosen in the client intact',async()=>{
 const f=stagedScheduler('hero');f.context.latestClient.session.myTeam[0].championPickIntent=hero('Ahri').key;
 await f.run();assert.equal(f.writes.length,0);assert.match(f.messages.at(-1).message,/保留当前英雄/);
});
test('a cleared preselection cannot dispatch after the player chooses another hero',async()=>{
 for(const preserveRole of [false,true]){
  const scheduler=stagedScheduler(),pending=scheduler.run();await scheduler.started;
  if(preserveRole)scheduler.context.state.draft.preselection={role:'support',champion:null,kind:'position'};
  else delete scheduler.context.state.draft.preselection;
  scheduler.release();await pending;assert.equal(scheduler.writes.length,0);
 }
});
test('a changed source epoch stops a staged configuration before client dispatch',async()=>{
 const scheduler=stagedScheduler('hero'),pending=scheduler.run();await scheduler.started;
 scheduler.context.stagedSourceBinding.entry.epoch++;scheduler.release();await pending;
 assert.equal(scheduler.writes.length,0);assert.match(scheduler.messages.at(-1).message,/配置来源已变化/);
});
test('a newer hero click stops an older staged choice while its imports are loading',async()=>{
 const scheduler=stagedScheduler('hero'),pending=scheduler.run();await scheduler.started;
 scheduler.context.heroSelectionRevision++;scheduler.release();await pending;assert.equal(scheduler.writes.length,0);assert.equal(scheduler.events.length,0);
});
test('a staged hover-only choice uses the shared hero lane and preserves supersession',async()=>{
 const scheduler=stagedScheduler('hero'),requests=[];
 scheduler.context.derivedCatalogState=()=>({required:true,current:false});
 scheduler.context.selectHeroOnly=async(value,control)=>{assert(control.isCurrent());requests.push(value);return {complete:false,superseded:true};};
 const pending=scheduler.run();await scheduler.started;scheduler.release();await pending;
 assert.equal(requests.length,1);assert.equal(requests[0].preselectOnly,true);assert.equal(scheduler.writes.length,0);assert.equal(scheduler.context.appliedGuideSelection,null);assert.equal(scheduler.messages.length,0);
});

test('hero cancellation preserves the latest lane and exact manual range without client access',async()=>{
 const source=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8'),start=source.indexOf(" guard('cancel-preselection',"),end=source.indexOf(" guard('authorize-client',",start);
 assert.ok(start>=0&&end>start);let handler;
 const slots=createSlots().map(slot=>({...slot,party:slot.role!=='jungle',partyManual:true}));
 const sandbox={state:{draft:{slots,partyCount:4,preselection:{role:'support',champion:'Ashe',kind:'hero',selection:{id:'Ashe',role:'support',mode:'rift'}}}},stateRevision:8,selectionWriteRevision:0,stagedSourceBinding:null,guard:(channel,fn)=>{if(channel==='cancel-preselection')handler=fn;}};
 const context=vm.createContext(sandbox);context.saveCurrentState=async(update,_exclude,committed)=>{context.state=update(structuredClone(context.state));context.stateRevision++;committed?.(context.state);};
 vm.runInContext(source.slice(start,end),context);
 const before=structuredClone(context.state.draft),result=await handler();assert.equal(result.revision,9);assert.deepEqual(context.state.draft.slots,before.slots);assert.equal(context.state.draft.partyCount,4);assert.deepEqual(JSON.parse(JSON.stringify(context.state.draft.preselection)),{role:'support',champion:null,kind:'position'});
 context.state.draft.preselection={role:'',champion:'Lux',kind:'hero'};await handler();assert.equal(context.state.draft.preselection,undefined);assert.deepEqual(context.state.draft.slots,before.slots);
 context.state.draft.preselection={...before.preselection,attemptedGameId:'101'};const consumed=structuredClone(context.state);await assert.rejects(handler(),/已进入选人/);assert.deepEqual(context.state,consumed);
});
test('leaving selection while a staged hover is loading does not revive an old error',async()=>{
 const scheduler=stagedScheduler(),pending=scheduler.run();await scheduler.started;
 scheduler.context.latestClient.phase='Lobby';scheduler.release();await pending;
 assert.equal(scheduler.writes.length,0);assert.equal(scheduler.messages.length,0);
});
for(const kind of [undefined,'position'])test(`a staged ${kind||'legacy'} position only preselects once and preserves the prior editable rune page`,async()=>{
 const scheduler=stagedScheduler(kind);if(kind)scheduler.context.state.draft.preselection={role:'support',champion:'Nami',kind};
 const pending=scheduler.run();await scheduler.started;scheduler.release();await pending;
 assert.equal(scheduler.writes.length,0);assert.equal(scheduler.hovers.length,1);
 const request=scheduler.hovers[0];assert.equal(request.champion,'Nami');assert.equal(request.preselectOnly,true);assert.equal(request.claimPosition,true);assert.equal(request.preserveExistingPick,true);
 for(const field of ['page','summoners','itemSet','notice'])assert.equal(Object.hasOwn(request,field),false);
 assert.equal(scheduler.context.state.ownedPageId,55);assert.equal(scheduler.context.appliedGuideSelection,null);
 for(const step of ['runes','spells','items'])assert.equal(scheduler.events.at(-1).result.steps[step].status,'skipped');
 assert.equal(scheduler.context.applyingRunes,false);assert.equal(scheduler.context.importingItemSet,false);
 await scheduler.run();assert.equal(scheduler.hovers.length,1,'Polling repeated an already attempted preselection');
});

test('a staged explicit configuration records page A for reuse and protects personal page B',async()=>{
 const partial={complete:false,steps:{hover:{status:'done'},runes:{status:'failed',complete:false,savedPageId:44,selected:false,message:'符文已保存，但客户端未确认选用该页'},spells:{status:'done'},items:{status:'done'}}};
 const scheduler=stagedScheduler('hero',{prepareClient:async()=>partial}),pending=scheduler.run();await scheduler.started;scheduler.release();await pending;
 assert.equal(scheduler.context.state.ownedPageId,44);assert.equal(scheduler.events.at(-1).result.complete,false);assert.equal(scheduler.context.appliedGuideSelection,null);
 const ownedPageId=scheduler.context.state.ownedPageId,pages=[{id:44,isEditable:true,current:false},{id:55,isEditable:true,current:true,name:'Personal page B'}],before=structuredClone(pages[1]),calls=[];
 const current=scheduler.context.latestClient,request=async(_auth,route,method='GET',body)=>{
  if(route==='/lol-gameflow/v1/gameflow-phase')return current.phase;
  if(route==='/lol-gameflow/v1/session')return {gameData:{gameId:publicClientGameId(current)}};
  if(route==='/lol-champ-select/v1/session')return structuredClone(current.session);
  if(route==='/lol-perks/v1/pages'&&method==='GET')return structuredClone(pages);
  calls.push({route,method});assert.equal(route,'/lol-perks/v1/pages/44');Object.assign(pages[0],body);return {id:44};
 };
 const result=await writeRunePage({page:scheduler.writes[0].page,trees:data.runes,ownedPageId,context:runeWriteContext(current)},{discover:async()=>({port:1234}),request});
 assert.equal(result.pageId,44);assert.deepEqual(pages[1],before);assert.equal(calls.length,1);
});

test('a staged hero and even complete local selection fields cannot authorize a client configuration',async()=>{
 for(const claimPosition of [false,true]){
  const f=stagedScheduler('hero',{authorize:false}),intent=f.context.state.draft.preselection;
  intent.claimPosition=claimPosition;intent.selectionFields=[...CONFIGURATION_FIELDS];
  const pending=f.run();await f.started;f.release();await pending;
  assert.equal(f.writes.length,0);assert.equal(f.hovers.length,1);assert.equal(f.hovers[0].champion,'Nami');
  assert.equal(f.hovers[0].claimPosition,claimPosition);assert.equal(f.context.state.ownedPageId,55);
  assert.equal(f.context.appliedGuideSelection,null);
 }
});

test('a replaced group or saved choice invalidates the full staged authorization',async()=>{
 const group=stagedScheduler('hero'),pending=group.run();await group.started;
 group.context.latestClient.party.key='other-group';group.release();await pending;
 assert.equal(group.writes.length,0);assert.equal(group.hovers.length,0);
 const choice=stagedScheduler('hero');choice.context.state.draft.preselection.selection={id:'Nami',role:'support',mode:'rift',loadoutId:'default'};
 const changing=choice.run();await choice.started;choice.release();await changing;
 assert.equal(choice.writes.length,0);
});

function installStagedIPC(f){
 const stageGuards=mainSource.slice(mainSource.indexOf(" guard('stage-selection',"),mainSource.indexOf(" guard('authorize-client',"));
 const c=f.context,handlers=new Map();
 c.state.draft={slots:createSlots()};c.stateRevision=0;c.latestClient.phase='Lobby';
 Object.assign(c,{guard:(name,fn)=>handlers.set(name,fn),validatePregameIntent,pregamePhase:phase=>phase==='Lobby',stagedLobbyActionRevision:0,rendererLobbyContext:current=>current.party.key,
  sourceBindingCurrent:()=>true,noteWindowSource:()=>({entry:{epoch:1,destroyed:false},epoch:1}),
  partyRangeCount:()=>2,partyRangeMode:()=> 'auto',reconcilePartyRange,validPartyCount:()=>false});
 vm.runInContext(stageGuards,c);
 return handlers;
}

test('RB-00A staging grants full permission only for the explicit click and keeps it out of saved state',async()=>{
 for(const authorization of ['preselect','configure']){
  const f=stagedScheduler(null),c=f.context,handlers=installStagedIPC(f);
  const input={role:'support',champion:'Nami',kind:'hero',intent:authorization,buildSource:DEFAULT_BUILD_SOURCE,selection:{id:'Nami',role:'support',mode:'rift'}};
  await handlers.get('stage-selection')(input,{sender:{}});
  const prior=structuredClone(c.state.draft.preselection);
  assert.equal(Object.hasOwn(prior,'intent'),false);
  assert.equal(!!c.stagedSourceBinding.authorization,authorization==='configure');
  c.latestClient.phase='ChampSelect';
  if(authorization==='configure'){
   handlers.get('revoke-staged-configuration')({...prior,champion:'Ashe'});
   assert.equal(c.stagedSourceBinding.revoked,undefined);
   const interrupted=f.run();await f.started;
   assert.equal(c.state.draft.preselection.attemptedGameId,'101');
   assert.equal(handlers.get('revoke-staged-configuration')(prior).beforeDispatch,true);
   await f.run();
   assert.equal(f.hovers.length,0);assert.equal(f.writes.length,0);
   await handlers.get('cancel-preselection')({champion:'Nami',preselection:prior});
   assert.deepEqual(structuredClone(c.state.draft.preselection),{role:'support',champion:null,kind:'position',buildSource:DEFAULT_BUILD_SOURCE});
   f.release();await interrupted;
   assert.equal(f.hovers.length,0);assert.equal(f.writes.length,0);
  }
  const pending=f.run();await f.started;f.release();await pending;
  assert.equal(f.writes.length,0);
  assert.equal(f.hovers.length,1);
  assert.equal(f.hovers[0].claimPosition,authorization==='configure');
 }
});

for(const pendingWrite of [false,true])test(`RB-00C a same-lobby lane click supersedes the other window's ${pendingWrite?'pending save':'committed configuration'}`,async()=>{
 const f=stagedScheduler(null),c=f.context,handlers=installStagedIPC(f);
 const senderA={},senderB={},token=c.latestClient.party.key,replace=handlers.get('revoke-staged-configuration'),stage=handlers.get('stage-selection');
 const stageValue={champion:'Nami',role:'support',kind:'hero',intent:'configure',lobbyContext:token};
 const first=replace({lobbyContext:token,replace:true});
 const gate=Promise.withResolvers(),entered=Promise.withResolvers(),save=c.saveCurrentState;
 if(pendingWrite)c.saveCurrentState=async(update,exclude,onCommitted)=>{
  const snapshot=update(structuredClone(c.state));entered.resolve();await gate.promise;
  c.state=snapshot;onCommitted?.(c.state);
 };
 const firstStage=stage({...stageValue,lobbyActionRevision:first.lobbyActionRevision},{sender:senderA});
 if(pendingWrite)await entered.promise;else await firstStage;
 const before=c.selectionWriteRevision;
 assert.throws(()=>replace({lobbyContext:'old-party',replace:true}),/组队已变化/);
 assert.equal(c.selectionWriteRevision,before);
 const second=replace({lobbyContext:token,replace:true});
 assert.equal(second.preselection?.champion,pendingWrite?undefined:'Nami');
 if(pendingWrite){gate.resolve();await firstStage;c.saveCurrentState=save;}
 assert.equal(c.stagedSourceBinding?.authorization??null,null);
 c.latestClient.phase='ChampSelect';await f.run();
 assert.equal(f.writes.length,0);assert.equal(f.hovers.length,0);
 c.latestClient.phase='Lobby';
 await assert.rejects(stage({...stageValue,lobbyActionRevision:first.lobbyActionRevision},{sender:senderA}),/组队已变化/);
 const laneValue={role:'mid',champion:second.preselection?.champion??null,kind:second.preselection?'hero':'position',claimPosition:true,intent:'preselect',lobbyContext:token,lobbyActionRevision:second.lobbyActionRevision};
 await stage(laneValue,{sender:senderB});
 c.latestClient.phase='ChampSelect';
 const applying=f.run();await f.started;f.release();await applying;
 assert.equal(f.writes.length,0);assert.equal(f.hovers.length,1);
 assert.equal(f.hovers[0].role,'mid');assert.equal(f.hovers[0].claimPosition,true);
});

test('RB-00C a failed draft lane claim revokes the lobby configuration while eligibility is pending',async()=>{
 const prepareClient=(options,control)=>prepareClientSelection(options,{...control,...transport});
 const f=stagedScheduler(null,{prepareClient}),c=f.context,handlers=installStagedIPC(f),client=c.latestClient,sender={};
 const prepareIPC=mainSource.slice(mainSource.indexOf(" guard('prepare-selection',"),mainSource.indexOf(" guard('copy',"));
 const writerSource=mainSource.slice(mainSource.indexOf(' let heroWriter=null;'),mainSource.indexOf(" guard('prepare-selection',"));
 const rememberHover=mainSource.slice(mainSource.indexOf(' async function rememberSelectionHover('),mainSource.indexOf(' const stagedPartyIdentity='));
 const own=client.session.myTeam[0],action={id:4,type:'pick',actorCellId:0,championId:0,completed:false,isInProgress:true},writes=[];
 const pages=[{id:2,current:false,isEditable:false},{id:55,current:true,isEditable:true}];
 const transport={discover:async()=>({port:1234}),request:async(_auth,route,method='GET',body)=>{
  if(method!=='GET')writes.push({route,method,body});
  if(route==='/lol-gameflow/v1/gameflow-phase')return client.phase;
  if(route==='/lol-gameflow/v1/session')return {gameData:{gameId:101,mapId:11,queue:{id:430,gameMode:'CLASSIC'}}};
  if(route==='/lol-champ-select/v1/session')return {...structuredClone(client.session),actions:[[structuredClone(action)]],timer:{phase:'PLANNING'},bans:{myTeamBans:[],theirTeamBans:[]}};
  if(route.endsWith('/pickable-champion-ids'))return [hero('Nami').key];
  if(route.endsWith('/disabled-champion-ids'))return [];
  if(route.endsWith('/actions/4')&&method==='PATCH'){
   if(!Array.isArray(client.eligibility.disabled))throw Error('模拟预选失败');
   action.championId=own.championPickIntent=body.championId;return;
  }
  if(route==='/lol-perks/v1/pages'&&method==='GET')return structuredClone(pages);
  if(route==='/lol-perks/v1/pages/55'&&method==='PUT'){Object.assign(pages[1],body);return;}
  if(route.endsWith('/my-selection')){if(method==='PATCH')Object.assign(own,body);return {spell1Id:own.spell1Id,spell2Id:own.spell2Id};}
  throw Error('Unexpected mock route '+method+' '+route);
 },writeItems:async({itemSet})=>{writes.push({route:'equipment',method:'WRITE',body:itemSet});return {title:itemSet.title};}};
 Object.assign(c,{createHexSelectionQueue,clientPreparationService:{validateClientPreparation,prepareClientSelection:prepareClient},notifyClientWriteDone(){},finishPreparation:()=>({revision:1}),
  helper:{active:()=>false,captureSelection:()=>({writer:'mock-client',isCurrent:()=>true})}});
 vm.runInContext(rememberHover+(writerSource+prepareIPC).replaceAll("await import('../services/client-preparation.mjs')","clientPreparationService"),c);
 await handlers.get('stage-selection')({role:'support',champion:'Nami',kind:'hero',intent:'configure',selection:{id:'Nami',role:'support',mode:'rift'}},{sender});
 const staged=structuredClone(c.state.draft.preselection),eligibility=client.eligibility;
 client.phase='ChampSelect';client.eligibility={...eligibility,disabled:null};
 await f.run();
 assert.equal(c.state.draft.preselection.attemptedGameId,undefined);
 assert.equal(f.writes.length,0);
 const claim={champion:'Nami',role:'mid',mode:'rift',sessionGameId:'101',context:runeWriteContext(client),preselectOnly:true,claimPosition:true};
 const prepare=handlers.get('prepare-selection');
 await assert.rejects(prepare({...claim,sessionGameId:'102',context:{...claim.context,gameId:'102'}},{sender}),/选人会话已变化/);
 assert.equal(c.stagedSourceBinding.authorization.intent.champion,'Nami');
 assert.deepEqual(writes,[]);
 const attempt=await prepare(claim,{sender});
 assert.equal(attempt.steps.hover.status,'failed');
 assert.match(attempt.steps.hover.message,/模拟预选失败/);
 assert.deepEqual(writes,[{route:'/lol-champ-select/v1/session/actions/4',method:'PATCH',body:{championId:hero('Nami').key,completed:false}}]);
 assert.deepEqual(structuredClone(c.state.draft.preselection),staged);
 client.eligibility=eligibility;
 f.release();
 await f.run();
 const configurations=f.writes.map(({role,page,summoners,itemSet})=>({role,perks:page?.selectedPerkIds.length,summoners,items:!!itemSet}));
 assert.deepEqual({configurations,routes:writes.map(({route})=>route)},{configurations:[],routes:['/lol-champ-select/v1/session/actions/4']});
 assert.deepEqual(pages,[{id:2,current:false,isEditable:false},{id:55,current:true,isEditable:true}]);
 assert.deepEqual(structuredClone(c.state.draft.preselection),staged);
 assert.equal(c.state.ownedPageId,55);
});

test('RB-00C main sends one hover-only request and publishes and persists the confirmed claim',async()=>{
 const prepareIPC=mainSource.slice(mainSource.indexOf(" guard('prepare-selection',"),mainSource.indexOf(" guard('copy',"));
 const rememberHover=mainSource.slice(mainSource.indexOf(' async function rememberSelectionHover('),mainSource.indexOf(' const stagedPartyIdentity='));
 const current=client(),requests=[],events=[],clientPreparationService={validateClientPreparation},position={id:'Nami',role:'support'};
 const context=vm.createContext({clientPreparationService,data,latestClient:current,state:{draft:{},ownedPageId:55},stagedSourceBinding:null,selectionWriteRevision:0,applyingRunes:false,importingItemSet:false,stagedLobbyActionRevision:9,rendererLobbyContext:()=> 'same-party-token',
  guard:(_channel,fn)=>{context.prepare=fn;},publicClientGameId,preservePreparationResult,notifyClientWriteDone(){},
  saveCurrentState:async update=>{context.state=update(context.state);},beginPreparation:(_kind,event)=>{events.push(event);return event;},
  finishPreparation:(_operation,event)=>{events.push(event);return {revision:events.length};},status:async()=>{},
  selectHeroOnly:async(value,{isCurrent})=>{
   assert(isCurrent());requests.push(value);current.session.myTeam[0].championPickIntent=value.championId;
   return {complete:true,preselectOnly:true,steps:{hover:{status:'done'},runes:{status:'skipped'},spells:{status:'skipped'},items:{status:'skipped'}}};
  }});
 vm.runInContext(rememberHover+prepareIPC.replaceAll("await import('../services/client-preparation.mjs')","clientPreparationService"),context);
 const payload={champion:position.id,role:position.role,mode:'rift',sessionGameId:'101',context:runeWriteContext(current)};
 const configured=clientPreparationPlan(data,{selection:{...position,mode:'rift'},build:getBuild(hero(position.id),position.role,data)});
 await assert.rejects(context.prepare({...configured.value,...payload},{sender:{}}),/明确点击应用配置/);
 const earlier={lobbyContext:'same-party-token',lobbyActionRevision:8};
 await assert.rejects(context.prepare({...payload,...earlier,preselectOnly:true},{sender:{}}),/组队已变化/);
 await assert.rejects(context.prepare({...configured.value,...payload,...earlier,intent:'configure'},{sender:{}}),/组队已变化/);
 assert.equal(requests.length,0);
 const result=await context.prepare({...payload,preselectOnly:true,claimPosition:true},{sender:{}});
 assert.equal(requests.length,1);assert.equal(result.complete,true);assert.equal(result.preparationRevision,2);
 assert.equal(events[0].value.claimPosition,true);assert.equal(events[1].result.steps.runes.status,'skipped');
 assert.equal(context.state.ownedPageId,55);
 assert.deepEqual(restoredRoleClaim(context.state.draft.preselection,current,data.champions),{gameId:'101',cellId:0,championId:hero(position.id).key,role:position.role,pending:false});
});

test('only an explicitly staged hero prepares the complete configuration once',async()=>{
 const scheduler=stagedScheduler('hero'),pending=scheduler.run();await scheduler.started;scheduler.release();await pending;
 assert.equal(scheduler.writes.length,1);assert.equal(scheduler.writes[0].preselectOnly,false);assert.equal(scheduler.writes[0].page.selectedPerkIds.length,9);
 assert.equal(scheduler.context.state.ownedPageId,44);assert.equal(scheduler.context.state.preparations[0].id,'Nami');
 assert.equal(scheduler.context.appliedGuideSelection.selection.id,'Nami');
 await scheduler.run();assert.equal(scheduler.writes.length,1);
 assert.equal(restoredRoleClaim({kind:'hero',role:'support',champion:'Nami',attemptedGameId:'101',hoveredCellId:0},client(),data.champions),null);
});

test('a hero intent requires an actual hero and validates a whole configuration against it',()=>{
 assert.throws(()=>validatePregameIntent({role:'mid',champion:null,kind:'hero'}),/选择预选英雄/);
 assert.throws(()=>validatePregameIntent({role:'mid',champion:'Ahri',kind:'hero',selection:{id:'Lux',role:'mid',mode:'rift'}}),/不一致/);
});

test('a deferred hero keeps successful client steps when saving its local configuration fails',async()=>{
 const scheduler=stagedScheduler('hero',{saveFailsAfterDispatch:true}),pending=scheduler.run();await scheduler.started;scheduler.release();await pending;
 assert.equal(scheduler.writes.length,1);assert.equal(scheduler.events.at(-1).result.complete,true);
 assert.equal(scheduler.events.at(-1).result.steps.runes.status,'done');assert.match(scheduler.events.at(-1).result.followUpError,/mock disk unavailable/);
 assert.equal(vm.runInContext('ownedRunePage()',scheduler.context),44,'Retain confirmed ownership for the next click while settings are unavailable');
});

test('the standalone rune click remembers a partial save and only broadcasts confirmed selection',async()=>{
 const current=client(),page=getBuild(hero('Nami'),'support',data).runePage,events=[],notices=[],writes=[];
 const runeHandler=mainSource.slice(mainSource.indexOf(" guard('apply-runes',"),mainSource.indexOf(' const {createHexSelectionQueue}='));
 const partial={complete:false,savedPageId:12,selected:false,name:'开黑搭子 · 推荐',message:'符文已保存，但客户端未确认选用该页'};
 const success={complete:true,savedPageId:12,pageId:12,selected:true,name:partial.name};
 const context=vm.createContext({state:{ownedPageId:null,preferences:{}},data,applyingRunes:false,importingItemSet:false,validateRuneWriteContext,
  guard:(_name,fn)=>{context.apply=fn;},helper:{active:()=>false},beginPreparation:()=>({}),finishPreparation:(_operation,event)=>{events.push(event);return {revision:events.length};},
  preservePreparationResult,saveCurrentState:async update=>{context.state=update(context.state);},status:async()=>{},broadcastChampSelectNotice:async(_notice,binding)=>{notices.push(binding);},
  lcu:{writeRunePage:async value=>{writes.push(value);return writes.length===1?partial:success;}}});
 vm.runInContext(savedRunePageSource+runeHandler.replace("await import('../src/core/rune-context.mjs')","({validateRuneWriteContext: globalThis.validateRuneWriteContext})"),context);
 const result=await context.apply(page,runeWriteContext(current),{});assert.equal(result.complete,false);assert.equal(result.savedPageId,12);assert.equal(context.state.ownedPageId,12);assert.equal(notices.length,0);
 const next=await context.apply(page,runeWriteContext(current),{});assert.equal(next.selected,true);assert.equal(writes[1].ownedPageId,12);assert.equal(notices[0].pageId,12);
});
