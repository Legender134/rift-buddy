import {disablesHexUltimate,requiresHexUltimate} from './hex-mechanics.mjs';

const clean=text=>String(text||'').replace(/<[^>]*>|\s/g,'');
const effect=a=>clean(a?.description||a?.tooltip?.description);
const abilityName=skill=>skill.key+'「'+skill.name+'」';

// Prefer the matching ability snapshot. The game bundle also carries the
// normalized kit and detailed spell tooltips (including empowered variants).
export function hexMechanismProfile(data,champion){
 const reference=[data.abilityReference,data.abilities].find(r=>r?.version===data.version&&r.patch===data.patch);
 const abilities=reference?.champions?.find(row=>row.id===champion.id)?.abilities;
 const source=champion.mechanicSource?.patch===data.patch&&champion.mechanicSource.version===data.version?champion.mechanicSource:null;
 const skills=['P','Q','W','E','R'].flatMap((key,i)=>{
  const row=abilities?.find(a=>a.key===key);
  const spell=i?source?.spells?.[i-1]:source?.passive;
  if(!row&&!spell)return [];
  const cooldown=row?.metrics?.find(m=>m.label==='冷却'&&m.unit==='秒')?.values?.[0]??spell?.cooldown?.[0];
  const description=clean(row?.description||spell?.description);
  const text=description+clean(spell?.tooltip);
  return [{key,name:row?.name||spell?.name,cooldown,
   damage:/造成[^。]{0,55}伤害|伤害敌人/.test(text),
   attack:/普攻|普通攻击|攻击速度|下次攻击|下一次攻击/.test(description),
   burn:/灼烧|持续造成|每秒造成|烈焰焚身/.test(description),
   protect:/(?:友军|友方英雄|队友)[^。]{0,24}(?:治疗|护盾|回复生命)|(?:治疗|护盾)[^。]{0,24}(?:友军|友方英雄|队友)/.test(description),
   control:/晕眩|眩晕|击飞|击退|定身|禁锢|束缚|魅惑|嘲讽|恐惧|压制|抓取/.test(description),
   dash:/冲刺|冲向|跳跃|闪烁|位移|冲锋|跃向|突进|传送至/.test(text),
  }];
 });
 const tags=champion.tags||[];
 const ap=tags.includes('Mage'),marksman=tags.includes('Marksman');
 const family=skills.some(s=>s.protect)?'protector':marksman?'attack':skills.some(s=>s.burn)?'sustained':
  ap?'caster':tags.includes('Tank')&&skills.some(s=>s.control)?'control':skills.some(s=>s.dash)?'mobile':null;
 return {skills,ap,marksman,family,tags};
}

// Repeated scanner reads often have identical skill triggers. Cache only
// inference for the current snapshot, never inventory, lineups, or verdicts.
const triggerCache=new WeakMap();
export function hexMechanismContext({profiles,catalog,hero,owned,round,inventory,data,allies,enemies}){
 const profile=profiles.get(hero);
 const disabled=owned.includes(1004)&&disablesHexUltimate(catalog.get(1004));
 const skills=profile.skills.filter(s=>!disabled||s.key!=='R');
 const team=rows=>[...new Set((Array.isArray(rows)?rows:[]).map(row=>{
  const id=row?.champion??row?.championId??row?.id??row;
  return typeof id==='number'?data.champions.find(c=>c.key===id)?.id:id;
 }).filter(id=>id!==hero&&profiles.has(id)))].map(id=>profiles.get(id));
 const items=[...new Set((inventory||[]).map(i=>i.id))].map(id=>data.items?.[id]).filter(Boolean);
 const stage=[1,2,3,4].includes(round)?round:null;
 const context={...profile,skills,owned,catalog,disabled,items,round:stage,allies:team(allies),enemies:team(enemies)};
 if(!items.length&&!context.allies.length&&!context.enemies.length){
  if(!triggerCache.has(profiles))triggerCache.set(profiles,new Map());
  context.cache=triggerCache.get(profiles);
  context.key=hero+':'+stage+':'+owned.join(',')+':';
 }
 return context;
}

