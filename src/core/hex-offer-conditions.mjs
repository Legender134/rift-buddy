import {equipmentQuest,hexQuestProgress} from './hex-equipment-quests.mjs';

export const abilityName=skill=>skill.key+'「'+skill.name+'」';

// Match a specific trigger and retain its conditions in the explanation.
// A spell slot that is not available (including a sealed R) is never used.
export function applyKitConditions(augment,text,detail,{skills,marksman,ap},add,cautions){
 if(augment.descriptionStatus!=='complete')return;
 if(/每引导一秒.*护盾/.test(text)){
  const skill=skills.find(s=>s.channel);
  if(skill)add(4,abilityName(skill)+'有引导或蓄力阶段，护盾按实际引导时间获得','能安全维持引导时');
  else cautions.push('当前技能资料未确认引导，普通施法前摇不足以判断');
 }else if(/获得余震和冰川增幅/.test(text)&&/余震：.*定身.*冰川增幅：.*定身/.test(detail)){
  const skill=skills.find(s=>s.control);
  if(skill)add(4,abilityName(skill)+'满足定身条件时可触发余震和冰川增幅','能主动定身敌方英雄时');
  else cautions.push('两项基石符文都需要定身，单纯减速或缚地不够');
 }else if(/你的减速效果可使移动速度降低/.test(text)){
  const skill=skills.find(s=>s.slow);
  if(skill)add(3,abilityName(skill)+'可减速，实际收益取决于命中和覆盖时间','需要黏住目标或拉开距离时');
 }else if(/你的召唤物获得.*生命值和伤害/.test(text)){
  const skill=skills.find(s=>s.summon);
  if(skill)add(3,abilityName(skill)+'有召唤单位，请在局内确认是否计为可强化的召唤物','主要依靠召唤物持续作战时');
  else cautions.push('当前技能资料未确认可强化的召唤物');
 }else if(/为一名友军提供护盾时/.test(text)){
  const skill=skills.find(s=>s.shieldAlly);
  if(skill)add(4,abilityName(skill)+'可给队友护盾，注意提供移速的时机','需要帮助队友进场或撤退时');
  else cautions.push('需要给队友护盾，仅治疗或自身护盾不足以触发');
 }else if(/当你获得护盾时.*适应之力/.test(text)){
  const skill=skills.find(s=>s.shieldSelf);
  if(skill)add(3,abilityName(skill)+'可获得护盾，利用短暂增益窗口输出','能在获得护盾后立即攻击时');
  else cautions.push('需要自己获得护盾，确认队友或装备能否提供');
 }else if(/每第三次连续攻击会造成真实伤害/.test(text)){
  const skill=skills.find(s=>s.attack);
  if(skill)add(marksman?4:2,abilityName(skill)+'可衔接普攻，需对同一英雄连续攻击三次','能持续攻击同一目标时');
 }else if(/普攻和技能在命中时.*已损失生命值/.test(text)){
  const skill=skills.find(s=>s.damage&&s.key!=='P'&&s.key!=='R');
  if(skill)add(2,abilityName(skill)+'命中后可衔接普攻叠层，注意同一目标的层数','能连续命中并追击残血目标时');
 }else if(/种不同技能.*提供最大法力值/.test(text)){
  const damage=skills.filter(s=>s.damage&&s.key!=='P');
  if(damage.length>=2)add(2,damage.slice(0,2).map(abilityName).join('、')+'需在短时间内命中同一英雄','能连续命中两种伤害技能时');
 }else if(/每拥有1法术强度就会获得.*护盾/.test(text)&&ap){
  add(2,'护盾随法术强度提升，耗尽后需要等待重置','法强路线需要抵御一轮爆发时');
 }else if(/减少\d+%最大生命值.*作为真实伤害/.test(text)){
  cautions.push('最大生命值会降低，确认能否保持安全输出距离');
 }else if(/不可被击杀状态.*否则你会直接阵亡/.test(text)){
  cautions.push('占用召唤师技能，未能按时参与击杀会直接阵亡');
 }
 const scaling=skills.find(s=>s.manaScaling);
 if(scaling&&/一半的法力值|基于你的最大法力值|提供最大法力值/.test(text))
  add(3,abilityName(scaling)+'已有法力值加成，可兼顾技能和强化收益','继续积累法力值时');
}

// Scores here depend on visible champions or items. No inference of damage
// taken, enemy purchases, stack counts, gold or time remaining in a match.
const defenses=[
 {key:'Fortified',pattern:/^获得\d+护甲，随后你的额外护甲提升\d+%/,stat:'FlatArmorMod',kind:'ad',attribute:'护甲',damage:'物理'},
 {key:'MysticGuard',pattern:/^获得\d+魔法抗性，随后你的额外魔法抗性提升\d+%/,stat:'FlatSpellBlockMod',kind:'ap',attribute:'魔抗',damage:'魔法'},
];

export function applyOfferConditions(augment,text,context,generic,adjust,cautions){
 const {shop,items,manaFree,enemies}=context;
 const quest=equipmentQuest(augment,shop);
 if(quest){
  const progress=hexQuestProgress(quest,items,shop);
  if(progress.caution&&!progress.score)cautions.push(progress.note);
  else adjust(progress.score>0&&!generic?0:progress.score,progress.note);
  return progress.caution?'能腾出装备位并满足任务条件时':'准备完成装备任务时';
 }
 if(augment.descriptionStatus!=='complete')return;
 const defense=defenses.find(rule=>augment.key===rule.key&&rule.pattern.test(text));
 if(defense){
  const {stat,kind,attribute,damage}=defense;
  const item=items.find(i=>i.stats?.[stat]>0&&i.gold?.total>=1800);
  if(item&&generic)adjust(3,'已购'+item.name+'提供'+attribute+'，可利用额外'+attribute+'加成');
  const sources=enemies.filter(p=>p.damageWeights?.[kind]>=.8);
  if(sources.length>=3)adjust(3,'已知敌方有多名偏'+damage+'伤害的英雄，可考虑补'+attribute);
  return '需要抵御'+damage+'伤害时';
 }
 if(/法力消耗翻倍.*最大法力值/.test(text)||/护盾.*你花费的.*法力值/.test(text)){
  const spending=/你花费的/.test(text);
  if(manaFree===true)adjust(spending?-12:-8,spending?'该英雄不消耗法力，无法靠技能耗蓝触发护盾':'该英雄通常不使用法力，无法确认最大法力值收益');
  else if(!spending)cautions.push('技能耗蓝翻倍，需要留足后续施法的法力');
  return '能持续消耗法力施法时';
 }
 if(/来自你的装备的法力值转化为法术强度/.test(text)){
  cautions.push('只换算法力装备提供的法力值，另有总法强提升');
  return '主打法强且能接受装备法力值转出时';
 }
}
