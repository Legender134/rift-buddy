/**
 * Offline audit of two cumulative Mayhem:Meta snapshots from the same patch.
 * node scripts/evaluate-hex-ranking.mjs earlier/data later/data test [trusted-checkout]
 * Optional checkout runs its own previous ranker on the EARLIER snapshot.
 * Published per-hero totals only. This is a consistency check, not a win forecast.
 */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {hexStatIndex} from '../src/core/hex-stat-index.mjs';
import {hexHeroAugmentTiers} from '../src/core/hex-augment-tiers.mjs';

const partitions=['train','valid','test','all'];
const partition=key=>key%4===0?'test':key%4===1?'valid':'train';
const percent=n=>Number((100*n).toFixed(2));
const average=xs=>xs.reduce((total,x)=>total+x,0)/xs.length;

function snapshot(root){
 const read=name=>JSON.parse(readFileSync(resolve(root,name+'.json'),'utf8'));
 return {...read('game'),abilityReference:read('abilities'),hexBuilds:read('hex-builds').entries};
}

// A rate reported to 0.01 percentage point can identify at most one integer
// count below 10,000 games. Reject ambiguous rows and impossible increments.
function wins(row){
 if(!row||row.withheld||!Number.isSafeInteger(row.games)||row.games<=0||row.games>=10000||
    !Number.isFinite(row.winRate)||row.winRate<0||row.winRate>100)return null;
 const count=Math.round(row.games*row.winRate/100);
 return Math.abs(count*100/row.games-row.winRate)<=.0050001?count:null;
}
export function incrementalResult(early,late){
 const a=wins(early),b=wins(late);
 if(a===null||b===null||early.rarity!==late.rarity||early.id!==late.id)return null;
 const games=late.games-early.games;
 if(games<=0||b<a||b-a>games)return null;
 return {games,wins:b-a};
}

export function compareHexGroup(rows){
 const samples=rows.filter(row=>row.games>=100);
 const totals={pairs:0,previous:0,current:0,weight:0,weightedPrevious:0,weightedCurrent:0};
 if(samples.length<3)return totals;
 for(const [i,a] of samples.entries())for(let j=0;j<i;j++){
  const b=samples[j],diff=a.wins*b.games-b.wins*a.games;
  // Ignore differences smaller than a single percentage point.
  if(100*Math.abs(diff)<a.games*b.games)continue;
  const weight=a.games*b.games/(a.games+b.games);
  const credit=(x,y)=>x===y?.5:Number((x-y)*diff>0);
  const previous=credit(a.previous,b.previous),current=credit(a.current,b.current);
  totals.pairs++;totals.weight+=weight;
  totals.previous+=previous;totals.current+=current;
  totals.weightedPrevious+=previous*weight;totals.weightedCurrent+=current*weight;
 }
 return totals;
}

function pairedInterval(values){
 // Resample whole heroes: pairs sharing one card are not independent.
 let state=181226;
 const sample=()=>values[Math.floor(values.length*(state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)];
 const draws=Array.from({length:4000},()=>average(values.map(sample))).sort((a,b)=>a-b);
 return [percent(draws[100]),percent(draws[3900])];
}

export function evaluateHexRanking(early,late,{split='all',reference}={}){
 if(!partitions.includes(split))throw Error('Expected train, valid, test or all');
 if(early.patch!==late.patch||early.version!==late.version)throw Error('Patch and version must match');
 const before=hexStatIndex(early),after=hexStatIndex(late);
 if(!before||!after)throw Error('Expected readable game and Mayhem:Meta build snapshots');
 const latestKeys=new Map(late.champions.map(c=>[c.id,c.key]));
 const total=compareHexGroup([]),changes=[];
 let measured=0,groups=0;
 for(const {id:hero,key} of early.champions){
  if(!Number.isSafeInteger(key)||latestKeys.get(hero)!==key||split!=='all'&&split!==partition(key))continue;
  const a=before.sources.get(hero),b=after.sources.get(hero);
  if(a?.source!=='Mayhem:Meta'||b?.source!==a.source||!a.sourceUrl||a.sourceUrl!==b.sourceUrl||
   !(Date.parse(a.fetchedAt)<Date.parse(b.fetchedAt)))continue;
  const input={data:early,hero};
  const previous=reference?.(input).byId,current=hexHeroAugmentTiers(input).byId;
  const rows=[];
  for(const [id,row] of before.heroAugmentStats.get(hero)){
   const old=before.catalog.get(id),latest=after.catalog.get(id);
   if(!old||!latest||before.disabled.has(id)||after.disabled.has(id)||old.key!==latest.key||
    old.name!==latest.name||old.description!==latest.description||old.rarity!==latest.rarity||
    old.effectSourceHash!==latest.effectSourceHash||old.tooltip?.description!==latest.tooltip?.description||
    old.descriptionStatus!==latest.descriptionStatus||
    'k'+row.rarity!==old.rarity)continue;
   const result=incrementalResult(row,after.heroAugmentStats.get(hero)?.get(id));
   if(!result||result.games<100)continue;
   const prior=reference?previous.get(id)?.score:row.winRate-row.baselineWinRate;
   const now=current.get(id)?.score;
   if(!Number.isFinite(prior)||!Number.isFinite(now))throw Error('Missing earlier score for '+hero+' #'+id);
   rows.push({...result,rarity:old.rarity,previous:prior,current:now});
  }
  let difference=0,pairs=0;
  for(const group of Object.values(Object.groupBy(rows,row=>row.rarity))){
   const score=compareHexGroup(group);
   if(!score.pairs)continue;
   measured+=group.length;groups++;
   for(const key of Object.keys(total))total[key]+=score[key];
   difference+=score.current-score.previous;pairs+=score.pairs;
  }
  if(pairs)changes.push(difference/pairs);
 }
 if(!changes.length)throw Error('No compatible later observations for this split');
 return {split,patch:early.patch,reference:reference?'previous checkout':'observed difference',
  heroes:changes.length,groups,measured,pairs:total.pairs,
  agreement:[percent(total.previous/total.pairs),percent(total.current/total.pairs)],
  sampleWeighted:[percent(total.weightedPrevious/total.weight),percent(total.weightedCurrent/total.weight)],
  improved:changes.filter(v=>v>0).length,declined:changes.filter(v=>v<0).length,
  meanChangePoints:percent(average(changes)),heroBootstrap95:pairedInterval(changes)};
}

if(import.meta.main){
 const [older,newer,split='all',checkout]=process.argv.slice(2);
 if(!older||!newer)throw Error('Expected earlier/data later/data [train|valid|test|all] [trusted-checkout]');
 const reference=checkout?(await import(pathToFileURL(resolve(checkout,'src/core/hex-augment-tiers.mjs')).href)).hexHeroAugmentTiers:null;
 if(checkout&&typeof reference!=='function')throw Error('Missing previous ranker');
 console.log(JSON.stringify(evaluateHexRanking(snapshot(older),snapshot(newer),{split,reference}),null,2));
}
