// Pure state machine for zero-touch ARAM: Mayhem augment selection detection
// and automatic picked-card synchronization (no memory reads, no input hooks).

// Maps an OS cursor point inside the game window to card column 0..N-1 (N=3 or 4), or null.
// When real OCR-detected card geometry is available, uses exact detected card column boundaries!
export function cardSlotAtPoint(point,gameBounds,geometry=null,{slotCount=3}={}){
 if(!point||!gameBounds||gameBounds.width<320||gameBounds.height<200)return null;
 const {x,y,width,height}=gameBounds;
 const rx=point.x-x,ry=point.y-y;
 const count=geometry?.normCentersX?.length;
 if((count===3||count===4)&&geometry.normCentersX.every(Number.isFinite)&&Number.isFinite(geometry.normTitleY)){
  const topY=Math.max(height*0.14,(geometry.normTitleY-0.18)*height);
  const botY=Math.min(height*0.76,(geometry.normTitleY+0.28)*height);
  if(ry<topY||ry>botY)return null;
  const centers=geometry.normCentersX.map(nx=>nx*width);
  const spacing=(centers[count-1]-centers[0])/(count-1);
  const half=Math.max(width*(count===4?0.05:0.06),spacing/2);
  for(let i=0;i<count;i++){
   const left=i===0?centers[0]-half:(centers[i-1]+centers[i])/2;
   const right=i===count-1?centers[count-1]+half:(centers[i]+centers[i+1])/2;
   if(rx>=left&&(i===count-1?rx<=right:rx<right))return i;
  }
  return null;
 }
 // Fallback nominal card body vertically between ~16% and ~72% of game height;
 // exclude the Reroll button strip (~73%..84%) so clicking Reroll never pollutes the pick slot.
 if(ry<height*0.16||ry>height*0.72)return null;
 const unit=height,cx=width/2;
 const relX=(rx-cx)/unit;
 if(slotCount===4){
  if(relX>=-0.60&&relX<-0.30)return 0;
  if(relX>=-0.30&&relX<0)return 1;
  if(relX>=0&&relX<0.30)return 2;
  if(relX>=0.30&&relX<=0.60)return 3;
  return null;
 }
 if(relX>=-0.52&&relX<-0.172)return 0;
 if(relX>=-0.172&&relX<=0.172)return 1;
 if(relX>0.172&&relX<=0.52)return 2;
 return null;
}

const slotSignature=slots=>(slots||[]).map(s=>s?.id||0).join(',');

export function createHexAutoSession({pickWindowMs=4500,offCardGraceMs=650,closeConfirmFrames=3,autoCommitPick=false}={}){
 let phase='idle'; // 'idle' | 'selecting' | 'paused'
 let activeSlots=[];
 let lastSig='';
 let lastCardSlot=null;
 let lastCardAt=0;
 let offCardSince=null;
 let frozenCloseSlot=null;
 let missingFrames=0;

 function clearCursor(){
  lastCardSlot=null;lastCardAt=0;offCardSince=null;frozenCloseSlot=null;
 }

 function reset(){
  phase='idle';activeSlots=[];lastSig='';missingFrames=0;
  clearCursor();
 }

 function trackOffer(){
  if(phase==='idle')phase='selecting';
 }

 function noteCursor(point,gameBounds,now=Date.now(),geometry=null){
  if(phase!=='selecting')return null;
  const slot=cardSlotAtPoint(point,gameBounds,geometry,{slotCount:activeSlots.length===4?4:3});
  // Freeze the click candidate once the popup has started disappearing so normal
  // gameplay mouse motion during close-confirmation cannot overwrite the clicked card.
  if(missingFrames>0)return slot;
  if(slot!==null){
   lastCardSlot=slot;lastCardAt=now;offCardSince=null;
  }else if(lastCardSlot!==null&&offCardSince===null){
   offCardSince=now;
  }
  return slot;
 }

 function onDetection({visible,slots=[],foreground=true,now=Date.now()}={}){
  if(!foreground){
   missingFrames=0;
   if(phase==='selecting'){
    phase='paused';clearCursor();
    return {action:'hide',reason:'background'};
   }
   return {action:'noop'};
  }
  if(visible===null){missingFrames=0;frozenCloseSlot=null;return {action:'noop'};}
  if(visible){
   missingFrames=0;
   frozenCloseSlot=null;
   const sig=slotSignature(slots);
   const validIds=slots.filter(s=>Number.isSafeInteger(s?.id)&&s.id>0);
   if(phase==='idle'||phase==='paused'){
    if(!validIds.length)return {action:'noop'};
    phase='selecting';
    activeSlots=slots;lastSig=sig;
    return {action:'show',slots:activeSlots};
   }
   // Already selecting: if IDs changed (e.g. player clicked Reroll on 1 or all cards),
   // report exact changedSlots and refresh overlay without committing a pick!
   if(validIds.length&&sig!==lastSig){
    const prev=activeSlots;
    const changedSlots=[];
    for(let i=0;i<Math.max(prev.length,slots.length);i++){
     if((prev[i]?.id||0)!==(slots[i]?.id||0))changedSlots.push(i);
    }
    activeSlots=slots;lastSig=sig;
    clearCursor();
    return {action:'update',slots:activeSlots,changedSlots};
   }
   return {action:'noop'};
  }
  // Not visible while game is in foreground:
  if(phase==='selecting'||phase==='paused'){
   if(missingFrames===0){
    const fresh=lastCardSlot!==null&&(now-lastCardAt)<=pickWindowMs;
    const offDuration=offCardSince!==null?Math.max(0,now-offCardSince):0;
    frozenCloseSlot=fresh&&offDuration<=offCardGraceMs?lastCardSlot:null;
   }
   missingFrames++;
   if(missingFrames<closeConfirmFrames)return {action:'noop'};
   const slotIndex=frozenCloseSlot;
   const picked=autoCommitPick&&slotIndex!==null?activeSlots[slotIndex]:null;
   const pickedId=Number.isSafeInteger(picked?.id)&&picked.id>0?picked.id:null;
   reset();
   if(pickedId)return {action:'picked',id:pickedId,slot:slotIndex};
   return {action:'hide',reason:'closed'};
  }
  return {action:'noop'};
 }

 return {
  reset,trackOffer,noteCursor,onDetection,
  snapshot:()=>({phase,activeSlots,lastCardSlot,lastCardAt}),
 };
}
