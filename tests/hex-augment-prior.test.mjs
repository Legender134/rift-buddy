import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import hexBuilds from '../data/hex-builds.json' with {type:'json'};
import {hexPosterior,indexHexPriors} from '../src/core/hex-augment-prior.mjs';
import {evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';

const obs=(id,games,winRate,extra={})=>({
 id,games,winRate,baselineWinRate:50,pickRate:1,withheld:false,rarity:'Gold',...extra,
});

// Same class, different evidence. No on-disk patch assumptions in these priors.
function estimate(input,{otherSource=[],disabled=[]}={}){
 const champions=new Map(),catalog=new Map(),profiles=new Map(),sources=new Map(),heroAugmentStats=new Map();
 for(const [id,rows] of Object.entries(input)){
  const tags=['Marksman'];
  champions.set(id,{id,tags,stats:{attacktype:'ranged'}});
  profiles.set(id,{family:'attack',tags});
  sources.set(id,{source:otherSource.includes(id)?'AramHex':'Mayhem:Meta'});
  heroAugmentStats.set(id,new Map(rows.map(row=>[row.id,row])));
  for(const row of rows)catalog.set(row.id,{id:row.id,rarity:'kGold'});
 }
 const priors=indexHexPriors({champions,catalog,profiles,sources,disabled:new Set(disabled),heroAugmentStats});
 const index={priors,heroAugmentStats};
 return (hero='test',id=1)=>hexPosterior(index,hero,heroAugmentStats.get(hero)?.get(id));
}

test('absent or withheld observations stay unranked and never change a different hero’s prior',()=>{
 const samples={test:[obs(1,150,51)],other:[obs(1,600,55)]};
 const base=estimate(samples)();
 for(const extra of [{withheld:true},{games:0},{winRate:null},{rarity:'Prismatic'}]){
  const evaluate=estimate({...samples,hidden:[obs(1,5000,91,extra)]});
  assert.deepEqual(evaluate(),base);
  if(!extra.rarity)assert.equal(evaluate('hidden'),null);
 }
 assert.equal(estimate(samples)('test',999),null);
 assert.deepEqual(estimate({...samples,cn:[obs(1,40000,91)]},{otherSource:['cn']})(),base);
 assert.deepEqual(estimate({...samples,test:[...samples.test,obs(13,999,2,{baselineWinRate:20})]},{disabled:[13]})(),base);
});

test('a popularity spike cannot dominate several contrary peers or create evidence from a pick rate',()=>{
 const input={test:[obs(1,35,50)],popular:[obs(1,1_000_000,58)]};
 for(let i=0;i<6;i++)input['peer'+i]=[obs(1,800,47)];
 const before=estimate(input)();
 assert.ok(before.global<0&&before.mean<0&&before.mean>=-4);
 input.popular[0].pickRate=100;
 input.test[0].pickRate=0;
 assert.deepEqual(estimate(input)(),before);
});

test('shared choices favor similar heroes, independently of the evaluated observation and input order',()=>{
 const panel=direction=>Array.from({length:20},(_,i)=>obs(i+2,1200,50+(i%2?5:-5)*direction));
 const sample=(n,rate,baselineWinRate=50)=>({
  test:[obs(1,n,rate,{baselineWinRate}),...panel(1)],
  same:[obs(1,1200,55),...panel(1)],opposite:[obs(1,1200,45),...panel(-1)],
 });
 const early=sample(12,25),late=sample(4000,60,58);
 const read=estimate(early),a=read(),b=estimate(late)();
 assert.equal(a.global,0);
 assert.equal(a.similar,0);
 assert.ok(a.mean>0&&a.mean<=4);
 for(const k of ['global','similar','mean'])assert.equal(a[k],b[k],k);
 assert.ok(b.delta>a.delta);
 assert.deepEqual(estimate(Object.fromEntries(Object.entries(early).reverse().map(([h,rs])=>[h,[...rs].reverse()])))(),a);
 a.mean=100;
 assert.notEqual(read().mean,100);
 assert.equal(estimate({test:[obs(1,5,50)],same:[obs(1,1200,55)],opposite:[obs(1,1200,45)]})().mean,0);
});

test('one reporting cohort is used for calibrated lifts while factual row fields remain intact',()=>{
 const rows=[obs(1,500,52,{baselineWinRate:48}),obs(2,500,52,{baselineWinRate:54})];
 const retained=structuredClone(rows);
 const estimateRow=estimate({test:rows});
 assert.equal(estimateRow().delta,estimateRow('test',2).delta);
 assert.ok(estimateRow().delta>0&&estimateRow().delta<1);
 assert.deepEqual(rows,retained);
});

test('historical comparisons require 40 local games even when the recommendation is unambiguous',()=>{
 const hero='Jinx',base=hexBuilds.entries[hero];
 const offers=[1077,1328,1068],gold=game.augments.filter(a=>a.rarity==='kGold'&&!offers.includes(a.id)&&a.name.trim()).slice(0,12);
 const decide=n=>{
  const rows=[obs(1077,n,75),obs(1328,300,43),obs(1068,300,40),...gold.map(a=>obs(a.id,120,50))];
  const ref={...base,augmentStats:{...base.augmentStats,rows,combos:[]}};
  const data={...game,hexBuilds:{[hero]:ref}};
  return evaluateHexOffers({data,hero,offers});
 };
 const before=decide(39),after=decide(40);
 assert.equal(before.bestId,1077);
 assert.equal(after.bestId,1077);
 assert.equal(before.comparison,null);
 assert.ok(after.comparison.comparedCount>=6);
 assert.ok(Math.abs(before.cards[0].score-after.cards[0].score)<1);
});
