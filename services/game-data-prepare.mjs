import fs from 'node:fs/promises';
import path from 'node:path';
import {loadBuildSources,loadHexBuilds} from './build-cache.mjs';
import {loadOpponentBuildSources} from './opponent-build-cache.mjs';
import {loadPairStatisticsCache} from './pair-statistics-cache.mjs';
import {loadRankings} from './rankings-cache.mjs';
import {loadPatchNotes} from './patch-notes.mjs';
import {loadAbilities} from './abilities.mjs';
import {loadCachedAbilitiesFeed} from './abilities-feed.mjs';
import * as imageCache from './image-cache.mjs';
import {applyFeedBundle,feedHash,refreshFeedMetadata} from './data-feed.mjs';
import {attachHexObservations,prepareGameSnapshot,generationBaseIdentity,copyGeneration} from './data-generation.mjs';
import {readStartupSnapshot,readValidatedSnapshot,validSnapshot} from './data.mjs';
import {validReferenceForUse,validHexReference,compareBuildPatches} from '../src/core/builds.mjs';
import {validRankingReference,newerRanking} from '../src/core/rankings.mjs';
import {buildSourceKey,preferBuildReference,selectBuildSource} from '../src/core/build-source.mjs';
import {validateCatalog} from '../src/core/catalog.mjs';
import {mergeHexPoolEvidence} from '../src/core/hex-pool-evidence.mjs';
import {preferredPatchNotes} from '../src/core/patch-notes.mjs';
import {loadCachedHexRankings} from './hex-rankings-feed.mjs';
import {loadCachedHexStatisticsFeed} from './hex-statistics-feed.mjs';
import {loadCachedHexItemsFeed} from './hex-items-feed.mjs';
import {loadCachedCommunityRadarFeed} from './community-radar-feed.mjs';
import {hexAugmentCoverage} from '../src/core/data-status.mjs';
import {deriveLocalHexRankings} from '../src/core/hex-rankings.mjs';

// Read and validate the independent signed caches against the candidate
// base. The same projection is used if one of them commits during preparation.
export async function readOptionalStatistics(localRoot,next,options){
 const [signed,hexItemStats,communityRadar,hexStatistics]=await Promise.all([
  loadCachedHexRankings(localRoot,next,options),loadCachedHexItemsFeed(localRoot,next,options),loadCachedCommunityRadarFeed(localRoot,next,options),loadCachedHexStatisticsFeed(localRoot,next,options),
 ]);
 // Base-file refreshes do not establish a newer Mayhem observation.
 const {changedAt}=hexAugmentCoverage(next);
 const derived=changedAt&&(!signed||Date.parse(changedAt)>Date.parse(signed.publishedAt))
  ?deriveLocalHexRankings({...next,hexRankings:null,checkedAt:changedAt}):null;
 const {localDerived,...local}=derived||{};
 return {hexRankings:derived?local:signed,hexRankingsSource:derived?'local':signed?'signed':null,hexItemStats,communityRadar,hexStatistics};
}

export async function readManualBase(root,{includeData=false}={}){
 try{
  // The helper owns its refresh cache. Retry both candidates after an incomplete
  // read, even if their timestamps did not change. Startup shares immutable roots.
  const snapshot=await (includeData?readValidatedSnapshot(root):readStartupSnapshot(root));
  if(!snapshot)return null;
  const {token=feedHash(snapshot.bytes),data:game}=snapshot;
  return {token,version:game.version,baseHash:generationBaseIdentity(game),...(includeData?{data:game}:{})};
 }catch{return null;}
}

// Reuse immutable base roots and the already installed image/catalog state.
// Only the three reference maps and their selected projection need new dates.
export function refreshGameData(current,bundle,manifest){
 const next=copyGeneration(current);
 return refreshFeedMetadata(next,bundle,manifest)?next:null;
}

