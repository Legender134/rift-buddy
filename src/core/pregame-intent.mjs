import {validateGuideSelection} from './guide.mjs';
import {ROLES,profile} from './rules.mjs';
import {roleClaimChoice,activeRoleClaim} from './role-claim.mjs';
import {CLIENT_POSITION_ROLES} from './draft.mjs';
import {otherAllyDraftKeys,rankedDraftPolicy,unavailableDraftKeys,validPublicCellId} from './ranked-draft.mjs';
import {requireBuildSource} from './build-source.mjs';
import {canonicalJSON} from './content-fingerprint.mjs';
import {roomMembersByCell} from './room-member-bindings.mjs';

export const pregamePhase=phase=>['None','Lobby','Matchmaking','ReadyCheck'].includes(phase);
// A lane edit can keep an explicit hero only within its unchanged, unconsumed
// lobby intent. The renderer rechecks this stamp after each asynchronous wait.
export function pregameLobbyContext(client,{partyOnly=false}={}){
 if(!client?.connected||client.mode?.id!=='rift'||rankedDraftPolicy(client).ranked||!pregamePhase(client.phase)&&!(partyOnly&&client.phase==='ChampSelect'))return null;
 const party=client.party;
 if(partyOnly)return client.lobbyContext||party?.key||null;
 if(!client.lobbyContext&&!party?.key&&!['known','lobby'].includes(party?.status))return null;
 const own=client.own?.puuid||client.own?.summonerId||client.own?.riotId||null;
 const members=(party?.members||[]).map(member=>canonicalJSON([member.local===true,member.displayName||'',member.publicRiotId||''])).sort();
 const lobby=client.lobbyContext||party?.key||[party?.lobbyCount??null,members];
 return canonicalJSON([own,lobby,client.game?.queueId,client.game?.gameId]);
}
export function pregameHeroRoleChange(change,intent,client){
 if(!change||!Object.hasOwn(change,'role')||Object.keys(change).some(field=>field!=='role')||!ROLES.some(role=>role.id===change.role)||intent?.kind!=='hero'||!intent.champion||intent.attemptedGameId)return null;
 const context=pregameLobbyContext(client);return context?{role:change.role,champion:intent.champion,context,stamp:canonicalJSON([intent,context])}:null;
}
export function validatePregameIntent(value){
 if(!value||!['',...ROLES.map(role=>role.id)].includes(value.role)||value.champion!==null&&!(typeof value.champion==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(value.champion)))throw Error('请选择分路或英雄');
 if(value.intent!==undefined&&!['preselect','configure'].includes(value.intent))throw Error('预选操作不明确，请重新点击');
 const claimPosition=value.claimPosition===true;
 if(claimPosition&&!value.role||value.intent==='configure'&&(claimPosition||value.kind!=='hero'))throw Error('预选操作与英雄或分路不一致，请重新点击');
 const attemptedGameId=typeof value.attemptedGameId==='string'&&/^[1-9]\d{0,19}$/.test(value.attemptedGameId)?value.attemptedGameId:'';
 const hoveredCellId=attemptedGameId&&Number.isInteger(value.hoveredCellId)&&value.hoveredCellId>=0&&value.hoveredCellId<30?value.hoveredCellId:null;
 const kind=['position','hero'].includes(value.kind)?value.kind:null;
 if(value.reviewStamp!==undefined&&(typeof value.reviewStamp!=='string'||!value.reviewStamp.length||value.reviewStamp.length>10000))throw Error('预选资料状态格式不正确');
 const reviewStamp=value.reviewStamp||null;
 if(value.catalogChoiceToken!==undefined&&(typeof value.catalogChoiceToken!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.catalogChoiceToken)))throw Error('预选组合标识格式不正确');
 if(kind==='hero'&&!value.champion)throw Error('请先选择预选英雄');
 const selection=kind==='hero'&&value.selection?validateGuideSelection(value.selection):null;
 if(selection&&(selection.id!==value.champion||selection.mode!=='rift'||value.role&&selection.role!==value.role))throw Error('预选配置与英雄不一致');
 if(value.selectionFields!==undefined&&(!selection||!Array.isArray(value.selectionFields)||value.selectionFields.length>30||!value.selectionFields.every(field=>typeof field==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(field))))throw Error('预选配置字段格式不正确');
 const buildSource=value.buildSource===undefined?null:requireBuildSource(value.buildSource);
 // The explicit click is accepted by main. It never forms part of saved state.
 return {role:value.role,champion:value.champion,...(kind?{kind}:{}),...(claimPosition?{claimPosition}:{}),...(selection?{selection}:{}),...(value.selectionFields?{selectionFields:[...new Set(value.selectionFields)]}:{}),...(reviewStamp?{reviewStamp}:{}),...(buildSource?{buildSource}:{}),...(value.catalogChoiceToken?{catalogChoiceToken:value.catalogChoiceToken}:{}),...(attemptedGameId?{attemptedGameId}:{}),...(hoveredCellId!==null?{hoveredCellId}:{})};
}
// Restore only a confirmed placeholder for this exact public game/player/hero.
// This is display state, not permission to repeat a write after restarting.
export function restoredRoleClaim(intent,client,champions){
 const champion=champions.find(value=>value.id===intent?.champion);
 if(intent?.kind==='hero'&&intent.claimPosition!==true||!champion||client?.mode?.id!=='rift'||!Number.isInteger(intent.hoveredCellId)||!intent.attemptedGameId)return null;
 const claim={gameId:intent.attemptedGameId,cellId:intent.hoveredCellId,championId:champion.key,role:intent.role,pending:false};
 return activeRoleClaim(claim,client)?claim:null;
}
// Legacy and position-only intents only hover. An explicit hero choice may
// prepare its complete configuration once in the same public party/game.
export function pregameIntentChoice(intent,client,data){
 const own=client.session?.myTeam?.find(player=>player.cellId===client.session.localPlayerCellId);
 const unavailable=reason=>({champion:null,role:intent?.role||'',reason});
 const waiting=reason=>({...unavailable(reason),waiting:true});
 if(rankedDraftPolicy(client).ranked)return unavailable('排位按客户端选人，不使用大厅预选');
 if(!rankedDraftPolicy(client).consumePreselection)return waiting('等待确认本局队列');
 if(!client.connected||client.phase!=='ChampSelect'||client.mode?.id!=='rift')return unavailable('等待进入峡谷选人');
 if(!own||!validPublicCellId(own.cellId))return waiting('等待确认本人选人状态');
 const selected=own.championId||own.championPickIntent;
 const champion=data.champions.find(value=>value.id===intent?.champion);
 if(selected&&(intent?.kind!=='hero'||selected!==champion?.key))return unavailable('客户端已有选择，保留当前英雄');
 const {pickable,disabled}=client.eligibility||{};
 if(!Array.isArray(pickable)||!Array.isArray(disabled))return waiting('等待同步可选英雄');
 if(!intent?.champion)return {...roleClaimChoice(client,intent?.role,data.champions,data),role:intent?.role||''};
 if(!champion)return unavailable('预选英雄暂不可用，请重新选择');
 const {bans,enemy}=unavailableDraftKeys(client.session);
 const blocked=[...disabled,...bans,...enemy,...otherAllyDraftKeys(client.session)];
 if(!pickable.some(value=>value===champion.id||Number(value)===champion.key)||blocked.some(value=>value===champion.id||Number(value)===champion.key))return unavailable('预选英雄本局不可选，请直接选择其他英雄');
 const assigned=CLIENT_POSITION_ROLES[String(own.assignedPosition||'').toUpperCase()];
 const role=(intent.claimPosition===true?intent.role:intent.selection?.role)||(intent.kind==='hero'?assigned:null)||intent.role||assigned||profile(champion).roles[0];
 return {champion:champion.id,role,reason:''};
}

// A shared intent can supplement an existing party player after local confirmation.
export function partyWithPregameIntents(party,room,localIntent,{gameId}={}){
 if(!party||!['known','lobby'].includes(party.status))return party;
 const position={top:'TOP',jungle:'JUNGLE',mid:'MIDDLE',bottom:'BOTTOM',support:'UTILITY'};
 const byCell=roomMembersByCell(room,gameId);
 return {...party,members:(party.members||[]).map(member=>{
  const unique=Number.isInteger(member.cellId)&&party.members.filter(player=>player.cellId===member.cellId).length===1;
  const intent=member.local?localIntent:unique?byCell.get(member.cellId)?.share?.intent:null;
  return intent?.role&&position[intent.role]?{...member,firstPosition:position[intent.role],intentRole:intent.role}:member;
 })};
}
