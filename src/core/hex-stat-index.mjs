import {validHexReference} from './gear-choices.mjs';
import {eligibleMayhemRow,hexPairKey,validHexObservations} from './hex-pool-evidence.mjs';
import {isReadableHexData,currentHexRegionalStatistics,validHexCounts} from './hex-data-current.mjs';
import {requiresHexUltimate,disablesHexUltimate} from './hex-mechanics.mjs';
import {hexCatalogDisabled} from './hex-catalog.mjs';
import {hexMechanismProfile} from './hex-mechanism-profile.mjs';

const cache=new WeakMap();
const round2=n=>Math.round(n*100)/100;

function regionalRows(stats,catalog){
 const heroes=new Map(),rows=new Map();
 for(const row of stats?.heroes||[])if(validHexCounts(row))heroes.set(row.hero,row);
 for(const row of stats?.heroAugments||[]){
  const hero=heroes.get(row?.hero),augment=catalog.get(row?.id);
  if(!hero||!augment||!validHexCounts(row)||row.games>hero.games)continue;
  if(!rows.has(row.hero))rows.set(row.hero,[]);
  rows.get(row.hero).push({id:row.id,games:row.games,winRate:100*row.wins/row.games,
   baselineWinRate:100*hero.wins/hero.games,pickRate:null,lowSample:row.lowSample,rarity:augment.rarity?.slice(1)});
 }
 return rows;
}

function addPrior(map,id,row){
 const total=map.get(id)||{games:0,sum:0};
 total.games+=row.games;
 total.sum+=row.games*(row.winRate-row.baselineWinRate);
 map.set(id,total);
}

function buildIndex(data){
 const catalog=new Map(),disabled=new Set(),profiles=new Map(),refs=new Map(),sources=new Map();
 const heroAugmentStats=new Map(),heroComboStats=new Map(),globalComboStats=new Map(),history=new Map();
 const globalAugmentPrior=new Map(),familyPrior=new Map(),pools=new Map(),poolSources=new Map();
 for(const a of data.augments){
  if(!a?.name?.trim()||catalog.has(a.id))continue;
  catalog.set(a.id,a);
  if(hexCatalogDisabled(data,a))disabled.add(a.id);
 }
 const ultimateIds=new Set([...catalog.values()].filter(a=>requiresHexUltimate(a)).map(a=>a.id));
 const sealsUltimate=disablesHexUltimate(catalog.get(1004));
 const regional=currentHexRegionalStatistics(data);
 const cn=regionalRows(regional,catalog);
 // Preserve publication order for weighted pair totals. Validate each source once,
 // including signed observations that have no accompanying equipment build.
 const champions=new Map((data.champions||[]).map(c=>[c.id,c]));
 const observed=new Map();
 for(const [hero,ref] of Object.entries(data.hexBuilds||{})){
  const champion=champions.get(hero);
  if(!champion||ref?.patch!==data.patch)continue;
  if(ref.observationsOnly){
   if(!validHexObservations(ref,hero,data.patch))continue;
  }else{
   if(!data.items||!validHexReference(ref,champion,data))continue;
   refs.set(hero,ref);
  }
  if(ref.poolEvidence){
   poolSources.set(hero,ref.poolEvidence);
   pools.set(hero,new Map(ref.poolEvidence.rows.map(r=>[r.id,r])));
  }
  if(ref.augmentStats)observed.set(hero,ref.augmentStats);
 }
 for(const champion of champions.values()){
  const hero=champion.id,profile=hexMechanismProfile(data,champion);
  profiles.set(hero,profile);
  const stats=cn.has(hero)?{source:'AramHex',rows:cn.get(hero),sourceUrl:regional.sourceUrl,fetchedAt:regional.snapshotAt}
   :observed.get(hero);
  if(!stats)continue;
  const source=stats.source;
  sources.set(hero,{source,sourceUrl:stats.sourceUrl,fetchedAt:stats.fetchedAt});
  const family=source+':'+profile.family;
  if(!familyPrior.has(family))familyPrior.set(family,new Map());
  if(!globalAugmentPrior.has(source))globalAugmentPrior.set(source,new Map());
  // Raw-rate comparisons retain a fixed reporting cohort. The posterior
  // below accepts every measured row, including the long tail.
  const singles=new Map(),cohorts=new Map();
  history.set(hero,cohorts);
  heroAugmentStats.set(hero,singles);
  for(const row of stats.rows){
   if(singles.has(row.id)||!catalog.has(row.id))continue;
   const measured=eligibleMayhemRow(row);
   singles.set(row.id,measured?row:{...row,winRate:null,baselineWinRate:null});
   if(!measured)continue;
   const rarity='k'+row.rarity;
   if(row.games>=40&&!disabled.has(row.id)&&(catalog.get(row.id).rarity||rarity)===rarity){
    if(!cohorts.has(rarity))cohorts.set(rarity,[]);
    cohorts.get(rarity).push(row);
   }
   addPrior(globalAugmentPrior.get(source),row.id,row);
   addPrior(familyPrior.get(family),row.id,row);
  }
 }
 for(const [hero,stats] of observed){
  if(cn.has(hero)||!stats.combos?.length)continue;
  const pairs=new Map();
  heroComboStats.set(hero,pairs);
  for(const combo of stats.combos){
   const key=hexPairKey(combo.a,combo.b);
   pairs.set(key,combo);
   const total=globalComboStats.get(key)||{weight:0,winRate:0,delta:0,heroCount:0};
   // Selection share only weights the displayed cross-hero estimate. It
   // cannot be converted to a number of games.
   const weight=Math.max(.15,combo.pickRate||.2);
   total.weight+=weight;
   total.winRate+=combo.winRate*weight;
   total.delta+=combo.delta*weight;
   total.heroCount++;
   globalComboStats.set(key,total);
  }
 }
 return {catalog,history,disabled,ultimateIds,sealsUltimate,profiles,refs,sources,pools,poolSources,heroAugmentStats,heroComboStats,
  globalComboStats,globalAugmentPrior,familyPrior};
}

