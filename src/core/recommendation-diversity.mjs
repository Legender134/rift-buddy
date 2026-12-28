import {profile} from './rules.mjs';

// Deterministic per draft. Never change the reported fit to create novelty.
function extendHash(hash,text){
 for(const char of text){hash^=char.codePointAt(0);hash=Math.imul(hash,16777619);}
 return hash;
}
function fraction(hash){
 hash^=hash>>>16;hash=Math.imul(hash,0x7feb352d);hash^=hash>>>15;
 return (hash>>>0)/4294967296;
}
export function seededFraction(seed,key){
 return fraction(extendHash(2166136261,String(seed)+'|'+key));
}
// All heroes in a draw share the seed, draw number and lane. Reuse the
// prefix without changing the hash or drawing in candidate traversal order.
export function seededHeroDraw(seed,prefix){
 const hash=extendHash(2166136261,String(seed)+'|'+prefix+':');
 return id=>fraction(extendHash(hash,id));
}

export function explorationPool(candidates,role,seed='',limit=12,weights=null){
 const selected=new Map();const add=c=>{if(c&&selected.size<limit)selected.set(c.id,c);};
 candidates.slice(0,4).forEach(add);
 // Keep strong anchors, then give familiar legal heroes access to creative
 // archetypes before trait coverage consumes the small exploration pool.
 if(weights){
  const random=seededHeroDraw(seed,'familiar-creative:'+role);
  candidates.filter(c=>weights[c.id]>0).map(c=>({c,rank:-Math.log(1-random(c.id))/weights[c.id]}))
   .sort((a,b)=>a.rank-b.rank).slice(0,4).forEach(row=>add(row.c));
 }
 if(selected.size>=limit)return [...selected.values()];
 // All traits share one random ordering. Walking that order gives the first
 // unselected match without rebuilding profiles and sorting per trait.
 const draw=seededHeroDraw(seed,role);
 const ordered=candidates.map(c=>({c,rank:draw(c.id),p:profile(c,role)})).sort((a,b)=>a.rank-b.rank);
 for(const trait of ['poke','peel','sustain','frontline','burst','mobility','zone','cleanup','engage','aoe']){
  if(selected.size>=limit)break;
  add(ordered.find(row=>row.p[trait]&&!selected.has(row.c.id))?.c);
 }
 for(const {c} of ordered){if(selected.size>=limit)break;add(c);}
 return [...selected.values()];
}

// Complete samples reach beyond the top partial beams and the authored library.
// Each lane visits its entire eligible pool before repeating. All real bans,
// pools, unavailable picks and fixed members have already been filtered.
export function discoveryLineups(fixed,targets,candidateSets,seed=''){
 if(targets.length<2)return [];
 const ordered=Object.fromEntries(targets.map(role=>{
  const draw=seededHeroDraw(seed,role);
  return [role,candidateSets[role].map(c=>({id:c.id,rank:draw(c.id)})).sort((a,b)=>a.rank-b.rank)];
 }));
 if(targets.some(role=>!ordered[role].length))return [];
 const count=Math.min(96,Math.max(...targets.map(role=>ordered[role].length))*2),out=[];
 for(let n=0;n<count;n++){
  const used=new Set(fixed.map(s=>s.champion).filter(Boolean)),picks=new Map();
  for(const [index,role] of targets.entries()){
   const pool=ordered[role],start=(n+Math.floor(seededFraction(seed,role+':'+Math.floor(n/pool.length))*pool.length)+index*13)%pool.length;
   let choice;
   for(let i=0;i<pool.length;i++){
    const hero=pool[(start+i)%pool.length];
    if(!used.has(hero.id)){choice=hero;break;}
   }
   if(!choice)break;used.add(choice.id);picks.set(role,choice.id);
  }
  if(picks.size===targets.length)out.push(fixed.map(s=>picks.has(s.role)?{...s,champion:picks.get(s.role)}:{...s}));
 }
 return out;
}

