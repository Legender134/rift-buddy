import {readHexBench} from './hex-draft.mjs';
import {HEX_DRAFT_TRAITS} from './hex-draft-profiles.mjs';
import {cleanChampionUsage,familiarMass} from './champion-usage.mjs';
import {hexChampionStatistics} from './hex-champion-statistics.mjs';

function coverageFit(team,profile){
 const complete=team.length===5&&new Set(team.map(p=>p.cellId)).size===5&&team.every(p=>p.hero),profiles=team.map(p=>profile(p.hero));
 const rows=HEX_DRAFT_TRAITS.map(([key,label,weight])=>({label,points:weight*10,state:profiles.some(p=>p?.traits[key]===true)?'covered':complete&&profiles.every(p=>p?.traits[key]===false)?'missing':'pending'}));
 const minimum=rows.filter(r=>r.state==='covered').reduce((n,r)=>n+r.points,0),maximum=minimum+rows.filter(r=>r.state==='pending').reduce((n,r)=>n+r.points,0);
 return {minimum,maximum,covered:rows.filter(r=>r.state==='covered').map(r=>r.label),missing:rows.filter(r=>r.state==='missing').map(r=>r.label),pending:rows.filter(r=>r.state==='pending').map(r=>r.label)};
}
function orderLineups(rows,fit=row=>row.fit,limit=rows.length){
 // There are at most 66 distinct intervals in this five-trait, ten-point grid.
 // Compare those groups once instead of a cubic sort of a large final beam.
 const grouped=new Map(),result=[];
 rows.forEach((row,index)=>{const score=fit(row);if(score.maximum<60)return;const key=score.minimum+':'+score.maximum;if(!grouped.has(key))grouped.set(key,{score,rows:[],at:0,blocked:0,after:[]});grouped.get(key).rows.push({row,index});});
 const groups=[...grouped.values()];for(const a of groups)for(const b of groups)if(a!==b&&a.score.minimum>=b.score.maximum&&a.score.maximum>b.score.minimum){a.after.push(b);b.blocked++;}
 while(result.length<limit){const ready=groups.filter(g=>!g.blocked&&g.at<g.rows.length);if(!ready.length)break;const next=ready.reduce((a,b)=>a.rows[a.at].index<b.rows[b.at].index?a:b);result.push(next.rows[next.at++].row);if(next.at===next.rows.length)for(const g of next.after)g.blocked--;}
 return result;
}

// Keep party membership tied to current public cells, never default Rift lanes.
export function hexPartyCells(client,slots=[]){
 const session=client?.session,team=session?.myTeam||[],cells=new Set(team.map(p=>p.cellId)),members=new Set([session?.localPlayerCellId]);
 for(const member of client?.party?.members||[])if(cells.has(member.cellId))members.add(member.cellId);
 for(const slot of slots)if(cells.has(slot.clientCellId)&&slot.partyManual){if(slot.party)members.add(slot.clientCellId);else if(slot.clientCellId!==session?.localPlayerCellId)members.delete(slot.clientCellId);}
 return [...members].filter(cell=>Number.isInteger(cell)&&cells.has(cell));
}

// Five reviewed traits make a compact mask. Pending evidence contributes
// only to the upper edge, never to the confirmed score or a missing trait.
const weights=new Uint8Array(1<<HEX_DRAFT_TRAITS.length);
for(let mask=0;mask<weights.length;mask++)for(let i=0;i<HEX_DRAFT_TRAITS.length;i++){
 if(mask&(1<<i))weights[mask]+=HEX_DRAFT_TRAITS[i][2]*10;
}
function coverageBits(profile){
 let covered=0,pending=0;
 for(let i=0;i<HEX_DRAFT_TRAITS.length;i++){
  const value=profile?.traits[HEX_DRAFT_TRAITS[i][0]];
  if(value===true)covered|=1<<i;
  else if(value!==false)pending|=1<<i;
 }
 return {covered,pending};
}

