import snapshot from './hex-statistics-16.22.json' with {type:'json'};
import {currentHexRegionalStatistics,isReadableHexData,validHexCounts} from './hex-data-current.mjs';
import {validHexAugmentStats} from './hex-pool-evidence.mjs';

function metadata(snapshot){return {
 patch:snapshot.patch,source:snapshot.source,sourceUrl:snapshot.sourceUrl,licenseUrl:snapshot.licenseUrl,
 regionScope:snapshot.regionScope||'国服统计（AramHex）',windowStart:snapshot.windowStart,windowEndExclusive:snapshot.windowEndExclusive,
 validMatches:snapshot.validMatches??'未披露',attribution:snapshot.attribution||'海克斯大乱斗统计：czgreat/aramhex-data · CC BY-NC 4.0；按胜场和结算持有数加总。'
};}
const regionalSnapshot=data=>currentHexRegionalStatistics(data)||
 (data?.patch===snapshot.patch&&isReadableHexData(data)?snapshot:null);

function liveMayhemHeroStats(data){
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!data.hexBuilds)return null;
 const rows=[];
 let latestDate='';
 for(const hero of data.champions){
  const stats=validHexAugmentStats(data.hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  const active=stats.rows.filter(r=>!r.withheld&&r.games>0&&typeof r.baselineWinRate==='number');
  if(!active.length)continue;
  const weightSum=active.reduce((sum,r)=>sum+r.games,0);
  if(!weightSum)continue;
  const winRate=active.reduce((sum,r)=>sum+r.baselineWinRate*r.games,0)/weightSum/100;
  const date=stats.fetchedAt.slice(0,10);
  if(date>latestDate)latestDate=date;
  rows.push({hero:hero.id,winRate:Math.round(winRate*10000)/10000,samples:null,date});
 }
 if(!rows.length)return null;
 return {
  patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
  regionScope:'EUW 统计（Mayhem:Meta）',windowStart:latestDate,windowEndExclusive:latestDate,validMatches:null,
  attribution:'海克斯大乱斗统计：Mayhem:Meta（EUW，按选取局数加权推算英雄基准胜率）。',rows,
 };
}

function liveMayhemAugmentStats(data){
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!Array.isArray(data.augments)||!data.hexBuilds)return null;
 const catalog=new Map(data.augments.map(a=>[a.id,a]));
 const totals=new Map();
 const coveredHeroes=new Set();
 let latestFetched='',totalPicks=0;
 for(const hero of data.champions){
  const stats=validHexAugmentStats(data.hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  for(const row of stats.rows){
   if(row.withheld||row.games<=0||typeof row.winRate!=='number')continue;
   const aug=catalog.get(row.id);
   if(!aug||aug.catalogEnabled===false)continue;
   coveredHeroes.add(hero.id);
   if(stats.fetchedAt>latestFetched)latestFetched=stats.fetchedAt;
   totalPicks+=row.games;
   const prev=totals.get(row.id)||{id:row.id,name:aug.name,rarity:row.rarity.toLowerCase(),games:0,wins:0,heroCount:0};
   prev.games+=row.games;
   prev.wins+=row.games*(row.winRate/100);
   prev.heroCount+=1;
   totals.set(row.id,prev);
  }
 }
 if(!totals.size||!totalPicks)return null;
 const rows=[...totals.values()]
  .filter(r=>r.games>=40)
  .map(r=>({...r,wins:Math.round(r.wins),winRate:Math.round((r.wins/r.games)*10000)/10000,holdingShare:Math.round((r.games/totalPicks)*100000)/100000}))
  .sort((a,b)=>b.winRate-a.winRate||b.games-a.games||a.id-b.id);
 if(!rows.length)return null;
 return {
  patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
  regionScope:'EUW 统计（Mayhem:Meta）',windowStart:latestFetched,windowEndExclusive:latestFetched,validMatches:null,
  coveredHeroCount:coveredHeroes.size,refreshedAt:latestFetched,
  shareBasis:'augment-pick-share',shareLabel:'全英雄选取份额',shareDenominator:totalPicks,
  attribution:'海克斯大乱斗统计：Mayhem:Meta（EUW，当版强化胜率汇总）。',rows,
 };
}