// The displayed/proposed roster contains only members actually used by scoring.
export function recommendationMembers(result){
 const analyzed=new Set((result.analysis?.members||[]).map(m=>m.role+':'+m.champion));
 return result.slots.filter(s=>s.champion&&(s.party||analyzed.has(s.role+':'+s.champion)));
}

const features=['frontline','engage','peel','sustain','poke','aoe','burst','mobility','cleanup','zone'];
const traitCount=new Uint8Array(1<<features.length);
for(let i=1;i<traitCount.length;i++)traitCount[i]=traitCount[i>>1]+(i&1);
function traitBits(profile){
 let bits=0;
 for(let bit=0;bit<features.length;bit++)if(profile[features[bit]])bits|=1<<bit;
 return bits;
}
const overlap=(a,b)=>traitCount[a&b]/Math.max(1,traitCount[a|b]);

// A substitute can share a play pattern without ever having been played.
// Missing range or unreviewed mechanics must not manufacture similarity.
export function playstyle(champion,p){
 if(!p?.reviewed)return null;
 const range=champion.stats?.attackrange;
 return {build:p.build,traits:traitBits(p),ranged:Number.isFinite(range)?range>250:null};
}
export function playstyleSimilarity(a,b){
 if(!a||!b)return 0;
 return .55*overlap(a.traits,b.traits)+.3*Number(!!a.build&&a.build===b.build)+
  .15*Number(a.ranged!==null&&a.ranged===b.ranged);
}
function describeRank(rank,targets,preferences,personalized,regulars){
 let preferred=0;
 const members=targets.map((role,i)=>{
  const id=rank.heroes[i],signal=preferences[role].get(id);
  if(signal.explicit){
   if(regulars[i])preferred++;
   return null;
  }
  const p=rank.entry.analysis.members.find(m=>m.role===role&&m.champion===id)?.p;
  if(!p)return null;
  // A specialist with one legal main has nothing to rotate. Require a
  // reviewed lane so off-role history cannot displace a regular pick.
  const rotate=regulars[i]>=2&&p.roles?.includes(role)&&signal.repeatable&&signal.value>.5;
  return {id,key:role+':'+id,engage:p.engage&&(personalized||p.frontline),
   traits:traitBits(p),regular:signal.repeatable,substitute:signal.similar,
   rotation:rotate?Math.min(8,(signal.value-.5)*40):0};
 });
 return {...rank,members,preferred,tactic:rank.entry.compositionFit.tactic?.id||'',similarity:0};
}

function similarity(a,b){
 let heroes=0,traits=0,lanes=0,alternatives=0;
 for(let i=0;i<a.members.length;i++){
  const x=a.members[i],y=b.members[i];if(!x||!y)continue;
  lanes++;
  if(x.id===y.id)heroes++;
  // One substitute for a main is useful precisely because it plays alike.
  // Compare subsequent substitutes normally to avoid six copies of a style.
  if(x.substitute&&y.regular)alternatives++;
  else traits+=overlap(x.traits,y.traits);
 }
 return lanes?(.4*heroes+.35*traits)/lanes+(a.tactic&&a.tactic===b.tactic?.25*(1-alternatives/lanes):0):0;
}

