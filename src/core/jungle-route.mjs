import {junglePlan} from './jungle-plans.mjs';

import {camps,openingCamps,rotationCamps,rotationGoals} from './jungle-camps.mjs';

const ids=Object.fromEntries(Object.entries(camps).map(([id,c])=>[c.name,id]));
export function validateRouteProgress(value){
 return value&&typeof value.key==='string'&&/^[A-Za-z][A-Za-z0-9-]{1,79}$/.test(value.key)&&Number.isInteger(value.index)&&value.index>=0&&value.index<=12?{key:value.key,index:value.index}:undefined;
}
export function jungleRoute({champion,start,half,side,stage,recovery,progress,writable=false,openingPlan,rotationGoal}){
 const special=champion==='Ivern',rotation=stage==='rotation'||!!recovery;
 const targetHalf=recovery==='invaded'?(half==='red'?'blue':'red'):half;
 const goal=rotation&&!special&&rotationGoals.includes(rotationGoal)?rotationGoal:'standard';
 const sequence=rotation?rotationCamps(targetHalf,special,goal):
  special?openingCamps(start,'mark'):openingPlan?.camps??junglePlan(champion,start,side).opening.map(name=>ids[name]);
 const steps=(special?[...sequence.map(id=>[id,'mark']),...sequence.map(id=>[id,'release'])]:sequence.map(id=>[id,'clear'])).map(([id,action],index)=>{
  const camp=camps[id],point=side==='blue'?[...camp.point]:side==='red'?camp.point.map(n=>100-n):null;
  return {id,action,name:camp.name,label:camp.name+(action==='mark'?' · 画圈':action==='release'?' · 成熟后回收':''),half:camp.half,point,index};
 });
 const routeStage=rotation?'rotation':'opening';
 const suffix=goal==='standard'?'':'-'+goal;
 const key=!rotation&&openingPlan?openingPlan.key:`${champion}-${routeStage}-${rotation?targetHalf:start}${suffix}`;
 const checked=validateRouteProgress(progress),manual=!recovery&&checked?.key===key&&checked.index<=steps.length;
 const index=manual?checked.index:0,complete=manual&&index===steps.length;
 const plannedHalf=rotation?targetHalf:manual?steps[Math.min(index,steps.length-1)].half:half;
 return {key,stage:routeStage,rotationGoal:goal,start,half:plannedHalf,side,steps,index,manual:!!manual,complete,current:steps[index]||null,
  writable:!!writable&&!recovery,canAdopt:!!writable&&!!recovery,recovery:recovery||null,
  hint:special?'画圈不等于已成熟；回收前按游戏内状态确认，惩戒可提前释放。':'营地顺序可跳过；只去实际存活且安全的营地。',
  caption:'静态顺序示意；连线不是可穿墙路径，进度由你手动标记。'};
}
