import {profile} from './rules.mjs';
import {equipmentRoute,itemFeatures,fitsEquipmentRoute,routeLabels} from './route-profile.mjs';
import {isReadableHexData} from './hex-data-current.mjs';
import {conflictingItems,resolveGearTarget} from './mechanics.mjs';
import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';
import {matchingSkillSource,protectsAlly} from './hex-skill-signals.mjs';
import {requiresHexUltimate} from './hex-mechanics.mjs';

export function ownedAugmentIds(input={}){
 const ids=input.ownedAugmentIds??input.hexOwned??input.ownedAugments??input.owned??[];
 return [...new Set(Array.isArray(ids)?ids.map(a=>Number(a?.id??a)).filter(id=>Number.isSafeInteger(id)&&id>0):[])].sort((a,b)=>a-b).slice(0,HEX_OWNED_LIMIT);
}
export const requiresUltimate=item=>/终极技能|施放大招/.test(item?.description||'');
export function equipmentContext(data,hero,routeProfile){
 const champion=data.champions.find(c=>c.id===(hero?.id??hero));
 if(!champion?.tags)return null;
 const traits=profile(champion),ref=data.hexBuilds?.[champion.id];
 const route=routeProfile||equipmentRoute({data,champion:champion.id,key:traits.build,items:ref?.patch===data.patch?ref.core?.[0]?.items:[]});
 const spells=champion.mechanics?.spells||[],kit=[champion.mechanics?.passive,...spells].map(s=>s?.description).join(' ');
 const attacks=/普通攻击|普攻|攻击速度|攻击特效/.test(kit)||champion.tags.includes('Marksman');
 const source=matchingSkillSource(data,champion)||champion.mechanics;
 const protects=[source?.passive,...(source?.spells||[])].some(
  s=>s&&protectsAlly((s.description+'。'+(s.tooltip||'')).replace(/<[^>]+>|\s|\{\{[^{}]+\}\}/g,'')));
 const frontline=traits.frontline||traits.engage||route.tank;
 return {champion,route,attacks,protects,frontline,kit,manaFree:traits.manaFree};
}

// The descriptor must still describe the interaction. Never infer a numerical
// multiplier, damage total or probability from an augment's name or ID alone.
export function augmentMechanism(augment){
 if(augment?.descriptionStatus!=='complete')return null;
 const text=augment.description.replace(/\s/g,'');
 if(/^强化【[QWER]】技能[!！]/.test(text))return null;
 if(/任务：持有灭世者的死亡之帽和中娅沙漏/.test(text))return 'witchcap';
 if(/不能使用.*终极技能/.test(text))return 'no-ultimate';
 if(/咒刃效果/.test(text))return 'spellblade';
 if(augment.name?.startsWith('升级'))return 'upgrade';
 if(/技能可以造成暴击/.test(text))return 'spell-crit';
 if(/持续伤害.*暴击|灼烧.*冷却/.test(text))return 'burn';
 if(/装备急速/.test(text))return 'item-haste';
 if(/额外生命值转化为穿甲/.test(text))return 'hp-lethality';
 if(/^获得\d+护甲，随后你的额外护甲提升\d+%/.test(text)||/下一次普通攻击.*额外护甲/.test(text))return 'armor';
 if(/^获得\d+魔法抗性，随后你的额外魔法抗性提升\d+%/.test(text))return 'resist';
 if(/额外生命值法术强度/.test(text))return 'health-ap';
 if(/法术强度就会获得\d+护盾值/.test(text))return 'shield-ap';
 if(/法力消耗翻倍.*最大法力值/.test(text))return 'max-mana';
 if(/法力值转化为法术强度/.test(text))return 'mana';
 if(/一半的法力值/.test(text))return 'mana-health';
 if(/攻击力转化为攻击速度/.test(text))return 'ad-speed';
 if(/攻击力转化为法术强度/.test(text))return 'ad-ap';
 if(/法术强度转化为额外攻击力/.test(text))return 'ap-ad';
 if(/攻击速度转化为技能急速/.test(text))return 'speed-haste';
 if(/法术强度的技能急速/.test(text))return 'ap-haste';
 if(/^获得\d+技能急速/.test(text))return 'haste';
 if(/攻击造成.*最大生命值|灼烧.*你的最大生命值|提升最大生命值/.test(text))return 'health';
 if(/治疗和护盾|治疗或护盾/.test(text))return 'protection';
 if(/攻击特效|获得\d+%攻击速度|攻击造成.*法术强度/.test(text))return 'onhit';
 if(/暴击几率|暴击伤害/.test(text))return 'crit';
 if(requiresHexUltimate(augment))return 'ultimate';
 return null;
}

