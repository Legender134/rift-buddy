import {profile} from './rules.mjs';

// Deterministic per draft. Never change the reported fit to create novelty.
export function seededFraction(seed,key){
 let hash=2166136261;
 for(const char of String(seed)+'|'+key){hash^=char.codePointAt(0);hash=Math.imul(hash,16777619);}
 hash^=hash>>>16;hash=Math.imul(hash,0x7feb352d);hash^=hash>>>15;
 return (hash>>>0)/4294967296;
}

export function explorationPool(candidates,role,seed='',limit=12,weights=null){
 const selected=new Map();const add=c=>{if(c&&selected.size<limit)selected.set(c.id,c);};
 candidates.slice(0,4).forEach(add);
 // Keep strong anchors, then give familiar legal heroes access to creative
 // archetypes before trait coverage consumes the small exploration pool.
 if(weights)[...candidates].filter(c=>weights[c.id]>0).sort((a,b)=>-Math.log(1-seededFraction(seed,'familiar-creative:'+role+':'+a.id))/weights[a.id]+Math.log(1-seededFraction(seed,'familiar-creative:'+role+':'+b.id))/weights[b.id]).slice(0,4).forEach(add);
 for(const trait of ['poke','peel','sustain','frontline','burst','mobility','zone','cleanup','engage','aoe']){
  const choices=candidates.filter(c=>profile(c,role)[trait]&&!selected.has(c.id));
  choices.sort((a,b)=>seededFraction(seed,role+':'+a.id)-seededFraction(seed,role+':'+b.id));add(choices[0]);
 }
 [...candidates].sort((a,b)=>seededFraction(seed,role+':'+a.id)-seededFraction(seed,role+':'+b.id)).forEach(add);
 return [...selected.values()];
}

// Complete samples reach beyond the top partial beams and the authored library.
// Each lane visits its entire eligible pool before repeating. All real bans,
// pools, unavailable picks and fixed members have already been filtered.
export function discoveryLineups(fixed,targets,candidateSets,seed=''){
 if(targets.length<2)return [];
 const ordered=Object.fromEntries(targets.map(role=>[role,[...candidateSets[role]].sort((a,b)=>seededFraction(seed,role+':'+a.id)-seededFraction(seed,role+':'+b.id))]));
 const count=Math.min(96,Math.max(...targets.map(role=>ordered[role].length))*2),out=[];
 for(let n=0;n<count;n++){
  const used=new Set(fixed.map(s=>s.champion).filter(Boolean)),picks=new Map();
  for(const [index,role] of targets.entries()){
   const pool=ordered[role],start=(n+Math.floor(seededFraction(seed,role+':'+Math.floor(n/pool.length))*pool.length)+index*13)%pool.length;
   const choice=Array.from({length:pool.length},(_,i)=>pool[(start+i)%pool.length]).find(c=>!used.has(c.id));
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
function describeRank(rank,targets,preferences){
 const members=targets.map((role,i)=>{
  const id=rank.heroes[i],signal=preferences[role].get(id);
  if(signal.explicit)return null;
  const p=rank.entry.analysis.members.find(m=>m.role===role&&m.champion===id)?.p;
  if(!p)return null;
  const keys=[role+':'+id];
  if(p.frontline&&p.engage)keys.push(role+':engage-tank');
  return {id,keys,traits:features.filter(key=>p[key])};
 });
 return {...rank,members,tactic:rank.entry.compositionFit.tactic?.id||'',similarity:0};
}

function similarity(a,b){
 let heroes=0,traits=0,lanes=0;
 for(let i=0;i<a.members.length;i++){
  const x=a.members[i],y=b.members[i];if(!x||!y)continue;
  lanes++;
  if(x.id===y.id)heroes++;
  const common=x.traits.filter(key=>y.traits.includes(key)).length;
  traits+=common/Math.max(1,x.traits.length+y.traits.length-common);
 }
 return lanes?(.4*heroes+.35*traits)/lanes+(a.tactic&&a.tactic===b.tactic?.25:0):0;
}

// Maximal marginal relevance within each batch. Relax quotas when a lane
// has no alternative, never by expanding the player's pool.
export function diversifyRecommendations(ranks,targets,preferences,count){
 const pool=ranks.map(rank=>describeRank(rank,targets,preferences)),chosen=[];
 while(chosen.length<count&&pool.length){
  const used=new Map(),tactics=new Set();
  for(const rank of pool)rank.similarity=0;
  for(let i=0;i<6&&chosen.length<count&&pool.length;i++){
   let winner=0,best=-Infinity,bestTier=-1;
   const needVariety=tactics.size<3&&6-i<=3-tactics.size;
   for(let j=0;j<pool.length;j++){
    const rank=pool[j];
    const excess=rank.members.some(m=>m&&m.keys.some(key=>used.get(key)>=2));
    const novel=rank.tactic&&rank.tactic!=='none'&&!tactics.has(rank.tactic);
    // Prefer satisfying the repeat cap, then fill any remaining tactic
    // slots. No arbitrary score penalty can defeat a hard pool constraint.
    const tier=(excess?0:2)+Number(needVariety&&novel);
    const value=rank.rankScore-12*rank.similarity+(novel&&tactics.size<3?3:0)+rank.priority*4;
    if(tier>bestTier||tier===bestTier&&value>best){winner=j;best=value;bestTier=tier;}
   }
   const [pick]=pool.splice(winner,1);
   chosen.push(pick.entry);
   if(pick.tactic&&pick.tactic!=='none')tactics.add(pick.tactic);
   for(const m of pick.members)if(m)for(const key of m.keys)used.set(key,(used.get(key)||0)+1);
   if(i<5)for(const rank of pool)rank.similarity=Math.max(rank.similarity,similarity(rank,pick));
  }
 }
 return chosen;
}
