import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import {createSlots,createRecommendationSearch,createRecommendationResources,recommend} from '../src/core/recommend.mjs';
import {familiarityLevel,teamPreference,recommendationUtility,preferenceLineups} from '../src/core/recommendation-utility.mjs';
import {orderRecommendationPage} from '../src/core/recommendation-policy.mjs';
import {localChampionFamiliarity} from '../src/core/recommendation-familiarity.mjs';
import {roomFamiliarityContext} from '../src/core/room-familiarity.mjs';
import {createRecommendationFamiliarityState} from '../src/core/recommendation-familiarity-state.mjs';
import {recommendationConditionsKey} from '../src/core/recommendation-input.mjs';
import {recommendationKey} from '../src/core/preparation.mjs';
import {utilityNotice} from '../src/draft-result-view.mjs';
import {defaultState,validateState,mergeState,createBackup} from '../services/storage.mjs';

const slotsFor=(...roles)=>createSlots().map(s=>({...s,party:roles.includes(s.role)}));
const locked=(role,id)=>slotsFor(role).map(s=>s.role==='jungle'?{...s,locked:true,champion:id}:s);
const base={slots:locked('mid','LeeSin'),scope:'party',patch:game.patch,champions:game.champions,minimumFitScore:60,randomSeed:'track1-0'};
const profile=(hero,count=100,mass=.85)=>({member:'fixture',mass,usage:{sampled:count,counts:{[hero]:count}}});
const only=(...heroes)=>({mode:'only',heroes});
const pick=(row,role='mid')=>row.slots.find(s=>s.role===role).champion;
const page=(options={},resources)=>orderRecommendationPage(createRecommendationSearch({...base,...options},resources).advance({limit:6}).rows);

test('log history, weakest member and three preference profiles have bounded, independent influence',()=>{
 assert.equal(familiarityLevel(0,0),0);
 assert.equal(familiarityLevel(300,300),1);
 assert.ok(familiarityLevel(10,300)>.4);
 assert.equal(familiarityLevel(50,300),Math.log1p(50)/Math.log1p(300));
 assert.ok(Math.abs(teamPreference([1,1,1,1,.1])-.568)<1e-10);
 assert.ok(teamPreference(Array(5).fill(.8))>teamPreference([1,1,1,1,.1]));
 assert.equal(teamPreference([]),null);
 assert.equal(recommendationUtility(undefined,.9,.6,.4),76);
 assert.equal(recommendationUtility('balanced',.9,.6,.4),71.5);
 assert.equal(recommendationUtility('composition',.9,.6,.4),65.5);
});

test('production threshold and displayed order honor history and both pools without modifying fit',()=>{
 const strict=page({rolePools:{mid:only('Ahri')}});
 assert.equal(strict.length,1);
 for(const options of [{pool:['Ahri'],poolMode:'prefer'},{rolePools:{mid:{mode:'prefer',heroes:['Ahri']}}},
  {familiarityByRole:{mid:profile('Ahri')}},{familiarityByRole:{mid:profile('Ahri',100,1)}}]){
  const results=page(options);
  assert.equal(pick(results[0]),'Ahri');
  assert.deepEqual(results[0].recommendationFit,strict[0].recommendationFit);
  assert.ok(results.every((r,i)=>!i||r.utility.score<=results[i-1].utility.score));
 }
});

test('a genuinely low-fit preferred hero survives both search paths, with an honest warning',()=>{
 const slots=locked('support','Amumu');
 const options={...base,slots};
 for(const request of [{rolePools:{support:only('Nautilus')}},{poolMode:'only',pool:['Nautilus']},
   {poolMode:'prefer',pool:['Nautilus']},{rolePools:{support:{mode:'prefer',heroes:['Nautilus']}}},
   {familiarityByRole:{support:profile('Nautilus')}}]){
  for(const [row] of [page({...options,...request}),recommend({...options,...request})]){
   assert.equal(pick(row,'support'),'Nautilus');
   assert.ok(row.recommendationFit.score<60);
   assert.match(utilityNotice(row),/低契合备选.*缺少/);
   assert.equal(row.recommendationFit.score,row.compositionFit.score);
  }
 }
 const conflicting=slots.map(s=>s.role==='support'?{...s,champion:'Leona',locked:true,manualPosition:true}:s);
 assert.equal(page({...options,fitSlots:conflicting,rolePools:{support:only('Nautilus')}}).length,0);
 const unwanted={slots,familiarityByRole:{support:profile('Alistar',300)},poolMode:'prefer',pool:['Alistar']};
 for(const key of ['excluded','publicBans','enemy','publicPicks']){
  const result=page({...unwanted,[key]:['Alistar']});
  assert.ok(result.length&&result.every(row=>pick(row,'support')!=='Alistar'));
 }
});

test('before pruning every desired champion receives a conflict-free completion when one exists',()=>{
 const targets=['mid','support','bottom'];
 const sets={mid:['Lux','Ahri','Seraphine'],support:['Lux','Seraphine'],bottom:['Seraphine','Ashe']};
 const preferences={},candidates={};
 for(const role of targets){
  preferences[role]=new Map(sets[role].map(id=>[id,{familiar:true}]));
  candidates[role]=sets[role].map(id=>({id}));
 }
 const rows=preferenceLineups(slotsFor(...targets),targets,candidates,preferences,{});
 for(const role of targets)assert.deepEqual(new Set(rows.map(slots=>pick({slots},role))),new Set(sets[role]));
 for(const slots of rows)assert.equal(new Set(slots.filter(s=>s.champion).map(s=>s.champion)).size,3);
 const collision=createRecommendationSearch({...base,slots:slotsFor('mid','support'),
  rolePools:{mid:only('Lux'),support:only('Lux')}}).advance();
 assert.deepEqual(collision.rows,[]);
 assert.equal(collision.preferenceConflict,true);
});

