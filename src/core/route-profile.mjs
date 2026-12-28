import {profile} from './rules.mjs';

const defaults={mage:'ap-burst',apAssassin:'ap-burst',burn:'ap-burn',crit:'crit',meleeCrit:'crit',jhin:'crit',senna:'crit',onhit:'onhit',fighter:'bruiser',adAssassin:'lethality',ezreal:'lethality',pokeSupport:'lethality',tank:'tank',supportTank:'tank',enchanter:'enchanter'};
export const routeLabels={crit:'暴击普攻',lethality:'穿甲消耗',onhit:'攻速特效',bruiser:'半肉持续作战','ap-burst':'法术爆发','ap-burn':'持续灼烧',tank:'前排承伤',enchanter:'治疗保护',hybrid:'混合输出'};
export function itemFeatures(item){
 const tags=item.tags||[],stats=item.stats||{},text=item.description||'';
 const ap=stats.FlatMagicDamageMod>0,ad=stats.FlatPhysicalDamageMod>0,speed=stats.PercentAttackSpeedMod>0||tags.includes('AttackSpeed');
 const crit=stats.FlatCritChanceMod>0||tags.includes('CriticalStrike'),health=stats.FlatHPPoolMod>0;
 const defense=tags.includes('Armor')||tags.includes('SpellBlock');
 const utility=tags.includes('ManaRegen')&&!ad||/治疗和护盾强度/.test(text);
 const lethality=/\d+穿甲/.test(text)||item.id===6694;
 const onhit=speed&&(tags.includes('OnHit')||/攻击特效/.test(text))&&!crit;
 return {ap,ad,speed,crit,health,defense,utility,lethality,onhit,burn:ap&&/灼烧/.test(text)&&!/终极技能/.test(text),bruiser:ad&&!crit&&!lethality&&(health||defense),tank:!ap&&!ad&&!crit&&!speed&&(defense||health)};
}
export function equipmentRoute({items=[],key,champion,data,support=false,traits}){
 const records=items.map(i=>data.items[i?.id??i]).filter(i=>i&&!i.tags?.includes('Boots')).slice(0,3);
 const features=records.map(itemFeatures),count=key=>features.filter(f=>f[key]).length;
 const ap=count('ap'),ad=count('ad'),crit=count('crit'),onhit=count('onhit'),utility=count('utility');
 // Weights indicate evidence in the selected core, not win probabilities.
 const vector={crit:crit*2,lethality:count('lethality')*3,onhit:onhit*2,bruiser:count('bruiser')*2,
  'ap-burst':ap*2,'ap-burn':count('burn')*4,enchanter:utility*3,tank:count('tank')*2,hybrid:Math.min(ap,ad)*2};
 const fallback=defaults[key]||'hybrid';
 const engine=id=>records.some(i=>Number(i.id)===id);
 let archetype=fallback;
 if(utility>=2||support&&key==='enchanter')archetype='enchanter';
 else if(count('tank')>=2)archetype='tank';
 else if(engine(3124)||onhit>=2&&ap<3)archetype='onhit';
 else if(engine(3031)||crit>=2)archetype='crit';
 else if(vector.lethality>=6||vector.lethality&&engine(3042))archetype='lethality';
 else if(ap>=2&&!ad)archetype=vector['ap-burn']?'ap-burn':'ap-burst';
 else if(ap&&ad)archetype='hybrid';
 else if(vector.bruiser&&ad>=2)archetype='bruiser';
 else if(ad>=2)archetype=vector.lethality?'lethality':crit?'crit':onhit?'onhit':'bruiser';
 const category=a=>a.startsWith('ap-')?'magic':a==='hybrid'?'unknown':['tank','enchanter'].includes(a)?a:'physical';
 const kind=category(archetype),hero=data.champions?.find(c=>c.id===champion);
 const nativeMagic=hero?(traits??profile(hero)).damage==='ap':category(fallback)==='magic'||key==='enchanter';
 const spellEvidence=hero?.mechanics?.spells?.some(spell=>/魔法伤害/.test(spell.description));
 const magic=(kind==='magic'||kind==='enchanter')&&(nativeMagic||!!spellEvidence);
 const physical=kind==='physical',uncertain=kind==='unknown'||['magic','enchanter'].includes(kind)&&!magic;
 const reason='所选核心偏向'+routeLabels[archetype]+'。'+(uncertain?'伤害类型尚未确认，保留核心，不自动套用穿透或重伤输出装。':magic?'需要能稳定造成魔法伤害。':physical?'需要能稳定造成物理伤害。':'');
 return {kind,archetype,vector,magic,physical,tank:kind==='tank',enchanter:kind==='enchanter',uncertain,changed:archetype!==fallback,reason};
}

export function fitsEquipmentRoute(item,route,features){
 if(!item||!route)return false;
 const f=features??itemFeatures(item);
 if(item.tags?.includes('Boots'))return !(f.speed&&['ap-burst','ap-burn','lethality','tank','enchanter'].includes(route.archetype));
 if(f.utility)return route.enchanter;
 switch(route.archetype){
  case 'lethality':return f.ad&&!f.ap&&!f.speed&&!f.crit&&!f.bruiser||f.ad&&f.defense&&!f.speed;
  case 'crit':return !f.ap&&(f.crit||f.ad&&!f.lethality&&!f.health&&!f.onhit);
  case 'onhit':return f.onhit||f.speed&&!f.lethality||f.ad&&f.defense&&!f.crit;
  case 'bruiser':return !f.ap&&!f.crit&&!f.lethality&&(f.ad||f.tank);
  case 'ap-burst':case 'ap-burn':return f.ap&&!f.ad&&!f.speed;
  case 'tank':return f.tank;
  case 'enchanter':return f.defense&&/友军/.test(item.description);
  default:return f.ap&&f.ad||f.defense&&!f.crit;
 }
}

export function fixedEngine(id,profile){
 const item=Number(id);
 return profile.archetype==='crit'&&item===3031||profile.archetype==='onhit'&&item===3124||
  profile.archetype==='ap-burn'&&[6653,2503].includes(item)||[3078,3508,3100,2510,3042,3084].includes(item);
}
