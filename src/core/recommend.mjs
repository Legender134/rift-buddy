import {reviewedCatalogLinks} from './catalog-link-review.mjs';
import { ROLES, DUOS, TRIOS, CROSS_SYNERGIES,RULES_PATCH,RULES_VERSION,RULE_CATALOG,profile,conventionalRole } from './rules.mjs';
import {draftTargets,scopeSlots,effectiveDraftScope,CLIENT_POSITION_ROLES,localDraftPosition} from './draft.mjs';
import {publicDraftTeam,unavailableDraftKeys} from './ranked-draft.mjs';
import {publicUnavailableChampions} from './pick-eligibility.mjs';
import {recommendationDraft,clientRecommendationDraft,lockedOwnSlot,confirmedPlayerPick} from './draft-intents.mjs';
import {validPartyCount,reconcilePartyRange} from './party-range.mjs';
import {clientContextDraft,publicAllyIds} from './client-context-draft.mjs';
export {clearClientPicks} from './draft.mjs';
import {comboLoadout,loadoutOptions,LOADOUTS} from './loadouts.mjs';
import {generateCreativeTrios} from './creative-trios.mjs';
import {creativePlanMatches,creativeMemberCombo,validateCreativePlan,creativePlanId,resultCooperation} from './creative-plan.mjs';
import {createRankedMatchupIndex,offRoleConfidence} from './ranked-statistics.mjs';
import {createPartyCounterplay} from './party-counterplay.mjs';
import {createCooperationGraph,cooperationPlan} from './cooperation.mjs';
import {reviewedCatalogEntry} from './mechanic-review.mjs';
import {createPairStatisticsIndex} from './pair-statistics.mjs';
import {rememberSearchValue} from './search-cache.mjs';
import {compositionFit} from './composition-fit.mjs';
import {reuseUnchangedData} from './content-fingerprint.mjs';
import {sameBuildSource} from './build-source.mjs';
import {comboMembers} from './combo-members.mjs';
import {discoveryLineups,seededFraction,diversifyRecommendations} from './recommendation-diversity.mjs';
import {canonicalFamiliarity,roleFamiliarityWeights,familiarityLineups,roomPreferences} from './recommendation-familiarity.mjs';
import {roomChampionUsageWeights} from './champion-usage.mjs';
import {canonicalRoomFamiliarity} from './room-familiarity.mjs';
import {RECOMMENDATION_MODES,lanePreferences,recommendationMode as normalizeMode,preferenceLineups,scoreRecommendation} from './recommendation-utility.mjs';
import {recommendationFit,meetsRecommendationFit,withRecommendationFit} from './recommendation-policy.mjs';
import {applicableCommunityCombinations,communityLineups,communityRecommendation,communityFitException} from './recommendation-community.mjs';
import {strategyTraits,strategySummary,summarizeEnemyTraits,opponentFit,opponentAdjustment} from './strategy.mjs';
import {
 signature,comboIndex,matchingCombos,fitCatalogIndexes,
 teamAnalysis,analyzeTeam,findTrio,automaticCreativePlan,currentCombo,comboContextKnown,selectedCatalogCombo
} from './team-analysis.mjs';
export {analyzeTeam,findTrio,automaticCreativePlan,currentCombo,comboContextKnown,selectedCatalogCombo};

export function createSlots() {
 return ROLES.map(r=>({role:r.id, champion:null, locked:false, party:['mid','bottom','support'].includes(r.id)}));
}
// A lobby identifies the group before champion-select supplies player cells.
// Only its provisional recommendation range changes; no player or lane is bound.
export function applyLobbyPartyRange(slots,party){
 const next=structuredClone(slots);
 if(!['lobby','known'].includes(party?.status))return next;
 const members=Array.isArray(party.members)?party.members:[],count=Math.min(next.length,Math.max(members.length,Number.isInteger(party.lobbyCount)?party.lobbyCount:0));
 if(!count)return next;
 const used=new Set(next.filter(s=>s.partyManual&&s.party).map(s=>s.role)),claimed=new Set(),limit=Math.max(count,used.size);
 const available=slot=>slot&&!claimed.has(slot.role)&&!(slot.partyManual&&!slot.party);
 for(const member of [...members].sort((a,b)=>Number(b.local===true)-Number(a.local===true))){
  const preferred=[member.firstPosition,member.secondPosition].map(value=>CLIENT_POSITION_ROLES[String(value||'').toUpperCase()]).filter(Boolean);
  const target=preferred.map(role=>next.find(s=>s.role===role)).find(s=>available(s)&&(used.has(s.role)||used.size<limit));
  if(target){used.add(target.role);claimed.add(target.role);}
 }
 // Prefer empty positions for the remaining provisional range. Existing local
 // heroes and manual positions stay intact even when the board is already full.
 const fallback=[...next].sort((a,b)=>Number(!!a.champion||a.manualPosition||Number.isInteger(a.clientCellId))-Number(!!b.champion||b.manualPosition||Number.isInteger(b.clientCellId)));
 for(const slot of fallback)if(used.size<limit&&available(slot)){used.add(slot.role);claimed.add(slot.role);}
 return next.map(slot=>slot.partyManual?slot:{...slot,party:used.has(slot.role)});
}
export function validateSlots(slots, champions) {
 if(!Array.isArray(slots)||slots.length!==5||slots.some(s=>!s||typeof s!=='object')) throw new Error('阵容位置格式不正确');
 if(new Set(slots.map(s=>s.role)).size!==5||slots.some(s=>!ROLES.some(r=>r.id===s.role))) throw new Error('请为五个位置各保留一个槽位');
 const ids=slots.map(s=>s.champion).filter(Boolean);
 if(new Set(ids).size!==ids.length)throw new Error('同一英雄不能出现在我方两个位置');
 const available=new Set(champions.map(c=>c.id));
 if(ids.some(id=>!available.has(id)))throw new Error('所选英雄已不在当前资料中，请重新选择');
}
const NO_COMBOS=[];
// A solo pick is evaluated against alternative ways to do its job. A
// second tool adds at most two points, irrespective of further tags.
const LANE_TOOLS={
 top:['frontline','sustain','mobility','burst','zone'],
 jungle:['engage','mobility','burst','cleanup','sustain','peel'],
 mid:['burst','poke','zone','sustain','mobility','aoe'],
 bottom:['sustain','poke','burst','cleanup'],
 support:['peel','engage','poke','zone'],
};
function soloQuality({p,role}){
 const tools=LANE_TOOLS[role]||[];
 const count=tools.reduce((n,key)=>n+Number(!!p[key]),0);
 return 60+(count?14:0)+(count>1?2:0);
}
// Keep detached public evidence and mechanism scores separate from drafts.
const publicScoreSnapshots=new WeakMap();
const compositionScoreTables=new WeakMap();
function championProjection({id,key,name,tags,info,stats,combatStatsSource,mechanics,mechanicSource}){
 return {id,key,name,tags,info,stats,combatStatsSource,mechanics,mechanicSource};
}
function projectChampions(champions,snapshot){
 const saved=snapshot?.champions;
 if(!saved){
  const projection=champions.map(championProjection);
  if(snapshot)snapshot.champions=projection;
  return projection;
 }
 if(snapshot.workerOwned)return saved;
 // Uncaptured evidence can still refer to an older, replaced source object.
 // Refresh those references from the contents validated for this search.
 for(let i=0;i<saved.length;i++)if(!snapshot.captured.has(saved[i])){
  Object.assign(saved[i],championProjection(champions[i]));
 }
 return saved;
}
function newPublicScoreSnapshot(champions,workerOwned=false){
 return {champions,workerOwned,captured:new Set(),profileTables:new WeakMap(),scoringGraphs:new WeakMap(),fitGraphs:new WeakMap()};
}
function publicScoreSnapshot(owner,projection){
 return reuseUnchangedData(publicScoreSnapshots,owner,owner,()=>newPublicScoreSnapshot(projection),()=>null);
}
function publicProfiles(champions,snapshot){
 return snapshot?reuseUnchangedData(snapshot.profileTables,champions,ROLES,()=>new Map()):new Map();
}
function publicCooperationGraph(champions,links,currentPatch,cache){
 if(!cache)return createCooperationGraph(champions,{links,currentPatch});
 // A retained graph contains public roles, relationships and spell proofs.
 // Separate fit and scoring contexts can use different reviewed link sets.
 return reuseUnchangedData(cache,champions,{links,currentPatch,rulesPatch:RULES_PATCH,rulesVersion:RULES_VERSION,roles:ROLES},
  ()=>createCooperationGraph(champions,{links,currentPatch,cacheLimit:4096}));
}
function scalarCompositionScore(analysis,context){
 const scores=context.compositionScores;
 let key='';
 if(scores){
  for(const member of analysis.members){
   if(member.compositionKey===undefined){
    const {ad,ap}=member.p.damageWeights;
    if(typeof member.champion!=='string'||typeof member.role!=='string'||!Number.isFinite(ad)||!Number.isFinite(ap)){
     return compositionFit(analysis,context.cooperationGraph,{details:false}).rawScore;
    }
    const tuple=JSON.stringify([member.champion,member.role,ad,ap]);
    member.compositionKey=tuple.length+':'+tuple;
   }
   key+=member.compositionKey;
  }
  const prior=scores.get(key);
  if(prior!==undefined)return prior;
 }
 const score=compositionFit(analysis,context.cooperationGraph,{details:false}).rawScore;
 if(scores)rememberSearchValue(scores,key,score,8192);
 return score;
}
function publicGradeKey(slots,style,requestedIds,championOrder){
 let key=style;
 for(const {role,champion} of slots)if(champion){
  key+=':'+role+':'+championOrder.get(champion)+(requestedIds.includes(champion)?'+':'-');
 }
 return key;
}
function grade(slots, champions, style, requestedIds=[],roleWeights={},context,level='full') {
 const scoreOnly=level==='score',ranking=level==='ranking',compact=scoreOnly||ranking;
 slots=scopeSlots(slots,context?.scope);
 const slotSignature=scoreOnly&&context?.scoreCache?signature(slots):undefined;
 const cacheKey=slotSignature===undefined?null:slotSignature+'|'+[...requestedIds].sort().join(',');
 if(cacheKey&&context.scoreCache.has(cacheKey))return context.scoreCache.get(cacheKey);
 const needsCombos=!compact||slots.some(slot=>context.damageLoadoutMembers.get(slot.role)?.has(slot.champion));
 const publicGrades=scoreOnly&&!needsCombos?context.publicGrades:null;
 const publicKey=publicGrades?publicGradeKey(slots,style,requestedIds,context.championOrder):null;
 if(publicKey){
  const prior=publicGrades.get(publicKey);
  if(prior!==undefined)return prior;
 }
 const catalog=needsCombos?matchingCombos(slots,context?.comboCache,slotSignature,context?.comboIndex):NO_COMBOS;
 const a=teamAnalysis(slots,champions,context,compact,catalog,compact);
 // One known player cannot cover an entire team. Use lane responsibilities
 // rather than rewarding a lone champion for being tank, initiator and peel
 // simultaneously. Source position frequency and player preferences remain
 // separate signals below; these weights are curated, not win probabilities.
 const composition=scoreOnly?null:compositionFit(a,context.cooperationGraph,ranking?{details:false,includeTactic:true}:undefined);
 const quality=a.members.length===1?soloQuality(a.members[0]):scoreOnly?scalarCompositionScore(a,context):composition.rawScore;
 const fit=compact?null:opponentFit(a,context?.enemyTraits);
 const ranked=context?.rankedMatchup?a.members.map(member=>context.rankedMatchup(member.champion,member.role)).filter(Boolean):null;
 const rankedAdjustment=ranked?.length?ranked.reduce((sum,row)=>sum+row.adjustment,0)/ranked.length:0;
 let tuning=0,frequency=0,requested=0;

 if(a.members.length>=3&&style==='balanced'&&Number.isFinite(a.avgDifficulty))tuning-=Math.max(0,a.avgDifficulty-6)*2;
 const scope=context?.scope;
 const party=scope==='bot'&&compact?null:slots.filter(s=>s.party);
 const tempo=context?.play?.tempo;
 // Four/five-person pair tables are display evidence and have no score bonus.
 const pairMembers=scope==='bot'?slots:party;
 const pairEvidence=scope==='solo'||compact?null:context?.pairStatistics?.forMembers(pairMembers);
 const pairBonus=(scope==='solo'?0:compact?(context?.hasPairStatistics?context.pairStatistics.scoreForMembers(pairMembers):0):pairEvidence?.bonus)||0;
 if(tempo&&tempo!=='any')tuning+=Math.min(strategyTraits(a,null)[tempo]||0,8);
 for(const m of a.members){
  if(!requestedIds.includes(m.champion))continue;
  requested++;
  if(!m.p.roles.includes(m.role))tuning-=5;
  tuning-=m.p.difficulty*(style==='balanced'?.5:style==='fun'?.1:0);
  if(context.play.difficulty==='easy')tuning-=m.p.difficulty;
  frequency+=roleWeights[m.champion+':'+m.role]||0;
  if(m.role==='support'&&['crit','onhit','meleeCrit','fighter'].includes(m.p.build))tuning-=5;
 }
 const publicAdjustment=(compact?opponentAdjustment(a,context?.enemyTraits):fit.adjustment)+rankedAdjustment+pairBonus+
  frequency/Math.max(1,requested)*(style==='balanced'?2:style==='fun'?1:0);
 const utility=scoreRecommendation(a.members,requestedIds,context,quality,publicAdjustment,scoreOnly);
 // Play style guides exploration only. A page compares the same utility
 // using its exact visible fit, independently of search noise or difficulty.
 const score=(scoreOnly?utility:utility.score)+tuning/Math.max(1,requested);
 if(scoreOnly){
  if(cacheKey)rememberSearchValue(context.scoreCache,cacheKey,score,8192);
  if(publicKey)rememberSearchValue(publicGrades,publicKey,score,8192);
  return score;
 }
 if(ranking)return {score:utility.score,utility,searchScore:score,compositionFit:composition,analysis:a};
 fit.ranked={adjustment:rankedAdjustment,evidence:ranked?.flatMap(row=>row.evidence)||[]};
 const partyMembers=pairMembers.filter(s=>s.champion);
 const adaptive=context?.cooperationGraph&&scope!=='solo'&&partyMembers.length<=3?cooperationPlan(partyMembers,context.cooperationGraph,{...context.play,catalogStatus:context.planCatalogStatus??context.catalogStatus,catalogReviewPatch:context.patch}):null;
 // Score the known team, but name the plan around controllable party members.
 // Keep useful mixed-party catalog plans when no full-party mechanism exists.
 const onlyMember=scope==='context'&&party.length===1?party[0]:null;
 const ownCandidate=onlyMember&&(requestedIds.includes(onlyMember.champion)||context.mandatoryOwn?.role===onlyMember.role)?onlyMember:null;
 const valid=combo=>reviewedCatalogEntry(combo,context?.catalogStatus,context?.patch);
 const isOwnPlan=combo=>!ownCandidate||comboMembers(combo).some(member=>member.role===ownCandidate.role&&member.champion===ownCandidate.champion);
 const duo=catalog.find(c=>comboMembers(c).length===2&&valid(c)&&isOwnPlan(c))||null;
 const trio=catalog.find(c=>comboMembers(c).length===3&&valid(c)&&isOwnPlan(c))||null;
 const ids=new Set(slots.map(s=>s.champion)),linkHit=new Set(),linkByChamp=context.linkByChamp;
 for(const id of ids)for(const link of linkByChamp.get(id)||[])if(ids.has(link[0])&&ids.has(link[1]))linkHit.add(link);
 const connections=context.catalogLinks.filter(l=>linkHit.has(l)&&(!ownCandidate||l[0]===ownCandidate.champion||l[1]===ownCandidate.champion));
 const relevant=combo=>{
  if(!combo||party.length<2)return !!combo;
  const members=combo.members||[{role:'bottom',champion:combo.carry},{role:'support',champion:combo.support}];
  const belongs=m=>party.some(s=>s.role===m.role&&s.champion===m.champion);
  return adaptive?members.length===party.length&&members.every(belongs):members.some(belongs);
 };
 const partyCombos=matchingCombos(party,context?.comboCache,undefined,context?.comboIndex),partyDuo=partyCombos.find(c=>comboMembers(c).length===2&&valid(c)),partyTrio=partyCombos.find(c=>comboMembers(c).length===3&&valid(c));
 const planDuo=(relevant(partyDuo)?partyDuo:undefined)||(relevant(duo)?duo:undefined),planTrio=(relevant(partyTrio)?partyTrio:undefined)||(relevant(trio)?trio:undefined);
 const out={score:utility.score,utility,searchScore:score,compositionFit:composition,analysis:a,duo:planDuo,trio:planTrio,connections,opponentFit:fit,adaptive,pairEvidence};
 return out;
}
// Full-party planning has no scoring bonus. Build it only for displayed results,
// not every search-beam candidate, and keep all ranking constraints unchanged.
function completePartyPlan(entry,slots,context){
 if(context.scope==='solo'||context.scope==='bot')return entry;
 const members=slots.filter(s=>s.party&&s.champion);if(members.length<4)return entry;
 const plan=cooperationPlan(members,context.cooperationGraph,{...context.play,catalogStatus:context.catalogStatus,catalogReviewPatch:context.patch});
 return plan?{...entry,adaptive:plan,trio:null,duo:null}:entry;
}
const canRefreshCounterplay=(enemies,patch)=>Array.isArray(enemies)&&enemies.length>0&&typeof patch==='string'&&/^\d+\.\d+$/.test(patch);