function localPreference(history,pool,allowed){
 if(!history?.usage?.sampled||history.mass===0)return new Map();
 let counts;
 try{({counts}=cleanChampionUsage(history.usage));}catch{return new Map();}
 const plays=pool.filter(h=>allowed.has(h.key)&&Object.hasOwn(counts,h.id)&&counts[h.id]>=3);
 if(!plays.length)return new Map();
 const highest=Math.max(...plays.map(h=>counts[h.id]));
 const total=plays.reduce((sum,h)=>sum+counts[h.id],0);
 const strength=familiarMass(history.mass)*total/(total+4);
 return new Map(plays.map(h=>[h.key,strength*Math.log1p(counts[h.id])/Math.log1p(highest)]));
}

// Ranking-only ceiling. Never change the public bench or a displayed fit.
const preferenceLimit=.12;
const compareKeys=(a,b)=>a.signature.localeCompare(b.signature);
const neutralOrder=(a,b)=>b.fit-a.fit||b.rate-a.rate||compareKeys(a,b);
const personalOrder=(a,b)=>b.fit-a.fit||b.personal-a.personal||neutralOrder(a,b);

// Show different mains within the same public coverage interval. Repeating
// one pick reduces only its preference bonus, not its displayed coverage.
function rotateBenchChoices(page,pool,interval){
 const counts=new Map(),used=new Set();
 return page.map(slot=>{
  const {minimum,maximum}=interval(slot);
  let best=null,high=-Infinity;
  for(const row of pool){
   if(row.fit!==slot.fit||used.has(row))continue;
   const next=interval(row);
   if(minimum!==next.minimum||maximum!==next.maximum)continue;
   const appearances=counts.get(row.self)||0;
   const score=row.rate+preferenceLimit*row.preference/(1+appearances);
   if(score>high){best=row;high=score;}
  }
  used.add(best);
  counts.set(best.self,(counts.get(best.self)||0)+1);
  return best;
 });
}