function computeChampionStatistics(data){
 const snapshot=regionalSnapshot(data);
 if(Array.isArray(snapshot?.heroes)&&Array.isArray(data.champions)){
  const roster=new Set(data.champions.map(hero=>hero.id));
  const rows=snapshot.heroes.filter(row=>validHexCounts(row)&&roster.delete(row.hero)).map(({hero,games,wins})=>({
   hero,winRate:wins/games,samples:games,date:typeof snapshot.snapshotAt==='string'?snapshot.snapshotAt.slice(0,10):null
  }));
  if(rows.length)return {...metadata(snapshot),rows};
 }
 return liveMayhemHeroStats(data);
}

function computeAugmentStatistics(data){
 const snapshot=regionalSnapshot(data);
 if(Array.isArray(snapshot?.augments)&&Number.isSafeInteger(snapshot.validPlayerAppearances)&&snapshot.validPlayerAppearances>0){
  const denominator=snapshot.validPlayerAppearances;
  const catalog=new Map(data.augments.map(augment=>[augment.id,augment]));
  const rows=snapshot.augments.flatMap(row=>{
   if(!validHexCounts(row)||row.games>denominator)return [];
   const augment=catalog.get(row.id);
   catalog.delete(row.id);
   if(!augment||augment.catalogEnabled===false)return [];
   return [{...row,name:augment.name,winRate:row.wins/row.games,rarity:row.rarity||augment.rarity?.slice(1).toLowerCase(),holdingShare:row.games/denominator}];
  }).sort((a,b)=>b.winRate-a.winRate||b.games-a.games||a.id-b.id);
  if(rows.length)return {
   ...metadata(snapshot),coveredHeroCount:snapshot.heroes?.length??null,refreshedAt:snapshot.snapshotAt,
   shareBasis:'player-appearance',shareLabel:'对局结算持有占比',shareDenominator:denominator,rows,
  };
 }
 return liveMayhemAugmentStats(data);
}

// Only committed renderer snapshots enter this registry. An unowned record
// (including a mutable override) always goes through the full validation path.
const managed=new WeakMap();
export function manageHexStatistics(data){
 const {champions,augments,hexBuilds}=data;
 if(!Array.isArray(champions)||!Array.isArray(augments)||!hexBuilds||typeof hexBuilds!=='object')return;
 const prior=managed.get(hexBuilds);
 if(prior?.champions===champions&&prior.augments===augments&&prior.patch===data.patch)return;
 const freezeRows=rows=>{if(Array.isArray(rows)){for(const row of rows)Object.freeze(row);Object.freeze(rows);}};
 freezeRows(champions);freezeRows(augments);
 for(const ref of Object.values(hexBuilds)){
  const stats=ref?.augmentStats;
  if(stats){freezeRows(stats.rows);freezeRows(stats.combos);Object.freeze(stats);}
  Object.freeze(ref);
 }
 Object.freeze(hexBuilds);
 managed.set(hexBuilds,{champions,augments,patch:data.patch});
}
function statistics(data,key,compute){
 const owner=managed.get(data?.hexBuilds);
 if(data?.hexStatistics||!owner||owner.champions!==data.champions||owner.augments!==data.augments||owner.patch!==data.patch||!isReadableHexData(data))return compute(data);
 if(!Object.hasOwn(owner,key)){
  const result=compute(data);
  if(result){for(const row of result.rows)Object.freeze(row);Object.freeze(result.rows);Object.freeze(result);}
  owner[key]=result;
 }
 return owner[key];
}
export const currentHexChampionStatistics=data=>statistics(data,'heroes',computeChampionStatistics);
export const currentHexAugmentStatistics=data=>statistics(data,'totals',computeAugmentStatistics);