// Maximal marginal relevance within each batch. Relax quotas when a lane
// has no alternative, never by expanding the player's pool.
export function diversifyRecommendations(ranks,targets,preferences,count,hasRoomPreferences=false){
 const regulars=targets.map(role=>[...preferences[role].values()].filter(signal=>signal.repeatable).length);
 const personalized=regulars.some(Boolean),scale=1/Math.sqrt(targets.length);
 const pool=ranks.map(rank=>describeRank(rank,targets,preferences,personalized,regulars)),chosen=[];
 const mode=pool[0]?.entry.utility?.mode;
 const rotateLast=mode==='preference'&&!hasRoomPreferences;
 const familiarBonus=mode==='composition'?4:8;
 const compromiseCost=5;
 const novelty=personalized?[12,12,12,6,6,0]:[3,3,3,0,0,0];
 while(chosen.length<count&&pool.length){
  const used=new Map(),tactics=new Set(),unfamiliar=targets.map(()=>0),openers=targets.map(()=>0);
  let bestFit=0;
  for(const rank of pool){
   rank.similarity=0;
   if(Number.isFinite(rank.fit))bestFit=Math.max(bestFit,rank.fit);
  }
  for(let i=0;i<6&&chosen.length<count&&pool.length;i++){
   let winner=0,best=-Infinity,bestTier=-1;
   const needVariety=tactics.size<3&&6-i<=3-tactics.size;
   // Keep the first pick stable. Later seats can show a different tactic
   // without sacrificing an entire lane's familiar choices for variety.
   const tacticBonus=!i&&personalized?5:novelty[tactics.size];
   for(let j=0;j<pool.length;j++){
    const rank=pool[j];
    const novel=rank.tactic&&rank.tactic!=='none'&&!tactics.has(rank.tactic);
    // Two appearances used to exclude a specialist even when every other
    // eligible pick was unplayed. With history, price repetition gradually,
    // most lightly for a member with only one familiar option. Reusing the
    // hero and its archetype describes one repetition, not two.
    // A manual pick is exempt from repetition costs. Where history competes
    // with it, give it the same credit as a main plus one avoided compromise.
    let repeats=i?-rank.preferred*(familiarBonus+compromiseCost):0;
    let fresh=0,compromise=false;
    for(let k=0;k<rank.members.length;k++){
     const member=rank.members[k];if(!member)continue;
     let seen=used.get(member.key)||0;
     // Rotate unfamiliar openers, but two different mains with reliable
     // initiation are still two distinct picks for their owner.
     if(member.engage&&!member.regular)seen=Math.max(seen,openers[k]);
     if(seen>=2)repeats+=(seen-1)*(member.regular?Math.min(8,regulars[k]**2):8);
     if(i&&member.regular){
      repeats-=familiarBonus;
      // With two or three mains, protect the first five choices and
      // avoid displacing a shared room preference for a personal swap.
      if(!seen&&(regulars[k]>=4||rotateLast&&i===5))fresh+=member.rotation;
     }
     // If everyone cannot have their main, avoid asking the same member
     // to make every compromise on a page.
     if(regulars[k]&&!member.regular){
      compromise=true;
      repeats+=unfamiliar[k]*compromiseCost;
     }
    }
    const tier=personalized?0:(repeats?0:2)+Number(needVariety&&novel);
    // Do not spend the rest of the page on much weaker variants of the
    // first choice. Actual public fit is used only when it is known.
    const fitGap=i&&Number.isFinite(rank.fit)?bestFit-rank.fit:0;
    const penalty=personalized?repeats*scale+fitGap*.25+Math.min(10,Math.max(0,fitGap-5)*.5):0;
    // Give an unused main a turn only when nobody with familiar picks
    // has to switch to an unfamiliar champion. Fade out on weaker teams.
    const rotation=fresh&&!compromise&&Number.isFinite(rank.fit)&&rank.fit>=60
     ?Math.max(0,1-fitGap/18)*(fresh*scale+(novel&&tactics.size>=3&&tactics.size<5?6:0)):0;
    const value=rank.rankScore-12*rank.similarity+(novel?tacticBonus:0)+rank.priority*4-penalty+rotation;
    if(tier>bestTier||tier===bestTier&&value>best){winner=j;best=value;bestTier=tier;}
   }
   const [pick]=pool.splice(winner,1);
   chosen.push(pick.entry);
   if(pick.tactic&&pick.tactic!=='none')tactics.add(pick.tactic);
   for(let k=0;k<pick.members.length;k++){
    const m=pick.members[k];if(!m)continue;
    used.set(m.key,(used.get(m.key)||0)+1);
    if(m.engage)openers[k]++;
    if(!m.regular)unfamiliar[k]++;
   }
   if(i<5)for(const rank of pool)rank.similarity=Math.max(rank.similarity,similarity(rank,pick));
  }
 }
 return chosen;
}
