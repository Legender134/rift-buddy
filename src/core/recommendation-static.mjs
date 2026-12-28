import {offRoleConfidence} from './ranked-statistics.mjs';
// Only renderer transactions supply staticRevision. Callers with mutable
// inputs must still observe in-place edits, even under the same game version.
const last=[null,null];
let serial=0;
export function recommendationStaticKey(input){
 const ranked=!!input.rankedDraft?.ranked,slot=Number(ranked);
 const managed=Number.isSafeInteger(input.staticRevision)&&input.staticRevision>=0;
 const review=input.linkReviewContext;
 const refs=[input.staticRevision,input.patch,input.buildSource?.region,input.buildSource?.tier,input.builds,input.sourceRoles,input.catalogStatus,input.catalog?.links,input.catalog?.linkReviews,
  input.pairStatistics,input.pairStatistics?.revision,review?.baseKind,review?.combinationOrigins,review?.publicIds,review?.status];
 const prior=last[slot];
 if(managed&&prior&&refs.every((value,i)=>value===prior.refs[i]))return prior.id;
 const builds=Object.values(input.builds||{});
 const samples=builds.map(ref=>[ref.champion,ref.role,Number.isFinite(ref.runeSamples)?ref.runeSamples:null,
  offRoleConfidence(input.builds,ref.champion,ref.role,input.patch,input.buildSource)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const stats=ranked?builds.filter(ref=>ref.rankedStatistics).map(ref=>[ref.champion,ref.role,ref.patch,ref.region,ref.tier,ref.rankedStatistics,ref.matchups]):null;
 const roles=[...new Set((input.sourceRoles||[]).map(ref=>[ref.champion,ref.role].join(':')))].sort();
 const value=[samples,stats,roles,input.catalogStatus,review,input.catalog?.links,input.catalog?.linkReviews,input.pairStatistics?.revision||input.pairStatistics];
 if(!managed)return value;
 // Compare the large canonical fragment once per revision. The two live
 // familiarity checks and click validation include only its local number.
 const canonical=JSON.stringify(value),id=prior?.canonical===canonical?prior.id:++serial;
 last[slot]={refs,canonical,id};
 return id;
}