function attachPartyCounterplay(entry,scope,champions,enemies,patch){
 if(scope==='solo'||entry.creativePlan)return entry;
 const execution=resultCooperation(entry),authored=comboMembers(entry.trio||entry.duo);
 if(execution?.historicalNeutral||!canRefreshCounterplay(enemies,patch))return entry;
 const members=execution?.members||(authored.length?authored:entry.creative?.members||scopeSlots(entry.slots,scope==='bot'?'bot':'party').filter(m=>m.champion));
 const counterplay=createPartyCounterplay(members,enemies,champions,{patch});
 return counterplay?{...entry,counterplay}:entry;
}
function summaryCombo(entry){
 // A party plan describes that group. In whole-team mode, a partial party
 // cannot replace the strategy of the other already picked team members.
 const adaptive=resultCooperation(entry),coversAnalysis=adaptive&&adaptive.members.length===entry.analysis.members.length;
 return entry.trio||entry.duo||(coversAnalysis&&{tempo:adaptive.tempo,why:adaptive.why,risk:adaptive.failures.join(' ')})||(entry.creative&&{tempo:entry.creative.tempo,why:entry.creative.why,risk:entry.creative.caution});
}
function readyCandidate(row){return {row,render:()=>row};}
const EXACT_FIT={compatible:true,exact:true};

function qualifiedRecommendationFit({row,fitException},options,minimum){
 const fit=recommendationFit(row,{...options,soloRole:row.soloRole||options.soloRole});
 return !row.targets.length||!Number.isFinite(minimum)||meetsRecommendationFit(fit,minimum)||
  (row.retain||fitException)&&fit.compatible===true&&fit.exact===true?fit:null;
}

export function recommend(input,{communityCandidates=null}={}){
 const acceptFit=Number.isFinite(input.minimumFitScore)?candidate=>qualifiedRecommendationFit(candidate,{
  ...input,slots:input.fitSlots||input.slots,clientSession:input.fitSession||input.clientSession,scope:input.fitScope||input.scope,
 },input.minimumFitScore):null;
 const candidates=createOrderedRecommendationStream(input,{communityCandidates,acceptFit});
 return candidates.map(candidate=>{
  const row=candidate.render();
  return candidate.fit?withRecommendationFit(row,candidate.fit):row;
 });
}