// A conversion spends the stated item attribute. Keep the augment's other
// benefits, but do not recommend a purchase twice on the basis of that stat.
export function spentEquipmentScalings(mechanisms){
 const blocked=new Set();
 for(const kind of mechanisms){
  if(kind==='mana'){blocked.add('mana-health');blocked.add('max-mana');}
  if(kind==='hp-lethality'){blocked.add('health');blocked.add('health-ap');}
  if(kind==='ap-ad'){blocked.add('ap-haste');blocked.add('shield-ap');}
 }
 return blocked;
}

export function itemImpact(context,item,augment,mechanism=augmentMechanism(augment),features){
 if(!mechanism||!context||!item||item.tags?.includes('Boots'))return null;
 const {route,attacks,protects,frontline,kit,manaFree}=context,f=features??itemFeatures(item);
 const text=item.description||'',ap=item.stats?.FlatMagicDamageMod||0,ad=item.stats?.FlatPhysicalDamageMod||0;
 const caster=route.kind==='magic',marksman=route.archetype==='crit',compatible=fitsEquipmentRoute(item,route,f);
 const hit=(score,reason,tradeoff)=>({score,mechanism,augmentId:augment.id,reason:augment.name+'让'+reason,tradeoff});
 if(mechanism==='no-ultimate'&&requiresUltimate(item))return hit(-100,'终极技能不可用','改用基础技能装备');
 if(mechanism==='burn'&&frontline&&caster&&f.ap&&f.defense&&/凝滞/.test(text))
  return hit(8,'持续作战更有价值，开团后用凝滞等待技能回转','前排先保证存活，再叠灼烧');
 if(mechanism==='onhit'&&caster&&f.onhit&&f.ap&&/技能可施加攻击特效/.test(augment.description))
  return hit(9,'技能也能触发攻击特效','留意同一目标的触发间隔');
 if(!compatible)return null;
 switch(mechanism){
  case 'witchcap':
   if(caster&&[3089,3157].includes(item.id))return hit(item.id===3089?16:15,item.name+'成为任务所需装备','两件装备都持有后才完成任务');
   break;
  case 'spell-crit':
   if(caster&&ap&&/法术强度.*暴击几率/s.test(augment.description))return hit(ap/20+(/余烬绽放/.test(text)?2:0),'技能可暴击，法强还会提高暴击几率','遇到高魔抗时优先比较百分比法穿');
   if(marksman&&f.crit&&attacks)return hit(5+Number(/\d+%暴击伤害/.test(text))*3,'技能也能暴击，暴击几率兼顾普攻和技能','维持物理输出，避免为法强放弃攻击力');
   break;
  case 'burn':
   if(f.burn&&caster)return hit(10,'持续灼烧与技能伤害联动',frontline?'开团后先保证存活，避免只堆法强':'需要多次命中，短交战收益有限');
   if(frontline&&f.tank&&/献祭/.test(text))return hit(8,'近身灼烧更有价值','先保证前排存活和贴身时间');
   break;
  case 'ap-haste':if(caster&&ap)return hit(ap/16,'法强同时提供技能急速','持续施法还要考虑法力与命中');break;
  case 'haste':
   if(caster&&ap||route.physical&&ad&&item.tags.includes('AbilityHaste'))return hit((ap||ad)/20,'基础技能更快回转，补充单次技能伤害');break;
  case 'protection':
   if(protects&&route.enchanter&&/治疗|护盾/.test(text))return hit(/友军.*治疗|治疗.*友军/s.test(text)?8:5,'治疗或护盾获得额外收益','需要能持续覆盖队友');
   break;
  case 'onhit':
   if(attacks&&(f.onhit||f.speed&&marksman))return hit((f.onhit?6:3)+(item.stats.PercentAttackSpeedMod||0)*5,'连续攻击和攻击特效相互配合','需要实际命中，召唤物触发需单独核对');
   break;
  case 'crit':if(attacks&&marksman&&f.crit)return hit(/暴击伤害/.test(text)?7:4,'普攻暴击收益提高');break;
  case 'health':if((frontline||route.archetype==='bruiser')&&f.health)return hit(item.stats.FlatHPPoolMod/100,'最大生命值同时影响承伤和强化收益');break;
  case 'hp-lethality':if(route.physical&&f.health&&ad)return hit(6,'额外生命值转为穿甲','转出的生命值不能再计入坦度');break;
  case 'armor':case 'resist':{
   const armor=mechanism==='armor';
   const stat=item.stats?.[armor?'FlatArmorMod':'FlatSpellBlockMod'];
   if(stat>0&&f.defense)return hit(Math.min(5,stat/15),armor?'额外护甲可提高强化收益':'额外魔抗可提高强化收益','仍按实际伤害压力选择防御属性');
   break;
  }
  case 'health-ap':
   if(ap&&f.health)return hit(Math.min(6,item.stats.FlatHPPoolMod/70),'额外生命值还能补充法强','仍需保留输出和穿透装备');
   break;
  case 'shield-ap':
   if(caster&&ap)return hit(Math.min(5,ap/25),'法术强度可提高护盾值','护盾耗尽后需等待重置');
   break;
  case 'max-mana':
   if(manaFree===false&&item.stats?.FlatMPPoolMod>0)return hit(4,'最大法力值可提高技能收益','技能耗蓝翻倍，留好后续法力');
   break;
  case 'mana-health':case 'mana':
   if((mechanism==='mana'||manaFree===false)&&item.stats?.FlatMPPoolMod>0&&(caster||route.enchanter||route.tank))
    return hit(6,'装备法力值参与属性换算','按当前强化说明核对转化后的属性');
   break;
  case 'ad-speed':if(attacks&&ad)return hit(ad/10,'攻击力转为攻速，便于触发普攻特效','不再将转出的攻击力计入技能伤害');break;
  case 'ad-ap':if(caster&&ap)return hit(ap/20,'额外攻击力转为法强，并提升法强收益');break;
  case 'ap-ad':if(route.physical&&ad)return hit(ad/10,'法强转为额外攻击力，延续物理输出');break;
  case 'speed-haste':if(f.speed&&/技能/.test(kit))return hit(4,'攻击速度转为技能急速','攻速转出后会影响普攻节奏');break;
  case 'spellblade':
   if(/咒刃/.test(text)&&attacks)return hit(12,'施法后的咒刃普攻强化并治疗自身','咒刃只选一件');
   break;
  case 'item-haste':if(item.tags.includes('Active')&&/凝滞|冲刺|减速|护盾|移除|回复|移动速度/.test(text))return hit(7,'主动装备更快回转','仍需手动使用主动效果');break;
  case 'ultimate':if(requiresUltimate(item)&&!manaFree)return hit(5,'大招与装备效果联动','大招不可用时收益降低');break;
  case 'upgrade':
   if(augment.description.includes(item.name)&&text&&(!/献祭/.test(augment.name)||/献祭/.test(text)))return hit(12,item.name+'获得强化效果','购买后仍要满足装备触发条件');
 }
 return null;
}

