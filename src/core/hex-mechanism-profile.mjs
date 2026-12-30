import {disablesHexUltimate,hexEffectText,requiresHexUltimate} from './hex-mechanics.mjs';
import {hexSkillSignals,matchingSkillSource} from './hex-skill-signals.mjs';
import {abilityName,applyKitConditions,applyOfferConditions} from './hex-offer-conditions.mjs';
import {profile as heroTraits} from './rules.mjs';

const clean=text=>String(text||'').replace(/<[^>]*>|\s/g,'');
const effect=a=>hexEffectText(a).effect;
const needsAllyHeal=text=>/^(?:为(?:友方英雄|友军)提供治疗[或和]护盾|你的治疗和护盾在用在一个友军身上时)/.test(text);
const grantsAllyHeal=text=>/自动施放.*治疗附近友军|传送至你的友军并在着陆时提供.*护盾/.test(text);


// Prefer the matching ability snapshot. The game bundle also carries the
// normalized kit and detailed spell tooltips (including empowered variants).
export function hexMechanismProfile(data,champion){
 const reference=[data.abilityReference,data.abilities].find(r=>r?.version===data.version&&r.patch===data.patch);
 const abilities=reference?.champions?.find(row=>row.id===champion.id)?.abilities;
 const source=matchingSkillSource(data,champion);
 const skills=['P','Q','W','E','R'].flatMap((key,i)=>{
  const row=abilities?.find(a=>a.key===key);
  const candidate=i?source?.spells?.[i-1]:source?.passive;
  const spell=row?.name&&row.name!==candidate?.name?null:candidate;
  if(!row&&!spell)return [];
  const cooldown=row?.metrics?.find(m=>m.label==='冷却'&&m.unit==='秒')?.values?.[0]??spell?.cooldown?.[0];
  const description=clean(row?.description||spell?.description);
  return [{key,name:row?.name||spell?.name,cooldown,...hexSkillSignals(description,clean(spell?.tooltip))}];
 });
 const tags=champion.tags||[];
 const ap=tags.includes('Mage'),marksman=tags.includes('Marksman');
 const family=skills.some(s=>s.protect)?'protector':marksman?'attack':skills.some(s=>s.burn)?'sustained':
  ap?'caster':tags.includes('Tank')&&skills.some(s=>s.control)?'control':skills.some(s=>s.dash)?'mobile':null;
 const traits=Array.isArray(champion.tags)?heroTraits(champion):null;
 return {skills,ap,marksman,family,tags,build:traits?.build,manaFree:traits?.manaFree,damageWeights:traits?.damageWeights};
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
 const context={...profile,skills,owned,catalog,disabled,items,shop:data.items,round:stage,allies:team(allies),enemies:team(enemies)};
 if(!items.length&&!context.allies.length&&!context.enemies.length){
  let hands=triggerCache.get(profiles);
  if(!hands)triggerCache.set(profiles,hands=new Map());
  const key=hero+':'+stage+':'+owned.join(',');
  const triggers=hands.get(key)||new Map();
  // Evict one old hand instead of clearing the whole index in the middle
  // of a 200+ card overview. Live context is never stored in this cache.
  hands.delete(key);
  if(hands.size>=12)hands.delete(hands.keys().next().value);
  hands.set(key,triggers);
  context.cache=triggers;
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
 [3265,/额外护甲提升/,3049,/下一次普通攻击.*额外护甲/,'额外护甲也用于施法后普攻的范围伤害'],
 [3265,/额外护甲提升/,1324,/治疗和护盾强度.*额外护甲/,'额外护甲可以提高治疗和护盾强度'],
 [3264,/额外魔法抗性提升/,1324,/治疗和护盾强度.*魔抗/,'额外魔抗可以提高治疗和护盾强度'],
 [1311,/法力消耗翻倍/,3051,/护盾.*花费.*法力值/,'实际消耗法力可产生护盾，留意连续施法的蓝量'],
 [1098,/移动速度.*技能急速/,1081,/基于你的移动速度获得攻击速度/,'技能急速提供的移速还有助于提升攻击速度'],
 [2141,/任务：拥有.*贪欲九头蛇/,2140,/贪欲九头蛇.*生命偷取/,'制作任务材料时可利用贪欲九头蛇升级，合成后的效果需另行核对'],
 [1361,/任务：持有日炎圣盾和璀璨回响/,1319,/璀璨回响.*日炎圣盾.*献祭/,'合成前两件任务材料都能利用献祭升级'],
 [1156,/任务：持有.*中娅沙漏/,1318,/中娅沙漏.*沃格勒特的巫师帽/,'中娅沙漏和任务奖励的凝滞状态都能利用升级'],
];

function synergy(a,b,skills){
 for(const [left,l,right,r,note] of pairs){
  const x=a.id===left?a:b,y=x===a?b:a;
  if(x.id===left&&y.id===right&&l.test(effect(x))&&r.test(effect(y)))
   return typeof note==='function'?note(effect(x),effect(y),skills):note;
 }
 for(const [first,second] of [[a,b],[b,a]]){
  const trigger=effect(first),benefit=effect(second);
  if(needsAllyHeal(benefit)&&grantsAllyHeal(trigger))return '可为友军提供治疗或护盾，需实际作用到队友';
  if(/当你获得护盾时.*适应之力/.test(benefit)){
   const shield=/脱离战斗之后获得.*护盾|降至.*生命值时.*获得.*护盾|施放你的终极技能时.*护盾/.test(trigger)||
    /定身或缚地.*获得.*护盾/.test(trigger)&&skills.some(s=>s.control||s.ground)||
    /每引导一秒.*护盾/.test(trigger)&&skills.some(s=>s.channel)||
    /冲刺或闪烁后.*获得护盾/.test(trigger)&&skills.some(s=>s.dash);
   if(shield)return '满足条件获得护盾时还有短暂的适应之力，注意冷却时间';
  }
  if(/(?:永久获得|获得)[\d–]+(?:（随等级）)?法术强度/.test(trigger)&&/法术强度就会获得.*护盾值/.test(benefit))
   return '额外法强可提高护盾值，护盾耗尽后需要重置';
  if(/获得移动速度.*技能急速/.test(trigger)&&/比目标多.*移动速度.*额外伤害/.test(benefit))
   return '由急速获得的移速有助于拉开速度差，仍需快过目标';
  if(/提供最大法力值/.test(trigger)&&/最大法力值.*获得提升|提升幅度基于你的最大法力值|一半的法力值/.test(benefit))
   return '两种技能命中同一英雄获得法力值后可提高转化收益';
  if(/技能可施加攻击特效/.test(trigger)&&/灼烧攻击特效|攻击特效.*额外伤害/.test(benefit))return '技能命中可施加攻击特效，需遵守同目标触发间隔';
  if(/^获得\d+技能急速/.test(trigger)&&/获得移动速度.*技能急速/.test(benefit))return '通用技能急速还可转为移动速度';
  if(/获得\d+%暴击几率/.test(trigger)&&/暴击施加一次额外的攻击特效/.test(benefit))return '提高普攻暴击机会，更容易追加攻击特效';
  if(/施加.*灼烧/.test(trigger)&&/灼烧效果会降低/.test(benefit))return '额外灼烧命中英雄可缩短基础技能冷却';
  if(/永久获得\d+法术强度/.test(trigger)&&/法术强度的技能急速/.test(benefit))return '持续积累的法强还可转为技能急速';
  if(/治疗附近友军/.test(trigger)&&/治疗和护盾可以暴击/.test(benefit))return '额外的友军治疗和护盾可利用会心治疗';
 }
 return null;
}

export function hexPairInteractions(augment,{catalog,owned,skills=[],disabled,manaFree}){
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
  if(manaFree&&[augment.id,id].includes(1311))continue;
  const note=synergy(augment,other,skills);
  if(note)synergies.push('联动已选【'+other.name+'】'+note);
 }
 return {conflicts,synergies};
}