// A generation can be shared by shallow renderer wrappers. Replace the index
// when any input snapshot changes, including an independently arriving CN feed.
export function hexStatIndex(data){
 if(!isReadableHexData(data))return null;
 const key=data.hexBuilds&&typeof data.hexBuilds==='object'?data.hexBuilds:data;
 const inputs=[data.patch,data.version,data.champions,data.augments,data.items,data.spells,data.abilityReference,data.abilities,data.hexStatistics];
 const hit=cache.get(key);
 if(hit&&inputs.every((value,i)=>value===hit.inputs[i]))return hit.index;
 const index=buildIndex(data);
 cache.set(key,{inputs,index});
 return index;
}

export function hexPosterior(index,hero,row){
 if(!row?.games||row.withheld)return null;
 const source=index.sources.get(hero).source,family=index.profiles.get(hero).family;
 const delta=row.winRate-row.baselineWinRate;
 // Leave this hero out at both levels. Shrink the smaller family pool to
 // the whole field and the field to neutral before updating with local games.
 const prior=(total,center,strength)=>{
  if(!total||total.games<=row.games)return center;
  return (total.sum-row.games*delta+strength*center)/(total.games-row.games+strength);
 };
 const global=prior(index.globalAugmentPrior.get(source)?.get(row.id),0,1000);
 const similar=family?prior(index.familyPrior.get(source+':'+family)?.get(row.id),global,800):global;
 const mean=Math.max(-4,Math.min(4,.4*global+.6*similar));
 return {global:round2(global),similar:round2(similar),mean:round2(mean),
  delta:round2((row.games*delta+160*mean)/(row.games+160))};
}

export function hexComboStat(index,hero,offer,owned){
 if(index.sources.get(hero)?.source==='AramHex')return null;
 const pairs=index.heroComboStats.get(hero),local=[],global=[];
 for(const id of owned){
  if(id===offer||!index.catalog.has(id))continue;
  const key=hexPairKey(offer,id),hit=pairs?.get(key),total=index.globalComboStats.get(key);
  const partnerName=index.catalog.get(id).name;
  if(hit)local.push({...hit,partnerId:id,partnerName,scope:'hero',heroCount:1,games:null});
  else if(total&&(total.heroCount>=2||total.weight>=.8)){
   global.push({partnerId:id,partnerName,scope:'global',heroCount:total.heroCount,games:null,
    winRate:Math.round(10*total.winRate/total.weight)/10,delta:Math.round(10*total.delta/total.weight)/10,pickRate:null});
  }
 }
 // A hero-specific observation takes precedence over cross-hero estimates.
 const matches=local.length?local.sort((a,b)=>b.delta-a.delta||b.winRate-a.winRate)
  :global.sort((a,b)=>b.heroCount-a.heroCount||b.delta-a.delta);
 if(!matches.length)return null;
 // Both signs count. Without joint sample sizes the whole set contributes
 // at most three points, and cross-hero evidence is weaker still.
 const contribution=matches.reduce((sum,m)=>sum+(m.scope==='hero'?3:1)*Math.tanh(m.delta/8),0);
 return {...matches[0],matches,bonus:round2(Math.max(-3,Math.min(3,contribution)))};
}
