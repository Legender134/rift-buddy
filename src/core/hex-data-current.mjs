import {validHexAugmentStats} from './hex-pool-evidence.mjs';

// A readable current source is not a review of its effects or game rules.
export function isReadableHexData(data){
 const patch=data?.patch,version=data?.version;
 return /^\d{2}\.\d{1,2}$/.test(patch||'')&&/^\d+\.\d+\.\d+$/.test(version||'')&&version.split('.').slice(0,2).join('.')===patch&&!data.augmentError&&(data.augmentVersion===undefined||data.augmentVersion===version)&&Array.isArray(data.augments)&&data.sources?.augmentDescriptions===`https://raw.communitydragon.org/${patch}/game/maps/modespecificdata/kiwi.bin.json`&&data.sources?.augments===`https://raw.communitydragon.org/${patch}/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json`&&data.sources?.items===`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/item.json`;
}
// The signed feed is keyed by numeric champion/augment IDs. Project it once
// per snapshot into the same rows as the bundled CN data, leaving the signed
// tables intact. Only the pair table contains actual augment holdings.
const regionalCache=new WeakMap();
function regionalFeedRows(stats,data){
 const hit=regionalCache.get(stats);
 if(hit&&hit.champions===data.champions&&hit.augments===data.augments)return hit.value;
 const heroes=[],heroAugments=[],totals=new Map(),catalog=new Set(data.augments.map(a=>a.id));
 let validPlayerAppearances=0;
 for(const {key,id:hero} of data.champions||[]){
  const base=stats.heroes[key];
  if(!validHexCounts(base))continue;
  heroes.push({hero,games:base.games,wins:base.wins});
  validPlayerAppearances+=base.games;
  for(const [augmentKey,row] of Object.entries(stats.heroAugments[key]||{})){
   const id=Number(augmentKey),augment=stats.augments[augmentKey];
   if(!catalog.has(id)||!augment||!validHexCounts(row)||row.wins>base.wins||row.games-row.wins>base.games-base.wins)continue;
   heroAugments.push({hero,id,games:row.games,wins:row.wins,lowSample:row.lowSample});
   const total=totals.get(id)||{id,rarity:augment.rarity,games:0,wins:0,heroCount:0};
   total.games+=row.games;total.wins+=row.wins;total.heroCount++;
   totals.set(id,total);
  }
 }
 if(!heroAugments.length||validPlayerAppearances!==stats.validMatches*10)return null;
 const value={...stats,heroes,heroAugments,augments:[...totals.values()],validPlayerAppearances,
  windowEndExclusive:stats.windowEnd,snapshotAt:stats.sourceUpdatedAt};
 regionalCache.set(stats,{champions:data.champions,augments:data.augments,value});
 return value;
}

export function currentHexRegionalStatistics(data){
 const stats=data?.hexStatistics;
 if(!stats||stats.patch!==data.patch||stats.source!=='AramHex'||stats.region!=='CN'||
  stats.mode!==undefined&&stats.mode!=='aram-mayhem'||stats.rules!==undefined&&stats.rules!=='normal'||
  !isReadableHexData(data))return null;
 const tables=[stats.heroes,stats.augments,stats.heroAugments];
 if(tables.every(table=>table==null||Array.isArray(table)))return stats;
 if(stats.schema!==1||stats.kind!=='hex-statistics'||stats.rules!=='normal'||
  !tables.every(table=>table&&typeof table==='object'&&!Array.isArray(table)))return null;
 return regionalFeedRows(stats,data);
}

export function isHexStatisticalDataReady(data,hero){
 if(!isReadableHexData(data))return false;
 const regional=currentHexRegionalStatistics(data);
 if(regional?.heroAugments?.some(row=>validHexCounts(row)&&(!hero||row.hero===hero)&&
  regional.heroes?.some(h=>validHexCounts(h)&&h.hero===row.hero&&row.games<=h.games)))return true;
 if(!hero&&regional?.augments?.some(validHexCounts))return true;
 return (data.champions||[]).some(({id})=>{
  if(hero&&hero!==id)return false;
  const ref=data.hexBuilds?.[id];
  return ref?.patch===data.patch&&validHexAugmentStats(ref.augmentStats,id,data.patch)?.rows.some(r=>!r.withheld&&r.games>0);
 });
}

export const validHexCounts=row=>row&&!row.withheld&&Number.isSafeInteger(row.games)&&row.games>0&&row.games<=1e9&&
 Number.isSafeInteger(row.wins)&&row.wins>=0&&row.wins<=row.games;

// The 4.0 catalogue and its explanations are reviewed together. A newer Rift
// snapshot, old cache or failed augment refresh cannot renew Hex authority.
export function isCurrentHexData(data){
 return data?.patch==='16.21'&&/^16\.21\.\d+$/.test(data.version||'')&&!data.augmentError&&(data.augmentVersion===undefined||data.augmentVersion===data.version)&&data.sources?.augmentDescriptions==='https://raw.communitydragon.org/16.21/game/maps/modespecificdata/kiwi.bin.json';
}
export const HEX_DATA_PENDING='海克斯4.0资料尚未就绪，旧版建议已停用。请更新资料后重试。';