function createOrderedRecommendationStream({slots,champions,style='fun',excluded=[],publicBans=[],eligibleByRole={},eligibilityStepsByRole={},confirmedPick=null,enemy=[],visibleEnemies=enemy,publicPicks=[],publicAllies=[],rankedDraft=null,sourceRoles=[],limit=5,offset=0,builds={},pairStatistics=null,buildSource,patch,pool:heroPool=[],poolMode='off',recommendationMode,scope='context',soloRole='',soloChampion=null,play={},rolePools={},catalogStatus={},linkReviewContext=null,creativePlan=null,clientSession=null,party=null,includePreselected=false,randomSeed='',familiarityByRole={},roomFamiliarity=[],ownRole=soloRole,playerPosition=null,mode='rift',includeCommunityRecommendations=true}, {communityCandidates=null,deferred=false,scoreSource={owner:champions},replacement=null,acceptFit=null,soloTarget=''}={}) {
 if(!catalogStatus||typeof catalogStatus!=='object'||Array.isArray(catalogStatus))catalogStatus={};
 creativePlan=automaticCreativePlan(creativePlan,catalogStatus,patch);
 const publicUnavailable=publicUnavailableChampions(clientSession,champions);
 publicBans=[...new Set([...publicBans,...publicUnavailable.bans])];
 enemy=[...new Set([...enemy,...publicUnavailable.enemy])];
 if(Array.isArray(clientSession?.myTeam)){
  ({slots,session:clientSession}=clientRecommendationDraft(slots,clientSession,champions,{includePreselected,ownRole:ownRole||soloRole,playerPosition,bans:publicBans,enemy,eligibleByRole}));
  const picked=new Set(clientSession.myTeam.map(player=>champions.find(champion=>Number(champion.key)===Number(player.championId))?.id).filter(Boolean));
  const own=clientSession.myTeam.find(player=>player.cellId===clientSession.localPlayerCellId),ownId=champions.find(champion=>Number(champion.key)===Number(own?.championId))?.id;
  if(ownId&&confirmedPlayerPick(own,clientSession)&&!lockedOwnSlot(slots,clientSession))throw Error('请先确认已锁定英雄的分路，再继续推荐');
  publicPicks=publicPicks.filter(id=>picked.has(id));publicAllies=publicAllies.filter(id=>picked.has(id));
  if(!ownId)confirmedPick=null;
  if(scope==='solo')soloChampion=ownId||null;
 }
 // A saved board may serialize the five lanes in any order. New searches
 // must choose the same graph anchors and plan identity for that same board.
 // Frozen adopted plans retain their own content and execution order.
 if(Array.isArray(slots)&&slots.every(s=>s&&typeof s==='object')){
  slots=[...slots].sort((a,b)=>ROLES.findIndex(r=>r.id===a.role)-ROLES.findIndex(r=>r.id===b.role));
  slots=clientContextDraft(slots,champions,clientSession,{scope:effectiveDraftScope(slots,scope),soloRole,ownRole,playerPosition,bans:publicBans,enemy,eligibleByRole,party,includePreselected});
 }
 // Client projections deliberately drop local proposals. Restore only the
 // unchanged members of this one search, after the last projection (also in
 // the solo recursion). They never become client locks or saved draft state.
 if(replacement){
  const {role,members}=replacement;
  if(!draftTargets(slots,scope,soloRole).includes(role)||scope==='solo'&&soloChampion)throw Error('这个位置已在客户端锁定或不再可编辑，请重新推荐');
  const occupied=new Set([...publicPicks,...publicAllies,...publicAllyIds(clientSession,champions,{includePreselected})]);
  slots=slots.map(slot=>{
   if(slot.role===role)return slot;
   const retained=members.get(slot.role);
   if(slot.champion&&slot.champion!==retained||
      retained&&occupied.has(retained)&&(!slot.champion||!Number.isInteger(slot.clientCellId))){
    throw Error('其他位置的公开选人已变化，请重新推荐');
   }
   return {...slot,champion:retained};
  });
 }
 validateSlots(slots,champions);
 scope=effectiveDraftScope(slots,scope);
 publicAllies=['context','solo'].includes(scope)?publicAllyIds(clientSession,champions,{includePreselected}).concat(publicAllies):[];
 limit=Number.isInteger(limit)?Math.max(0,limit):5;
 offset=Number.isInteger(offset)?Math.max(0,offset):0;
 if(scope==='solo'){
  const options={champions,style,excluded,publicBans,eligibleByRole,eligibilityStepsByRole,confirmedPick,enemy,visibleEnemies,publicPicks,publicAllies,rankedDraft,sourceRoles,builds,pairStatistics,buildSource,patch,pool:heroPool,poolMode,recommendationMode,play,rolePools,catalogStatus,linkReviewContext,creativePlan,clientSession,includePreselected,randomSeed,familiarityByRole,roomFamiliarity,playerPosition,mode,includeCommunityRecommendations};
  const targets=soloChampion?[]:draftTargets(slots,'solo',soloRole);
  if(!targets.length){
    return recommend({...options,clientSession:null,slots:slots.map(s=>({...s,party:false})),limit:1}).map(r=>readyCandidate({...r,slots:structuredClone(slots),scope:'solo',soloRole:soloRole||slots.find(s=>s.champion===soloChampion)?.role||'',title:'我的本局配置',reason:'已选英雄保留，可查看自己的出装与符文；本局位置由你确认。'}));
  }
   const candidates=[],errors=[];
  for(const role of targets){
   try{
    const localCommunity=communityCandidates?[]:null;
    const results=createOrderedRecommendationStream({...options,slots:slots.map(s=>({...s,party:s.role===role})),limit:offset+limit,offset:0},{communityCandidates:localCommunity,deferred,scoreSource,replacement,acceptFit,soloTarget:role});
    const ownLineup=row=>row.slots.map(s=>({...s,party:slots.find(prior=>prior.role===s.role).party}));
    const ownResult=(result,ownSlots=ownLineup(result))=>{
     const hero=ownSlots.find(slot=>slot.role===role).champion;
     return {...result,scope:'solo',soloRole:role,title:ROLES.find(r=>r.id===role).name+' · '+champions.find(c=>c.id===hero)?.name,slots:ownSlots};
    };
    const ownCandidate=({row,render,fitException,fallback,fit})=>{
     const ownSlots=ownLineup(row);
     return {row:{...row,scope:'solo',soloRole:role,slots:ownSlots},fitException,fallback,...(fit?{fit}:{}),render:()=>ownResult(render(),ownSlots)};
    };
    candidates.push(...results.map(ownCandidate));
    if(localCommunity)communityCandidates.push(...localCommunity.map(deferred?ownCandidate:row=>ownResult(row)));
   }
   catch(error){errors.push(error);}
  }
   if(!candidates.length&&errors.length)throw errors[0];
  // Interleave lanes so one lane cannot consume the first page.
   const ordered=[],groups=targets.map(role=>candidates.filter(({row})=>row.targets.includes(role)));
   for(let i=0;i<offset+limit;i++)for(const group of groups){if(group[i])ordered.push(group[i]);}
  return ordered.slice(offset,offset+limit);
 }
 // An old link may be readable in the catalogue while its current source
 // has been withdrawn. Such text cannot return through recommendation hints.
 const currentPatch=patch||champions[0]?.combatStatsSource?.patch;
 const catalogLinks=linkReviewContext?.baseKind==='installed'&&currentPatch===RULES_PATCH?CROSS_SYNERGIES:reviewedCatalogLinks(RULE_CATALOG,{...linkReviewContext,patch:currentPatch});
 const publicSnapshot=scoreSource.snapshot?.champions===champions?scoreSource.snapshot:null;
 const linkByChamp=new Map();for(const link of catalogLinks)for(const id of link.slice(0,2)){if(!linkByChamp.has(id))linkByChamp.set(id,[]);linkByChamp.get(id).push(link);}
 // Profiles are constant for one calculation; reuse them across the search beam.
 // Visibility affects fit in every draft; `enemy` separately controls which
 // heroes cannot be selected. Keep the legacy argument as the default.
 const context={byId:new Map(champions.map(c=>[c.id,c])),mandatoryOwn:lockedOwnSlot(slots,clientSession),publicAllies,profiles:publicProfiles(champions,publicSnapshot),pool:new Set(heroPool),poolMode,scope,play,rolePools,catalogStatus,catalogLinks,linkByChamp,enemyTraits:summarizeEnemyTraits(visibleEnemies,champions),comboCache:new Map(),scoreCache:new Map(),comboLoadouts:new Map()};
 context.preferences={};
 context.recommendationMode=normalizeMode(recommendationMode??play.recommendationMode);
 const history=new Map(canonicalFamiliarity(familiarityByRole).map(row=>[row.role,row]));
 context.baseMembers=new Map();context.averageDifficulty=style==='balanced';context.tempoRequested=play.tempo&&play.tempo!=='any';
 context.compositionScores=null;context.publicGrades=null;
 if(deferred){context.comboIndex=comboIndex();context.loadouts=LOADOUTS;}
 context.rankedMatchup=rankedDraft?.ranked?createRankedMatchupIndex(rankedDraft.enemies,builds,{patch,source:buildSource}):null;
 context.patch=currentPatch;context.cooperationGraph=publicCooperationGraph(champions,catalogLinks,currentPatch,publicSnapshot?.scoringGraphs);
 // The Worker owns this immutable factory for the lifetime of its resources.
 // Ordinary callers can mutate inputs and must rebuild the index each time.
 context.pairStatistics=scoreSource.pairIndex??createPairStatisticsIndex(pairStatistics,champions,{source:buildSource,patch});
 if(scoreSource.workerSnapshot)scoreSource.pairIndex=context.pairStatistics;
 context.hasPairStatistics=!!pairStatistics;
 // Catalog identities and plans do not affect scalar fit. Only a reviewed
 // combo's damage override can change a member profile used by the beam.
 const damageLoadoutMembers=new Map();
 if(LOADOUTS.some(loadout=>loadout.damage))for(const combo of [...TRIOS,...DUOS]){
  if(!reviewedCatalogEntry(combo,catalogStatus,currentPatch))continue;
  for(const {role,champion:id} of comboMembers(combo)){
   const champion={id},loadoutId=comboLoadout(combo,champion,role);
   if(!loadoutId)continue;
   const key=id+':'+role+':'+loadoutId;
   if(!context.comboLoadouts.has(key))context.comboLoadouts.set(key,loadoutOptions(champion,role,'rift').find(entry=>entry.id===loadoutId));
   if(!context.comboLoadouts.get(key)?.damage)continue;
   if(!damageLoadoutMembers.has(role))damageLoadoutMembers.set(role,new Set());
   damageLoadoutMembers.get(role).add(id);
  }
 }
 context.damageLoadoutMembers=damageLoadoutMembers;
 // Rune-page samples are used only as a coarse position-frequency signal.
 // They do not measure how strong a champion or a composition is.
 const maxSamples={},roleWeights={};
 for(const ref of Object.values(builds))if(Number.isFinite(ref.runeSamples))maxSamples[ref.champion]=Math.max(maxSamples[ref.champion]||1,ref.runeSamples);
 for(const ref of Object.values(builds))if(maxSamples[ref.champion])roleWeights[`${ref.champion}:${ref.role}`]=Math.max(0,Math.min(1,ref.runeSamples/maxSamples[ref.champion]));
 const targets=replacement?[replacement.role]:draftTargets(slots,scope);
 // A single target reuses its initial scores in the beam. With multiple
 // targets the beam scores distinct partial lineups; cache their pairs only.
 if(targets.length>1)context.scoreCache=null;
 const unavailable=slots.find(s=>s.champion&&!targets.includes(s.role)&&(publicBans.includes(s.champion)||enemy.includes(s.champion)));
 if(unavailable)throw Error(`${ROLES.find(r=>r.id===unavailable.role).name}的${context.byId.get(unavailable.champion).name}${publicBans.includes(unavailable.champion)?'已被本局禁用':'已被敌方选走，本局不能重复选择'}；已保留阵容，请同步选人或解锁调整后重新推荐`);
 const ownUnavailable=slots.find(s=>s.champion&&!targets.includes(s.role)&&Array.isArray(eligibleByRole[s.role])&&!eligibleByRole[s.role].includes(s.champion)&&!(confirmedPick?.role===s.role&&confirmedPick.champion===s.champion));
 if(ownUnavailable)throw Error(ROLES.find(r=>r.id===ownUnavailable.role).name+'的'+context.byId.get(ownUnavailable.champion).name+'不在本机当前可选范围；已保留阵容，请核对我的位置、同步选人或解锁调整后重新推荐');
 if(!targets.length){
  const g=completePartyPlan(grade(slots,champions,style,[],{},context),slots,context);
  // A newly joined party member needs their own job. Keep the saved subgroup
  // readable, but let the complete current-party candidate cover everyone.
  const group=scopeSlots(slots,scope==='context'?'party':scope);
  // A one-player context plan may include fixed public partners. A saved
  // multi-player party plan cannot keep jobs from a different current group.
  const ownContext=scope==='context'&&group.length===1&&creativePlan?.editableTargets?.length===1&&creativePlan.editableTargets[0]===group[0].role;
  if(creativePlanMatches(creativePlan,slots)&&creativePlan.members.every(m=>(ownContext?slots:group).some(s=>s.role===m.role))&&(!g.adaptive||g.adaptive.members.length<=creativePlan.members.length)){
   let plan=validateCreativePlan(creativePlan,slots);
   // Offer the current public conditions as a new candidate. The accepted
   // input object and its original skill/stage text remain untouched.
   if(canRefreshCounterplay(visibleEnemies,context.patch)&&!plan.shared?.historicalNeutral&&!plan.cooperation?.historicalNeutral){
    const counterplay=createPartyCounterplay(plan.members,visibleEnemies,champions,{patch:context.patch});
    if(JSON.stringify(counterplay)!==JSON.stringify(plan.counterplay??null)){
     plan={...plan,counterplay:counterplay??undefined};
     plan.id=creativePlanId(plan);
     plan=validateCreativePlan(plan,slots);
    }
   }
   const cooperation=['cooperation','shared'].includes(plan.archetype),curated=plan.archetype==='curated',original=curated?creativeMemberCombo(plan,plan.members[0].champion,plan.members[0].role):null;
   // Accepted picks are locked for the next search. That must not grant new
   // replacement permissions to friends who were fixed before the search.
   // Legacy plans have no record of that permission: require an explicit unlock.
   const editableTargets=(plan.editableTargets||[]).filter(role=>scopeSlots(slots,scope).some(s=>s.role===role&&(s.party||['bot','solo'].includes(scope))&&!(clientSession&&s.locked&&Number.isInteger(s.clientCellId))));
   const strategyCombo=plan.members.length===g.analysis.members.length?{tempo:plan.tempo,why:plan.why,risk:plan.caution}:summaryCombo({...g,adaptive:null,creative:null});
    return [readyCandidate({id:signature(slots),slots:structuredClone(slots),...g,trio:curated&&plan.members.length===3?original:null,duo:curated&&plan.members.length===2?original:null,creative:cooperation||curated?null:plan,adaptive:cooperation?(plan.shared||plan.cooperation):curated?null:g.adaptive,creativePlan:plan,origin:curated?'curated':cooperation?'adaptive':'creative',scope,title:plan.name,reason:plan.why,reasonPoints:[plan.why],targets:[],editableTargets,contributions:[],strategy:strategySummary(g.analysis,strategyCombo,play.tempo,context.enemyTraits),catalogState:null})];
  }
   return [readyCandidate(attachPartyCounterplay({id:signature(slots),slots:structuredClone(slots),...g,scope,origin:g.trio||g.duo?'curated':g.adaptive?'adaptive':'generated',title:g.trio?.name||g.duo?.name||g.adaptive?.name||'当前阵容',reason:'当前范围没有未锁定位置，下面展示已选英雄的配合与配置。',reasonPoints:['当前范围没有未锁定位置，下面展示已选英雄的配合与配置。'],targets:[],contributions:[],strategy:strategySummary(g.analysis,summaryCombo(g),play.tempo,context.enemyTraits),catalogState:catalogStatus[(g.trio||g.duo)?.id]||null},scope,champions,visibleEnemies,context.patch))];
 }
 const fixed=slots.map(s=>{if(!targets.includes(s.role))return {...s};const {clientCellId,manualPosition,...draft}=s;return {...draft,champion:null};});
 const slotIndex=new Map(fixed.map((slot,index)=>[slot.role,index]));
 const targetIndexes=targets.map(role=>slotIndex.get(role));
 if(poolMode==='only'&&!heroPool.some(id=>context.byId.has(id)))throw Error('先添加英雄池，或切换为“全部英雄”');
 const banned=new Set(publicBans),publicSelected=new Set([...enemy.filter(Boolean),...publicPicks,...publicAllies].filter(id=>context.byId.has(id)));
 const occupied=new Set(fixed.map(s=>s.champion).filter(Boolean)),excludedHeroes=new Set(excluded);
 const {byId}=context;
 const unavailableStyles=history.size?[...new Set([...banned,...publicSelected,...occupied])]
  .filter(id=>!excludedHeroes.has(id)&&byId.has(id)).map(id=>byId.get(id)):[];
 const supportedBySource=new Set((Array.isArray(sourceRoles)?sourceRoles:[]).filter(r=>byId.has(r?.champion)&&ROLES.some(role=>role.id===r.role)).map(r=>r.champion+':'+r.role));
 const candidateSets={};
 // Candidate filtering and grading share profiles for unique hero IDs.
 // Duplicates use their original first-filtered and last-graded records.
 const profCache=byId.size===champions.length?context.profiles:new Map();
 const profOf=(c,role)=>{const k=`${c.id}:${role}`;let p=profCache.get(k);if(!p){p=profile(c,role);profCache.set(k,p);}return p;};
 const laneConfidence=(c,role)=>conventionalRole(c,role,profCache)?1:offRoleConfidence(builds,c.id,role,patch,buildSource);
 for(const role of targets) {
  const local=Array.isArray(eligibleByRole[role])?new Set(eligibleByRole[role]):null;
  const eligibility=eligibilityStepsByRole[role],hasDisabledList=local&&eligibility?.disabledKnown===true;
  const pickable=hasDisabledList?(Array.isArray(eligibility.pickable)?new Set(eligibility.pickable):null):local;
  const filters=[
   ['本机可选资格',pickable&& (c=>pickable.has(c.id))],
   ['临时禁用',hasDisabledList&& (c=>local.has(c.id))],
   ['本局禁用',banned.size&& (c=>!banned.has(c.id))],
   ['公开已选',publicSelected.size&& (c=>!publicSelected.has(c.id))],
   ['阵容已占用',occupied.size&& (c=>!occupied.has(c.id))],
   ['个人排除',excludedHeroes.size&& (c=>!excludedHeroes.has(c.id))],
   ['个人英雄池',poolMode==='only'&& (c=>context.pool.has(c.id))],
   ['分路英雄池',rolePools[role]?.mode==='only'&& (c=>rolePools[role].heroes?.includes(c.id))],
   ['下路仅远程',role==='bottom'&&play.meleeBottom===false&& (c=>!Number.isFinite(c.stats?.attackrange)||c.stats.attackrange>250)],
  ];
  let remaining=champions;
  const steps=[{label:'本地英雄资料',remaining:remaining.length}];
  for(const [label,filter] of filters)if(filter){
   remaining=remaining.filter(filter);
   steps.push({label,remaining:remaining.length});
  }
  let candidates=remaining.filter(c=>play.unusual===false?conventionalRole(c,role,profCache):profOf(c,role).roles.includes(role)||supportedBySource.has(c.id+':'+role));
  // Curated pairs can deliberately use unconventional roles.
  const extras=play.unusual===false?[]:[...DUOS.filter(d=>reviewedCatalogEntry(d,catalogStatus,context.patch)).flatMap(d=>comboMembers(d).filter(m=>m.role===role).map(m=>m.champion)),...TRIOS.filter(t=>reviewedCatalogEntry(t,catalogStatus,context.patch)).flatMap(t=>t.members.filter(m=>m.role===role).map(m=>m.champion))];
  for(const id of extras)if(remaining.includes(byId.get(id))&&!candidates.some(c=>c.id===id))candidates.push(byId.get(id));
  steps.push({label:play.unusual===false?'仅常规分路':'分路适配',remaining:candidates.length});
  if(!candidates.length){
   const zero=steps.findIndex(step=>step.remaining===0);
   const counts=steps.slice(0,zero+1).map(step=>`${step.label} ${step.remaining}`).join(' → ');
   const lane=ROLES.find(r=>r.id===role).name;
   throw Object.assign(new Error(`${lane}没有可选英雄：${steps[zero].label}筛到 0 位（${counts}）`),{candidateFilterSteps:steps});
  }
  context.preferences[role]=lanePreferences(candidates,history.get(role),poolMode,context.pool,rolePools[role],
   {role,profileOf:profOf,unavailable:unavailableStyles,
    confidenceFor:c=>laneConfidence(c,role)});
  const index=slotIndex.get(role);
  candidates=candidates.map(c=>{
   const lineup=fixed.slice();
   lineup[index]={...lineup[index],champion:c.id};
   return {c,score:grade(lineup,champions,style,[c.id],roleWeights,context,'score')};
  }).sort((a,b)=>b.score-a.score||a.c.id.localeCompare(b.c.id));
  candidateSets[role]=candidates.map(x=>x.c);
 }
 // Narrow pools do less work than a full factory comparison.
 if(targets.length>=2&&targets.reduce((size,role)=>size*Math.min(28,candidateSets[role].length),1)>=256){
  if(scoreSource.snapshot===undefined)scoreSource.snapshot=publicScoreSnapshot(scoreSource.owner,deferred?champions:null);
  const {snapshot}=scoreSource;
  if(snapshot){
   const scores=reuseUnchangedData(compositionScoreTables,snapshot,
    {catalogLinks,currentPatch,rulesPatch:RULES_PATCH,rulesVersion:RULES_VERSION,roles:ROLES},
    ()=>({composition:new Map(),publicGrades:new Map()}),()=>null);
   if(scores){
    context.compositionScores=scores.composition;
    // Cache the exact operation sequence when only public lane and style
    // rules apply. Other drafts reuse just the mechanism score.
    if(!history.size&&context.recommendationMode==='preference'&&poolMode==='off'&&['fun','balanced','wild'].includes(style)&&!context.mandatoryOwn&&!publicAllies.length&&!context.enemyTraits.count&&
       !context.rankedMatchup&&!context.hasPairStatistics&&!context.tempoRequested&&play.difficulty!=='easy'&&poolMode!=='prefer'&&
       !Object.keys(roleWeights).length&&ROLES.every(({id})=>rolePools[id]?.mode!=='prefer')&&champions.every(c=>typeof c.id==='string'&&c.id)){
     context.publicGrades=scores.publicGrades;
     context.championOrder=new Map(champions.map((champion,index)=>[champion.id,index]));
    }
   }
  }
 }
 // One bounded beam explores positions. Library size must not multiply
 // search work or reserve candidate slots for authored combinations.
 const seeds=[fixed];
 // Trait-derived ideas fill all three open positions; the same fit model
 // grades them and catalogue seeds without a bonus for their source label.
 const creativeBySig=new Map(),familiarity=roleFamiliarityWeights(targets,candidateSets,familiarityByRole);
 // The room list includes the local member and players already bound to a
 // lane. Their sliders must not also exclude picks on a teammate's lane,
 // even when their own lane is locked or outside a replacement search.
 const bound=new Set(Array.from(history.values(),profile=>profile.member));
 const shared=canonicalRoomFamiliarity(roomFamiliarity).filter(profile=>!bound.has(profile.member));
 // A peer's slider cannot exclude a local pick while own history loads.
 const reservedRole=soloTarget||ownRole;
 const exploration={...familiarity};
 if(shared.length)for(const role of targets)if(role!==reservedRole&&!exploration[role]){
  exploration[role]=roomChampionUsageWeights(candidateSets[role],shared);
 }
 const group=roomPreferences(targets,candidateSets,shared,history,reservedRole,laneConfidence);
 for(const def of generateCreativeTrios({targets,candidateSets,champions,style,randomSeed,familiarity:exploration})){
  const trioSlots=fixed.map(s=>{const m=def.members.find(m=>m.role===s.role);return m?{...s,champion:m.champion}:s;});
  const picked=trioSlots.map(s=>s.champion).filter(Boolean);
  if(new Set(picked).size!==picked.length||trioSlots.some(s=>targets.includes(s.role)&&!s.champion))continue;
  seeds.push(trioSlots);
  creativeBySig.set(signature(trioSlots),def);
 }
 const desired=preferenceLineups(fixed,targets,candidateSets,context.preferences,exploration);
 const familiarSeeds=familiarityLineups(fixed,targets,candidateSets,exploration,randomSeed);
 let finished=[...desired,...discoveryLineups(fixed,targets,candidateSets,randomSeed),...familiarSeeds].map(slots=>({slots,score:0}));
 for(const seed of new Map(seeds.map(seed=>[signature(seed),seed])).values()) {
  let beam=[{slots:seed,score:0}];
  for(const role of ['bottom','support','jungle','mid','top'].filter(r=>targets.includes(r)&&!seed[slotIndex.get(r)].champion)) {
   const next=[];
   const index=slotIndex.get(role),requestedIndex=targets.indexOf(role);
   const hints=group?.hints.get(role);
   // Wide drafts keep every valid authored seed. Bound generic expansions,
   // while retaining low-ranked catalog links and authored skill partners.
   for(const partial of beam){
    const candidates=targets.length<4?candidateSets[role]:candidateSets[role].filter((c,rank)=>rank<24||hints?.has(c.id)||context.preferences[role].get(c.id).retain||(context.linkByChamp.get(c.id)||[]).some(link=>partial.slots.some(s=>s.champion===(link[0]===c.id?link[1]:link[0])))||partial.slots.some(s=>s.champion&&context.cooperationGraph.hasReviewedPair({champion:c.id,role},s)));
    const requestedIds=targetIndexes.map(i=>partial.slots[i].champion);
    for(const c of candidates){
     if(partial.slots.some(s=>s.champion===c.id))continue;
     const result=partial.slots.slice();
     result[index]={...result[index],champion:c.id};requestedIds[requestedIndex]=c.id;
     const score=grade(result,champions,style,requestedIds,roleWeights,context,'score');
     if(group){
      const potential=(partial.potential||0)+(hints?.get(c.id)||0);
      next.push({slots:result,score:score+22*potential/group.hints.size,potential});
     }else next.push({slots:result,score});
    }
   }
   next.sort((a,b)=>b.score-a.score);
   // Keep the best partial per willing hero alongside the ordinary beam.
   // Leave a few extra partial lineups alive when several anonymous pools compete for a slot.
   const width=(targets.length>=4?12:28)+(group?4:0);
   beam=next.slice(0,targets.length===1?next.length:width);
   if(targets.length>1){
    const seen=new Set(beam.map(row=>row.slots[index].champion));
    for(const row of next){
     const id=row.slots[index].champion,signal=context.preferences[role].get(id);
     if(!seen.has(id)&&(signal.familiar||signal.explicit)){beam.push(row);seen.add(id);}
    }
   }
  }
  finished.push(...beam);
 }
 // Only the worker's immutable factory survives across page requests.
 // Ranking needs the tactic and utility but no prose, edge evidence or
 // play instructions. Explicit tempo filtering still reads the full plan.
 const deferPlans=deferred&&scoreSource.workerSnapshot&&!context.tempoRequested;
 const gradeCandidate=(lineup,level)=>grade(lineup,champions,style,
  lineup.filter(s=>targets.includes(s.role)).map(s=>s.champion),roleWeights,context,level);
 const unique=new Map();
 for(const entry of finished){
  const id=signature(entry.slots);
  if(unique.has(id)||entry.slots.some(s=>targets.includes(s.role)&&!s.champion))continue;
  const g=gradeCandidate(entry.slots,deferPlans?'ranking':'full');
  const creative=creativeBySig.get(id);
  unique.set(id,creative?{...entry,...g,creative}:{...entry,...g});
 }
 const tempoRequested=context.tempoRequested;
 const matchesTempo=entry=>tempoRequested&&strategySummary(entry.analysis,summaryCombo(entry),play.tempo).matched;
 const ranks=new Map([...unique].map(([id,entry])=>[id,{
  id,entry,priority:Number(!!matchesTempo(entry)),
  fit:entry.compositionFit.score===null?null:entry.compositionFit.rawScore,
  rankScore:entry.searchScore+(randomSeed?seededFraction(randomSeed,id)*(style==='balanced'?1:style==='fun'?2.5:4):0),
  heroes:targets.map(role=>entry.slots.find(slot=>slot.role===role).champion),
 }]));
 // Keep a representative for each hero and tactic before truncation.
 const order=(a,b)=>b.priority-a.priority||b.rankScore-a.rankScore||a.id.localeCompare(b.id);
 const weighted=targets.some(role=>exploration[role]);
 const poolPreference=poolMode==='prefer'||targets.some(role=>rolePools[role]?.mode==='prefer');
 const communityCombos=includeCommunityRecommendations?applicableCommunityCombinations({combos:[...DUOS,...TRIOS],slots:fixed,targets,scope,patch:context.patch,catalogStatus,mode}):[];
 const communityIds=new Set(communityCombos.map(combo=>combo.id));
 const matchingCommunity=slots=>matchingCombos(slots,context.comboCache).find(combo=>communityIds.has(combo.id));
 const familiarCommunity=lineup=>targets.every(role=>{
  const hero=lineup.find(s=>s.role===role).champion,local=familiarityByRole[role],explicit=rolePools[role];
  if(['only','prefer'].includes(explicit?.mode)&&explicit.heroes?.includes(hero)||['only','prefer'].includes(poolMode)&&heroPool.includes(hero))return true;
  if(local?.usage?.counts&&Object.keys(local.usage.counts).length)return (local.usage.counts[hero]||0)>0;
  return role!==reservedRole&&shared.some(member=>(member.usage.counts[hero]||0)>0);
 });
 const describeCandidate=(entry,requestedSource)=>{
  const source=requestedSource||matchingCommunity(entry.slots);
  const row={id:signature(entry.slots),slots:entry.slots,targets,scope,...(soloTarget?{soloRole:soloTarget}:{})};
  if(source&&comboMembers(source).every(m=>entry.slots.some(s=>s.role===m.role&&s.champion===m.champion&&!s.publicIntent))&&(!tempoRequested||matchesTempo(entry))){
   row.communityRecommendation={...communityRecommendation(source),priority:weighted||poolPreference?(familiarCommunity(entry.slots)?'familiar':'natural'):'reserved'};
   row.communityCombinationId=source.id;
  }
  row.retain=entry.utility?.retain??targets.some(role=>context.preferences[role].get(entry.slots[slotIndex.get(role)].champion)?.retain);
  return {row,fitException:row.communityRecommendation&&communityFitException(row,EXACT_FIT)};
 };
 // Resolve visible fit before diversity quotas so rejected rows never use
 // a position or tactic slot. Reuse that exact fit on subsequent pages.
 const qualified=new Map();
 for(const [id,rank] of ranks){
  if(targets.some((role,i)=>exploration[role]&&!(exploration[role][rank.heroes[i]]>0))){ranks.delete(id);continue;}
  if(acceptFit){
   const metadata=describeCandidate(rank.entry);
   metadata.fit=acceptFit(metadata);
   if(!metadata.fit){ranks.delete(id);continue;}
   if(Number.isFinite(metadata.fit.score)){
    const exact=withRecommendationFit(rank.entry,metadata.fit);
    rank.rankScore+=exact.score-rank.entry.score;
    rank.fit=metadata.fit.rawScore??metadata.fit.score;
   }else{
    rank.fit=null;
   }
   qualified.set(rank.entry,metadata);
  }
  if(group){
   // Reward a distinct-member match only among reasonably cohesive teams.
   // Fade it in over 75–85 fit. Never alter the public or personal score.
   const support=rank.fit==null?0:Math.min(1,Math.max(0,(rank.fit-75)/10));
   rank.rankScore+=30*RECOMMENDATION_MODES[context.recommendationMode].personal*support*group.coverage(rank.heroes);
  }
 }
 const hasPreferredTempo=[...ranks.values()].some(rank=>rank.priority);
 const fallback=!!(weighted&&tempoRequested&&ranks.size&&!hasPreferredTempo);
 const allowedRank=rank=>rank&&(!weighted||!hasPreferredTempo||rank.priority||rank.entry.utility.retain);
 const sorted=[...ranks.values()].filter(allowedRank).sort(order);
 // Preserve hero coverage and weighted samples, never library labels.
 const heroAnchors=new Map(),tacticAnchors=new Map();
 for(const rank of sorted){
  for(let i=0;i<targets.length;i++){const key=targets[i]+':'+rank.heroes[i];if(!heroAnchors.has(key))heroAnchors.set(key,rank);}
  const tactic=rank.entry.compositionFit?.tactic?.id;if(tactic&&!tacticAnchors.has(tactic))tacticAnchors.set(tactic,rank);
 }
 const familiarAnchors=familiarSeeds.map(slots=>ranks.get(signature(slots))).filter(allowedRank);
 const preserved=new Map([...heroAnchors.values(),...tacticAnchors.values(),...familiarAnchors].map(rank=>[rank.id,rank]));
 const pool=[...preserved.values(),...sorted.filter(rank=>!preserved.has(rank.id)).slice(0,Math.max(0,240-preserved.size))].sort(order);
 const count=Math.min(Math.max(0,limit+offset),pool.length);
 const chosen=diversifyRecommendations(pool,targets,context.preferences,count,!!group);
 const scopedFixed=scopeSlots(fixed,scope);
 const sharedBefore=analyzeTeam(scopedFixed,champions,context);
 const planContext=deferred?{...context,catalogStatus:{}}:context;
 const partySize=slots.filter(slot=>slot.party).length;
 const reviewedTrios=deferred&&scope!=='bot'&&partySize>=3?
  TRIOS.filter(trio=>reviewedCatalogEntry(trio,catalogStatus,context.patch)):[];
 const hasReviewedTrio=lineup=>reviewedTrios.some(trio=>trio.members.every(member=>lineup.some(slot=>slot.party&&slot.role===member.role&&slot.champion===member.champion)));
 const deferredGradeContext=deferred?{...context,planCatalogStatus:{}}:context;
 const present=(entry,{id,communityRecommendation,communityCombinationId},recommendationSource)=>{
  const execution=resultCooperation(entry),origin=execution?'adaptive':entry.trio||entry.duo?'curated':entry.creative?'creative':'generated';
  const points=buildReasonPoints(entry,scope);
  const row=attachPartyCounterplay({
   ...entry,id,targets,scope,origin,
   ...(communityRecommendation?{communityRecommendation,communityCombinationId}:{}),
  title:execution?.name||entry.creative?.name||entry.trio?.name||entry.duo?.name||entry.adaptive?.name||'职能搭配参考',
  reason:execution?.why||entry.creative?.why||entry.trio?.why||entry.duo?.why||entry.adaptive?.why||entry.connections[0]?.[2]||`${describeComposition(entry.analysis)}。${entry.analysis.missing.length?`短板是${entry.analysis.missing.join('、')}，具体补充作用见方案详情。`:'具体补充作用见方案详情。'}`,
  reasonPoints:points,
  catalogState:catalogStatus[(entry.trio||entry.duo)?.id]||null,
  strategy:strategySummary(entry.analysis,summaryCombo(entry),play.tempo,context.enemyTraits),
   contributions:explainContributions(scopedFixed,scopeSlots(entry.slots,scope),targets,champions,context,{before:sharedBefore,after:entry.analysis}),
  },scope,champions,visibleEnemies,context.patch);
  return {...row,recommendationSource};
 };
 const candidate=(entry,recommendationSource,requestedSource,gradeEntry)=>{
  const metadata=qualified.get(entry)||describeCandidate(entry,requestedSource);
  const {row}=metadata;
  // Full-party plans read the installed catalog. Capture plans that can use
  // an authored trio now, and evaluate catalog-independent plans on demand.
  const catalogPlan=partySize>=4&&hasReviewedTrio(entry.slots)?completePartyPlan(gradeEntry?gradeEntry():entry,entry.slots,context):null;
  return {...metadata,fallback:recommendationSource==='algorithm'&&fallback,
   render(){
    const graded=catalogPlan||(gradeEntry?gradeEntry():entry);
    return present(catalogPlan||completePartyPlan(graded,graded.slots,planContext),row,recommendationSource);
   },
  };
 };
 // Community completions never enter the ordinary beam, diversity sampler or
 // preference population. This side queue is consumed only by display policy.
 if(communityCandidates){
  for(const {slots:lineup,combo}of communityLineups({combos:communityCombos,fixed,targets,candidateSets,weights:exploration,randomSeed})){
   if(!matchingCombos(lineup,context.comboCache).some(value=>value.id===combo.id))continue;
   const gradeLineup=gradeContext=>({slots:lineup,...grade(lineup,champions,style,lineup.filter(s=>targets.includes(s.role)).map(s=>s.champion),roleWeights,gradeContext)});
   const deferGrade=deferred&&!tempoRequested&&!hasReviewedTrio(lineup);
   const entry=deferGrade?candidate({slots:lineup},'community',combo,()=>gradeLineup(deferredGradeContext)):
    candidate(gradeLineup(context),'community',combo);
   if(entry.row.communityRecommendation)communityCandidates.push(deferred?entry:entry.render());
  }
 }
 return chosen.slice(offset,offset+limit).map(entry=>candidate(entry,'algorithm',null,
  deferPlans?()=>({...entry,...gradeCandidate(entry.slots,'full')}):null));
}

