import {hasEquipmentStat,verifiedEquipmentEffect} from './equipment-notes.mjs';

export const runeRules=[
 {key:'phase',perk:8230,tags:['chasing'],score:12,title:'达到伤害门槛后的移动完整页',why:'对手有追击、击退或反打手段时，可比较当前英雄位置已有的风暴掠袭者的狂涌完整页，只有在短时间伤害达到触发门槛后才争取退出。',cost:'放弃征服者等持续战斗基石或其他收益。必须在 3 秒内造成相当于同一英雄 25% 最大生命值的伤害。无法安全达标就不能依赖加速，移速不解除定身、击退或撞墙。'},
 {key:'guardian',perk:8465,tags:['blockedControl','short','dive','control','removable'],role:'support',score:15,title:'保护搭档的完整页',why:'对手有格挡控制、反开或进场手段时，可把一部分开团收益换成贴近搭档的保护。',cost:'放弃余震定身后的承伤或冰川的减速区域。仍需满足守护者的友军与伤害触发条件。'},
 {key:'fleet',perk:8021,tags:['poke','dive'],score:12,title:'续航与短换血完整页',why:'实际难以维持攻击距离时，比较充能后的续航与移动帮助，先保留安全补刀和撤退机会。',cost:'改变持续输出基石。移动帮助不能解除束缚、击飞或追踪大招。'},
 {key:'bone',perk:8473,tags:['burst','dive','short'],score:10,title:'比较含骸骨镀层的完整页',why:'对手能在短时间衔接多段伤害时，可比较已有坚决副系完整页。',cost:'原副系的法力、急速、经济或成长收益可能被换掉。先手消耗会影响骸骨镀层是否可用。'},
 {key:'wind',perk:8444,tags:['poke'],score:10,title:'反复消耗下的续航完整页',why:'经常受到小段英雄伤害时，可比较包含复苏之风的已有完整页。',cost:'偏向受伤后的恢复，放弃该位置其他副系收益。不能按它提供即时护盾计算。'},
 {key:'short',perk:8112,tags:['short'],score:8,title:'短接触爆发完整页',why:'对手容易换位、隐身或反开时，比较能在安全短接触里兑现的攻击与技能衔接。',cost:'放弃持续输出或其他基石。必须完成实际命中，不能为了触发追进危险位置。'},
 {key:'press',perk:8005,tags:['armor','chasing'],score:7,title:'同目标换血完整页',why:'只有能对同一目标连续兑现攻击时，才考虑这套换血页。',cost:'射程压制下不一定能完成触发。只用远距离试探时收益会下降。'},
 {key:'conqueror',perk:8010,tags:['armor','healing'],score:7,title:'持续接触完整页',why:'对手偏向承伤或持续回复时，可比较持续接触需要的完整页。',cost:'需要实际叠层和安全输出时间。不把前排标签当敌方已经购买护甲，也不因此强行长打。'},
 {key:'tempo',perk:8008,tags:['armor'],score:8,title:'持续普攻完整页',why:'面对需要多次攻击的前排，可对比致命节奏。先确认是否有稳定的普攻空间。',cost:'需要连续攻击英雄来叠层，换成这页会失去其他基石的短换血或回复效果。'},
 {key:'burn',perk:8992,tags:['armor','healing'],score:7,title:'技能灼烧完整页',why:'长时间接触前排时，可比较冥火之触。需要技能命中英雄并维持灼烧。',cost:'需要连续命中才能延长收益，灼烧本身没有重伤效果。'},
 {key:'resistance',perk:8242,tags:['removable','control'],score:5,title:'受控时补双抗的完整页',why:'预计被控制后还要承受伤害时，可比较带坚定的完整页。',cost:'只提供短暂的护甲和魔抗，不能解除控制，也不缩短控制时间。'},
 {key:'taste',perk:8139,tags:['poke'],score:5,title:'还击回复完整页',why:'反复换血时，可比较血之滋味提供的回复。',cost:'需要先安全伤害敌方英雄，无力还击时无法依靠它恢复。'},
];
export const coreRules=[
 {key:'stasis',ids:[3157],tags:['burst'],score:14,title:'带中娅的核心路线',why:'需要用主动凝滞避开可预判的爆发时，可比较带中娅的路线。',cost:'需要自己把握主动时机，结束后仍要有退路。额外护甲不能抵挡魔法伤害。'},
 {key:'armor',ids:[3110,3143,3075,6333,3026,2502,6662],tags:['physical'],score:10,title:'带护甲的核心路线',why:'实际普攻或物理伤害压力大时，可比较当前来源中已经存在的护甲路线。',cost:'防御功能会替换另一件输出或功能装备。护甲不处理所有伤害，复活与伤害延迟也不是无条件保命。'},
 {key:'cleanse',ids:[3222],tags:['removable'],role:'support',score:14,title:'带米凯尔的保护路线',why:'搭档经常受到可移除控制时，比较带米凯尔的完整来源核心。',cost:'需要主动选择友军与使用时机。不解除滞空和压制，且会占用另一件坦度或团队功能装备的位置。'},
 {key:'shield',ids:[3190,3109],tags:['dive','blockedControl','short'],role:'support',score:9,title:'保留团队保护的核心路线',why:'接近或开团容易被处理时，可先比较护盾或保护友军的团队路线。',cost:'需要与搭档保持有效距离并掌握主动时机。不会让被格挡的控制重新生效。'},
 {key:'magic',ids:[3156,3102,2504,4401,3065,3091,6664],tags:['magic'],score:11,title:'带魔抗的核心路线',why:'实际魔法爆发或持续法术压力大时，比较当前来源里的魔抗路线。',cost:'会占用输出或其他防御功能的位置。魔法护盾与法术盾不处理全部伤害或全部控制。'},
 {key:'heal',ids:[3033,3165,3075,6609],tags:['healing'],score:10,title:'带重伤的核心路线',why:'对手实际回复影响换血时，比较当前来源中已有的重伤路线。',cost:'需要实际施加重伤。荆棘之甲依赖对方普攻你，无法稳定覆盖远处的回复目标。先与队友分工。'},
 {key:'penetration',ids:[3036,3071,6694],tags:['armor'],score:8,title:'穿透与持续输出路线',why:'对方已经购买护甲、并且你能安全持续输出时，可比较已有穿透或削甲核心。',cost:'不会自动解决接近和自保问题。不要只凭前排英雄标签提早放弃生存或其他功能。'},
];