const neutralFit=()=>({score:0,synergy:0,transitionCost:0,reasons:[]});

// Prepare only for this evaluation. A changing bag or route must never reuse
// the previous frame's evidence, but the cards in one hand share both.
export function prepareEquipmentAugmentFit(input){
 const {data,hero,liveInventory,routeProfile}=input;
 if(!routeProfile&&!liveInventory?.length||!isReadableHexData(data))return neutralFit;
 const context=equipmentContext(data,hero,routeProfile);
 if(!context)return neutralFit;
 const blocked=spentEquipmentScalings(ownedAugmentIds(input).map(id=>augmentMechanism(data.augments.find(a=>a.id===id))));
 const holdings=[];
 for(const entry of Array.isArray(liveInventory)?liveInventory:[]){
  if(!(entry?.count>0))continue;
  const item=resolveGearTarget(entry.id,data,'hex',context.champion);
  if(!item)continue;
  const completed=!(item.into||[]).some(id=>resolveGearTarget(id,data,'hex',context.champion));
  holdings.push({item,completed,features:itemFeatures(item)});
 }
 let conflicts;
 const upgradeConflict=(item,augment)=>{
  if(!conflicts){
   conflicts=new Map();
   for(const {item:held} of holdings){
    conflicts.set(held,conflictingItems(held,data.items).map(i=>i.name).filter(Boolean));
   }
  }
  return conflicts.get(item).some(name=>augment.description.includes(name));
 };
 return augment=>scoreEquipmentFit(context,routeProfile,holdings,augment,upgradeConflict,blocked);
}