// Keep the worker snapshot boundary, without retaining the later multi-lane
// catalogue traversal. Every page comes from the same weighted search order.
const workerScoreSources=new WeakMap();
export function createRecommendationResources(input,{workerSnapshot=false}={}){
 const {champions,builds,pairStatistics,catalog,patch,buildSource}=input;
 const resources={matches:next=>next.champions===champions&&next.builds===builds&&next.pairStatistics===pairStatistics&&next.catalog===catalog&&next.patch===patch&&
  (next.buildSource===buildSource||workerSnapshot&&sameBuildSource(next.buildSource,buildSource)),clearDraftCaches(){}};
 // Only the worker receives an isolated factory that it replaces on changes.
 if(workerSnapshot)workerScoreSources.set(resources,{workerSnapshot:true,owner:champions,snapshot:newPublicScoreSnapshot(undefined,true)});
 return resources;
}
function candidateQueue(candidates,accept){
 const accepted=[];
 let scanned=0;
 const fill=index=>{
  while(accepted.length<=index&&scanned<candidates.length){
   const candidate=candidates[scanned++];
   if(accept(candidate))accepted.push(candidate);
  }
 };
 return {
  at(index){fill(index);return accepted[index];},
  slice(start,end){
   // Preserve Array.slice's treatment of fractional or negative limits.
   const last=Math.trunc(end);
   fill(last<0?Infinity:last-1);
   return accepted.slice(start,end);
  },
 };
}

