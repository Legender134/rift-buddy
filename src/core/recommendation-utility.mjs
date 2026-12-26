// All components use [0,1]. A neutral value keeps missing history from
// impersonating a dislike, and missing public data from implying a win rate.
export const RECOMMENDATION_MODES={
 preference:{label:'想玩优先',personal:.6,fit:.3,reference:.1},
 balanced:{label:'平衡',personal:.45,fit:.45,reference:.1},
 composition:{label:'阵容优先',personal:.25,fit:.65,reference:.1},
};
export const recommendationMode=value=>typeof value==='string'&&Object.hasOwn(RECOMMENDATION_MODES,value)?value:'preference';
const unit=x=>Math.min(1,Math.max(0,x));
export function familiarityLevel(games,maxGames){
 return maxGames>0?unit(Math.log1p(games)/Math.log1p(maxGames)):0;
}
export function teamPreference(values){
 if(!values.length)return null;
 return .65*values.reduce((sum,p)=>sum+p,0)/values.length+.35*Math.min(...values);
}

// Compute per-hero signals only after legality checks. No member identifiers,
// match counts or weights from other lanes belong in a displayed result.
export function lanePreferences(candidates,history,poolMode,pool,rolePool){
 const counts=history?.usage.counts||{},mass=history?.mass??0;
 const max=Math.max(0,...Object.values(counts));
 const played=mass>0&&candidates.some(c=>Object.hasOwn(counts,c.id));
 const preferred=new Set(rolePool?.mode==='prefer'?rolePool.heroes:[]);
 const global=poolMode==='prefer';
 const hasPreference=candidates.some(c=>preferred.has(c.id)||global&&pool.has(c.id));
 const only=poolMode==='only'||rolePool?.mode==='only';
 const result=new Map();
 for(const {id} of candidates){
  const level=played?familiarityLevel(counts[id]||0,max):0;
  const explicit=preferred.has(id)||global&&pool.has(id);
  // Slider confidence blends a player's history toward neutral. Explicit
  // pool choices outrank inferred history, retaining order within the pool.
  const personal=played ? .5*(1-mass)+mass*level : .5;
  let value=played?personal:null;
  if(hasPreference){
   const priority=preferred.has(id) ? .8 : .75;
   value=explicit ? priority+.2*personal : .5*personal;
  }
  result.set(id,{value,explicit:explicit||only,familiar:level>0,retain:only||explicit||level>=.5||mass===1&&level>0});
 }
 return result;
}

export function recommendationUtility(mode,personal,fit,reference){
 const w=RECOMMENDATION_MODES[recommendationMode(mode)];
 const score=100*(w.personal*(personal??.5)+w.fit*unit(fit)+w.reference*unit(reference));
 return Math.round(score*1e6)/1e6;
}
export function scoreRecommendation(members,requestedIds,context,fit,publicAdjustment){
 const signals=[];
 let explicit=false,familiar=false,retain=false;
 for(const member of members){
  if(!requestedIds.includes(member.champion))continue;
  const signal=context.preferences[member.role]?.get(member.champion);
  if(!signal)continue;
  if(signal.value!==null)signals.push(signal.value);
  explicit||=signal.explicit;familiar||=signal.familiar;retain||=signal.retain;
 }
 const mode=context.recommendationMode,personal=teamPreference(signals),reference=unit(.5+publicAdjustment/10);
 return {mode,personal,reference,explicit,familiar,retain,score:recommendationUtility(mode,personal,fit/100,reference)};
}

// Complete one legal lineup per desired hero before beam pruning. An
// augmenting path moves a flexible teammate when a narrow pool needs their
// pick. Pinning one hero never overrides bans, locks or another strict pool.
export function preferenceLineups(fixed,targets,sets,preferences,weights){
 const allowed=Object.fromEntries(targets.map(role=>[role,sets[role].filter(c=>!weights[role]||weights[role][c.id]>0)]));
 const result=[];
 for(const role of targets)for(const hero of allowed[role]){
  const signal=preferences[role].get(hero.id);
  if(!signal.explicit&&!signal.familiar)continue;
  const owners=new Map([[hero.id,role]]);
  function assign(lane,seen){
   for(const {id} of allowed[lane]){
    if(seen.has(id))continue;
    seen.add(id);
    const prior=owners.get(id);
    if(!prior||prior!==role&&assign(prior,seen)){owners.set(id,lane);return true;}
   }
   return false;
  }
  if(targets.every(lane=>lane===role||assign(lane,new Set()))){
   const picks=new Map([...owners].map(([id,lane])=>[lane,id]));
   result.push(fixed.map(slot=>picks.has(slot.role)?{...slot,champion:picks.get(slot.role)}:slot));
  }
 }
 return result;
}