test('semantic batches diversify tactics and non-requested picks, relaxing limits for a requested hero',()=>{
 const slots=slotsFor('jungle','mid'),resources=createRecommendationResources(base,{workerSnapshot:true});
 for(const seed of ['first','second','third']){
  const rows=page({slots,randomSeed:seed},resources);
  assert.equal(rows.length,6);
  assert.ok(new Set(rows.map(r=>r.compositionFit.tactic.id).filter(id=>id!=='none')).size>=3);
  for(const role of ['jungle','mid']){
   const p=rows.map(r=>r.analysis.members.find(m=>m.role===role));
   assert.ok(p.filter(m=>m.p.frontline&&m.p.engage).length<=2);
   assert.ok(p.every(m=>p.filter(n=>n.champion===m.champion).length<=2));
  }
 }
 const request={slots,rolePools:{mid:only('Ahri')}};
 const rows=page(request,resources);
 assert.equal(rows.length,6);
 assert.ok(rows.every(r=>pick(r)==='Ahri'));
 const preferred=page({slots,rolePools:{mid:{mode:'prefer',heroes:['Ahri']}}},resources);
 assert.ok(preferred.filter(r=>pick(r)==='Ahri').length>2);
});

test('only a loaded account-scoped cache follows an explicit offline position and never enters room shares',()=>{
 const state=createRecommendationFamiliarityState(),client={connected:false},slots=slotsFor('mid');
 const summary={session:'a'.repeat(32),cached:true,status:'ready',usage:profile('Ahri').usage};
 const offline={status:'offline',session:'',usage:{sampled:0,counts:{}}};
 const context={client,slots,scope:'party',ownRole:'mid',summary};
 assert.deepEqual(localChampionFamiliarity({...context,ownRole:''}),{});
 assert.deepEqual(localChampionFamiliarity({...context,summary:{...summary,cached:false}}),{});
 state.summaryForRecommendation(summary,true);
 const cached=state.summaryForRecommendation(offline,false);
 const live=roomFamiliarityContext({...context,summary:cached,room:{mode:'client',championUsage:true}});
 assert.deepEqual(live.roomFamiliarity,[]);
 const snapshot=state.read({...live,condition:live.bindingKey});
 assert.equal(pick(page(snapshot)[0]),'Ahri');
 assert.deepEqual(Object.keys(snapshot.familiarityByRole),['mid']);
 assert.equal(state.summaryForRecommendation(offline,true),offline);
 state.summaryForRecommendation({...summary,session:'b'.repeat(32),cached:false},true);
 assert.equal(state.summaryForRecommendation(offline,false),null);
 const empty=roomFamiliarityContext({...context,summary:offline});
 assert.deepEqual(state.read({...empty,condition:empty.bindingKey}).familiarityByRole,{});
});

test('old preferences default safely and changes invalidate both worker and adoption identities',()=>{
 const saved=defaultState();
 assert.equal(saved.preferences.recommendationMode,'preference');
 for(const mode of [undefined,'stale','constructor'])assert.equal(validateState({...saved,preferences:{recommendationMode:mode}}).preferences.recommendationMode,'preference');
 saved.preferences.recommendationMode='composition';
 const backup=JSON.parse(createBackup(saved));
 assert.equal(mergeState(defaultState(),backup,[]).preferences.recommendationMode,'composition');
 delete backup.preferences.recommendationMode;
 assert.equal(mergeState(saved,backup,[]).preferences.recommendationMode,'composition');
 for(const key of [recommendationKey,recommendationConditionsKey]){
  assert.notEqual(key({...base,play:{recommendationMode:'composition'}}),key({...base,play:{recommendationMode:'balanced'}}));
 }
});

test('real worker handles a sub-60 pool, mode changes, exclusions and frozen pages',async t=>{
 const replies=[];
 globalThis.self={postMessage:message=>replies.push(message)};
 t.after(()=>{delete globalThis.self;});
 await import('../src/recommend-worker.mjs');
 const send=(input,previous=null)=>{
  const requestId=replies.length+1;
  if(previous)self.onmessage({data:{commit:previous.search}});
  self.onmessage({data:{requestId,factoryToken:1,initialize:!previous,factory:{champions:game.champions},
   input:{...base,champions:game.champions,...input,...(previous?{continueSearch:true,searchHandle:previous.search.handle,searchStep:previous.search.step}:{})}}});
  const reply=replies.at(-1);
  assert.equal(reply.requestId,requestId);
  assert.equal(reply.error,undefined);
  return reply;
 };
 const input={slots:locked('support','Amumu'),poolMode:'prefer',pool:['Nautilus'],limit:6};
 const first=send(input);
 assert.equal(pick(first.results[0],'support'),'Nautilus');
 assert.ok(first.results[0].recommendationFit.score<60);
 const second=send(input,first);
 assert.equal(second.search.restarted,false);
 assert.ok(second.results.every(r=>!first.results.some(prev=>prev.id===r.id)));
 const changed=send({...input,play:{recommendationMode:'composition'}},second);
 assert.ok(changed.search.restarted);
 assert.notEqual(pick(changed.results[0],'support'),'Nautilus');
 const excluded=send({...input,excluded:['Nautilus']},changed);
 assert.ok(excluded.search.restarted);
 assert.ok(excluded.results.length&&excluded.results.every(r=>pick(r,'support')!=='Nautilus'));
 const strict=send({rolePools:{mid:only('Ahri')},familiarityByRole:{mid:profile('Ahri')}},excluded);
 assert.deepEqual(strict.results.map(r=>pick(r)),['Ahri']);
});