function captureChampionEvidence(champions,slots,ids,sessions,captured=new Set()){
 const used=new Set(ids);
 for(const slot of slots)if(slot.champion)used.add(slot.champion);
 const playerKeys=new Set();
 for(const session of sessions)if(Array.isArray(session?.myTeam))for(const player of session.myTeam){
  playerKeys.add(Number(player.championId));playerKeys.add(Number(player.championPickIntent));
 }
 // Only heroes reachable from these rows or their public context can be
 // read after the first advance. Keep their nested mechanics independent.
 const reachable=champions.filter(champion=>!captured.has(champion)&&(used.has(champion.id)||playerKeys.has(Number(champion.key))));
 const evidence=structuredClone(reachable);
 for(let i=0;i<reachable.length;i++){
  Object.assign(reachable[i],evidence[i]);
  captured.add(reachable[i]);
 }
}

export function createRecommendationSearch(input,resources=null,replacement=null){
 let rows=null,community=null,cursor=0,communityCursor=0,fitOptions,minimumFitScore,championRecords,preferenceConflict=false;
 const fitFor=candidate=>{
  if(!Object.hasOwn(candidate,'fit')){
   candidate.fit=qualifiedRecommendationFit(candidate,fitOptions,minimumFitScore);
  }
  return candidate.fit;
 };
 const prefersHeroes=input.poolMode==='prefer'||Object.values(input.rolePools||{}).some(pool=>pool.mode==='prefer')||canonicalFamiliarity(input.familiarityByRole||{}).length>0||canonicalRoomFamiliarity(input.roomFamiliarity||[]).length>0;
 return {retain:true,communityAfter:'',advance({limit=6}={}){
  if(rows===null){
   const candidates=[],groups=new Map();
   // Fit uses the visible draft at the beginning of this search, including
   // when the caller updates its draft before retrieving another page.
   const {soloRole,includePreselected,patch,play,enemy,visibleEnemies=enemy}=input;
   championRecords=new Map(input.champions.map(champion=>[champion.id,champion]));
   // Only the fields used for search, fit and plan presentation belong to the
   // search snapshot. Results still expose the original champion records.
   const managedScoreSource=workerScoreSources.get(resources);
   const ownedFactory=managedScoreSource&&resources.matches(input);
   const scoreSource=ownedFactory?managedScoreSource:{owner:input.champions};
   if(!ownedFactory&&publicScoreSnapshots.has(input.champions)&&input.scope!=='solo'&&Array.isArray(input.slots)&&
      input.slots.every(slot=>slot&&typeof slot==='object')&&draftTargets(input.slots,input.scope).length>=2){
    scoreSource.snapshot=publicScoreSnapshot(input.champions);
   }
   const champions=projectChampions(input.champions,scoreSource.snapshot);
   const fitDraft=structuredClone({slots:input.fitSlots||input.slots,clientSession:input.fitSession||input.clientSession,party:input.party,
    publicBans:input.publicBans,enemy:input.enemy,eligibleByRole:input.eligibleByRole,ownRole:input.ownRole,playerPosition:input.playerPosition});
   const catalogStatus=input.catalogStatus&&typeof input.catalogStatus==='object'&&!Array.isArray(input.catalogStatus)?
    Object.fromEntries(Object.entries(input.catalogStatus).map(([id,review])=>[id,review&&typeof review==='object'?{...review}:review])):input.catalogStatus;
   const publicSnapshot=scoreSource.snapshot?.champions===champions?scoreSource.snapshot:null;
   const index=comboIndex(),fitPatch=patch===undefined?champions[0]?.combatStatsSource?.patch||RULES_PATCH:patch;
   if(catalogStatus&&typeof catalogStatus==='object'&&!Array.isArray(catalogStatus))fitCatalogIndexes.set(catalogStatus,index);
   const context={byId:new Map(champions.map(c=>[c.id,c])),profiles:publicProfiles(champions,publicSnapshot),cooperationGraph:publicCooperationGraph(champions,CROSS_SYNERGIES,fitPatch,publicSnapshot?.fitGraphs),
    comboCache:new Map(),comboLoadouts:new Map(),comboIndex:index,loadouts:LOADOUTS,patch:fitPatch,catalogStatus};
   fitOptions={champions,scope:input.fitScope||input.scope,soloRole,includePreselected,patch,catalogStatus,context,...fitDraft,details:!ownedFactory};
   minimumFitScore=input.minimumFitScore;
   const ordinary=createOrderedRecommendationStream({...input,champions,catalogStatus,play:play&&{...play},rolePools:structuredClone(input.rolePools),visibleEnemies:Array.isArray(visibleEnemies)?[...visibleEnemies]:visibleEnemies,offset:0,limit:240},{communityCandidates:candidates,deferred:true,scoreSource,replacement,acceptFit:fitFor});
   preferenceConflict=!ordinary.length&&!candidates.length&&(input.poolMode==='only'||Object.values(input.rolePools||{}).some(pool=>pool.mode==='only'));
   captureChampionEvidence(champions,[...fitDraft.slots,...ordinary.flatMap(candidate=>candidate.row.slots),...candidates.flatMap(candidate=>candidate.row.slots)],
    [...(input.publicAllies||[]),...(Array.isArray(visibleEnemies)?visibleEnemies:[])],[input.clientSession,fitDraft.clientSession],scoreSource.snapshot?.champions===champions?scoreSource.snapshot.captured:undefined);
   for(const candidate of candidates){const key=candidate.row.soloRole||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(candidate);}
   const bounded=[];
   for(let i=0;bounded.length<48;i++){
    let active=false;
    for(const group of groups.values()){if(group[i]){bounded.push(group[i]);active=true;if(bounded.length===48)break;}}
    if(!active)break;
   }
   const ordinaryMatches=new Map(bounded.map(({row})=>[row.id,[]]));
   for(const candidate of ordinary)ordinaryMatches.get(candidate.row.id)?.push(candidate);
   if(prefersHeroes)bounded.sort((a,b)=>Number(b.row.communityRecommendation?.priority==='familiar')-Number(a.row.communityRecommendation?.priority==='familiar'));
   rows=candidateQueue(ordinary,fitFor);
   // A matching ordinary ID only suppresses the side candidate if its ordinary
   // row also passes the fit policy, including rows beyond the current page.
   community=candidateQueue(bounded,candidate=>!ordinaryMatches.get(candidate.row.id).some(fitFor)&&fitFor(candidate));
  }
  // At least half a page remains available to the untouched ordinary queue.
  const reserved=prefersHeroes?(community.at(communityCursor)?.row.communityRecommendation?.priority==='familiar'?Math.min(1,Math.floor(limit/2)):0):Math.floor(limit/2);
  const page=community.slice(communityCursor,communityCursor+(rows.at(cursor)?reserved:limit));communityCursor+=page.length;
  const regular=rows.slice(cursor,cursor+limit-page.length);cursor+=regular.length;page.push(...regular);
  if(page.length<limit){const extra=community.slice(communityCursor,communityCursor+limit-page.length);communityCursor+=extra.length;page.push(...extra);}
  const exhausted=!rows.at(cursor)&&!community.at(communityCursor);
  return {rows:page.map(candidate=>{
   const row=candidate.render();
   // Internal profiles, slots and graph edges may be shared with candidates
   // on a later page. Detach the delivered row while keeping its game records.
   const members=row.analysis.members.map(member=>({...member,c:null}));
   // The score gate and the explanation use the same frozen public draft.
   // Unmanaged callers keep their eager fit even if their inputs later change.
   const fit=fitOptions.details?fitFor(candidate):recommendationFit(candidate.row,{...fitOptions,details:true,soloRole:candidate.row.soloRole||fitOptions.soloRole});
   const result=structuredClone(withRecommendationFit({...row,analysis:{...row.analysis,members}},fit));
   for(const member of result.analysis.members)member.c=championRecords.get(member.champion);
   return result;
  }),preferenceConflict,fallback:page.length>0&&page.every(candidate=>candidate.fallback===true),complete:true,exhausted,steps:page.length,preparationSteps:0};
 }};
}

