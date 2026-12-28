import {guideRenderContext} from './guide-render-context.mjs';

// The main process retains the full recommendation for validation, tooltip
// lookups and explicit actions. Each renderer only needs its own display data.
// Preserve all inputs of guideRenderContext, including source and match changes.
function identity(m){
 const {champion,selection,mode,matchId,version,source,sourceUrl,fetchedAt,skillSource,skillSourceUrl,skillPatch}=m;
 return {champion,selection,mode,matchId,version,source,sourceUrl,fetchedAt,skillSource,skillSourceUrl,skillPatch};
}
function frame(value,model){
 return {model,referenceRevision:value.referenceRevision,presentation:value.presentation};
}

export function skillWindowData(value){
 const m=value.model;
 if(!m)return frame(value,null);
 const {nextSkill,priority,first,skillOrder,skillStale,attributePlan,skillAdvice,live}=m;
 return frame(value,{...identity(m),nextSkill,priority,first,skillOrder,skillStale,
  skillAdvice:skillAdvice&&{priority:skillAdvice.priority,reason:skillAdvice.reason},
  attributePlan:attributePlan&&{priority:attributePlan.priority,patch:attributePlan.patch,note:attributePlan.note},
  live:live&&{kind:live.kind,level:live.level}});
}

export function jungleWindowData(value){
 const {model,presentation}=value;
 const result={jungle:model?.jungle||null,presentation,interactionContext:guideRenderContext(value)};
 // Legacy guidance may have no explicit stage. Current guidance already
 // contains expiry, preparation windows, rank changes and safety warnings.
 if(!result.jungle?.routeStage)result.time=model?.live?.gameTime;
 return result;
}

function slot(item){
 if(!item)return item;
 const {id,name,owned,planned,pending,reason,cost,use}=item;
 return {id,name,owned,planned,pending,reason,cost,use};
}
function alternative({id,name,kind,when,use,reason,caution,blockedReason}){
 return {id,name,kind,when,use,reason,caution,blockedReason};
}
function compactGear(gear){
 if(!gear)return gear;
 const {slotLimit,manualProgress,pendingQuest,reservedSupport,automatic,basis,notes,caution}=gear;
 return {slotLimit,manualProgress,pendingQuest,reservedSupport,automatic,basis,notes,caution,
  route:gear.route?.map(slot),next:slot(gear.next),alternatives:gear.alternatives?.map(alternative),
  updates:gear.updates?.map(({name,change,reason,caution})=>({name,change,reason,caution}))};
}

function equipmentModel(m){
 if(!m)return null;
 const {live,buildOrigin,sourceNote,imageOverrides,completedItems,purchaseTarget,automaticTarget,bottomQuest}=m;
 return {...identity(m),buildOrigin,sourceNote,imageOverrides,completedItems,purchaseTarget,automaticTarget,bottomQuest,
  live:live&&{kind:live.kind,champion:live.champion,matched:live.matched,level:live.level,inventoryKnown:live.inventoryKnown},
  completeGear:compactGear(m.completeGear),route:m.completeGear?.route?undefined:m.route?.map(slot),next:slot(m.next),
  jungle:!!m.jungle,skillWidget:{enabled:m.skillWidget?.enabled},jungleWidget:{enabled:m.jungleWidget?.enabled},
  status:{build:m.status?.build}};
}
export function equipmentWindowData(value){
 return {...frame(value,equipmentModel(value.model)),current:value.current,mousePassThrough:value.mousePassThrough};
}