// Both endpoints must still describe the relevant event. A reused ID alone
// is insufficient for a bonus, even when an older hand-written rule exists.
const pairs=[
 [1047,/获得[\d.]+%暴击几率/,1048,/技能.*暴击/,'新增暴击率也供珠光护手的技能暴击使用'],
 [1029,/技能可施加攻击特效/,1058,/攻击特效.*冷却/,(a,b,skills)=>{
  const skill=skills.find(s=>s.damage&&s.key!=='P');
  const interval=a.match(/每个目标有([\d.]+)秒/)?.[1],refund=b.match(/缩减([\d.]+)秒/)?.[1];
  return (skill?abilityName(skill):'技能')+'命中可触发攻击特效，秘术冲拳减冷却'+(refund?refund+'秒':'')+(interval?'，同一目标间隔'+interval+'秒':'');
 }],
 [1118,/治疗和护盾.*暴击/,1141,/治疗和护盾.*友军.*变强/,'放大对友军的治疗与护盾，仍可触发会心治疗'],
 [1311,/最大法力值/,1056,/最大生命值.*法力值/,'堆叠法力值可同时提高技能收益与生命值，注意双倍消耗'],
 [1058,/攻击特效.*冷却/,1996,/咒刃.*额外伤害/,'有咒刃装备时，施法穿插普攻可同时触发咒刃和减冷却'],
 [1047,/暴击几率/,1077,/暴击.*治疗/,'提高暴击频率，增加吸血机会'],
 [1047,/暴击几率/,1080,/暴击几率.*会心防御/,'暴击率可用于会心防御，注意防御几率上限'],
 [1047,/暴击几率/,1328,/普攻.*暴击.*攻击速度/,'普攻更容易暴击，能更快叠加攻速'],
];

function synergy(a,b,skills){
 for(const [left,l,right,r,note] of pairs){
  const x=a.id===left?a:b,y=x===a?b:a;
  if(x.id===left&&y.id===right&&l.test(effect(x))&&r.test(effect(y)))
   return typeof note==='function'?note(effect(x),effect(y),skills):note;
 }
 for(const [first,second] of [[a,b],[b,a]]){
  const trigger=effect(first),benefit=effect(second);
  if(/技能可施加攻击特效/.test(trigger)&&/灼烧攻击特效|攻击特效.*额外伤害/.test(benefit))return '技能命中可施加攻击特效，需遵守同目标触发间隔';
  if(/施加.*灼烧/.test(trigger)&&/灼烧效果会降低/.test(benefit))return '额外灼烧命中英雄可缩短基础技能冷却';
  if(/永久获得\d+法术强度/.test(trigger)&&/法术强度的技能急速/.test(benefit))return '持续积累的法强还可转为技能急速';
  if(/治疗附近友军/.test(trigger)&&/治疗和护盾可以暴击/.test(benefit))return '额外的友军治疗和护盾可利用会心治疗';
 }
 return null;
}

export function hexPairInteractions(augment,{catalog,owned,skills=[],disabled}){
 const synergies=[],conflicts=[];
 if(augment.id===1004&&disablesHexUltimate(augment)){
  for(const id of owned)if(requiresHexUltimate(catalog.get(id),id))
   conflicts.push('与已选【'+(catalog.get(id)?.name||'#'+id)+'】冲突，回归基本功会禁用终极技能');
 }else if(disabled&&requiresHexUltimate(augment)){
  conflicts.push('与已选【回归基本功】冲突，本局无法施放终极技能');
 }
 if(!conflicts.length)for(const id of owned){
  const other=catalog.get(id);
  if(!other||id===augment.id||disabled&&requiresHexUltimate(other))continue;
  const note=synergy(augment,other,skills);
  if(note)synergies.push('联动已选【'+other.name+'】'+note);
 }
 return {conflicts,synergies};
}

export function evaluateHexMechanism(augment,context,equipmentFit){
 const {cache}=context;
 if(!cache)return inferMechanism(augment,context,equipmentFit);
 const key=context.key+augment.id;
 if(!cache.has(key)){
  if(cache.size>=1024)cache.clear();
  cache.set(key,inferMechanism(augment,context));
 }
 const result=cache.get(key);
 return {...result,conflicts:[...result.conflicts],synergies:[...result.synergies],cautions:[...result.cautions]};
}

