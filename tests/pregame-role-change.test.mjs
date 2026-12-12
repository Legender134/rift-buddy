import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createSlots,mergeClientSession} from '../src/core/recommend.mjs';
import {draftRoleOwnedByOther,localDraftPosition,moveChampion,unassignedPublicPicks} from '../src/core/draft.mjs';
import {movePartyMark} from '../src/core/party-range.mjs';
import {currentPlayerSelection} from '../src/core/guide.mjs';
import {localPickLocked} from '../src/core/draft-intents.mjs';
import {ROLES} from '../src/core/rules.mjs';
import {pregameHeroRoleChange,pregameLobbyContext,validatePregameIntent} from '../src/core/pregame-intent.mjs';
import {rankedDraftPolicy} from '../src/core/ranked-draft.mjs';
import {heroClickSelection} from '../src/core/configuration-choices.mjs';
import {CONFIGURATION_FIELDS} from '../src/core/preparation.mjs';
import {canonicalJSON} from '../src/core/content-fingerprint.mjs';

const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const stage=source.slice(source.includes('let pregameIntentRevision=')?source.indexOf('let pregameIntentRevision='):source.indexOf('async function stagePregameIntent('),source.indexOf('\nfunction setCompanionRole(',source.indexOf('async function stagePregameIntent(')));
const intent=()=>({role:'mid',champion:'Lux',kind:'hero',selection:{id:'Lux',role:'mid',mode:'rift',runeId:'old-mid-runes',comboId:'old-combo',customRunePage:{selectedPerkIds:[1]},summonerIds:['old']},selectionFields:['runeId','comboId'],catalogChoiceToken:'old-choice'});
const client=()=>({connected:true,phase:'Lobby',mode:{id:'rift'},game:{queueId:430,gameId:0},own:{puuid:'isolated-own'},party:{status:'lobby',lobbyCount:2,members:[{local:true,displayName:'本人'},{displayName:'队友'}]}});

for(const manual of [false,true])test(`the live own-role dropdown preserves a ${manual?'manual':'client-assigned'} lane on conflict`,async()=>{
 const {champions}=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url),'utf8'));
 const session={localPlayerCellId:0,myTeam:[
  {cellId:0,championId:81,assignedPosition:'BOTTOM',pickState:'selecting'},
  {cellId:1,championId:103,assignedPosition:'MIDDLE',pickState:'locked'}
 ]};
 const initial=mergeClientSession(createSlots(),session,champions).slots;
 const previousRole=manual?'support':'bottom';
 const roster=manual?moveChampion(initial,'bottom',previousRole):initial;
 const choices=[];
 const context=vm.createContext({client:{...client(),phase:'ChampSelect',session},data:{champions},saved:{draft:{}},slots:roster,
  ROLES,draftRoleOwnedByOther,localDraftPosition,moveChampion,currentPlayerSelection,movePartyMark,unassignedPublicPicks,localPickLocked,
  pregamePhase:()=>false,overlay:{firstElementChild:null},clientPreparing:false,runeApplying:false,itemSetPending:false,
  soloRole:previousRole,companionPreview:null,pendingIntentPreparation:null,unassigned:[],
  invalidate:()=>{},claimPosition:async role=>choices.push(role),revokeDraftConfiguration:async()=>{},
  taskOwnRole:()=>context.currentLocalPosition().role});
 vm.runInContext(source.slice(source.indexOf('async function changeOwnRole('),source.indexOf('function changeConfigurationRole('))+
  source.slice(source.indexOf('function currentLocalPosition('),source.indexOf('function publicDraftOptions(')),context);
 await context.changeOwnRole('mid',{claim:true});
 assert.deepEqual(context.slots,roster);
 assert.deepEqual({...context.saved.draft.playerPosition},{role:'mid',cellId:0});
 assert.equal(context.currentLocalPosition().role,previousRole);
 assert.match(context.draftPositionNotice(),/冲突/);
 assert.deepEqual(choices,[]);
 context.slots=mergeClientSession(context.slots,session,champions,{playerPosition:context.saved.draft.playerPosition}).slots;
 assert.equal(context.slots.find(s=>s.role==='mid').champion,'Ahri');
 assert.equal(context.slots.find(s=>s.role===previousRole).champion,'Ezreal');
 assert.equal(!!context.slots.find(s=>s.role===previousRole).manualPosition,manual);
 assert.match(context.draftPositionNotice(),/冲突/);
});