export function evaluateHexMechanism(augment,context,equipmentFit){
 const {cache}=context;
 if(!cache)return inferMechanism(augment,context,equipmentFit);
 if(!cache.has(augment))cache.set(augment,inferMechanism(augment,context));
 const result=cache.get(augment);
 return {...result,reasons:[...result.reasons],conflicts:[...result.conflicts],
  synergies:[...result.synergies],cautions:[...result.cautions]};
}

function inferMechanism(augment,context,equipmentFit){
 const {skills,items,round,ap,marksman,allies,enemies}=context;
 const {synergies,conflicts}=hexPairInteractions(augment,context);
 const {effect:text,detail}=hexEffectText(augment),reasons=[],cautions=[];
 const basic=skills.filter(s=>s.key!=='P'&&s.key!=='R');
 const slot=text.match(/^强化【([QWER])】技能[!！]/)?.[1];
 const applicable=slot?skills.filter(s=>s.key===slot):skills;
 const damage=basic.find(s=>s.damage),protect=applicable.find(s=>s.protect);
 const control=skills.find(s=>s.control)||(/缚地/.test(text)&&skills.find(s=>s.ground));
 const attack=basic.find(s=>s.attack),burn=skills.find(s=>s.burn);
 const crit=/暴击/.test(text),spellCrit=/技能可以造成暴击|技能可产生暴击/.test(text);
 const allyTrigger=needsAllyHeal(text);
 const protection=allyTrigger||/治疗(?:效果)?(?:和|或)护盾|治疗附近友军/.test(text);
 // A known trigger can be present on the same card. Keep it distinct from
 // merely owning a compatible spell or matching a class tag.
 const suppliesCrit=/获得[^。]{0,28}%暴击几率/.test(text);
 const attackProc=/暴击造成伤害.*治疗你自身|普攻在暴击时|暴击施加一次/.test(text);
 const directFit=augment.descriptionStatus==='complete'&&Boolean(
  suppliesCrit&&(attackProc&&marksman&&attack||spellCrit&&damage||/治疗和护盾可以暴击/.test(text)&&protect)||
  /灼烧效果会降低/.test(text)&&burn&&damage);
 const growth=/永久获得|永久的|每次参与击杀|任务：|基于参与击杀|定身.*提供.*最大生命值/.test(text);
 let fit=0,contextScore=Math.min(10,synergies.length*6),playstyle='';
 function add(points,reason,when){
  fit+=points;reasons.push(reason);playstyle||=when;
 }
 function adjust(points,note){
  contextScore+=points;
  if(points<0)cautions.push(note);else reasons.push(note);
 }
 applyKitConditions(augment,text,detail,context,add,cautions);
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
 }else if(allyTrigger&&!context.owned.some(id=>grantsAllyHeal(effect(context.catalog.get(id))))){
  // A healing multiplier or a self-shield is not an independent trigger.
  const provider=items.find(i=>/为附近友军提供[^。]*护盾|为友方单位们回复[^。]*生命值/.test(i.description));
  if(provider)adjust(3,'已购'+provider.name+'可保护友军，触发仍需实际作用到队友');
  else adjust(-8,'需给友军治疗或护盾，当前未确认触发手段');
 }
 if(/定身|缚地/.test(text)){
  if(control)add(4,abilityName(control)+(control.control?'提供控制，命中敌方英雄并满足定身条件时触发':'可缚地，命中符合条件的敌方英雄时触发'),'需要先手控制和承伤时');
  else cautions.push('当前技能资料未确认可由自己触发所需的控制');
 }
 if(/冲刺、跳跃|冲刺、闪烁或传送|冲刺或闪烁后/.test(text)){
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
 if(slot){
  const target=applicable[0];
  if(target?.damage&&!protect)add(3,abilityName(target)+'有伤害效果，强化只作用于该技能','围绕该技能输出时');
  if(!target)cautions.push('当前无法确认'+slot+'技能可以受益');
 }
 for(const id of context.owned){
  const other=effect(context.catalog.get(id));
  if(/将法术强度转化为额外攻击力/.test(text)&&/法术强度的技能急速|法术强度就会获得.*护盾/.test(other)||
     /将法术强度转化为额外攻击力/.test(other)&&/法术强度的技能急速|法术强度就会获得.*护盾/.test(text)){
   adjust(-4,'法强会转为额外攻击力，不能把转出的法强再计入护盾或急速收益');
   break;
  }
  if(/额外生命值转化为穿甲/.test(text)&&/受益于你的最大生命值|额外生命值法术强度/.test(other)||
     /额外生命值转化为穿甲/.test(other)&&/受益于你的最大生命值|额外生命值法术强度/.test(text)){
   adjust(-4,'额外生命值会转为穿甲，核对转化后的生命值再判断收益');
   break;
  }
  if(/装备的法力值转化为法术强度/.test(text)&&/最大法力值|一半的法力值/.test(other)||
     /装备的法力值转化为法术强度/.test(other)&&/最大法力值|一半的法力值/.test(text)){
   adjust(-4,'装备法力值会转为法强，不要把同一份法力值重复计入最大法力收益');
   break;
  }
 }
 if(requiresHexUltimate(augment))cautions.push('主要收益依赖终极技能');
 if(/终极技能的伤害/.test(text)&&!skills.some(s=>s.key==='R'&&s.damage))
  cautions.push('尚未确认大招能直接造成伤害，仅施放技能不足以触发');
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
 const condition=applyOfferConditions(augment,text,context,generic,adjust,cautions);
 playstyle=condition||playstyle;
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
 return {fit,directFit,contextScore,playstyle,reasons,cautions,synergies,conflicts};
}
