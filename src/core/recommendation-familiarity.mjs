import {cleanChampionUsage,championUsageWeights,familiarMass} from './champion-usage.mjs';
import {seededFraction,seededHeroDraw} from './recommendation-diversity.mjs';
import {draftRoleOwnedByOther,localDraftPosition} from './draft.mjs';
const roles=['top','jungle','mid','bottom','support'];

// This canonical shape is also the worker/cache boundary. Timing, scan progress
// and nicknames cannot invalidate an otherwise identical preference.
export function canonicalFamiliarity(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>5)throw Error('成员英雄偏好格式不正确');
 return Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).flatMap(([role,member])=>{
  if(!roles.includes(role)||!member||typeof member.member!=='string'||!member.member||member.member.length>96)throw Error('英雄偏好缺少成员位置');
  const usage=cleanChampionUsage(member.usage);if(!Object.keys(usage.counts).length)return [];
  return [{role,member:member.member,mass:familiarMass(member.mass),usage:{sampled:Object.values(usage.counts).reduce((a,b)=>a+b,0),counts:usage.counts}}];
 });
}

export function localChampionFamiliarity({client,slots,scope,ownRole,playerPosition,summary,mass}){
 if(!summary?.session||!summary.usage?.sampled)return {};
 if(!client?.connected){
  // Offline research requires an explicit lane and a previously loaded
  // account-scoped summary. Do not infer ownership from a lone party mark.
  if(summary.cached!==true||!/^[a-f0-9]{32}$/.test(summary.session)||!['offline','ready','partial','loading'].includes(summary.status)||
     !roles.includes(ownRole)||!slots.some(s=>s.role===ownRole))return {};
  return {[ownRole]:{member:'offline:'+summary.session,mass:familiarMass(mass),usage:cleanChampionUsage(summary.usage)}};
 }
 if(!['loading','ready','partial'].includes(summary.status))return {};
 const cell=client.session?.localPlayerCellId,bound=Number.isInteger(cell)?slots.filter(slot=>slot.clientCellId===cell):[];
 if(Number.isInteger(cell)&&client.session?.myTeam?.filter(player=>player.cellId===cell).length>1)return {};
 const planned=slots.filter(slot=>slot.party),single=['party','context'].includes(scope)&&Number.isInteger(cell)&&cell>=0&&cell<30&&client.session?.myTeam?.filter(player=>player.cellId===cell).length===1&&planned.length===1&&!planned[0].locked&&(!Number.isInteger(planned[0].clientCellId)||planned[0].clientCellId===cell)?planned[0].role:'';
 const position=localDraftPosition(slots,client.session,playerPosition,ownRole);
 const mine=position.role||(!Number.isInteger(cell)&&roles.includes(ownRole)?ownRole:bound.length===1?bound[0].role:single);
 const targets=scope==='solo'&&!position.conflictRole?roles:mine?[mine]:[];
 const member={member:'local:'+summary.session,mass:familiarMass(mass),usage:cleanChampionUsage(summary.usage)};
 // A lone prospective local candidate may use own preferences before its lane
 // is confirmed. This is a search preference, never a client lane binding.
 return Object.fromEntries(targets.filter(role=>slots.some(s=>s.role===role)&&!draftRoleOwnedByOther(slots,client.session,role,cell)).map(role=>[role,member]));
}

export function roleFamiliarityWeights(targets,candidates,profiles){
 const weights={};for(const profile of canonicalFamiliarity(profiles))if(targets.includes(profile.role))weights[profile.role]=championUsageWeights(candidates[profile.role],profile.usage,profile.mass);
 return weights;
}

// For anonymous, unbound room summaries only, compare the group as a whole.
// A shared favourite can cover at most one member, and a prolific member can
// cover at most one open slot. No proposed assignment or count is returned.
export function roomPreferences(targets,candidates,shared,history,ownRole,confidenceFor=()=>1){
 const open=targets.flatMap((role,i)=>role!==ownRole&&!history.has(role)?[i]:[]);
 if(!shared.length||targets.length<2||!open.length)return null;
 const bound=new Set([...history.values()].map(row=>row.member));
 const available=new Set(open.flatMap(i=>candidates[targets[i]].map(c=>c.id)));
 const members=[],hints=new Map();
 for(const {member,mass,usage} of shared){
  if(bound.has(member)||!mass)continue;
  const choices=Object.entries(usage.counts).filter(([id,n])=>available.has(id)&&n>=3);
  if(!choices.length)continue;
  const peak=Math.max(...choices.map(([,n])=>n)),weight=mass*peak/(peak+4)/Math.log1p(peak);
  members.push(new Map(choices.map(([id,n])=>[id,weight*Math.log1p(n)])));
  // Keep candidates during beam expansion before the final assignment is
  // known. The best plausible member gives an upper bound for each slot.
  for(const index of open){
   const role=targets[index],picks=candidates[role].filter(c=>usage.counts[c.id]>=3);
   if(!picks.length)continue;
   const n=Math.max(...picks.map(c=>usage.counts[c.id]));
   const strength=mass*n/(n+4)/Math.log1p(n);
   if(!hints.has(role))hints.set(role,new Map());
   const lane=hints.get(role);
   for(const c of picks){
    const value=confidenceFor(c,role)*strength*Math.log1p(usage.counts[c.id]);
    lane.set(c.id,Math.max(value,lane.get(c.id)||0));
   }
  }
 }
 if(!members.length)return null;
 // At most 5 open roles (32 subsets). Descending masks prevent counting a
 // second champion for the same member in this pass.
 const scores=new Float64Array(1<<open.length),values=new Float64Array(open.length);
 function coverage(heroes){
  scores.fill(-Infinity);scores[0]=0;
  let best=0;
  for(const choices of members){
   for(let i=0;i<open.length;i++)values[i]=choices.get(heroes[open[i]])||0;
   for(let mask=scores.length-2;mask>=0;mask--)for(let i=0;i<values.length;i++){
    const bit=1<<i;
    if(!values[i]||mask&bit)continue;
    const value=scores[mask]+values[i];
    if(value>scores[mask|bit])scores[mask|bit]=value;
    if(value>best)best=value;
   }
  }
  return best/Math.min(open.length,members.length);
 }
 return {coverage,hints};
}
function race(seed,key,weight){return weight>0?-Math.log(1-seededFraction(seed,key))/weight:Infinity;}

