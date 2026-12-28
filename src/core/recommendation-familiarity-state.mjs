import {canonicalFamiliarity} from './recommendation-familiarity.mjs';
import {canonicalRoomFamiliarity} from './room-familiarity.mjs';
import {cleanChampionUsage,familiarMass} from './champion-usage.mjs';

// Freeze an adopted distribution across background scan progress. The first
// usable distribution can replace an empty slot, and revoked owners disappear
// immediately. Later count changes wait for a new draft or explicit refresh.
export function createRecommendationFamiliarityState(){
 let current=null,revision=0,offline=null,hex=null;
 return {
  // Hex has public cells but no Rift lanes. Only bind the current owner.
  // Freeze a usable snapshot while a background scan is still advancing.
  hexBench(client,summary,mass){
   const cell=client?.session?.localPlayerCellId,weight=familiarMass(mass);
   const revoke=()=>{hex=null;return null;};
   if(!weight||!client?.connected||client.phase!=='ChampSelect'||client.mode?.id!=='hex'||
      !Number.isInteger(cell)||cell<0||cell>=30||client.session.myTeam?.filter(p=>p.cellId===cell).length!==1||
      !/^[a-f0-9]{32}$/.test(summary?.session||'')||!summary.usage?.sampled||
      !['loading','ready','partial'].includes(summary.status))return revoke();
   const key=JSON.stringify([summary.session,client.selectionContext,client.session.gameId||client.game?.gameId,cell]);
   if(hex?.key!==key)hex=null;
   const imported=summary.cached&&summary.basis==='current-season-screenshot';
   if(!hex||imported){
    let usage;
    try{usage=cleanChampionUsage(summary.usage);}catch{return revoke();}
    if(!Object.values(usage.counts).some(n=>n>=3))return revoke();
    if(!hex||JSON.stringify(usage.counts)!==JSON.stringify(hex.value.usage.counts)){
     hex={key,value:{usage,mass:weight}};
    }
   }
   if(hex.value.mass!==weight)hex.value={...hex.value,mass:weight};
   return hex.value;
  },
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
  read({condition,ownershipKey,validMembers,familiarityByRole,roomFamiliarity,importedMember},refresh=false){
   const allowed=new Set(validMembers);
   for(const row of Object.values(familiarityByRole||{}))if(row.member.startsWith('offline:'))allowed.add(row.member);
   const reset=!current||current.condition!==condition||current.ownershipKey!==ownershipKey||refresh;
   // A new slider value is intentional, even while its owner's count scan
   // is still in progress. An explicitly imported local pool can replace its
   // counts immediately. Neither change advances anybody else's scan.
   const changed=(row,prior)=>row.usage?.sampled&&allowed.has(row.member)&&(
    prior?.member!==row.member||prior.mass!==familiarMass(row.mass)||
    row.member===importedMember&&JSON.stringify(row.usage.counts)!==JSON.stringify(prior.usage.counts));
   const sharedBefore=row=>current?.roomFamiliarity.find(old=>old.member===row.member);
   const updated=!reset&&(Object.entries(familiarityByRole||{}).some(([role,row])=>
    changed(row,current.familiarityByRole[role]))||roomFamiliarity?.some(row=>changed(row,sharedBefore(row))));
   if(reset||updated){
    const adopt=(row,prior)=>!reset&&prior?.member===row.member&&row.member!==importedMember?
     {...prior,mass:row.mass}:row;
    const roles=canonicalFamiliarity(familiarityByRole).map(({role,...row})=>
     [role,adopt(row,current?.familiarityByRole[role])]);
    const shared=canonicalRoomFamiliarity(roomFamiliarity).map(row=>adopt(row,sharedBefore(row)));
    const next={condition,ownershipKey,familiarityByRole:Object.fromEntries(roles),roomFamiliarity:shared};
    const hasProfiles=value=>value&&(Object.keys(value.familiarityByRole).length||value.roomFamiliarity.length);
    // Eligibility discovery and unrelated public picks have their own legal
    // revalidation path. Only ownership or adopted preference changes need an
    // extra epoch; a generic input change must not reject that path.
    const identity=value=>value&&JSON.stringify([value.ownershipKey,value.familiarityByRole,value.roomFamiliarity]);
    if(identity(next)!==identity(current)&&(hasProfiles(current)||hasProfiles(next)))revision++;
    current=next;
   }
   if(Object.values(current.familiarityByRole).some(row=>!allowed.has(row.member))||current.roomFamiliarity.some(row=>!allowed.has(row.member)))revision++;
   current.familiarityByRole=Object.fromEntries(Object.entries(current.familiarityByRole).filter(([,row])=>allowed.has(row.member)));
   current.roomFamiliarity=current.roomFamiliarity.filter(row=>allowed.has(row.member));
   return structuredClone({familiarityByRole:current.familiarityByRole,roomFamiliarity:current.roomFamiliarity,familiarityRevision:revision});
  }
 };
}
