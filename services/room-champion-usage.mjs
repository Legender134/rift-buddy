import {ownSharedChampionUsage} from '../src/core/room-champion-usage.mjs';

// One main-process publisher owns both windows' own statistics. In particular,
// a renderer cannot republish a previous account's or somebody else's counts.
export function createRoomUsagePublisher({getService,getSummary,getAccount,getMass,setTimer=setTimeout,clearTimer=clearTimeout}){
 let timer=null,ticket=0,closed=false,binding=null;
 function cancelPending(){
  ticket++;
  if(timer!==null){clearTimer(timer);timer=null;}
 }
 function begin(service,sessionGen){
  cancelPending();
  const account=getAccount();
  // Admission captures only verified evidence. A probe that completes later
  // could be reading a different account than the one present on entry.
  binding={service,sessionGen,memberId:null,room:null,key:account?.key||'',changed:false};
 }
 function allows(service,sessionGen,{memberId,room}){
  if(closed||!memberId||!room||!binding||binding.service!==service||binding.sessionGen!==sessionGen||binding.changed)return false;
  if(binding.memberId===null){binding.memberId=memberId;binding.room=room;}
  if(binding.memberId!==memberId||binding.room!==room)return false;
  const account=getAccount();
  if(!account?.key)return false;
  if(binding.key&&binding.key!==account.key)binding.changed=true;
  return !binding.changed&&binding.key===account.key;
 }
 const ownMember=snapshot=>snapshot.members.find(member=>member.self);
 function expected(service,snapshot){
  const allowed=allows(service,binding?.sessionGen,{memberId:ownMember(snapshot)?.memberId,room:snapshot.room});
  return snapshot.championUsage?(allowed?ownSharedChampionUsage(getSummary(),getMass()):null):undefined;
 }
 function publish(share){
  const service=getService();if(!service||closed)throw Error('尚未连接房间');
  const {championUsage:ignored,...publicShare}=share||{},summary=expected(service,service.snapshot());
  return service.publish({...publicShare,...(summary!==undefined?{championUsage:summary}:{})});
 }
 function flush(expectedBinding){
  timer=null;const service=getService(),snapshot=service?.snapshot();if(closed||binding!==expectedBinding||!snapshot||snapshot.mode==='idle')return false;
  const own=ownMember(snapshot)?.share,summary=expected(service,snapshot);
  if(JSON.stringify(own?.championUsage)===JSON.stringify(summary))return false;
  try{publish({...own,lineup:own?.lineup||[],pick:own?.pick||null,at:undefined});return true;}catch{return false;}
 }
 function sync(){
  if(closed)return;const service=getService(),snapshot=service?.snapshot();
  if(!snapshot||snapshot.mode==='idle'){cancelPending();return;}
  const summary=expected(service,snapshot),own=ownMember(snapshot)?.share;
  // Revocation must not wait for a normal batch debounce. Ordinary pages are
  // coalesced to stay below the relay's four-frame/second input allowance.
  if(summary===null||summary===undefined){
   cancelPending();
   // A public snapshot may already mask revoked data. Clear the service's
   // private reconnect copy even when no summary is currently visible.
   if(service.clearChampionUsage)service.clearChampionUsage();
   else if(own?.championUsage)flush(binding);
  }else if(JSON.stringify(own?.championUsage)===JSON.stringify(summary)){
   if(timer!==null)cancelPending();
  }else if(timer===null){
   const scheduledBinding=binding, scheduledTicket=++ticket;
   timer=setTimer(()=>{if(ticket===scheduledTicket&&binding===scheduledBinding)flush(scheduledBinding);},600);
   timer?.unref?.();
  }
 }
 return {begin,allows,publish,sync,dispose(){closed=true;cancelPending();binding=null;}};
}
