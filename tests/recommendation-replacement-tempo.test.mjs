import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import game from '../data/game.json' with {type:'json'};
import {createSlots,createRecommendationSearch,createRecommendationResources,recommend,replaceMember} from '../src/core/recommend.mjs';
import {orderRecommendationPage} from '../src/core/recommendation-policy.mjs';
import {recommendationConditionsKey} from '../src/core/recommendation-input.mjs';
import {recommendationKey} from '../src/core/preparation.mjs';

const only=(...heroes)=>({mode:'only',heroes});
const base={scope:'bot',champions:game.champions,patch:game.patch,randomSeed:'jinx',minimumFitScore:0,
 slots:createSlots().map(s=>({...s,party:['bottom','support'].includes(s.role)})),
 rolePools:{bottom:only('Jinx','Ashe'),support:only('Braum','Lulu','Nami')}};
const pick=(row,role='support')=>row.slots.find(s=>s.role===role).champion;
const live={localPlayerCellId:0,myTeam:[{cellId:0,assignedPosition:'UTILITY'},{cellId:1,assignedPosition:'BOTTOM'}]};
const original=input=>createRecommendationSearch(input).advance({limit:12}).rows.find(row=>pick(row)==='Braum'&&pick(row,'bottom')==='Jinx');

test('a one-member edit survives both client projections without locking a suggestion or filling an empty position',()=>{
 for(const clientSession of [null,live]){
  const input={...base,clientSession},row=original(input),before=structuredClone(row);
  const changed=replaceMember(row,'support',input);
  assert.deepEqual(changed.map(r=>pick(r)).sort(),['Lulu','Nami']);
  for(const r of changed){
   assert.deepEqual(r.targets,['support']);
   assert.deepEqual(r.editableTargets,row.targets);
   assert.deepEqual(r.adoptionTargets,row.targets);
   assert.deepEqual(r.slots.filter(s=>s.role!=='support'),row.slots.filter(s=>s.role!=='support'));
   assert.equal(r.slots.find(s=>s.role==='bottom').locked,false);
  }
  const second=replaceMember(changed[0],'bottom',input);
  assert.ok(second.length>0&&second.every(r=>pick(r,'bottom')==='Ashe'&&pick(r)===pick(changed[0])&&r.targets.join()==='bottom'));
  assert.ok(second.every(r=>r.adoptionTargets.join()===row.targets.join()));
  assert.deepEqual(row,before);
  assert.throws(()=>replaceMember({...row,id:'stale'},'support',input),/重新推荐/);
  assert.throws(()=>replaceMember(row,'mid',input),/只能替换/);
 }
});

test('a replacement rejects changed locks and unavailable retained heroes, including an empty third editable lane',()=>{
 const input={...base,clientSession:live},row=original(input);
 for(const [cellId,championId] of [[0,117],[1,22],[2,103]]){
  const team=[...live.myTeam,{cellId:2,assignedPosition:'MIDDLE'}].map(p=>p.cellId===cellId?{...p,championId,pickState:'locked'}:p);
  assert.throws(()=>replaceMember(row,'support',{...input,fitSession:{...live,myTeam:team}}),/已变化|锁定/);
 }
 const taken={...live,myTeam:[...live.myTeam,{cellId:2,championId:222,pickState:'locked'}]};
 for(const blocked of [{publicBans:['Jinx']},{enemy:['Jinx']},{publicPicks:['Jinx'],fitSession:taken},{eligibleByRole:{bottom:['Ashe']}}]){
  assert.throws(()=>replaceMember(row,'support',{...input,...blocked}),/禁用|选走|已变化|可选范围/);
 }
 const extended={...input,scope:'party',slots:input.slots.map(s=>({...s,party:s.party||s.role==='mid'}))};
 const withEmpty={...row,scope:'party',slots:row.slots.map(s=>({...s,party:s.party||s.role==='mid'}))};
 const changes=replaceMember(withEmpty,'support',extended);
 assert.ok(changes.length);
 for(const r of changes){assert.deepEqual(r.targets,['support']);assert.equal(pick(r,'mid'),null);}
});

test('the replacement preview adopts the whole recommendation while preserving fixed picks',async()=>{
 const source=await fs.readFile('src/app.mjs','utf8');
 const adopt=source.slice(source.indexOf('async function adoptResult('),source.indexOf('async function prepareCandidate('));
 const replace=source.slice(source.indexOf(" else if(action==='replace-member')"),source.indexOf(" else if(action==='go-draft')"));
 const use=source.slice(source.indexOf(" else if(action==='use-result')"),source.indexOf("\n",source.indexOf(" else if(action==='use-result')")));
 const lineup=base.slots.map(s=>s.role==='top'?{...s,champion:'Garen',locked:true,manualPosition:true}:s);
 const input={...base,slots:lineup,eligibleByRole:{}},row=original(input),signature=recommendationKey(input),saved={draft:{}};
 const effects=[];
 const context=vm.createContext({structuredClone,results:[row],slots:lineup,client:{connected:false},recommendationKey,
  resultDraftSignature:signature,resultsSignature:signature,recommendationRun:0,recommendationInput:()=>input,generating:false,
  calculateRecommendation:async value=>({rows:replaceMember(value.replace.result,value.replace.role,value)}),
  saved,scope:'bot',soloRole:'',clientPreparing:false,runeApplying:false,candidatePreparing:false,
  preparationGameId:()=>null,taskOwnRole:()=>'bottom',assertLoadedChoiceResult:()=>{},resultCreativePlan:()=>null,
  preservePlayerPosition:()=>{},cancelRecommendation:()=>{},closeOverlay:()=>{},render:()=>{},showResult:i=>effects.push(i),
  toast:(message,error)=>{if(error)assert.fail(message);},activeCreativePlan:null,lastTaskSelection:null,creativePlanNotice:'',draftComparing:false,
  ownTaskPreparation:()=>null,publishRoomShare:async()=>effects.push('publish'),
  companionPreview:null,companionTab:'recommend',persist:async()=>effects.push('save')});
 vm.runInContext(adopt+"\nasync function click(action,el){if(false){}"+replace+use+'}',context);
 await context.click('replace-member',{dataset:{index:'0',role:'support'}});
 const index=context.results.findIndex(result=>pick(result)==='Lulu');
 assert.ok(index>=0);
 assert.deepEqual(context.results[index].targets,['support']);
 await context.click('use-result',{dataset:{index:String(index)}});
 assert.deepEqual(context.slots.filter(s=>s.champion).map(s=>[s.role,s.champion,s.locked]),[
  ['top','Garen',true],['bottom','Jinx',true],['support','Lulu',true]
 ]);
 assert.deepEqual(effects,[0,'save','publish']);
});

