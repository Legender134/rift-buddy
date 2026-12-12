import {editableLocalDraft,clientRecommendationDraft} from './draft-intents.mjs';
import {localDraftPosition} from './draft.mjs';
import {publicDraftTeam,validPublicCellId} from './ranked-draft.mjs';

// Publicly selected allies are still team evidence when automatic placement
// is disabled. Their lane stays unknown; never turn them into editable slots.
export function publicAllyIds(clientSession,champions,{includePreselected=false,slots,bans=[],enemy=[],eligibleByRole={},ownRole='',playerPosition=null}={}){
 if(!Number.isInteger(clientSession?.localPlayerCellId)||!Array.isArray(clientSession.myTeam))return [];
 if(slots)({session:clientSession}=clientRecommendationDraft(slots,clientSession,champions,{includePreselected,bans,enemy,eligibleByRole,ownRole,playerPosition}));
 const byKey=new Map(champions.map(c=>[c.key,c.id])),team=publicDraftTeam(clientSession);
 return [...new Set(team.filter(p=>validPublicCellId(p.cellId)&&p.cellId!==clientSession.localPlayerCellId&&team.filter(row=>row.cellId===p.cellId).length===1&&(p.pickState==='locked'||includePreselected)).map(p=>byKey.get(Number(p.championId||p.championPickIntent))).filter(Boolean))];
}

// A saved offline lineup is editable planning, not evidence of this client's
// teammates. Normalize only the temporary whole-team recommendation input;
// keep the user's controllable picks and every explicit position untouched.
export function clientContextDraft(slots,champions,clientSession,{scope='context',soloRole='',bans=[],enemy=[],eligibleByRole={},party=null,includePreselected=false,ownRole=soloRole,playerPosition=null}={}){
 if(!Array.isArray(clientSession?.myTeam))return slots;
 ({slots,session:clientSession}=clientRecommendationDraft(slots,clientSession,champions,{includePreselected,ownRole,playerPosition,bans,enemy,eligibleByRole}));
 if(!['context','solo'].includes(scope))return slots;
 const localRole=localDraftPosition(slots,clientSession,playerPosition,ownRole).role;
 if(!includePreselected&&localRole&&(scope==='solo'||scope==='context'&&slots.filter(slot=>slot.party).length===1&&slots.find(slot=>slot.party)?.role===localRole)){
  ({slots,session:clientSession}=editableLocalDraft(slots,clientSession,champions,localRole));
 }
 const byId=new Map(champions.map(c=>[c.id,c])),team=clientSession.myTeam;
 const controlled=slot=>scope==='solo'?soloRole?slot.role===soloRole:Number.isInteger(clientSession.localPlayerCellId)&&slot.clientCellId===clientSession.localPlayerCellId:slot.party;
 const next=slots.map(slot=>{
  if(controlled(slot)||!slot.champion)return {...slot};
  const key=byId.get(slot.champion)?.key;
  const picked=team.some(player=>Number(player.championId)>0&&Number(player.championId)===key&&(Number.isInteger(slot.clientCellId)?player.cellId===slot.clientCellId:!slots.some(other=>other!==slot&&other.clientCellId===player.cellId)));
  if(picked)return {...slot};
  const {publicIntent,...rest}=slot;return {...rest,champion:null,locked:false};
 });
 return next;
}