export function replaceMember(result,role,input,resources=null){
 validateSlots(result.slots,input.champions);
 if(result.id!==signature(result.slots))throw Error('原方案已变化，请重新推荐');
 const editableTargets=result.editableTargets||result.targets;
 const target=scopeSlots(result.slots,result.scope).find(s=>s.role===role);
 if(!target?.champion||(!target.party&&!['bot','solo'].includes(result.scope))||!editableTargets?.includes(role))throw Error('只能替换本次推荐范围中的位置');
 const members=new Map(result.slots.map(slot=>[slot.role,slot.champion]));
 const session=input.fitSession||input.clientSession;
 const slots=(input.slots||result.slots).map(slot=>{
  if(slot.champion&&slot.locked&&slot.champion!==members.get(slot.role))throw Error('已固定英雄发生变化，请重新推荐');
  if(Array.isArray(session?.myTeam))return slot;
  if(slot.role===role)return {...slot,champion:null,locked:false};
  return {...slot,champion:members.get(slot.role)};
 });
 const next=createRecommendationSearch({...input,slots,scope:result.scope,clientSession:session,
  ...(result.scope==='solo'?{soloRole:role,soloChampion:null}:{}),excluded:[...(input.excluded||[]),target.champion],offset:0,limit:3},
  resources,{role,members}).advance({limit:3}).rows;
 if(next.some(row=>row.targets.length!==1||row.targets[0]!==role||row.slots.some(s=>s.role===role?!s.champion||s.champion===target.champion:s.champion!==members.get(s.role))))throw Error('替换条件已变化，请重新推荐');
 const previous=result.trio||result.duo||result.creativePlan||result.creative;
 const adoptionTargets=[...new Set([...(result.adoptionTargets??result.targets),role])];
 return next.map(r=>({...r,editableTargets:[...editableTargets],adoptionTargets:[...adoptionTargets],replacementNote:previous&&(r.trio||r.duo||r.creativePlan||r.creative)?.id!==previous.id?`替换后不再构成「${previous.name}」，原分工不再适用，按新的配合与分工推荐。`:'只替换这一位，其他英雄保留；仍可继续调整其他推荐位置。'}));
}