test('only a role-only edit of the same unconsumed lobby hero is eligible for retention',()=>{
 const original=intent(),current=client(),captured=pregameHeroRoleChange({role:'support'},original,current);assert.equal(captured.champion,'Lux');assert.equal(captured.role,'support');
 for(const [change,prior,value] of [
  [{role:'support',champion:null},original,current],[{role:'support',kind:'position'},original,current],[{role:''},original,current],
  [{role:'support'},{...original,kind:'position'},current],[{role:'support'},{...original,attemptedGameId:'101'},current],
  [{role:'support'},original,{...current,connected:false}],[{role:'support'},original,{...current,phase:'ChampSelect'}],
  [{role:'support'},original,{...current,mode:{id:'hex'}}],[{role:'support'},original,{...current,game:{queueId:420}}],
 ])assert.equal(pregameHeroRoleChange(change,prior,value),null);
 assert.equal(pregameHeroRoleChange({role:'support'},structuredClone(original),{...current,phase:'Matchmaking'}).stamp,captured.stamp);
 for(const [prior,value] of [[{...original,champion:'Ahri'},current],[{...original,attemptedGameId:'101'},current],[original,{...current,game:{...current.game,gameId:102}}],[original,{...current,party:{...current.party,key:'another-lobby'}}]])assert.notEqual(pregameHeroRoleChange({role:'support'},prior,value)?.stamp,captured.stamp);
});

function fixture(){
 const requests=[],effects={accepted:[],closed:0,painted:0},data={buildSource:{region:'global',tier:'emerald_plus'}},context=vm.createContext({client:client(),saved:{draft:{preselection:intent()}},data,
  pendingBuildSourceEpoch:null,buildSourceEpoch:0,stateRevision:0,saveChain:Promise.resolve(),pregameHeroRoleChange,pregameLobbyContext,canonicalJSON,rankedDraftPolicy,heroClickSelection,CONFIGURATION_FIELDS,structuredClone,
  sync:async()=>{},api:{stageSelection:async value=>{requests.push(structuredClone(value));return {}; }},selectionReviewStamp:selection=>'review:'+selection.id+':'+selection.role,
  pendingReviewChanged:()=>false,queueCompanionRecommendation(){},closeOverlay(){effects.closed++;context.overlay.firstElementChild=null;},render(){effects.painted++;},acceptSavedState(value,revision){effects.accepted.push(revision);context.saved=value;context.stateRevision=revision;},
  route:'draft',windowLayout:{docked:false},overlay:{firstElementChild:null},companionPreview:null,companionTab:'plan'});
 vm.runInContext(stage,context);return {context,requests,effects,run:change=>context.stagePregameIntent(change),publish(value,revision){if(revision>context.stateRevision){context.saved=value;context.stateRevision=revision;}}};
}

test('changing only the staged role keeps the hero and local defaults without configuration authorization',async()=>{
 const f=fixture();await f.run({role:'support'});assert.equal(f.requests.length,1);const request=f.requests[0];
 assert.equal(request.champion,'Lux');assert.equal(request.role,'support');assert.equal(request.kind,'hero');
 assert.deepEqual(request.selection,heroClickSelection(f.context.data,{id:'Lux',role:'support',mode:'rift'}));
 assert.deepEqual(request.selectionFields,[...CONFIGURATION_FIELDS]);assert.equal(request.catalogChoiceToken,undefined);assert.equal(request.reviewStamp,'review:Lux:support');
 assert.equal(request.intent,'preselect');assert.equal(request.claimPosition,true);
 assert.equal(validatePregameIntent(request).selection.role,'support');
});

for(const boundary of ['sync','save'])test(`RB-00C preserves only the staged hero's lane claim when the same party enters selection during ${boundary}`,async()=>{
 const f=fixture(),gate=Promise.withResolvers(),entered=Promise.withResolvers(),calls=[];
 f.context.client.lobbyContext='verified-local-party';
 f.context.api.revokeStagedConfiguration=async expected=>{calls.push(['revoke',expected.preselection.champion]);return {beforeDispatch:true};};
 f.context.setCompanionRole=role=>calls.push(['lane',role]);
 f.context.localPickLocked=()=>false;
 f.context.claimPosition=async(role,hero)=>calls.push(['hover',role,hero]);
 f.context.prepareHeroClick=async()=>assert.fail('Changing lane has no configuration authorization');
 f.context.sync=async()=>{entered.resolve();if(boundary==='sync')await gate.promise;};
 if(boundary==='save')f.context.saveChain=gate.promise;
 const pending=f.run({role:'support'});await entered.promise;
 assert.deepEqual(calls,[['revoke','Lux']]);
 f.context.client.phase='ChampSelect';f.context.client.game.gameId=101;
 if(boundary==='sync')f.context.saved.draft.preselection={...f.context.saved.draft.preselection,attemptedGameId:'101'};
 gate.resolve();await pending;
 assert.deepEqual(calls,[['revoke','Lux'],['lane','support'],['hover','support','Lux']]);
 assert.equal(f.requests.length,0);
});