// All derived data and catalog issues are prepared without changing global
// rules or current references. The owner performs the final phase/context gate.
export async function createGameDataPreparer({bundleRoot,localRoot,catalogSummary,buildSource=()=>undefined,progress=()=>{},images=imageCache,readBundle=readValidatedSnapshot}){
 const [bundled,spells]=await Promise.all([
  readBundle(bundleRoot).then(snapshot=>snapshot?.data),
  fs.readFile(path.join(bundleRoot,'spells.json'),'utf8').then(JSON.parse).catch(()=>null),
 ]);
 if(!bundled)throw Error('内置游戏资料不完整');
 const bundledIdentity=generationBaseIdentity(bundled);
 const bundledAbilities=await loadAbilities(bundleRoot,bundled),bundledImages=new Map(images.imageEntries({...bundled,abilityReference:bundledAbilities}));
 const spellbook=spells&&spells.version===bundled.version?spells.champions||{}:{};
 return async function prepare(game,{current={},restore=false,bundle=null,manifest=null}={}){
  if(!validSnapshot(game))throw Error('准备的基础资料不完整');
  const next=prepareGameSnapshot(game),heroes=new Map(next.champions.map(c=>[c.id,c]));
  const roots=[bundleRoot,localRoot];
  [next.buildSources,next.opponentBuildSources,next.pairStatistics,next.rankings,next.patchNotes,next.hexBuilds]=await Promise.all([
   loadBuildSources(roots,next),loadOpponentBuildSources(localRoot,next),loadPairStatisticsCache([path.join(bundleRoot,'pair-statistics.json'),path.join(localRoot,'pair-statistics-cache.json')],next),loadRankings(roots,next),loadPatchNotes(bundleRoot,next),loadHexBuilds(roots,next),
  ]);
  next.patchNotes=preferredPatchNotes(next,game.patchNotes,current.patchNotes,next.patchNotes);
  // Previously verified in-memory references can be newer than their unsigned
  // disk projections, including signed recheck metadata. Validate each scope.
  for(const [key,ref] of Object.entries(current.buildSources||{}))if(heroes.has(ref.champion)&&key===buildSourceKey(ref.champion,ref.role,ref,ref.patch)&&ref.scope===undefined&&ref.opponent===undefined&&validReferenceForUse(ref,heroes.get(ref.champion),ref.role,next,{allowOlder:true})&&preferBuildReference(ref,next.buildSources[key]))next.buildSources[key]=ref;
  for(const [key,ref] of Object.entries(current.rankings||{}))if(key===ref.key&&validRankingReference(ref,next)&&newerRanking(ref,next.rankings[key]))next.rankings[key]=ref;
  for(const [key,ref] of Object.entries(current.hexBuilds||{})){
   const prior=next.hexBuilds[key],order=prior?compareBuildPatches(ref.patch,prior.patch):1;
   if(heroes.has(key)&&validHexReference(ref,heroes.get(key),next,{allowOlder:true})){
    if(!prior||order>0||order===0&&Date.parse(ref.fetchedAt)>Date.parse(prior.fetchedAt))next.hexBuilds[key]=mergeHexPoolEvidence(ref,prior);
    else if(order===0)next.hexBuilds[key]=mergeHexPoolEvidence(prior,ref);
   }
  }
  selectBuildSource(next,buildSource()||current.buildSource);
  if(bundle){
   applyFeedBundle(next,bundle,manifest);
   attachHexObservations(next.hexBuilds,bundle['hex-builds'],next);
  }
  // A stats-only placeholder has no build timestamp. Merge it last so a
  // newly available OP.GG build always wins the build slot.
  for(const [champion,ref] of Object.entries(current.hexBuilds||{})){
   if(!ref.observationsOnly||ref.patch!==next.patch||!heroes.has(champion))continue;
   const base=next.hexBuilds[champion]||{champion,patch:next.patch,source:'Mayhem:Meta',observationsOnly:true};
   next.hexBuilds[champion]=mergeHexPoolEvidence(base,ref);
  }
  const identity=generationBaseIdentity(next),matchesBundle=identity===bundledIdentity;
  Object.defineProperty(next,'gameBaseIdentity',{value:identity,enumerable:true});
  // Kick off all optional signed feed reads concurrently once next.hexBuilds is finalized,
  // overlapping their disk I/O with image override checks and catalog validation.
  const optionalFeedsPromise=readOptionalStatistics(localRoot,next);
  // Version alone cannot authenticate values against a same-version hotfix.
  next.abilityReference=matchesBundle?bundledAbilities:await loadCachedAbilitiesFeed(localRoot,next);
  // Keep the validated bundled text available for explicit comparison, without
  // treating its values as belonging to a different active game snapshot.
  next.historicalAbilityReference=matchesBundle?null:bundledAbilities;
  next.spellbook=matchesBundle?spellbook:{};
  const imageRoot=path.join(localRoot,'images','generations',identity),entries=images.imageEntries(next),bundledKeys=new Set(entries.filter(([key,url])=>bundledImages.get(key)===url).map(([key])=>key));
  const cached=restore?{overrides:await images.loadImageOverrides(imageRoot,next),saved:0,failed:0}:await images.cacheMissingImages({root:imageRoot,bundleRoot:path.join(bundleRoot,'images'),data:next,bundledKeys,progress});
  next.imageOverrides={...Object.fromEntries(entries.filter(([key])=>!bundledKeys.has(key))),...cached.overrides};
  const summary=catalogSummary(next);next.catalog=validateCatalog(summary.catalog);next.catalogInfo=summary.info;
  next.communityHexRoutes=current.patch===next.patch?current.communityHexRoutes||null:null;
  Object.assign(next,await optionalFeedsPromise);
  return {data:next,imageCache:{saved:cached.saved,failed:cached.failed}};
 };
}
