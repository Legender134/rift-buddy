
import {eligibleMayhemRow} from './hex-pool-evidence.mjs';

// The publisher's baseline can differ substantially across options for the
// same hero. Use a common, games-weighted reference for fitting only. Preserve
// every reported field for source attribution and descriptive comparisons.
const effectiveGames=n=>120*n/(n+120);
const round2=n=>{
 const scaled=Math.round(n*100);
 return scaled===0?0:scaled/100;
};
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const secondMoment=(delta,n)=>delta*delta-2500/n; // subtract binomial noise in percentage points

function cohortKeys(champion,kit){
 const style=kit.build;
 const primary=kit.tags[0],range=champion.stats?.attacktype;
 return [style&&'build:'+style,primary&&'class:'+primary+':'+(range||''),kit.family&&'kit:'+kit.family].filter(Boolean);
}

function addMoment(table,i,weight,lift,second){
 const cell=table[i]??={weight:0,sum:0,second:0};
 cell.weight+=weight;
 cell.sum+=weight*lift;
 cell.second+=weight*second;
}

function population(){
 return {heroes:[],groups:new Map(),field:[],signals:[]};
}

// Source and patch boundaries are enforced before constructing these arrays.
// Only published observations participate. A missing row stays missing.
export function indexHexPriors({champions,catalog,disabled,profiles,sources,heroAugmentStats}){
 const columns=new Map(),byHero=new Map(),populations=new Map();
 for(const [id] of catalog)if(!disabled.has(id))columns.set(id,columns.size);
 const width=columns.size;
 for(const [hero,rows] of heroAugmentStats){
  const source=sources.get(hero).source;
  if(!populations.has(source))populations.set(source,population());
  const pool=populations.get(source);
  const groups=cohortKeys(champions.get(hero),profiles.get(hero)).map(key=>{
   if(!pool.groups.has(key))pool.groups.set(key,[]);
   return pool.groups.get(key);
  });
  const measured=[];
  let count=0,weighted=0;
  for(const row of rows.values()){
   if(!eligibleMayhemRow(row)||!columns.has(row.id))continue;
   const rarity=catalog.get(row.id).rarity;
   if(rarity&&rarity!=='k'+row.rarity)continue;
   measured.push(row);
   count+=row.games;
   weighted+=row.games*row.baselineWinRate;
  }
  if(!count)continue;
  const model={pool,groups,center:weighted/count,lifts:new Float64Array(width),weights:new Float64Array(width),
   signal:new Float64Array(width),support:new Float64Array(width),cache:[],neighbors:null};
  pool.heroes.push(model);
  byHero.set(hero,model);
  for(const row of measured){
   const i=columns.get(row.id),w=effectiveGames(row.games),lift=row.winRate-model.center;
   const moment=secondMoment(lift,row.games);
   model.lifts[i]=lift;
   model.weights[i]=w;
   addMoment(pool.field,i,w,lift,moment);
   for(const group of groups)addMoment(group,i,w,lift,moment);
   // Row-local values here ensure that omitting a column really omits its
   // influence on similarity, even when its count changes the hero baseline.
   const support=row.games/(row.games+500);
   const signal=support*(row.winRate-row.baselineWinRate);
   model.support[i]=support;
   model.signal[i]=signal;
   const total=pool.signals[i]??={sum:0,weight:0};
   total.sum+=signal;total.weight+=support;
  }
 }
 for(const pool of populations.values()){
  for(let i=0;i<width;i++){
   const total=pool.signals[i];
   if(!total)continue;
   const average=total.sum/(total.weight+4);
   for(const model of pool.heroes)model.signal[i]-=model.support[i]*average;
  }
 }
 return {columns,byHero};
}