export function evaluateEquipmentAugmentFit(input){
 const evaluate=prepareEquipmentAugmentFit(input);
 if(evaluate===neutralFit)return neutralFit();
 return evaluate(input.data.augments.find(a=>a.id===Number(input.augmentId)));
}

// Only confirmed holdings support a purchase synergy. Components can incur
// a transition cost but never count as a finished item.
function scoreEquipmentFit(context,routeProfile,holdings,augment,upgradeConflict,blocked){
 const result=neutralFit(),mechanism=augmentMechanism(augment);
 if(!mechanism||blocked.has(mechanism))return result;
 for(const {item,completed,features:f} of holdings){
  const impact=itemImpact(context,item,augment,mechanism,f);
  if(completed&&(mechanism==='ad-ap'&&f.ad&&context.route.physical||mechanism==='ap-ad'&&f.ap&&context.route.magic||
   mechanism==='hp-lethality'&&f.health&&context.route.tank||mechanism==='speed-haste'&&f.speed&&context.route.archetype==='onhit')){
   result.transitionCost+=5;
   result.reasons.push(item.name+'的核心属性将转出，当前路线需要重新配装');
   continue;
  }
  if(impact?.score<0){result.transitionCost+=10;result.reasons.push(item.name+'依赖终极技能，选取后将无法触发');}
  else if(impact&&completed){
   result.synergy+=impact.score;result.reasons.push(item.name+' · '+impact.reason);
  }else if(mechanism==='upgrade'&&upgradeConflict(item,augment)){
   result.transitionCost+=6;result.reasons.push(item.name+'与强化所需装备互斥');
  }
 }
 // A selected route can indicate fit before any purchase. Keep that softer
 // evidence separate from confirmed synergies and sunk transition costs.
 if(routeProfile&&!result.reasons.length){
  const {archetype,physical,magic,tank,enchanter}=routeProfile;
  const pivot=mechanism==='ad-ap'&&physical||mechanism==='ap-ad'&&magic||
   mechanism==='hp-lethality'&&tank||mechanism==='speed-haste'&&archetype==='onhit';
  const aligned=mechanism==='crit'&&archetype==='crit'||mechanism==='onhit'&&archetype==='onhit'||
   mechanism==='burn'&&archetype==='ap-burn'||mechanism==='protection'&&enchanter||
   mechanism==='spell-crit'&&(magic||archetype==='crit')||mechanism==='ap-haste'&&magic;
  if(pivot||aligned){
   result.routeScore=pivot?-4:3;
   result.reasons.push('当前'+(routeLabels[archetype]||'出装')+'路线'+(pivot?'的核心属性会被转出，转型成本较高':'与强化机制契合'));
  }
 }
 result.score=result.synergy-result.transitionCost+(result.routeScore||0);
 return result;
}
