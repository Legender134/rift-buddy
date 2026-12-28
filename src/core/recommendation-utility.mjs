import {playstyle,playstyleSimilarity} from './recommendation-diversity.mjs';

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
export function lanePreferences(candidates,history,poolMode,pool,rolePool,{role,profileOf,unavailable=[],confidenceFor}={}){
 const counts=history?.usage.counts||{},mass=history?.mass??0;
 const games=id=>mass>0&&Object.hasOwn(counts,id)?counts[id]:0;
 // An ineligible hero cannot set this lane's denominator. Four neutral
 // observations soften a sparse, newly loaded history.
 const played=candidates.filter(c=>games(c.id)>0);
 // No slot-specific games are stored. Only compare across lanes when
 // choosing between actual alternatives. A manually selected lane pool
 // is stronger evidence than a population prior.
 const strengths=new Map();
 for(const c of played){
  const selected=['prefer','only'].includes(rolePool?.mode)&&rolePool.heroes?.includes(c.id);
  const factor=played.length>1&&!selected&&confidenceFor?confidenceFor(c):1;
  strengths.set(c.id,factor*Math.log1p(games(c.id)));
 }
 const max=Math.max(0,...strengths.values());
 const total=played.reduce((sum,c)=>sum+games(c.id),0),confidence=total/(total+4);
 const styles=[];
 if(profileOf&&mass>0){
  const anchors=[...played,...unavailable.filter(c=>games(c.id)>=3&&profileOf(c,role).roles.includes(role))];
  for(const c of anchors.sort((a,b)=>games(b.id)-games(a.id)||a.id.localeCompare(b.id)).slice(0,6)){
   const n=games(c.id);
   if(n<3)continue;
   const style=playstyle(c,profileOf(c,role));
   if(style)styles.push({style,strength:n/(n+4)});
  }
 }
 const preferred=new Set(rolePool?.mode==='prefer'?rolePool.heroes:[]);
 const global=poolMode==='prefer';
 const hasPreference=candidates.some(c=>preferred.has(c.id)||global&&pool.has(c.id));
 const only=poolMode==='only'||rolePool?.mode==='only';
 const result=new Map();
 for(const champion of candidates){
  const {id}=champion,level=max?unit((strengths.get(id)||0)/max):0;
  const explicit=preferred.has(id)||global&&pool.has(id);
  let affinity=0;
  if(!level&&!explicit&&!only&&styles.length){
   const style=playstyle(champion,profileOf(champion,role));
   for(const anchor of styles)affinity=Math.max(affinity,anchor.strength*playstyleSimilarity(style,anchor.style));
  }
  // Slider confidence blends a player's history toward neutral. Explicit
  // pool choices outrank inferred history, retaining order within the pool.
  // Similarity can break a close contest for an unplayed alternative. It
  // cannot qualify the hero for a history-only pool or a low-fit exception.
  const substitute=.16*mass*unit((affinity-.25)/.75);
  const personal=.5+mass*confidence*(level-.5)+substitute;
  let value=total||styles.length?personal:null;
  if(hasPreference){
   const priority=preferred.has(id) ? .8 : .75;
   value=explicit ? priority+.2*personal : .5*personal;
  }
  const regular=games(id)>=3&&level>=.5;
  result.set(id,{value,explicit:explicit||only,familiar:level>0,regular,repeatable:regular&&mass>=.5,similar:affinity>=.55,
   history:total>0,retain:only||explicit||regular||mass===1&&level>0});
 }
 return result;
}

export function recommendationUtility(mode,personal,fit,reference){
 const w=RECOMMENDATION_MODES[recommendationMode(mode)];
 const score=100*(w.personal*(personal??.5)+w.fit*unit(fit)+w.reference*unit(reference));
 return Math.round(score*1e6)/1e6;
}
export function scoreRecommendation(members,requestedIds,context,fit,publicAdjustment,scoreOnly=false){
 const signals=[];
 let explicit=false,familiar=false,retain=false,similar=false,regular=0,history=0;
 for(const member of members){
  if(!requestedIds.includes(member.champion))continue;
  const signal=context.preferences[member.role]?.get(member.champion);
  if(!signal)continue;
  if(signal.value!==null)signals.push(signal.value);
  if(scoreOnly)continue;
  explicit||=signal.explicit;familiar||=signal.familiar;retain||=signal.retain;
  similar||=signal.similar;
  if(signal.history)history++;
  if(signal.regular)regular++;
 }
 const mode=context.recommendationMode,personal=teamPreference(signals),reference=unit(.5+publicAdjustment/10);
 const score=recommendationUtility(mode,personal,fit/100,reference);
 if(scoreOnly)return score;
 return {mode,personal,reference,explicit,familiar,retain,...(history?{history,regular}:{}),...(similar?{similar:true}:{}),score};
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