test('RB-00C refuses the phase transition after confirmed party ownership changes',async()=>{
 const f=fixture();f.context.client.lobbyContext='previous-verified-party';
 f.context.sync=async()=>{f.context.client.phase='ChampSelect';f.context.client.lobbyContext='new-verified-party';};
 f.context.claimPosition=()=>assert.fail('No hover belongs to the new party');
 await assert.rejects(f.run({role:'support'}),/组队已变化/);
 assert.equal(f.requests.length,0);
});

test('RB-00C a stale second window revokes by lobby before syncing and keeps the committed hero',async()=>{
 const f=fixture(),calls=[];
 f.context.client.lobbyContext='same-party-token';
 delete f.context.saved.draft.preselection;
 f.context.api.revokeStagedConfiguration=async request=>{
  calls.push('revoke');
  assert.equal(request.lobbyContext,'same-party-token');
  assert.equal(request.replace,true);
  assert.equal(request.preselection,undefined);
  return {beforeDispatch:true,preselection:intent(),stateRevision:4,lobbyActionRevision:9};
 };
 f.context.sync=async()=>calls.push('sync');
 await f.run({role:'support'});
 assert.deepEqual(calls,['revoke','sync']);
 assert.equal(f.requests.length,1);
 assert.equal(f.requests[0].lobbyActionRevision,9);
 assert.equal(f.requests[0].champion,'Lux');
 assert.equal(f.requests[0].claimPosition,true);
 assert.equal(f.requests[0].intent,'preselect');
});

test('RB-00C a staged configuration entering selection carries the lobby action to the client guards',async()=>{
 const f=fixture(),calls=[];
 f.context.client.lobbyContext='same-party-token';
 f.context.api.revokeStagedConfiguration=async()=>({lobbyActionRevision:9});
 f.context.sync=async()=>{f.context.client.phase='ChampSelect';};
 f.context.prepareHeroClick=async(...args)=>calls.push(structuredClone(args));
 await f.run({role:'mid',champion:'Lux',intent:'configure'});
 assert.deepEqual(calls,[[{id:'Lux',role:'mid',mode:'rift'},null,false,null,{explicit:true,preserveConfiguration:false,lobbyAction:{lobbyContext:'same-party-token',lobbyActionRevision:9}}]]);
});

for(const boundary of ['sync','save'])for(const newer of ['hero','source','cancel','consumed','game','mode','ranked','party','phase','offline'])test(`a newer ${newer} at the ${boundary} boundary cannot replay the old hero`,async()=>{
 const f=fixture(),gate=Promise.withResolvers();let entered;
 const started=new Promise(resolve=>{entered=resolve;});
 if(boundary==='sync')f.context.sync=async()=>{entered();await gate.promise;};else{f.context.sync=async()=>{entered();};f.context.saveChain=gate.promise;}
 const running=f.run({role:'support'});await started;
 if(newer==='hero')f.context.saved.draft.preselection={...intent(),champion:'Ahri'};
 else if(newer==='source'){f.context.buildSourceEpoch++;f.context.data.buildSource={region:'kr',tier:'emerald_plus'};}
 else if(newer==='cancel')f.context.saved.draft.preselection={role:'mid',champion:null,kind:'position'};
 else if(newer==='consumed')f.context.saved.draft.preselection={...intent(),attemptedGameId:'101'};
 else if(newer==='game')f.context.client.game.gameId=102;
 else if(newer==='mode')f.context.client.mode.id='hex';
 else if(newer==='ranked')f.context.client.game.queueId=420;
 else if(newer==='phase')f.context.client.phase='ChampSelect';
 else if(newer==='offline')f.context.client.connected=false;
 else f.context.client.party.key='new-party';
 gate.resolve();await assert.rejects(running,/预选|组队|选人/);assert.equal(f.requests.length,0);
});

for(const boundary of ['sync','save'])for(const finalRole of ['bottom','mid'])test(`two actual lane edits sharing the ${boundary} wait keep the hero in the latest ${finalRole} role`,async()=>{
 const f=fixture(),gate=Promise.withResolvers();f.context[boundary==='sync'?'sync':'saveChain']=boundary==='sync'?()=>gate.promise:gate.promise;
 const first=f.run({role:'support'}),latest=f.run({role:finalRole});await Promise.resolve();gate.resolve();
 const settled=await Promise.allSettled([first,latest]);assert(settled.every(result=>result.status==='fulfilled'));assert.deepEqual(f.requests.map(request=>request.role),[finalRole]);assert.equal(f.requests[0].champion,'Lux');
});

function receipt(request,revision){return {state:{draft:{preselection:{role:request.role,champion:request.champion,kind:request.kind,selection:request.selection,selectionFields:request.selectionFields,reviewStamp:request.reviewStamp,buildSource:request.buildSource}}},revision};}

