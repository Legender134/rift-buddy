import {canonicalFamiliarity} from './recommendation-familiarity.mjs';
import {canonicalRoomFamiliarity} from './room-familiarity.mjs';
import {cleanChampionUsage} from './champion-usage.mjs';

// One renderer-local snapshot. Background scans keep publishing to the room,
// but cannot reorder an active list or cancel its worker. Ownership withdrawal
// takes effect immediately; a new batch is adopted only at a refresh boundary.
export function createRecommendationFamiliarityState(){
 let current=null,revision=0,offline=null;
 return {
  // The collector revokes its live snapshot on disconnect. Keep one
  // previously verified cache in this renderer only, never in room shares.
  summaryForRecommendation(summary,connected){
   if(summary?.status==='offline'&&!summary.cached)return connected?summary:offline;
   if(summary?.session!==offline?.session)offline=null;
   if((summary?.cached===true||offline&&summary?.complete)&&summary.usage?.sampled&&/^[a-f0-9]{32}$/.test(summary.session)&&
      ['ready','partial','loading','offline'].includes(summary.status)){
    offline={session:summary.session,cached:true,status:'offline',usage:cleanChampionUsage(summary.usage)};
   }
   return summary;
  },
  read({condition,ownershipKey,validMembers,familiarityByRole,roomFamiliarity},refresh=false){
   if(!current||current.condition!==condition||refresh){
    const next={condition,ownershipKey,familiarityByRole:Object.fromEntries(canonicalFamiliarity(familiarityByRole).map(({role,...row})=>[role,row])),roomFamiliarity:canonicalRoomFamiliarity(roomFamiliarity)};
    const hasProfiles=value=>value&&(Object.keys(value.familiarityByRole).length||value.roomFamiliarity.length);
    // Eligibility discovery and unrelated public picks have their own legal
    // revalidation path. Only ownership or adopted preference changes need an
    // extra epoch; a generic input change must not reject that path.
    const identity=value=>value&&JSON.stringify([value.ownershipKey,value.familiarityByRole,value.roomFamiliarity]);
    if(identity(next)!==identity(current)&&(hasProfiles(current)||hasProfiles(next)))revision++;
    current=next;
   }
   const allowed=new Set(validMembers);
   for(const row of Object.values(familiarityByRole||{}))if(row.member.startsWith('offline:'))allowed.add(row.member);
   if(Object.values(current.familiarityByRole).some(row=>!allowed.has(row.member))||current.roomFamiliarity.some(row=>!allowed.has(row.member)))revision++;
   current.familiarityByRole=Object.fromEntries(Object.entries(current.familiarityByRole).filter(([,row])=>allowed.has(row.member)));
   current.roomFamiliarity=current.roomFamiliarity.filter(row=>allowed.has(row.member));
   return structuredClone({familiarityByRole:current.familiarityByRole,roomFamiliarity:current.roomFamiliarity,familiarityRevision:revision});
  }
 };
}
