import {sanitizeMemberId} from './room.mjs';

// These bindings accompany a local room snapshot. They are never room frames.
export function roomMembersByCell(room,gameId){
 const result=new Map();
 if(!gameId||room?.memberBindingGameId!==gameId||room.mode==='idle'||(room.transport==='relay'&&room.link!=='connected'))return result;
 const bindings=Array.isArray(room.memberBindings)?room.memberBindings:[];
 const peers=(room.members||[]).filter(peer=>!peer.self&&peer.online!==false);
 for(const {memberId,cellId} of bindings){
  if(!sanitizeMemberId(memberId)||!Number.isInteger(cellId)||cellId<0||cellId>=30)continue;
  if(bindings.filter(binding=>binding.cellId===cellId||binding.memberId===memberId).length!==1)continue;
  const matching=peers.filter(peer=>peer.memberId===memberId);
  if(matching.length===1)result.set(cellId,matching[0]);
 }
 return result;
}