export function explainContributions(fixed,next,targets,champions,context,reuse=null){
 // `reuse.after` must be analyzeTeam(next) with the same context; recommend
 // passes entry.analysis, which grade already computed for those exact slots.
 const before=reuse?.before||analyzeTeam(fixed,champions,context),labels={frontline:'前排承伤',engage:'先手控制',peel:'后排保护',sustain:'持续输出',poke:'远程消耗',aoe:'范围伤害',burst:'集中爆发',mobility:'机动拉扯',cleanup:'收割',zone:'阵地封锁'};
 const damageName={ad:'物理',ap:'法术',mixed:'混合'};
 const after=reuse?.after||analyzeTeam(next,champions,context);
 const graph=context?.cooperationGraph||createCooperationGraph(champions);
 const kept=new Set(fixed.filter(s=>s.champion&&!targets.includes(s.role)).map(s=>s.champion));
 return after.members.filter(m=>targets.includes(m.role)).map(m=>({
  hero:m.champion,role:m.role,name:m.c.name,unusual:!conventionalRole(m.c,m.role),
  damage:m.p.damage==='ap'?'法术':m.p.damage==='ad'?'物理':'混合',
  helps:Object.entries(labels).filter(([key])=>m.p[key]).map(([key,label])=>`${before.traits[key]?'增加':'补上'}${label}`),
  pairings:(context?.catalogLinks||[]).filter(([a,b])=>[a,b].includes(m.champion)&&fixed.some(s=>s.champion===([a,b].find(id=>id!==m.champion)))).map(([, ,text])=>text),
  interactions:after.members.filter(other=>other.champion!==m.champion).map(other=>{const edge=graph.edge(m,other);return edge?.current?{with:other.champion,kept:kept.has(other.champion),name:edge.name,step:edge.step,condition:edge.condition,failure:edge.failure}:null;}).filter(Boolean).sort((a,b)=>Number(b.kept)-Number(a.kept)),
 }));
}
// Structured, human-readable reasons. Curated texts (why/plan/risk) are reused
// verbatim; everything else is composed from the same traits the score uses.
export function describeComposition(analysis){
 return `覆盖${analysis.strengths.slice(0,3).join('、')||'当前位置的输出分工'}；${analysis.control}，${analysis.curve.label}，${analysis.forgiveness.label}`;
}
export function buildReasonPoints(entry,scope){
 const combo=entry.trio||entry.duo,a=entry.analysis,points=[],execution=resultCooperation(entry);
 if(execution){
  points.push(execution.why);
  points.push('打法：'+execution.steps.join(' → '));
  points.push('成立条件：'+execution.conditions.join(' '));
  points.push('失败就退出：'+execution.failures.join(' '));
  points.push(execution.sourceNote);
 }else if(entry.creative){
  const d=entry.creative;
  points.push(d.why);
  points.push(`打法：${d.steps.join(' → ')}；${d.window}`);
  points.push(`注意：${d.caution}`);
 }else if(combo){
  points.push(combo.why);
  if(scope==='bot'&&entry.duo&&combo.plan)points.push(`对线要点：${combo.plan}`);
  else if(combo.plan)points.push(`配合要点：${combo.plan}`);
  if(combo.risk)points.push(`注意：${combo.risk}`);
 }else if(entry.adaptive){
  points.push(entry.adaptive.why);
  points.push('成立条件：'+entry.adaptive.conditions.join(' '));
  points.push('失败就退出：'+entry.adaptive.failures.join(' '));
  points.push(entry.adaptive.sourceNote);
 }else if(entry.connections[0])points.push(entry.connections[0][2]);
 if(!execution&&!combo&&!entry.creative&&entry.compositionFit?.tactic?.quality)points.push(entry.compositionFit.tactic.name);
 if(entry.opponentFit?.factors?.length)points.push(`公开对手与排序：${entry.opponentFit.factors[0].note}`);
 points.push(`阵容面：${describeComposition(a)}`);
 if(a.members.length===1)points.push('目前只确认一名我方英雄，按本位置分工、英雄池与公开敌方取舍排序；其余队友尚未选好，暂不判断全队短板。');
 else if(a.missing.length)points.push(`短板：${a.missing.join('、')}偏少；${a.curve.unknown.length?'成员阶段条件尚未整理完整，先核对各人的准备条件':'先确认各人的技能、成长与装备条件，再决定一起行动'}`);
 if(a.avgDifficulty!=null&&a.avgDifficulty>=7)points.push(`操作门槛：阵容平均难度偏高（${a.avgDifficulty.toFixed(1)}），先约好分工再锁`);
 else if(combo?.difficulty==='较高')points.push('操作门槛：这套配合难度较高，先约好进场时机再锁');
 if(a.threats?.length)points.push(`对方阵容：${a.threats.join('；')}`);
 return points.filter(Boolean).slice(0,5);
}

