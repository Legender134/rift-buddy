import {equipmentUse} from './equipment-notes.mjs';
import {itemFeatures,routeLabels,fixedEngine} from './route-profile.mjs';

const compact=text=>String(text||'').replace(/<[^>]*>/g,'').replace(/[。；]+$/,'').trim();
function benefit(item,f){
 const text=item.description||'';
 if(item.tags?.includes('Consumable'))return '用消耗品补充对线续航';
 if(item.tags?.includes('Boots'))return '通过移速调整交战距离';
 if(f.lethality)return '用穿甲提高对低护甲目标的技能伤害';
 if(f.crit)return f.speed?'用攻速增加暴击机会':'用暴击几率提高普攻收益';
 if(f.onhit)return '用连续普攻触发攻击特效';
 if(f.utility)return '补充保护队友所需的续航';
 if(f.burn)return '让持续命中的技能附带灼烧';
 if(f.ap)return /法力/.test(text)?'兼顾法力消耗与法强收益':'提高技能的法强收益';
 if(f.bruiser)return '兼顾近身输出与承伤';
 if(f.ad)return '增加攻击力，强化普攻和物理技能';
 if(f.defense)return '用'+[item.tags.includes('Armor')&&'护甲',item.tags.includes('SpellBlock')&&'魔抗'].filter(Boolean).join('与')+'提高生存能力';
 if(f.health)return '增加前排承伤所需的生命值';
 return compact(text.split('\n')[0])||'按配方为下一件成装做准备';
}

export function explainEquipment({data,hero,profile,item,features=itemFeatures(item),use=equipmentUse(item),slot='核心',impact,change,locked=false,owned=false}){
 const name=hero?.name||data.champions?.find(c=>c.id===hero)?.name||hero;
 const base=item.purchaseBase||data.items[item.specialRecipe];
 const effect=features.lethality&&item.id!==6694?benefit(item,features):use&&!/〔|@|(?:^|[^\d.])0(?:额外|点|秒|%|魔法|物理|生命)/.test(use)?use.split(/[；。]/)[0]:benefit(item,features);
 const why=`${name}的${routeLabels[profile?.archetype]||'当前'}路线选${item.name}，${effect}`;
 const trigger=compact(change?.evidence||change?.text||impact?.reason||
  (owned?'背包已确认':locked?'保留手动选择':profile&&fixedEngine(item.id,profile)?'核心机制依赖此装备':slot+'选择'));
 const replaces=change?.replaces||impact?.replaces;
 const tradeoff=replaces?'替换'+(data.items[replaces]?.name||replaces):
  base?'先购买'+base.name+'，满足条件后升级':
  compact(change?.caution||impact?.tradeoff||use?.split('；')[1])||
  (item.tags?.includes('Boots')?'控制或普攻压力高时比较防御鞋':slot==='后续'?'生存压力升高时让位给防御装':profile?.tank?'按对手公开装备调整抗性':'需要自保时先补防御');
 const reason=[trigger,why,tradeoff].join('，')+'。';
 return {why,trigger,tradeoff,reason};
}
