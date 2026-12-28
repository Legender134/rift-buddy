import {junglePlan,rotationLines} from './jungle-plans.mjs';
import {jungleRoute} from './jungle-route.mjs';
import {jungleReview} from './jungle-review.mjs';
import {planOpening,summarizeOpening,laneNames as labels} from './jungle-opening.mjs';
import {validateJungleNotes,laneActionKey} from './jungle-notes.mjs';
import {assessJungle} from './jungle-state.mjs';
import {preparationOptions,safetyStop,laneApproach,recoveryAdvice} from './jungle-decisions.mjs';

export {JUNGLE_GUIDANCE_PATCH,JUNGLE_SOURCES} from './jungle-review.mjs';
export {validateJungleNotes,changeJungleNotes} from './jungle-notes.mjs';

export function jungleGuidance({data,objectives,champion,role,mode,patch,live,notes,combo,matchId}={}){
 if(role!=='jungle'||mode!=='rift')return null;
 const checked=validateJungleNotes(notes)||{},review=jungleReview(champion,patch,data);
 const {profile,stale}=review;
 const state=assessJungle({champion,live,notes:checked,review});
 const {matched,validQueue,time,r,fresh,recovery,low,resource,cost,basicSkillsKnown,gankGaps,ready}=state;
 const autoSide=matched&&['blue','red'].includes(live.teamSide)?live.teamSide:null,side=autoSide||checked.side||null;
 const current=!review.legacy&&!stale;
 const openingPlan=current?planOpening({champion,profile,side,notes:checked}):null;
 const start=openingPlan?.start||checked.start||(side==='blue'?'red':'blue');
 const plan=junglePlan(champion,start,side),special=plan.special;
 if(openingPlan)Object.assign(plan,summarizeOpening(openingPlan,side));
 const mechanics=profile?.mechanics||'通用路线参考：先完成同半区营地，再检查邻近兵线；没有可靠机会就沿另一半区刷到等级与回城节点。本英雄尚未补专属清野手法。';
 // The clock only changes the default view. Manual steps always pin their
 // original stage, including a delayed opening after the first river check.
 const routeStage=checked.stage||(!matched||time===null||time<210?'opening':'rotation'),openingPhase=routeStage==='opening';
 const writable=matched&&validQueue&&!stale&&time!==null;
 const rotationGoal=current&&!special?checked.rotationGoal:undefined;
 const baseHalf=current&&openingPhase?start:checked.half||start;
 const baseRoute=jungleRoute({champion,start,half:baseHalf,side,stage:routeStage,
  progress:checked.routeProgress,writable,openingPlan,rotationGoal});
 const half=baseRoute.half;
 const rotation=!rotationGoal&&half===start?plan.rotationRoute:rotationLines(champion,half,rotationGoal);
 const route=recovery?jungleRoute({champion,start,half,side,stage:routeStage,recovery,writable,rotationGoal}):baseRoute;
 const game=/^\d{1,20}$/.test(String(matchId||''))?matchId:'0';
 route.actionKey=route.key+'-g'+game+(recovery?'-t'+Math.round(checked.situationAt*1000):'');
 route.laneAction=route.writable&&!review.unchecked?laneActionKey(champion,game,checked,time):null;
 const dependsOnR=!!profile?.farmUntilR||['Nocturne','Diana','Fiddlesticks','Evelynn'].includes(champion);
 const unlearnedR=dependsOnR&&r===0;
 const recoveryRotation=!recovery?'':special?
  `${[...new Set(route.steps.map(step=>step.name))].join(' → ')}（未画圈先画圈，成熟后回收）`:
  route.half===half?rotation[0]:rotationLines(champion,route.half,rotationGoal)[0];
 const recoveryRoute=recovery?[
  `${recovery==='invaded'?'另一半区候选：':'安全续刷候选：'}${recoveryRotation}`,
  recovery==='invaded'?'入口已确认安全才走；退路不清先回城':special?'按实际成熟情况回收；不要沿旧圈序盲走':'只刷实际存活营地；近处没窗口就补给'
 ]:null;
 const farming=openingPhase?plan.checkpoint:rotationGoal?rotation[1]:profile?.rotation||'连刷同侧安全营地并计划回城；先和邻线约好控制，再比较抓人或资源，不跨图追旧机会。';
 const pause=safetyStop(state,review);
 route.pause=pause?.title||null;
 if(pause)route.canAdopt=false;
 const preparations=preparationOptions({objectives,review,state,route});
 const resourceWindow=preparations.length?
  '时间参考 · '+preparations.map(o=>o.text).join(' / ')+'。先看游戏内计时与视野。':'';
 const farmText=low?'自身生命不足四成，先考虑补给或安全营地。有续航也要核对法力和敌方动向。':
  unlearnedR?'大招尚未学会，优先保住经验节奏，已确认的近处好机会再考虑抓。'+farming:
  dependsOnR&&r===null?'大招等级未知，先在游戏内确认是否已学会、是否可用，再比较抓人机会。'+farming:farming;
 const approach=ready?laneApproach(route,checked.lane):'';
 const coordination=r===null?'大招等级未知，不能按有R方案进场。':
  r>0?profile?.afterR||'和队友约好同一目标，再接控制与伤害。':
  profile?.beforeR||'先等队友控制，再跟进伤害。';
 const gankTitle=ready?`${labels[checked.lane]}可比较抓人机会`:'抓人条件待核对';
 const gankText=ready?
  `${labels[checked.lane]}：你刚确认敌方压出、队友能跟、有可靠控制和安全进退。${approach}${unlearnedR?'当前仍没有R，不按6级连招进场。':''}${coordination}进场前自己确认技能就绪。目标缩回、队友回城或入口被看见就取消。`:
  '自己检查敌方是否压出、队友血蓝与兵线、控制和安全进退。自身基础技能未学齐或未知时不推抓人候选。不能仅凭阵容或击杀数指定要抓哪条路。';
 const choices=[
  {id:'farm',title:'继续刷野 / 补给',text:farmText},
  {id:'gank',title:gankTitle,text:gankText},
  {id:'resource',title:'资源 / 反蹲',text:resourceWindow+'邻线先推、自己惩戒与队友支援都确认后再比较开资源。对方多人未露面时先保退路。反蹲依据游戏内实际看到的动向，不根据计时猜敌方位置。'}
 ];
 const earlyCheck=openingPhase&&(openingPlan?openingPlan.checkpoint===3:profile?.early);
 const farmTitle=unlearnedR?'先补经验，近处机会再抓':special&&openingPhase?'先画圈，再回收成熟营地':
  earlyCheck?'三营后看近处，没机会继续刷':'安全营地优先，顺路看机会';
 const lead=pause||(recovery?recoveryAdvice(recovery,profile,recoveryRotation,special):
  ready?{title:gankTitle,text:approach+coordination}:
  {title:farmTitle,text:unlearnedR?'R尚未学会，先保经验。'+farming:farming});
 const skillState=!basicSkillsKnown?state.rankIssue+' · 冷却自行核对':
  profile?.stances?'R为普通姿态 · 觉醒和冷却自行核对':
  r===null?'R等级未知 · 技能冷却自行核对':
  profile?.transformR?'R为变形，不以6级解锁 · 形态与冷却自行核对':
  r>0?'R已学会 ≠ 已就绪 · 冷却自行核对':'R未学会 · 技能冷却自行核对';
 const skillNote=(profile?.resourceFree?'本体无蓝耗 · ':!resource?'血蓝/能量需核对 · ':'')+skillState;
 const costNote=cost?`${cost.keys} ${cost.keys.length>1?'各':''}一次约需 ${cost.cost} 点基础${cost.unit}，其余技能和实际消耗另行核对。`:'';
 const title=profile||current&&(openingPlan.intent!=='auto'||openingPlan.pace!=='auto')?plan.routeTitle:'通用六营示例 · 无专属手法';
 return {patch:review.patch,stale,notes:checked,fresh,opening:plan.opening,start,side,autoSide,special,mechanics,
  choices,preparations,ready,gankGaps,recovery,recoveryRoute,lead,skillNote,costNote,openingPhase,routeStage,rotationRoute:rotation,half,route,
  openingPlan,routeTitle:title,finish:plan.finish,compactRoute:plan.compactRoute,checkpoint:plan.checkpoint,
  combo:combo?.ownJob||null,sources:profile?.sources||[],
  caution:'路线仅作机制参考，实际营地、兵线、视野和技能冷却须自己确认。兵线条件保留 90 秒，助手不推测敌方位置。'};
}