for(const destination of ['modal','route','game','source','external'])test(`a pending stage reply respects a newer ${destination} without repainting it`,async()=>{
 const f=fixture(),gate=Promise.withResolvers(),entered=Promise.withResolvers();let reply;
 f.context.api.stageSelection=async request=>{f.requests.push(structuredClone(request));reply=receipt(request,11);entered.resolve();return gate.promise;};
 const running=f.run({role:'support'});await entered.promise;
 if(destination==='modal')f.context.overlay.firstElementChild={kind:'theme',draft:'keep'};else if(destination==='route')f.context.route='settings';else if(destination==='game')f.context.client.game.gameId=102;else if(destination==='source'){f.context.buildSourceEpoch++;f.context.data.buildSource={region:'kr',tier:'emerald_plus'};}else f.publish({draft:{preselection:{...intent(),champion:'Ahri'}}},20);
 const owner=f.context.overlay.firstElementChild,saved=f.context.saved;gate.resolve(reply);await running;
 assert.equal(f.context.overlay.firstElementChild,owner);assert.equal(f.context.saved,saved);assert.deepEqual(f.effects.accepted,[]);assert.equal(f.effects.closed,0);assert.equal(f.effects.painted,0);
});

for(const finalRole of ['bottom','mid'])test(`a known older local publication cannot beat latest ${finalRole} or close a new modal`,async()=>{
 const f=fixture(),gate=Promise.withResolvers(),entered=Promise.withResolvers();let older;
 f.context.api.stageSelection=async request=>{f.requests.push(structuredClone(request));if(request.role==='support'){older=receipt(request,11);entered.resolve();return gate.promise;}const latest=receipt(request,12);f.publish(latest.state,12);return latest;};
 const first=f.run({role:'support'});await entered.promise;const latest=f.run({role:finalRole});await Promise.resolve();
 f.publish(older.state,11);const modal=f.context.overlay.firstElementChild={kind:'configuration',draft:'keep'};gate.resolve(older);
 const settled=await Promise.allSettled([first,latest]);assert(settled.every(result=>result.status==='fulfilled'));assert.deepEqual(f.requests.map(request=>request.role),['support',finalRole]);assert.equal(f.context.saved.draft.preselection.role,finalRole);assert.equal(f.context.saved.draft.preselection.champion,'Lux');assert.equal(f.context.overlay.firstElementChild,modal);assert.equal(f.effects.closed,0);
});

test('a same-hero external revision is not mistaken for the older local receipt',async()=>{
 const f=fixture(),gate=Promise.withResolvers(),entered=Promise.withResolvers();let older;
 f.context.api.stageSelection=async request=>{f.requests.push(structuredClone(request));older=receipt(request,11);entered.resolve();return gate.promise;};
 const first=f.run({role:'support'});await entered.promise;const latest=f.run({role:'bottom'});
 f.publish({draft:{preselection:{...older.state.draft.preselection,selection:{...older.state.draft.preselection.selection,runeId:'external-own-choice'}}}},12);gate.resolve(older);
 const settled=await Promise.allSettled([first,latest]);assert.equal(settled[0].status,'fulfilled');assert.equal(settled[1].status,'rejected');assert.equal(f.requests.length,1);assert.equal(f.context.saved.draft.preselection.selection.runeId,'external-own-choice');
});

test('a superseded API rejection stays quiet and the latest actual lane edit can still dispatch',async()=>{
 const f=fixture(),gate=Promise.withResolvers(),entered=Promise.withResolvers();
 f.context.api.stageSelection=async request=>{f.requests.push(structuredClone(request));if(request.role==='support'){entered.resolve();return gate.promise;}return {};};
 const first=f.run({role:'support'});await entered.promise;const latest=f.run({role:'bottom'});gate.reject(Error('old isolated IPC failure'));
 const settled=await Promise.allSettled([first,latest]);assert(settled.every(result=>result.status==='fulfilled'));assert.deepEqual(f.requests.map(request=>request.role),['support','bottom']);
});

for(const mode of ['clear-hero','position-only','consumed','clear-role'])test(`${mode} keeps its existing position-only request instead of retaining the hero`,async()=>{
 const f=fixture();let change={role:'support'};
 if(mode==='clear-hero')change.champion=null;
 else if(mode==='position-only'){change.kind='position';f.context.saved.draft.preselection={role:'mid',champion:null,kind:'position'};}
 else if(mode==='consumed')f.context.saved.draft.preselection.attemptedGameId='101';
 else change={role:''};
 await f.run(change);assert.equal(f.requests.length,1);assert.equal(f.requests[0].champion,null);assert.equal(f.requests[0].kind,'position');assert.equal(f.requests[0].selection,undefined);assert.equal(f.requests[0].selectionFields,undefined);
});
