import {draftRoleOwnedByOther,localDraftPosition} from './draft.mjs';
import {confirmedDraftBans,publicDraftTeam,unavailableDraftKeys} from './ranked-draft.mjs';

// Public draft identity only; timer ticks and private player identifiers are omitted.
export function pickEligibilityContext(session){
 if(!session)return null;
 const team=side=>publicDraftTeam(session,side).map(p=>[p.cellId,p.championId,p.assignedPosition||'',p.pickState]).sort((a,b)=>a[0]-b[0]);
 return JSON.stringify([session.gameId||null,session.localPlayerCellId,team('myTeam'),team('theirTeam'),confirmedDraftBans(session),session.allowDuplicatePicks]);
}
export function normalizeChampionIds(value){
 return Array.isArray(value)&&value.length<=5000&&value.every(id=>Number.isSafeInteger(id)&&id>0&&id<10000000)?[...new Set(value)].sort((a,b)=>a-b):null;
}
export function publicUnavailableChampions(session,champions){
 const {bans,enemy}=unavailableDraftKeys(session);
 if(!bans.length&&!enemy.length)return {bans:[],enemy:[]};
 const ids=new Map(champions.map(c=>[Number(c.key),c.id]));
 return {bans:bans.map(id=>ids.get(id)).filter(Boolean),enemy:enemy.map(id=>ids.get(id)).filter(Boolean)};
}
export function localPickEligibility(client,slots,champions,{scope='context',soloRole='',playerPosition=null,now=Date.now()}={}){
 const none=(status,message)=>({status,message,role:'',eligibleByRole:{},eligibilityStepsByRole:{},confirmedPick:null});
 if(!client?.connected||client.phase!=='ChampSelect'||!client.session)return none('manual','尚未核对客户端可选英雄，当前使用本地英雄池推荐。');
 const session=client.session,read=client.eligibility,at=Date.parse(read?.receivedAt);
 if(!read||!Number.isFinite(at)||now-at>15000||at-now>5000||read.context!==pickEligibilityContext(session)||read.localPlayerCellId!==session.localPlayerCellId)return none('unknown','未读到本局可选英雄，当前使用本地英雄池推荐。');
 const pickable=normalizeChampionIds(read.pickable),disabled=normalizeChampionIds(read.disabled);
 if(pickable===null&&disabled===null)return none('unknown','暂时无法核对客户端可选英雄，当前使用本地英雄池推荐。');
 const team=publicDraftTeam(session),player=team.find(p=>p.cellId===session.localPlayerCellId);
 if(!player||team.filter(p=>p.cellId===session.localPlayerCellId).length!==1||!Number.isInteger(session.localPlayerCellId))return none('unknown','尚未确认本机选人位置 · 可选范围未应用');
 const selected=champions.find(c=>Number(c.key)===player.championId);
 const {role,conflictRole}=localDraftPosition(slots,{...session,myTeam:team},playerPosition,soloRole);
 const roles=role?[role]:scope==='solo'&&!conflictRole?slots.filter(s=>!draftRoleOwnedByOther(slots,session,s.role,session.localPlayerCellId)).map(s=>s.role):[];
 const conflictMessage=conflictRole?'手动分路与队友选人位置冲突，请重新确认分路。':'';
 if(!roles.length)return {...none('position',conflictMessage||'已读取本机可选范围 · 选择英雄时确定分路；队友的可选范围未知'),conflictRole};
 const pickableKeys=pickable===null?null:new Set(pickable),disabledKeys=new Set(disabled);
 const owned=pickableKeys===null?null:champions.filter(c=>pickableKeys.has(c.key)).map(c=>c.id).sort();
 const allowed=champions.filter(c=>(pickableKeys===null||pickableKeys.has(c.key))&&!disabledKeys.has(c.key)).map(c=>c.id).sort();
 const label=role?({top:'上路',jungle:'打野',mid:'中路',bottom:'下路',support:'辅助'})[role]:'各路单人候选';
 return {status:pickable!==null&&disabled!==null?'checked':'partial',role,conflictRole,confirmedPick:role&&selected&&player.pickState==='locked'?{role,champion:selected.id}:null,eligibleByRole:Object.fromEntries(roles.map(r=>[r,allowed])),eligibilityStepsByRole:Object.fromEntries(roles.map(r=>[r,{pickable:owned,disabledKnown:disabled!==null}])),message:`${conflictMessage}${label}仅推荐本机${pickable===null?'未禁用':'当前可选'}英雄${pickable!==null?' '+allowed.length+' 位':''} · ${pickable===null?'拥有/周免范围未核对；':disabled===null?'临时禁用范围未核对；':''}朋友的可选范围未知`};
}