export function mergeClientSession(slots, session, champions, {autoArrange=true,autoParty=false,party=null,roleOrder={},ownRole='',playerPosition=null,creativePlan=null,partyCount,partyRangeMode,eligibleByRole={}}={}) {
 if(partyRangeMode==='manual')autoParty=false;
 const byKey=new Map(champions.map(c=>[c.key,c])),next=structuredClone(slots),unassigned=[],displaced=[];
 const roster=publicDraftTeam(session).filter((p,i,a)=>Number.isInteger(p.cellId)&&p.cellId>=0&&p.cellId<30&&a.findIndex(q=>q.cellId===p.cellId)===i);
 const position=localDraftPosition(slots,{...session,myTeam:roster},playerPosition);
 const {bans,enemy}=unavailableDraftKeys(session),blocked=new Set([...bans,...enemy]);
 const allEntries=roster.map(p=>{
  const allowed=p.cellId===session?.localPlayerCellId?eligibleByRole[position.role||p.role]:null;
  const unavailable=blocked.has(p.championId)||Array.isArray(allowed)&&!allowed.includes(byKey.get(p.championId)?.id);
  return p.championId&&p.pickState!=='locked'&&unavailable?{...p,championId:0,pickState:'empty'}:p;
 });
 const entries=allEntries.filter(p=>byKey.has(Number(p.championId))),placed=new Set();
 const local=allEntries.find(p=>p.cellId===session?.localPlayerCellId);
 if(position.conflictRole&&ownRole===position.conflictRole)ownRole=position.role;
 // An omitted roster row withdraws public evidence, not an explicit lane.
 // The binding is released by clearManualPlayerPosition or a new game.
 for(const slot of next)if(Number.isInteger(slot.clientCellId)){
  slot.champion=null;slot.locked=false;delete slot.publicIntent;delete slot.automaticPosition;
  if(slot.manualPosition&&!allEntries.some(p=>p.cellId===slot.clientCellId))continue;
  delete slot.clientCellId;delete slot.manualPosition;
 }
 const put=(p,target,manual=false,automatic=false)=>{
  const id=byKey.get(Number(p.championId))?.id;
  const same=id&&next.find(slot=>slot!==target&&slot.champion===id);
  if(Number.isInteger(target.clientCellId)&&target.clientCellId!==p.cellId||Number.isInteger(same?.clientCellId)){
   // A trade can briefly report one champion in two cells. Keep the second lane reserved.
   if(manual&&!Number.isInteger(target.clientCellId)){
    Object.assign(target,{clientCellId:p.cellId,manualPosition:true,champion:null,locked:false});
   }
   if(id)unassigned.push({champion:id,cellId:p.cellId,local:p.cellId===session.localPlayerCellId,locked:p.pickState==='locked'});
   placed.add(p.cellId);return;
  }
  if(same){
   same.champion=null;same.locked=false;delete same.automaticPosition;delete same.publicIntent;
  }
  if(target.champion&&target.champion!==id)displaced.push(target.champion);
  delete target.manualPosition;delete target.automaticPosition;
  Object.assign(target,{champion:id||null,locked:!!id&&p.pickState==='locked',clientCellId:p.cellId});
  if(manual)target.manualPosition=true;
  if(automatic)target.automaticPosition=true;
  placed.add(p.cellId);
 };
 // A player's explicit lane remains attached to the client cell through swaps.
 for(const prior of slots.filter(s=>s.manualPosition&&Number.isInteger(s.clientCellId)&&s.clientCellId!==local?.cellId)){
  const current=allEntries.find(p=>p.cellId===prior.clientCellId),target=next.find(s=>s.role===prior.role);
  if(current&&target&&!placed.has(current.cellId))put(current,target,true);
 }
 const previousManual=slots.find(s=>s.role===position.role&&s.manualPosition&&s.clientCellId===local?.cellId);
 const localManualRole=position.conflictRole?previousManual?.role:position.declaredRole;
 if(local&&localManualRole){
  const target=next.find(s=>s.role===localManualRole&&!Number.isInteger(s.clientCellId));
  // An unbound plan can retain its prospective hero until the client has a
  // real choice. The saved declaration still drives local eligibility.
  if(target&&(local.championId||!target.champion||(slots.find(s=>s.role===target.role)?.clientCellId===local.cellId)))put(local,target,true);
 }
 for(const p of entries){
  if(placed.has(p.cellId))continue;
  const declared=CLIENT_POSITION_ROLES[String(p.assignedPosition||'').toUpperCase()];
  const same=next.find(s=>s.champion===byKey.get(Number(p.championId)).id&&!Number.isInteger(s.clientCellId)&&(!s.automaticPosition||!declared||s.role===declared));
  if(same)put(p,same,!same.automaticPosition,same.automaticPosition&&same.role!==declared);
 }
 // Declared lanes have priority over inferred lanes, independent of cell order.
 const ordered=[...entries].sort((a,b)=>Number(!!CLIENT_POSITION_ROLES[String(b.assignedPosition||'').toUpperCase()])-Number(!!CLIENT_POSITION_ROLES[String(a.assignedPosition||'').toUpperCase()])||a.cellId-b.cellId);
 for(const p of ordered){
  if(placed.has(p.cellId))continue;
  const champion=byKey.get(Number(p.championId)),declared=CLIENT_POSITION_ROLES[String(p.assignedPosition||'').toUpperCase()],prior=slots.find(s=>s.clientCellId===p.cellId);
  const member=party?.status==='known'&&party.members?.find(value=>value.cellId===p.cellId),intentRole=ROLES.some(value=>value.id===member?.intentRole)?member.intentRole:'';
  const preferred=[declared,...(!declared&&intentRole?[intentRole]:[]),...(!declared&&prior?.champion===champion.id?[prior.role]:[]),...(roleOrder[champion.id]||[]),...profile(champion).roles,...ROLES.map(r=>r.id)].filter((r,i,a)=>r&&a.indexOf(r)===i);
  let target=next.find(s=>s.role===declared&&!Number.isInteger(s.clientCellId)&&(!s.champion||autoArrange&&(s.automaticPosition||!s.locked)));
  if(!target&&autoArrange)target=preferred.map(r=>next.find(s=>s.role===r)).find(s=>s&&!s.champion&&!Number.isInteger(s.clientCellId));
  // Public picks supersede only prospective local suggestions, never a bound pick.
  if(!target&&autoArrange)target=preferred.map(r=>next.find(s=>s.role===r)).find(s=>s&&!Number.isInteger(s.clientCellId));
  if(target)put(p,target,false,target.role!==declared);
  else unassigned.push({champion:champion.id,cellId:p.cellId,local:p.cellId===session.localPlayerCellId,locked:p.pickState==='locked'});
 }
 const bound=next.find(s=>s.clientCellId===session?.localPlayerCellId);
 const localRole=bound?.role||position.role,mine=next.find(s=>s.role===localRole);
 const previous=slots.some(s=>s.clientCellId===session?.localPlayerCellId),changed=!!(mine&&!mine.party&&!mine.partyManual&&!mine.manualPosition&&!previous);
 if(changed&&!validPartyCount(partyCount))mine.party=true;
 if(autoParty&&party&&!validPartyCount(partyCount)){
  const known=party.status==='known';
  const members=(party.members||[]).filter((m,i,all)=>allEntries.some(p=>p.cellId===m.cellId)&&all.findIndex(p=>p.cellId===m.cellId)===i&&(known||m.cellId===session?.localPlayerCellId||m.source==='manual-id'));
  const hoverContext=recommendationDraft(next,session,champions,{ownRole,playerPosition,eligibleByRole});
  const publicRole=player=>{
   const at=next.find(s=>s.clientCellId===player.cellId),declared=CLIENT_POSITION_ROLES[String(player.assignedPosition||'').toUpperCase()];
   const manual=at?.manualPosition?at.role:player.cellId===session?.localPlayerCellId&&next.some(s=>s.role===ownRole)?ownRole:'';
   const hover=byKey.get(Number(player.championPickIntent)),preview=hoverContext.find(s=>s.publicIntent&&s.champion===hover?.id);
   return {at,manual,declared,preview};
  };
  const reserved=new Map();
  // Real bindings stay fixed; an explicit local lane outranks an unpicked
  // teammate's declared lane. Apply that priority before reserving, too.
  const reservations=allEntries.map(player=>({player,...publicRole(player)})).sort((a,b)=>(a.at?0:a.manual?1:a.declared?2:3)-(b.at?0:b.manual?1:b.declared?2:3)||a.player.cellId-b.player.cellId);
  for(const {player,at,manual,declared,preview} of reservations){const role=at?.role||manual||declared||preview?.role;if(role&&!reserved.has(role))reserved.set(role,player.cellId);}
  const infos=members.map(member=>{
   const player=allEntries.find(p=>p.cellId===member.cellId),position=publicRole(player),champion=byKey.get(Number(player.championId))||byKey.get(Number(player.championPickIntent)),p=champion&&profile(champion);
   const usual=champion?[...(roleOrder[champion.id]||[]),...(p.reviewed?p.roles:[])]:[];
   const lobbyRoles=known?[CLIENT_POSITION_ROLES[String(member.firstPosition||'').toUpperCase()],CLIENT_POSITION_ROLES[String(member.secondPosition||'').toUpperCase()]].filter(Boolean):[];
   const fixed=position.manual||position.declared||position.at?.role;
   const excluded=!!fixed&&next.some(s=>s.role===fixed&&s.partyManual&&!s.party);
   return {member,...position,usual,lobbyRoles,excluded,priority:position.manual?0:position.declared?1:position.preview?2:position.at?3:usual.length?4:lobbyRoles.length?5:6};
  }).sort((a,b)=>a.priority-b.priority||Number(b.member.cellId===session?.localPlayerCellId)-Number(a.member.cellId===session?.localPlayerCellId)||a.member.cellId-b.member.cellId);
  const manualOn=next.filter(s=>s.partyManual&&s.party),used=new Set(manualOn.map(s=>s.role)),claimed=new Set();
  const count=Math.min(next.length,Math.max(members.length,Number.isInteger(party.lobbyCount)?party.lobbyCount:0));
  const limit=Math.max(manualOn.length,count-infos.filter(info=>info.excluded).length);
  const available=(slot,cellId)=>slot&&!claimed.has(slot.role)&&!(slot.partyManual&&!slot.party)&&(!Number.isInteger(slot.clientCellId)||slot.clientCellId===cellId)&&(!reserved.has(slot.role)||reserved.get(slot.role)===cellId);
  const provisional=slot=>slot&&!slot.manualPosition&&!Number.isInteger(slot.clientCellId)&&(!slot.champion||slot.automaticPosition);
  // A user can claim a different role in an adopted plan before anyone picks.
  // Reuse that plan's remaining unbound lane before inventing a new range.
  const fallback=known?next.filter(provisional).sort((a,b)=>Number(!!b.party&&!!b.automaticPosition)-Number(!!a.party&&!!a.automaticPosition)):[];
  for(const info of infos){
   if(info.excluded)continue;
   const {member,manual,declared,preview,at,usual,lobbyRoles}=info,role=manual||declared;
   const direct=[role&&next.find(s=>s.role===role),preview&&next.find(s=>s.role===preview.role),at].filter(Boolean);
   const preferred=[...usual,...lobbyRoles].filter((r,i,a)=>r&&a.indexOf(r)===i);
   // A saved, unbound hero constrains recommendations, not who occupies a lane.
   // Public member hints may move the range flag without changing that plan.
   const candidates=[...direct,...preferred.map(r=>next.find(s=>s.role===r)).filter(s=>s&&!s.manualPosition&&!Number.isInteger(s.clientCellId)),...fallback];
   const target=candidates.find(s=>available(s,member.cellId)&&(!known||used.has(s.role)||used.size<limit));
   if(target){used.add(target.role);claimed.add(target.role);}
  }
  if(known){
   // Unlocated members still contribute to the range. These temporary slots
   // carry no player binding; later public picks, hovers and lanes replace them.
   for(const slot of fallback)if(used.size<limit&&available(slot,null)){used.add(slot.role);claimed.add(slot.role);}
   // Saved local plans may occupy every slot. A range flag does not bind a
   // player or replace a hero, so unbound planned slots can still count here.
   for(const slot of next)if(used.size<limit&&!Number.isInteger(slot.clientCellId)&&available(slot,null)){used.add(slot.role);claimed.add(slot.role);}
   for(const slot of next)if(!slot.partyManual)slot.party=used.has(slot.role);
  }else{
   // Missing the lobby is not evidence that the old default mid/bot/support
   // range belongs to this party. A matching explicitly adopted plan is a
   // saved recommendation range, not evidence about hidden player identities.
   let planned=[];
   if(creativePlan)try{
    const plan=validateCreativePlan(creativePlan,next);
    const conflict=allEntries.some(player=>{
     if(player.cellId===session.localPlayerCellId)return false;
     const {manual,declared,at}=publicRole(player),role=manual||declared||at?.role,member=plan.members.find(m=>m.role===role),hero=byKey.get(Number(player.championId||player.championPickIntent));
     return member&&hero&&member.champion!==hero.id;
    });
    if(!conflict)planned=plan.members.filter(m=>slots.some(s=>s.role===m.role&&s.party&&s.champion===m.champion)).map(m=>m.role);
   }catch{}
   for(const slot of next)if(!slot.partyManual)slot.party=used.has(slot.role)||planned.includes(slot.role);
  }
 }
 const ranged=validPartyCount(partyCount)?reconcilePartyRange(next,session,champions,{count:partyCount,party,ownRole,roleOrder,mode:partyRangeMode}):next;
 return {slots:ranged,unassigned,displaced,positionConflict:position.conflictRole||null,markedLocalRole:localRole||null,markedLocalChanged:changed&&!!ranged.find(slot=>slot.role===localRole)?.party};
}