// Complete bounded samples bypass partial-beam pruning. No preference can add
// a hero excluded by the existing lane, pool, ban, ownership or lock filters.
export function familiarityLineups(fixed,targets,candidates,weights,seed='',limit=48){
 if(!targets.some(role=>weights[role]))return [];
 const pools=Object.fromEntries(targets.map(role=>[role,candidates[role]
  .filter(c=>!weights[role]||weights[role][c.id]>0)
  .map(c=>({id:c.id,weight:weights[role]?.[c.id]??1,rank:0}))]));
 const order=[...targets].sort((a,b)=>pools[a].length-pools[b].length||a.localeCompare(b)),out=[];
 if(!pools[order[0]].length)return out;
 const compare=(a,b)=>a.rank-b.rank||a.id.localeCompare(b.id);
 const occupied=fixed.map(s=>s.champion).filter(Boolean);
 for(let draw=0;draw<limit;draw++){
  const used=new Set(occupied),chosen=new Map();
  // The first free hero in a weighted ordering is its minimum free rank.
  // Usually every lane can take that hero. Only a collision that blocks a
  // later lane needs the full ordered backtracking search.
  for(const role of order){
   const random=seededHeroDraw(seed,`familiar:${draw}:${role}`);
   let best=null;
   for(const hero of pools[role]){
    hero.rank=-Math.log(1-random(hero.id))/hero.weight;
    if((!best||compare(hero,best)<0)&&!used.has(hero.id))best=hero;
   }
   if(best){used.add(best.id);chosen.set(role,best.id);}
  }
  if(chosen.size<order.length){
   for(const role of order)pools[role].sort(compare);
   for(const hero of chosen.values())used.delete(hero);
   chosen.clear();
   let steps=0;
   function fill(index){
    if(index===order.length)return true;
    const role=order[index];
    for(const hero of pools[role]){
     if(++steps>256)return false;
     if(used.has(hero.id))continue;
     used.add(hero.id);chosen.set(role,hero.id);
     if(fill(index+1))return true;
     used.delete(hero.id);chosen.delete(role);
    }
    return false;
   }
   if(!fill(0))continue;
  }
  out.push(fixed.map(slot=>chosen.has(slot.role)?{...slot,champion:chosen.get(slot.role)}:{...slot}));
 }
 return out;
}

// Use log probabilities so a five-person product cannot underflow. This changes
// selection frequency only, never the composition's mechanism score.
export function familiarityWinner(entries,targets,weights,seed,index,{bestVariant=false}={}){
 const weighted=targets.filter(role=>weights[role]);if(!weighted.length)return null;
 const groups=new Map();
 for(const entry of entries){
  const picks=weighted.map(role=>[role,entry.slots.find(s=>s.role===role)?.champion]);let log=0;
  for(const [role,hero]of picks){const probability=weights[role][hero]||0;log+=probability?Math.log(probability):-Infinity;}
  if(!Number.isFinite(log))continue;
  // More unweighted teammate variants must not buy this member more mass.
  const key=JSON.stringify(picks.sort(([a],[b])=>a.localeCompare(b)));if(!groups.has(key))groups.set(key,{key,log,entries:[]});groups.get(key).entries.push(entry);
 }
 const max=Math.max(...[...groups.values()].map(group=>group.log));if(!Number.isFinite(max))return null;
 let winner=null,best=Infinity;
 for(const group of groups.values()){const rank=race(seed,`preference:${index}:${group.key}`,Math.exp(group.log-max));if(rank<best){best=rank;winner=group;}}
 const fit=entry=>entry.compositionFit?.rawScore??entry.score??0,ceiling=Math.max(...winner.entries.map(fit));
 const variants=bestVariant?winner.entries.filter(entry=>fit(entry)>=ceiling-5):winner.entries;
 return variants.map(entry=>({entry,rank:seededFraction(seed,`variant:${index}:`+entry.slots.map(s=>s.role+':'+(s.champion||'')).sort().join('|'))})).sort((a,b)=>a.rank-b.rank)[0].entry;
}
