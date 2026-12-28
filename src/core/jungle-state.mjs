import {entryCost} from './jungle-review.mjs';
import {freshAt} from './jungle-notes.mjs';
import {skillOptions} from './skill-advice.mjs';

const standardQueues=new Set([400,420,430,440]);

function assessRanks(champion,live,review){
 const skills=live?.skills,stance=review.profile?.stances;
 const rank=k=>Number.isInteger(skills?.[k])&&skills[k]>=0&&
  skills[k]<=(review.spells?.['QWER'.indexOf(k)]?.maxrank??(k==='R'?3:5))?skills[k]:null;
 const r=rank('R');
 const basic=(stance?['Q','W','E','R']:['Q','W','E']).map(rank);
 let issue=null;
 if(basic.includes(null))issue='基础技能等级未读取';
 else if(stance){
  if(!(skills.E>0)||basic.filter(n=>n>0).length<3)issue='确认已学E和至少三种姿态';
 }else if(basic.includes(0))issue='基础技能未学齐';
 if(!issue&&!review.legacy){
  if(r===null)issue='R等级未读取或超出范围';
  else if(review.profile?.transformR&&!(r>0))issue='变形技能等级待核对';
  else if(!Number.isInteger(live?.level))issue='英雄等级未读取';
  else if(!skillOptions(champion,live))issue='技能等级与英雄等级待核对';
 }
 return {r,issue};
}

function resourceState(raw,review){
 const valid=raw&&['MANA','ENERGY'].includes(raw.type)&&Number.isFinite(raw.max)&&raw.max>0&&
  Number.isFinite(raw.value)&&raw.value>=0&&raw.value<=raw.max;
 if(!review.profile||review.legacy)return {resource:valid?raw:null};
 if(review.profile.resourceFree)return {resource:null};
 const unit=review.ability?.resource;
 const expected=unit==='能量'?'ENERGY':unit==='法力'?'MANA':null;
 if(valid&&(!expected||expected===raw.type))return {resource:raw};
 return {resource:null,gap:'自身'+(expected?unit:'法力或能量')+'待核对'};
}

// There are no live positions or inferred cooldowns in this assessment.
// Only positive, current user confirmations can make the lane an option.
export function assessJungle({champion,live,notes,review}){
 const matched=live?.matched===true;
 const validQueue=live?.mapId===11&&standardQueues.has(live?.queueId);
 const time=matched&&Number.isFinite(live.gameTime)&&live.gameTime>=0?live.gameTime:null;
 const fresh=!!notes.lane&&freshAt(notes.at,time);
 const recovery=freshAt(notes.situationAt,time)?notes.situation:null;
 const stats=matched?live.stats:null;
 const hp=Number.isFinite(stats?.maxHp)&&stats.maxHp>0&&Number.isFinite(stats.hp)&&stats.hp>=0&&stats.hp<=stats.maxHp?
  stats.hp/stats.maxHp:null;
 const low=hp!==null&&hp<.4;
 const {resource,gap}=resourceState(stats?.resource,review);
 const {r,issue}=assessRanks(champion,matched?live:null,review);
 const cost=issue?null:entryCost(review,live?.skills,resource);
 const lowResource=!!resource&&(!!cost?.short||(resource.type==='MANA'?resource.value/resource.max<.2:resource.value<50));
 const resourceIssue=!lowResource?(matched&&gap||null):cost?.short?`${cost.keys}基础${cost.unit}约需 ${cost.cost} 点`:
  resource.type==='ENERGY'?'自身能量不足 50':'自身法力低于两成';
 const gankGaps=[
  review.stale&&'当前版本的路线待复核',
  matched&&!validQueue&&'当前模式尚未核对',
  !matched&&'尚未确认本局状态',
  matched&&hp===null&&'自身血量未读取',
  low&&'自身血量低于四成',
  resourceIssue,
  recovery&&'路线中断后需重新确认',
  review.unchecked&&'当前英雄技能资料待核对',
  matched&&issue,
  matched&&!fresh&&(Number.isFinite(notes.at)&&time>notes.at+90?'上次抓人条件确认已过期':notes.lane?'请重新确认抓人条件':'尚未确认要观察的分路'),
  fresh&&!notes.safe&&'安全进退未确认',
  fresh&&!notes.pushed&&'敌方是否压出未确认',
  fresh&&!notes.follow&&'队友能否跟进未确认',
  fresh&&!notes.control&&'可靠控制未确认',
 ].filter(Boolean).slice(0,2);
 return {matched,validQueue,time,hp,r,fresh,recovery,low,lowResource,resource,resourceIssue,cost,
  rankIssue:issue,basicSkillsKnown:!issue,gankGaps,ready:!gankGaps.length};
}
