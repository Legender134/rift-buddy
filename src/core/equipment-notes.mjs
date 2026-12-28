// Short use cases checked against the bundled item descriptions. These explain
// decisions; they are not a claim that one build wins this matchup.
const uses={
 '3152':'用主动位移进入控制距离；留意进场后的退路。',
 '4005':'定身后给同一目标挂易损，让队友接续输出。',
 '3157':'进场交完技能后用凝滞等队友接应；无法解除已经承受的伤害。',
 '3089':'已有法强基础、能安全输出时扩大伤害；缺保命或法穿时先解决需要。',
 '3135':'需要持续攻击高魔抗目标时补百分比法穿。',
 '3036':'需要处理高护甲前排时补穿甲；与其他百分比穿甲家族比较着选。',
 '3156':'承接魔法爆发时保命；护盾家族互斥，先看当前装备。',
 '3026':'队友能守住复活点时争取第二次输出；危险位置复活仍会被围。',
 '3071':'持续物理伤害叠破甲，让自己和物理队友接着打同一目标。',
 '6694':'技能型物理路线补穿甲，目标残血时技能减速有助追击。',
 '3102':'接近前保住法术护盾，防关键先手；护盾被消耗后再进场。',
 '3143':'应对暴击普攻，近身后主动减速；不能当作所有伤害的减伤。',
 '3075':'被目标普攻时才可靠挂重伤；对方不打你就让队友负责重伤。',
 '3165':'用魔法伤害给治疗目标持续挂重伤；已有队友覆盖时别急着重复出。',
 '3033':'用物理伤害覆盖重伤并补穿甲；与其他百分比穿甲比较着选。',
 '3190':'队友聚在身边承接爆发时开群体护盾，别等人倒下才按。',
 '3222':'为关键队友解除可净化的控制；先核对控制种类和施放范围。',
 '3107':'提前预判队友聚集的位置放范围治疗；落地有延迟，不能代替及时保护。',
 '6653':'技能持续命中与拉长交战时发挥灼烧；别为了叠收益硬扛。',
 '2504':'自己承接魔法伤害时补魔抗；魔法护盾需要脱离魔法伤害后恢复。',
 '6631':'贴近后用主动减速维持普攻距离，不提供远距离突进。',
 '6672':'能持续普攻同一目标时发挥第三击收益；先保证输出位置。',
 '3508':'技能后接普攻触发咒刃，适合能反复穿插普攻的打法。',
 '3116':'伤害技能持续减速，帮助自己和队友维持接触；不等于硬控。',
 '3047':'主要压力来自普攻时比较铁板靴，不代替对技能的走位。',
 '3111':'需要魔抗和韧性时比较水银鞋；击飞等控制仍需躲开。'
 ,'6698':'普攻顺劈清多目标，贴近后接主动补伤害；别为打范围伤害空交退路。'
 ,'6696':'你参与伤害后目标及时阵亡才返还大招冷却；先形成击杀窗口，不等于随时有R。'
 ,'6699':'进场前看盈能是否充满；触发后接物理伤害，利用短暂穿甲。'
 ,'3078':'每次技能后穿插普攻吃咒刃；贴住目标时利用攻击后的移速调整位置。'
 ,'6333':'把部分伤害延后承受，及时参与击杀才能清流血并回血；低血别误当免伤。'
 ,'2510':'技能后接普攻利用咒刃与额外攻击特效；不适合全程只远处丢技能。'
 ,'4633':'拉长交战逐步叠伤害，叠满后才有全能吸血；先确认能承受对方爆发。'
 ,'3020':'补法穿扩大魔法伤害；缺抗性或控制压力大时比较防御鞋。'
 ,'6692':'短时间两次独立攻击/技能触发护盾；围绕护盾窗口换血，没触发就别硬追。'
 ,'3118':'用大招伤害制造灼烧区域；队友能留人在区域内时更容易接后续伤害。'
 ,'4645':'针对低生命目标扩大魔法伤害；需要处理高魔抗时先比较百分比法穿。'
 ,'2523':'保持攻击距离发挥增伤，参与击杀后利用临时射程继续输出；别为距离丢掉安全位置。'
 ,'3046':'利用攻速与移速持续走A，不被单位碰撞卡位；没有防爆发能力。'
 ,'3031':'暴击路线扩大暴击伤害；仍要有稳定普攻窗口，不能代替保命与穿甲。'
 ,'3006':'补攻速加快持续普攻；需要承接普攻或控制时比较防御鞋。'
 ,'3085':'目标旁有其他敌人时分裂箭施加攻击特效；单点孤立目标时收益不同。'
 ,'6675':'持续普攻缩短基础技能剩余冷却；不能据此认为大招也会被刷新。'
 ,'3008':'用吸血维持作战，参与击杀再叠额外全能吸血；不能代替防爆发。'
 ,'3094':'盈能充满后用额外射程打一次安全消耗；不要把临时射程当作一直可用。'
 ,'3074':'顺劈与主动处理多目标，主动也能利用生命偷取；有兵线时留意是否会推线。'
 ,'3068':'贴近敌人承受/造成伤害后持续灼烧；远处拉扯不能发挥近身伤害。'
 ,'3110':'靠近依赖普攻的敌人削减攻速；不能限制远处目标或所有物理技能。'
 ,'3504':'把治疗或护盾给能持续普攻的队友，接下来共同利用攻速与攻击特效。'
 ,'6617':'治疗或护盾的连锁需要附近另一位友军；分散站位时不要预期同样覆盖。'
 ,'2065':'用群体加速接近或撤退；先确认队友方向，不为追人打散队形。'
 ,'3158':'技能与召唤师技能急速帮助周转；不提供抗性，进场仍需安全距离。'
 ,'3109':'绑定需要保护的队友并保持接应距离；转移伤害会消耗自己的生命。'
 ,'2524':'先用减速或定身触发，再让附近普攻队友利用攻速；不代替真正的保护技能。'
 ,'6620':'先伤害英雄积累灵魂充能，再治疗或护盾队友转成回血；别为充能冒险。'
};
export const equipmentCondition=kind=>({armor:'护甲目标',resist:'魔抗目标',magic:'魔法爆发',physical:'暴击普攻',healing:'治疗较多',survival:'需要保命',control:'关键控制',teamProtection:'保护队友'}[kind]||'按打法');
// Check just the properties used by each decision. An unrelated patch or
// another changed item cannot invalidate a verified effect.
const statKeys={Armor:'FlatArmorMod',SpellBlock:'FlatSpellBlockMod',Damage:'FlatPhysicalDamageMod',SpellDamage:'FlatMagicDamageMod'};
export function hasEquipmentStat(item,tag){
 if(!item?.tags?.includes(tag))return false;
 if(statKeys[tag])return item.stats?.[statKeys[tag]]>0;
 if(tag==='LifeSteal'||tag==='SpellVamp')return /生命偷取|全能吸血|法术吸血/.test(item.description);
 return true;
}
const requirements={
 1029:['Armor'],1033:['SpellBlock'],3047:['Armor',/攻击伤害降低/],3111:['SpellBlock',/韧性/],3140:['SpellBlock',/移除.*控制/],
 3123:['Damage',/物理伤害.*重伤/],3916:['SpellDamage',/魔法伤害.*重伤/],3076:['Armor',/被.*攻击.*重伤/],
 3035:['Damage','ArmorPenetration',/%护甲穿透/],4630:['SpellDamage','MagicPenetration',/%法术穿透/],
 3135:['SpellDamage','MagicPenetration',/%法术穿透/],3036:['Damage','ArmorPenetration',/%护甲穿透/],
 3302:['Damage','AttackSpeed','ArmorPenetration','MagicPenetration',/轮换/,/护甲穿透和法术穿透/],
 3137:['SpellDamage','MagicPenetration',/%法术穿透/,/阵亡.*友军.*治疗/],
 3071:['Damage','ArmorPenetration',/护甲降低/],6694:['Damage','ArmorPenetration',/%护甲穿透/,/减速/],
 3156:['SpellBlock','Damage',/护盾/],3102:['SpellBlock','SpellDamage',/法术护盾/],2504:['SpellBlock',/魔法护盾/],
 3143:['Armor',/暴击/,/减速/],3075:['Armor',/被.*攻击.*重伤/],3165:['SpellDamage',/魔法伤害.*重伤/],
 3033:['Damage','ArmorPenetration',/%护甲穿透/,/物理伤害.*重伤/],6609:['Damage',/物理伤害.*重伤/],
 3157:['Armor','SpellDamage',/凝滞/],3026:['Armor','Damage',/复活/],3190:['Armor','SpellBlock',/友军.*护盾/],
 3222:[/移除.*控制/],3107:[/友方.*回复/],3089:['SpellDamage',/总法术强度/],4645:['SpellDamage',/低于.*生命值/],
 3020:['MagicPenetration',/法术穿透/],3006:['AttackSpeed',/攻击速度/],3158:[/技能急速/],
};
export function verifiedEquipmentEffect(item){
 const checks=requirements[item?.id];
 return !!checks&&checks.every(check=>typeof check==='string'?hasEquipmentStat(item,check):check.test(item.description));
}
const effects={
 3152:/冲刺/,4005:/定身/,6653:/灼烧/,6631:/减速/,6672:/第三次/,3508:/咒刃/,3116:/减速/,
 6698:/顺劈/,6696:/终极技能/,6699:/盈能/,3078:/咒刃/,6333:/流血/,2510:/咒刃/,4633:/全能吸血/,
 6692:/护盾/,3118:/终极技能.*灼烧/,2523:/射程/,3046:/攻击速度/,3031:/暴击伤害/,3085:/攻击特效/,
 6675:/基础技能/,3008:/全能吸血/,3094:/射程/,3074:/顺劈/,3068:/灼烧/,3110:/攻击速度/,
 3504:/攻击特效/,6617:/治疗|护盾/,2065:/移动速度/,3109:/友军/,2524:/定身/,6620:/灵魂/,
};
export function equipmentUse(item){
 if(uses[item?.id]&&(verifiedEquipmentEffect(item)||effects[item.id]?.test(item.description)))return uses[item.id];
 // Preserve actual bundled effect text for items without a reviewed short note.
 const text=String(item?.description||'').replace(/<[^>]*>/g,' ').split(/\n+/).map(s=>s.trim()).filter(s=>s.length>12&&!/^\d|(?:^|[^\d.])0(?:额外|点|秒|%|魔法|物理|生命)/.test(s));
 return text.at(-1)?.slice(0,110)||null;
}
