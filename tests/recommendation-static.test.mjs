import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendationKey} from '../src/core/preparation.mjs';
import {recommendationConditionsKey} from '../src/core/recommendation-input.mjs';

test('ranked frozen and effective conditions share static normalization across stable synchronization',()=>{
 const ref={champion:'Ashe',role:'bottom',runeSamples:123,rankedStatistics:{games:10},matchups:['x'.repeat(1500000)]};
 const input={staticRevision:1,builds:{Ashe:ref},rankedDraft:{ranked:true,queue:420,enemies:[]},catalog:{links:[{id:'a'}],linkReviews:{}},catalogStatus:{},sourceRoles:[ref],linkReviewContext:{status:{a:true}},pairStatistics:{revision:1}};
 const before=recommendationKey(input);
 assert.ok(before.length<2048);
 const stringify=JSON.stringify,values=Object.values;
 let scans=0,big=0;
 try{
  Object.values=value=>{if(value===input.builds)scans++;return values(value);};
  JSON.stringify=(value,...args)=>{const encoded=stringify(value,...args);if(encoded?.length>100000)big++;return encoded;};
  for(let i=0;i<4;i++){
   const next={...input,linkReviewContext:{...input.linkReviewContext}};
   assert.equal(recommendationKey(next),before);recommendationConditionsKey(next);
  }
 }finally{JSON.stringify=stringify;Object.values=values;}
 assert.deepEqual({scans,big},{scans:0,big:0});
 for(const changed of [{catalogStatus:{a:'invalid'}},{linkReviewContext:{status:{a:false}}},{sourceRoles:[]},{builds:{other:{...ref,runeSamples:1}}},{catalog:{links:[]}},{pairStatistics:{revision:2}},{buildSource:{region:'kr'}},{randomSeed:'different'},{familiarityRevision:2}]){
  assert.notEqual(recommendationKey({...input,...changed}),before);
 }
 const initial=recommendationKey(input);ref.rankedStatistics.games++;
 assert.notEqual(recommendationKey({...input,staticRevision:2}),initial);
 const unmanaged={...input,staticRevision:undefined},key=recommendationKey(unmanaged);
 ref.rankedStatistics.games++;assert.notEqual(recommendationKey(unmanaged),key);
});

test('worker-owned pair index is reused only for matching snapshot and source',async()=>{
 const {createRecommendationResources,createRecommendationSearch,createSlots}=await import('../src/core/recommend.mjs');
 const {default:game}=await import('../data/game.json',{with:{type:'json'}});
 let reads=0;const pairStatistics=Object.freeze({get snapshots(){reads++;return [];}});
 const input={scope:'bot',champions:game.champions,patch:game.patch,pairStatistics,buildSource:{region:'global',tier:'emerald_plus'},
  slots:createSlots().map(s=>({...s,party:['bottom','support'].includes(s.role)})),
  rolePools:{bottom:{mode:'only',heroes:['Jinx']},support:{mode:'only',heroes:['Braum']}}};
 const resources=createRecommendationResources(input,{workerSnapshot:true});
 const run=options=>createRecommendationSearch(options,resources).advance({limit:2}).rows;
 const first=run(input);assert.ok(first.length);assert.equal(reads,1);
 assert.deepEqual(run({...input,buildSource:{...input.buildSource}}),first);assert.equal(reads,1);
 run({...input,buildSource:{region:'kr',tier:'emerald_plus'}});assert.equal(reads,2);
});
test('managed Hex aggregates are immutable and invalidate on source or roster replacement',async()=>{
 const {currentHexAugmentStatistics:stats,currentHexChampionStatistics:heroes,manageHexStatistics}=await import('../src/core/hex-current-statistics.mjs');
 const {default:game}=await import('../data/game.json',{with:{type:'json'}});
 const id=game.augments.find(a=>a.catalogEnabled!==false).id;
 const row={id,rarity:'Gold',games:100,withheld:false,winRate:57,baselineWinRate:51,pickRate:22};
 const data={...game,champions:[{id:'Ahri'}],augments:[{id,name:'Sample'}],hexBuilds:{Ahri:{augmentStats:{schema:1,champion:'Ahri',patch:game.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com/champions/ahri?patch='+game.patch,fetchedAt:'2026-12-03T10:00:00Z',rows:[row]}}}};
 const before=stats(data);assert.ok(before);manageHexStatistics(data);
 const a=stats(data),b=heroes(data);assert.deepEqual(a,before);assert.equal(stats({...data}),a);assert.equal(heroes({...data}),b);
 assert.throws(()=>{row.winRate=5;},TypeError);assert.throws(()=>{a.rows[0].games=1;},TypeError);
 assert.equal(stats({...data,champions:[]}),null);assert.equal(stats({...data,augmentError:'failed'}),null);
 const other=structuredClone(data);other.hexBuilds.Ahri.augmentStats.rows[0].games=500;
 assert.equal(stats(other).rows[0].games,500);other.hexBuilds.Ahri.augmentStats.rows[0].games=600;
 assert.equal(stats(other).rows[0].games,600);
});