function inferMechanism(augment,context,equipmentFit){
 const {skills,items,round,ap,marksman,allies,enemies}=context;
 const {synergies,conflicts}=hexPairInteractions(augment,context);
 const text=effect(augment),detail=clean(augment.tooltip?.description),reasons=[],cautions=[];
 const basic=skills.filter(s=>s.key!=='P'&&s.key!=='R');
 const damage=basic.find(s=>s.damage),protect=skills.find(s=>s.protect);
 const control=skills.find(s=>s.control),attack=basic.find(s=>s.attack),burn=skills.find(s=>s.burn);
 const crit=/暴击/.test(text),spellCrit=/技能可以造成暴击|技能可产生暴击/.test(text);
 const protection=/治疗和护盾|治疗附近友军|治疗和护盾强度/.test(text);
 const growth=/永久获得|永久的|每次参与击杀|任务：|基于参与击杀|定身.*提供.*最大生命值/.test(text);
 let fit=0,contextScore=Math.min(10,synergies.length*6),playstyle='';
 function add(points,reason,when){
  fit+=points;reasons.push(reason);playstyle||=when;
 }
 function adjust(points,note){
  contextScore+=points;
  if(points<0)cautions.push(note);else reasons.push(note);
 }
 if(spellCrit&&damage){
  add(ap?6:3,abilityName(damage)+'等伤害技能可暴击'+(ap&&/法术强度/.test(text)?'，法强还提供暴击率，无需转物理出装':''),'以技能爆发为主时');
 }else if(crit&&marksman&&attack&&!/适用技能|治疗和护盾/.test(text)){
  add(5,abilityName(attack)+'支持持续普攻，'+(/暴击.*治疗/.test(text)?'暴击可回复自身生命':'可利用暴击属性'),/暴击.*治疗/.test(text)?'需要普攻续航时':'有持续普攻空间时');
 }else if(/攻击速度|攻击特效/.test(text)&&attack){
  add(marksman?4:2,abilityName(attack)+'可衔接普攻，注意攻击距离和命中条件','能持续穿插普攻时');
 }else if(/施放技能后.*下一次攻击/.test(text)&&damage){
  add(1,'施放'+abilityName(damage)+'后还要接一次普攻才能兑现','能在施法后补上普攻时');
 }
 if(/自动施放.*治疗附近友军/.test(text)){
  add(1,'自动交替提供治疗护盾和移速，无法指定旋律触发时机','需要额外的范围保护时');
 }else if(protection&&protect){
  const boost=detail.match(/友军.*变强([\d.]+%)/)?.[1];
  add(5,abilityName(protect)+'可保护友军'+(boost?'，对友军的治疗和护盾增强'+boost:''),'优先保住队友时');
 }else if(/治疗和护盾.*友军.*变强/.test(text))cautions.push('需要能作用于友军的治疗或护盾，单靠自身回复无法触发');
 if(/定身|缚地/.test(text)&&control){
  add(4,abilityName(control)+'提供控制，命中敌方英雄并满足定身条件时触发','需要先手控制和承伤时');
 }
 if(/冲刺、跳跃|闪烁或传送类技能/.test(text)){
  const dash=skills.find(s=>s.dash);
  if(dash)add(2,abilityName(dash)+'有位移描述，仅适用的位移技能受益，注意强化形态限制','侧重位移和拉扯时');
  else cautions.push('尚未识别到适用位移技能');
 }
 if(/灼烧效果会降低/.test(text)&&damage){
  add(burn?5:2,(burn?abilityName(burn)+'可造成持续伤害，':'')+abilityName(damage)+'命中能施加灼烧，利用灼烧缩短基础技能冷却','需要持续灼烧和反复施法时');
 }
 if(/技能.*造成伤害时永久获得.*法术强度/.test(text)&&damage){
  add(ap?4:1,abilityName(damage)+'造成伤害可累积法强','能反复命中、积累法强时');
 }
 if(/第一件传说级装备.*参与击杀/.test(text)){
  reasons.push('首件传说装备随参与击杀成长'+(detail.includes('无法售出')?'，之后无法售出':''));
  playstyle='已确定首件核心装备且能持续参团时';
 }
 if(/法术强度.*全能吸血/.test(text))playstyle='有法强投入且需要持续回血时';
 if(/拾取.*永久的穿甲/.test(text))playstyle='能安全拾取掉落物、积累穿透时';
 if(/造成技能伤害会发射/.test(text)&&damage)playstyle='能用'+abilityName(damage)+'频繁远距离命中时';
 if(/法术强度的技能急速/.test(text)&&ap)add(4,'法强可转为技能急速，收益取决于实际法强','准备继续堆法强和急速时');
 const haste=text.match(/^(?:你的【([QWE])】技能)?获得(\d+)技能急速/);
 if(haste){
  const skill=haste[1]?basic.find(s=>s.key===haste[1]):basic.find(s=>s.protect)||damage||basic[0];
  if(skill?.cooldown>0){
   const seconds=Number((skill.cooldown*100/(100+Number(haste[2]))).toFixed(2));
   add(3,abilityName(skill)+' 1级基础冷却 '+skill.cooldown+' 秒，单算 '+haste[2]+' 技能急速约 '+seconds+' 秒','需要更频繁施法时');
  }
 }
 if(requiresHexUltimate(augment))cautions.push('主要收益依赖终极技能');
 if(augment.id===1004&&disablesHexUltimate(augment)){
  cautions.push('会禁用终极技能，需改用基础技能循环');
  if(skills.some(s=>s.key==='R'&&s.control))adjust(-4,'会失去大招控制');
 }
 if(/获得召唤师技能电涌力场/.test(text))add(2,'独立召唤师技能，站在力场内可获得移动速度与基础技能急速','能在力场内持续作战时');
 const bonus=text.match(/第二个强化符文[^。]*?自带(\d+)(生命值|法术强度)/);
 if(round===2&&bonus)adjust(7,'第 2 轮额外 +'+bonus[1]+bonus[2]+(bonus[2]==='法术强度'?'（+'+bonus[1]+' AP）':''));
 if(round&&growth)adjust(round<=2?2:-2,round<=2?'前期有更多机会积累成长':'后期剩余成长时间有限');
 if(round>=3&&!growth&&/^获得\d+(?:%|技能急速|生命值|攻击力|法术强度)/.test(text))adjust(2,'本轮可立即获得属性');
 if(round&&round<=2&&/技能可施加攻击特效|技能可以造成暴击/.test(text))adjust(2,'前期可据此确定后续强化方向');

 // A confirmed interaction already counted by the equipment engine
 // supersedes generic inventory signals for the same card.
 const generic=!equipmentFit?.synergy&&!equipmentFit?.transitionCost;
 const infinity=generic&&items.find(i=>i.id===3031||i.name==='无尽之刃');
 if(crit&&infinity&&!/治疗和护盾/.test(text))adjust(4,'已购无尽之刃，可共用暴击属性');
 const sheen=items.find(i=>/咒刃/.test(i.description)||i.id===3078);
 if(/咒刃/.test(text)){
  if(sheen&&generic)adjust(6,'已购'+sheen.name+'，咒刃升级可直接生效');
  else if(!sheen)cautions.push('咒刃升级需配备对应装备');
  playstyle||='走咒刃装备路线时';
 }else if(generic&&augment.name?.startsWith('升级：')){
  const item=items.find(i=>i.name&&text.includes(i.name));
  if(item)adjust(5,'已购'+item.name+'，可利用这项装备升级');
 }
 const support=generic&&items.find(i=>/治疗和护盾|治疗或护盾/.test(i.description));
 if(protection&&support)adjust(4,'已购'+support.name+'，可加强保护路线');
 if(/法术强度/.test(text)&&!/攻击力|暴击/.test(text)&&items.filter(i=>i.gold?.total>=2200&&i.tags?.includes('Damage')).length>=2)
  adjust(-6,'已投入两件物理核心，改走法强路线有转型成本');
 const divers=enemies.filter(p=>p.tags.includes('Assassin')||p.skills.some(s=>s.dash&&s.control));
 if(divers.length>=2){
  if(/治疗|护盾|吸血|伤害减免/.test(text))adjust(3,'敌方突进较多，续航和保护更有价值');
  else if(growth)adjust(-2,'敌方突进较多，成长收益可能来不及兑现');
 }
 if(protection&&protect&&allies.some(p=>p.marksman))adjust(2,'友方有射手，可优先保护持续输出');
 if(control&&/定身|缚地/.test(text)&&allies.length>=3&&!allies.some(p=>p.skills.some(s=>s.control)))adjust(2,'已知队友控制较少，可补充先手');
 if(/适用技能/.test(text))cautions.push('适用技能以局内标记为准');
 return {fit,contextScore,playstyle,reasons,cautions,synergies,conflicts};
}