// Mechanism text is conditional on the actual local description. A reused
// ID, changed trigger or missing effect is insufficient evidence.
const triggers={
 8230:/3秒内.*25%最大生命值.*移动速度/,8465:/友军.*伤害.*护盾/,8021:/攻击.*治疗.*移动速度/,
 8473:/承受.*伤害.*下.*技能或攻击.*少造成/,8444:/受到.*英雄伤害.*回复生命值/,
 8112:/独立的攻击或技能.*英雄/,8005:/连续的普攻.*英雄/,8010:/技能.*命中.*英雄.*叠加/,
 8008:/攻击.*英雄.*攻击速度.*层/,8992:/技能.*英雄.*灼烧/,8242:/被控制.*护甲和魔法抗性/,
 8139:/伤害.*英雄.*治疗效果/,
};
const strip=value=>String(value||'').replace(/<[^>]*>|\s/g,'');
const runeCatalog=new WeakMap();
export function matchupRune(trees,id){
 if(!runeCatalog.has(trees)){
  const records=new Map();
  for(const tree of trees)for(const slot of tree.slots)for(const rune of slot.runes)records.set(rune.id,rune);
  runeCatalog.set(trees,records);
 }
 return runeCatalog.get(trees).get(id);
}
export function currentRuneRule(data,rule){
 return triggers[rule.perk]?.test(strip(matchupRune(data.runes,rule.perk)?.longDesc));
}

function fitsCoreEffect(data,id,rule){
 const item=data.items[id];
 if(!item?.maps?.['11'])return false;
 if(rule.key==='magic')return hasEquipmentStat(item,'SpellBlock');
 if(rule.key==='armor')return hasEquipmentStat(item,'Armor');
 if(id===3109)return /誓约者.*伤害转移/.test(strip(item.description));
 return verifiedEquipmentEffect(item);
}
export const coreFits=(data,ids,rule)=>rule.ids.some(id=>ids.includes(id)&&fitsCoreEffect(data,id,rule));

export function matchingRule(rules,eligible,tags,role){
 let best=null;
 for(const rule of rules){
  if(rule.role&&rule.role!==role||best&&best.score>=rule.score||!rule.tags.some(t=>tags.has(t)))continue;
  if(eligible(rule))best=rule;
 }
 return best;
}
export const confidence=samples=>samples>0?samples/(samples+200):0;