// Once per requested hero, summarize how it overlaps the rest of its source.
// Dense columns make this a small, bounded dot product with no per-card scans
// of the whole catalogue. Actual decisions never enter this cache.
function neighborTotals(model){
 const {heroes}=model.pool;
 const cross=new Float64Array(heroes.length),overlap=new Float64Array(heroes.length);
 for(let j=0;j<heroes.length;j++){
  const other=heroes[j];
  if(model===other)continue;
  let product=0,shared=0;
  for(let i=0;i<model.signal.length;i++){
   product+=model.signal[i]*other.signal[i];
   shared+=model.support[i]*other.support[i];
  }
  cross[j]=product;overlap[j]=shared;
 }
 return {cross,overlap};
}

function neighborPrior(model,i,similar){
 const {heroes}=model.pool;
 const {cross,overlap}=model.neighbors??=neighborTotals(model);
 let sum=0,weight=0,strongSum=0,strongWeight=0;
 for(let j=0;j<heroes.length;j++){
  const other=heroes[j];
  if(model===other||!other.weights[i])continue;
  // Leave the current option out of BOTH similarity and overlap. A single
  // popular option cannot make two otherwise unrelated heroes neighbors.
  const product=cross[j]-model.signal[i]*other.signal[i];
  if(product<=0)continue;
  const shared=overlap[j]-model.support[i]*other.support[i];
  const affinity=product/(shared+10);
  const w=other.weights[i]*affinity;
  strongWeight+=w*affinity;
  strongSum+=w*affinity*other.lifts[i];
  weight+=w;
  sum+=w*other.lifts[i];
 }
 // Keep most weight on broadly supported patterns. A smaller, separately
 // regularized correction gives more similar heroes a voice when the wider
 // group spans several playstyles (e.g. both fighter and spellcaster).
 const blend=similar+.5*(sum-similar*weight)/(weight+120);
 return blend+.25*(strongSum-blend*strongWeight)/(strongWeight+350);
}

function estimate(model,i,row){
 const n=row.games,w=model.weights[i],lift=model.lifts[i],second=secondMoment(lift,n);
 // Remove this hero at every level. Observations in overlapping groups are
 // averaged as estimates, never added as independent samples.
 const field=model.pool.field[i],others=field.weight-w;
 const global=(field.sum-w*lift)/(others+600);
 const varianceTerm=(field.second-w*second+600*4)/(others+600);
 let similar=0,moment=0;
 for(const group of model.groups){
  const g=group[i],denom=g.weight-w+300;
  similar+=(g.sum-w*lift+300*global)/denom;
  moment+=(g.second-w*second+300*varianceTerm)/denom;
 }
 const size=model.groups.length;
 similar=size?similar/size:global;
 moment=size?moment/size:varianceTerm;
 const mean=clamp(neighborPrior(model,i,similar),-4,4);
 // An option whose benefit varies by hero warrants more local weight.
 // In a sparse field, revert continuously to the neutral single-hero prior.
 const variance=clamp(moment-similar*similar,0,16);
 const pooled=320+(10200/(8+variance)-320)*others/(others+1200);
 // A large disagreement with a well-sampled local result suggests a
 // hero-specific interaction. Relax pooling outside two conservative
 // standard errors. Tiny samples already have a large sampling error.
 const error=50*Math.sqrt(1/n+1/pooled);
 const excess=Math.max(0,Math.abs(lift-mean)/error-2);
 const strength=pooled/(1+.75*excess*excess);
 return {global:round2(global),similar:round2(similar),mean:round2(mean),
  delta:round2((n*lift+strength*mean)/(n+strength))};
}

export function hexPosterior(index,hero,row){
 if(!row||!eligibleMayhemRow(row))return null;
 const {columns,byHero}=index.priors;
 const model=byHero.get(hero),i=columns.get(row.id);
 if(!model?.weights[i]||index.heroAugmentStats.get(hero)?.get(row.id)!==row){
  // An old rarity or retired card can retain its own factual history, but
  // cannot borrow from the current pool or change other cards' priors.
  return {global:0,similar:0,mean:0,delta:round2(row.games*(row.winRate-row.baselineWinRate)/(row.games+160))};
 }
 return {...(model.cache[i]??=estimate(model,i,row))};
}