export function hexPartyDraft({data,client,slots=[],history=null}){
 const {draft:base,getProfile:traits,bench,unavailable:disabled}=readHexBench({data,client});
 const members=new Set(hexPartyCells(client,slots)),party=base.team.filter(p=>members.has(p.cellId)),occupied=new Set(base.team.filter(p=>!members.has(p.cellId)&&p.hero).map(p=>p.hero.key));
 const statistics=hexChampionStatistics(data),rates=new Map((statistics?.rows||[]).map(r=>[r.hero,r])),selected=new Map(base.team.filter(p=>p.hero).map(p=>[p.hero.id,p.self?'self':members.has(p.cellId)?'party':'teammate']));
 const localAllowed=new Set(base.candidates.map(row=>row.hero.key));
 // A missing/expired eligibility cache must not turn a real bench click into
 // a read-only preview. This is permission to request a swap, not to write:
 // the selection service re-reads the session and eligibility before swapping.
 const board=data.champions.filter(hero=>bench.has(hero.key)).map(hero=>({hero,statistics:rates.get(hero.id)||null,selected:selected.get(hero.id)||null,inBench:true,available:localAllowed.has(hero.key)})).sort((a,b)=>(b.statistics?.winRate??-1)-(a.statistics?.winRate??-1)||a.hero.key-b.hero.key);
 if(!base.active||!base.benchKnown||!base.own||!party.length)return {...base,party,board,statistics,lineups:[]};
 const all=new Map(data.champions.map(h=>[h.key,h])),pool=[...new Set([...bench,...party.filter(p=>p.hero).map(p=>p.hero.key)])].map(id=>all.get(id)).filter(h=>h&&!occupied.has(h.key)&&!disabled.has(h.key));
 if(base.own.hero)localAllowed.add(base.own.hero.key);
 // Only compare a trait across the full pool if every value is known.
 const fixed=base.team.filter(p=>!members.has(p.cellId));
 const complete=base.team.length===5&&fixed.every(p=>p.hero);
 const fixedBits=fixed.map(p=>coverageBits(traits(p.hero)));
 const initial=fixedBits.reduce((mask,p)=>mask|p.covered,0);
 const unknown=fixedBits.reduce((mask,p)=>mask|p.pending,0);
 const ratesComparable=pool.every(h=>rates.has(h.id));
 const ownCell=base.own.cellId;
 const uniqueOwner=ownCell>=0&&ownCell<30&&client.session.myTeam.filter(p=>p.cellId===ownCell).length===1;
 const favorite=localPreference(uniqueOwner?history:null,pool,localAllowed);
 const options=pool.map((hero,index)=>({hero,bit:1n<<BigInt(index),...coverageBits(traits(hero)),
  rate:ratesComparable?rates.get(hero.id).winRate:0,preference:favorite.get(hero.key)||0}));
 const common=~options.reduce((mask,p)=>mask|p.pending,unknown);
 const comparable=HEX_DRAFT_TRAITS.filter((_,i)=>common&(1<<i));
 const players=[...party].sort((a,b)=>Number(b.self)-Number(a.self));
 let plans=[{used:0n,covered:initial,pending:unknown,sum:0,signature:''}];
 for(const [depth,player] of players.entries()){
  const choices=options.filter(({hero})=>player.self?localAllowed.has(hero.key):
   hero.key===player.hero?.key||bench.has(hero.key)&&!selected.has(hero.id));
  const bySet=new Map();
  for(const plan of plans)for(const option of choices){
   if(plan.used&option.bit)continue;
   const used=plan.used|option.bit,covered=plan.covered|option.covered,pending=plan.pending|option.pending;
   const sum=plan.sum+option.rate,rate=sum/(depth+1);
   const preference=player.self?option.preference:plan.preference;
   const row={used,covered,pending,fit:weights[covered&common],sum,rate,preference,personal:rate+preferenceLimit*preference,
    signature:plan.signature+(depth?',':'')+option.hero.key,parent:plan,hero:option.hero,
    self:player.self?option.hero.key:plan.self};
   const prior=bySet.get(used);
   if(!prior||personalOrder(row,prior)<0)bySet.set(used,row);
  }
  // Assignments using the same set have identical future constraints.
  // Keep the original public leaders as well as personal alternatives.
  const unique=[...bySet.values()];
  if(depth===players.length-1){
   const ranked=unique.sort(neutralOrder);
   const interval=row=>({minimum:weights[row.covered],maximum:complete?weights[row.covered|row.pending]:100});
   plans=orderLineups(ranked,interval,6);
   if(favorite.size)plans=rotateBenchChoices(plans,ranked,interval);
  }else{
   plans=unique.sort(neutralOrder).slice(0,24);
   if(favorite.size){
    const retained=new Set(plans),counts=new Map();
    for(const pick of unique.sort(personalOrder)){
     if(!pick.preference||retained.has(pick))continue;
     const n=counts.get(pick.self)||0;
     if(n>=4)continue;
     counts.set(pick.self,n+1);
     plans.push(pick);
     if(plans.length===40)break;
    }
   }
  }
 }
 const lineups=plans.map(plan=>{
  const rows=[];
  for(let k=players.length-1;k>=0;k--){rows[k]={...players[k],hero:plan.hero};plan=plan.parent;}
  const team=[...fixed,...rows];
  return {members:rows,fit:coverageFit(team,traits),
   traits:comparable.filter(([key])=>team.some(p=>traits(p.hero)?.traits[key]===true)).map(([,label])=>label),
   evidence:rows.map(p=>({hero:p.hero.name,traits:traits(p.hero)?.evidence||null})),
   pending:rows.some(p=>!traits(p.hero)||HEX_DRAFT_TRAITS.some(([key])=>traits(p.hero).traits[key]===null)),
   unchanged:rows.every((p,i)=>players[i].hero?.id===p.hero.id)};
 });
 return {...base,party,board,statistics,lineups};
}
