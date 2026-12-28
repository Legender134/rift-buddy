import {clockLabel} from './live-rhythm.mjs';
import {opposite} from './jungle-camps.mjs';

const objectivesByLane={herald:'top',grubs:'top',baron:'top',dragon:'bottom',elder:'bottom'};
const halfName=half=>half==='blue'?'蓝区':'红区';

function towardLane(lane,side){
 if(!side||lane==='mid')return null;
 return lane==='top'?side:opposite(side);
}

// Keep both sides visible when windows overlap. Only publish stable clock
// labels, never a per-tick countdown, a claim of life or a new route.
export function preparationOptions({objectives,review,state,route}){
 if(!route.writable||route.pause||state.recovery||!state.basicSkillsKnown||
  !objectives?.available||!objectives.historyComplete||objectives.stale||review.legacy||
  objectives.rules?.patch!==review.patch||!Array.isArray(objectives.rows))return [];
 const result=[];
 for(const row of objectives.rows){
  if(!Object.hasOwn(objectivesByLane,row.id)||row.state!=='prepare'||
   !Number.isFinite(row.spawn)||row.spawn<=state.time||row.spawn-state.time>60)continue;
  const half=towardLane(objectivesByLane[row.id],route.side);
  const direction=half?' · '+halfName(half)+'侧':'';
  result.push({id:row.id,half,text:row.name+' '+clockLabel(row.spawn)+direction});
 }
 return result;
}

// Manual progress describes the chosen route, never the champion's actual
// position. A lane observation does not override a planned camp or vice versa.
export function laneApproach(route,lane){
 const target=towardLane(lane,route.side);
 if(!route.manual||route.complete||!target||target===route.half)return '';
 return '手动路线在'+halfName(route.half)+'，目标靠近'+halfName(target)+'。先确认实际距离和通路。';
}

export function safetyStop(state,review){
 if(review.stale)return {title:'本版路线待复核',text:'当前资料版本与机制参考不同，暂不生成抓人候选。以游戏内状态为准。'};
 if(review.unchecked)return {title:'英雄技能待核对',text:'继续显示己方营地示例，暂不提供英雄连招和抓人候选。'};
 if(state.matched&&!state.validQueue)return {title:'当前模式尚未核对',text:'专属行动只用于峡谷常规队列。此处仅保留路线参考。'};
 if(!state.matched||state.hp===null)return {title:'等待本局自身状态',text:'健康与技能信息不全，暂不指定抓人。路线仅作开局示例。'};
 if(state.hp===0)return {title:'等待复活后再规划',text:'复活后先核对血蓝与队友位置，再选择安全的续刷半区。'};
 if(state.low)return {title:'先补给，暂停进场',text:'自身生命不足四成，不要继续抓人或争资源。先比较回城与可安全续航的营地。'};
 if(!state.lowResource)return null;
 return state.resource.type==='MANA'?
  {title:'先恢复法力，暂停进场',text:state.resourceIssue+'。先比较补给或安全续航，恢复后核对整套技能消耗。'}:
  {title:'先回能量，别急着进场',text:state.resourceIssue+'。先等能量恢复并核对技能消耗，不因血量充足就继续追。'};
}

export function recoveryAdvice(reason,profile,rotation,special){
 const detail=profile?.recovery?.[reason]||'';
 if(reason==='invaded')return {title:'先撤离，再改线',
  text:detail+'撤向队友能接应的一侧。退路不清就回城，不等被入侵营地。另一半区入口已确认安全才改线：'+rotation+'。'};
 const recalled=reason==='recalled';
 const suggestion=!recalled?'目标退回或队友跟不上就结束这次抓人，转同侧安全营地。先问队友下一次能接什么控制。':
  special?'从安全入口重新检查画圈和成熟营地，按实际成熟情况回收。不要照旧圈序盲走。':
  '从安全入口检查实际还在的营地，连刷同半区。近处有已确认机会再转抓，不跨图追旧路线。';
 return {title:recalled?'补给后重新接路线':'停止蹲等，先补经验',text:detail+suggestion+'实际存活且安全才续刷：'+rotation+'。'};
}
