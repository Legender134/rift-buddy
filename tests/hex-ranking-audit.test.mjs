import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};
import {compareHexGroup,evaluateHexRanking,incrementalResult} from '../scripts/evaluate-hex-ranking.mjs';

test('only unambiguous increments of the same measured option can be evaluated',()=>{
 const early={id:1077,rarity:'Gold',games:99,winRate:50.51};
 const late={...early,games:200,winRate:53};
 assert.deepEqual(incrementalResult(early,late),{games:101,wins:56});
 for(const change of [{id:1328},{rarity:'Silver'},{games:99},{games:10000},{winRate:null},{withheld:true},
  {winRate:53.12},{winRate:80},{winRate:20},{games:NaN}]){
  assert.equal(incrementalResult(early,{...late,...change}),null);
 }
});

test('a draw scores half, and tiny future differences and samples are excluded',()=>{
 const first={games:100,wins:52,previous:4,current:1};
 const second={games:100,wins:51,previous:4,current:0};
 const third={games:200,wins:101,previous:5,current:-1};
 assert.equal(compareHexGroup([first,second,{...third,games:99}]).pairs,0);
 const result=compareHexGroup([first,second,third]);
 assert.equal(result.pairs,2);
 assert.equal(result.current,2);
 assert.equal(result.previous,.5);
 assert.equal(result.weightedCurrent,result.weight);
});

test('the later snapshot supplies only outcomes, with version, scope and chronological checks',()=>{
 const base=builds.entries.Jinx,stats=base.augmentStats;
 const ids=[1071,1077,1328];
 const snapshot=(date,rates,overrides={})=>{
  const rows=ids.map((id,i)=>({id,rarity:'Gold',games:rates?200:100,withheld:false,
   winRate:rates?.[i]??50,baselineWinRate:50,pickRate:5}));
  const augmentStats={...stats,rows,combos:[],fetchedAt:date};
  return {...game,hexBuilds:{Jinx:{...base,augmentStats}},...overrides};
 };
 const t0='2026-12-13T02:37:39.171Z',t1='2026-12-24T02:40:58.471Z';
 const early=snapshot(t0),later=snapshot(t1,[55,50,45]);
 const reference=({data,hero})=>{
  assert.equal(data,early);
  assert.equal(hero,'Jinx');
  return {byId:new Map(ids.map((id,i)=>[id,{score:3-i}]))};
 };
 const measured=evaluateHexRanking(early,later,{reference,split:'train'});
 assert.equal(measured.pairs,3);
 assert.equal(measured.agreement[0],100);
 assert.equal(evaluateHexRanking(early,snapshot(t1,[45,50,55]),{reference}).agreement[0],0);
 assert.throws(()=>evaluateHexRanking(early,later,{split:'test'}),/No compatible/);
 assert.throws(()=>evaluateHexRanking(later,early),/No compatible/);
 assert.throws(()=>evaluateHexRanking(early,{...later,version:'0'}),/match/);
 const champions=game.champions.map(c=>c.id==='Jinx'?{...c,key:999}:c);
 assert.throws(()=>evaluateHexRanking(early,{...later,champions}),/No compatible/);
 for(const change of [{description:'不同效果'},{effectSourceHash:'changed'},{tooltip:{description:'不同的触发条件'}}]){
  const augments=game.augments.map(a=>a.id===1077?{...a,...change}:a);
  assert.throws(()=>evaluateHexRanking(early,{...later,augments}),/No compatible/);
 }
});