const tempo={...base,minimumFitScore:60,play:{tempo:'early'},rolePools:{support:only('Lulu','Xerath')},
 slots:base.slots.map(s=>s.role==='bottom'?{...s,champion:'Jinx',locked:true}:s)};
function preference(shared,mass){
 const member={member:'anonymous',mass,usage:{sampled:7,counts:{Lulu:7}}};
 return shared?{roomFamiliarity:[member]}:{familiarityByRole:{support:member}};
}
test('a tempo fallback respects positive member weight, explicit pools and actual fit',()=>{
 const page=opts=>createRecommendationSearch({...tempo,...opts}).advance();
 const unweighted=page({});
 assert.deepEqual(unweighted.rows.map(r=>pick(r)).sort(),['Lulu','Xerath']);
 const originalFits=new Map(unweighted.rows.map(r=>[pick(r),r.recommendationFit.score]));
 for(const shared of [false,true]){
  for(const [mass,minimumFitScore] of [[.85,60],[1,60],[1,0]]){
   const p=page({...preference(shared,mass),minimumFitScore});
   const expected=mass===1?['Lulu']:['Lulu','Xerath'];
   assert.deepEqual(recommend({...tempo,...preference(shared,mass),minimumFitScore}).map(r=>pick(r)).sort(),expected);
   assert.equal(p.fallback,true);
   assert.deepEqual(p.rows.map(r=>pick(r)).sort(),expected);
   for(const r of p.rows)assert.equal(r.recommendationFit.score,originalFits.get(pick(r)));
  }
  const eligible=page({...preference(shared,.85),play:{tempo:'early'},rolePools:{support:only('Lulu','Leona')}});
  assert.equal(eligible.fallback,false);
  assert.deepEqual(eligible.rows.map(r=>pick(r)).sort(),['Leona','Lulu']);
  const unavailable=page({...preference(shared,1),publicBans:['Lulu']});
  assert.deepEqual(unavailable.rows.map(r=>pick(r)),['Xerath']);
  assert.equal(unavailable.rows[0].utility.familiar,false);
  const same=preference(shared,1);
  const member=shared?same.roomFamiliarity[0]:same.familiarityByRole.support;
  member.usage.counts={Lux:7};
  if(!shared)same.familiarityByRole.mid={...member,member:'second'};
  const collision=page({...same,scope:'party',slots:createSlots().map(s=>({...s,party:['mid','support'].includes(s.role)})),
   rolePools:{mid:only('Lux','Seraphine'),support:only('Lux','Seraphine')},minimumFitScore:0});
  assert.deepEqual(collision.rows,[]);
 }
});

test('worker prefetch retains the qualified fallback order and discards it on a preference change or a replacement',async()=>{
 const source=await fs.readFile('src/recommend-worker.mjs','utf8');
 for(const shared of [false,true]){
  const timers=[],messages=[];
  const context=vm.createContext({self:{postMessage:m=>messages.push(m)},crypto,configureCatalog(){},BUNDLED_CATALOG:{},
   createRecommendationResources,createRecommendationSearch,recommendationConditionsKey,orderRecommendationPage,replaceMember,
   setTimeout:fn=>timers.push(fn),clearTimeout(){}});
  vm.runInContext(source.replace(/^import .*;\r?\n/gm,''),context);
  const send=data=>{context.self.onmessage({data});return messages.at(-1);};
  const input={...tempo,...preference(shared,.85),rolePools:{support:only('Lulu','Nami')},limit:1};
  const first=send({requestId:1,factoryToken:1,initialize:true,factory:{champions:game.champions},input});
  assert.equal(first.search.fallback,true);assert.equal(first.search.exhausted,false);
  send({commit:first.search});send({prepareNext:first.search});timers.shift()();
  const next=send({requestId:2,factoryToken:1,input:{...input,continueSearch:true,searchHandle:first.search.handle,searchStep:1}});
  assert.equal(next.search.prepared,true);assert.equal(next.search.fallback,true);assert.equal(next.search.exhausted,true);
  assert.deepEqual([pick(first.results[0]),pick(next.results[0])].sort(),['Lulu','Nami']);
  send({commit:next.search});
  const changed=send({requestId:3,factoryToken:1,input:{...input,...preference(shared,1),continueSearch:true,searchHandle:next.search.handle,searchStep:2}});
  assert.equal(changed.search.restarted,true);assert.equal(changed.search.exhausted,true);assert.equal(pick(changed.results[0]),'Lulu');
  const edit=send({requestId:4,factoryToken:1,input:{...input,replace:{role:'support',result:first.results[0]}}});
  assert.ok(edit.results.length&&edit.results.every(r=>r.targets.join()==='support'&&pick(r)!==pick(first.results[0])));
  assert.match(send({requestId:5,resume:changed.search}).error,/过期/);
 }
});
