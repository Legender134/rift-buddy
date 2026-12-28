import {hasEquipmentStat,verifiedEquipmentEffect} from './equipment-notes.mjs';
import {isFootwear,resolvePurchasableItem} from './mechanics.mjs';
import {profile} from './rules.mjs';
import {itemFeatures} from './route-profile.mjs';

// Only ordinary Rift games use the automatic item rules. Preparation and
// explicitly pinned purchases remain available independently of this test.
const normalQueues=new Set([400,420,430,440]);
export function canAdaptShop(live,build){
 return normalQueues.has(live?.queueId)&&live.teamKnown===true&&!build.referenceStale&&!build.stale;
}

// Keep an existing percentage penetration / armor shred route, including
// the dual-penetration on-hit option. Its recipe does not use Last Whisper.
const armorOptions=new Set(['3036','3033','6694','3071','3302']);
const magicOptions=new Set(['3135','3137','3302']);
export function penetrationTarget(kind,routeProfile,route){
 const ids=kind==='armor'?armorOptions:magicOptions;
 const existing=route.find(row=>ids.has(String(row?.id??row)));
 if(existing)return String(existing?.id??existing);
 if(kind==='resist')return '3135';
 return ({bruiser:'3071',lethality:'6694',onhit:'3302',crit:'3036'})[routeProfile.archetype]||null;
}

const wounds=new Set(['3123','3916','3076','3033','3165','3075','6609']);
export function healingReduction(data,inventory){
 return (inventory||[]).some(({id,count})=>Number.isInteger(count)&&count>0&&wounds.has(String(id))&&
  data.items[id]?.maps?.['11']&&verifiedEquipmentEffect(data.items[id]));
}
export function allyHealingReduction(data,live){
 return live?.teamKnown===true&&Array.isArray(live.roster)&&live.roster.some(player=>player?.side==='ally'&&
  !player.self&&player.itemsKnown&&player.champion!==live.champion&&player.champion&&
  data.champions.some(c=>c.id===player.champion)&&healingReduction(data,player.inventory));
}

export function visiblePlayers(data,live,side){
 if(!live?.teamKnown||!Array.isArray(live.roster))return [];
 const result=[];
 for(const player of live.roster){
  if(player?.side!==side||player.self||!player.champion||result.some(row=>row.champion===player.champion))continue;
  if(!data.champions.some(c=>c.id===player.champion))continue;
  result.push(player);
  if(result.length===5)break;
 }
 return result;
}

function observed(data,player){
 const stats={physical:[],magic:[],armor:[],resist:[],healing:[]};
 const seen=new Set();
 for(const entry of player.inventory||[]){
  if(!Number.isInteger(entry.count)||entry.count<=0)continue;
  const item=data.items[entry.id];
  if(!item||seen.has(item.id)||!resolvePurchasableItem(item.id,data,'rift',player.champion))continue;
  seen.add(item.id);
  const price=item.gold?.total||0;
  if(price>=1000&&(hasEquipmentStat(item,'LifeSteal')||hasEquipmentStat(item,'SpellVamp')))stats.healing.push(item);
  if(isFootwear(item,data.items)||price<800)continue;
  if(hasEquipmentStat(item,'Armor'))stats.armor.push(item);
  if(hasEquipmentStat(item,'SpellBlock'))stats.resist.push(item);
  if(price<1000)continue;
  if(hasEquipmentStat(item,'Damage'))stats.physical.push(item);
  // AP on a heal/shield or mana-regeneration item by itself does not
  // demonstrate an investment in spell damage.
  if(hasEquipmentStat(item,'SpellDamage')&&!itemFeatures(item).utility)stats.magic.push(item);
 }
 for(const items of Object.values(stats))items.sort((a,b)=>b.gold.total-a.gold.total||a.id-b.id);
 const champion=data.champions.find(c=>c.id===player.champion);
 return {stats,champion:player.champion,kills:player.scores?.kills,
  name:champion.name,weights:profile(champion).damageWeights};
}

const investment=(p,key)=>p.stats[key].reduce((n,item)=>n+(item.gold.total>=1800?1:.5),0);
const summarize=(p,key)=>p.name+'展示了'+p.stats[key].slice(0,2).map(i=>i.name).join('、');

// A visible purchase is evidence of an investment, not measured damage,
// hidden economy or proof that the player is one's lane opponent.
export function observeShop(data,live,enemies,focused,emit){
 const rows=enemies.map(player=>observed(data,player));
 const group=key=>rows.filter(p=>p.stats[key].length).sort((a,b)=>
  investment(b,key)-investment(a,key)||(b.kills??-1)-(a.kills??-1)||a.champion.localeCompare(b.champion));
 const total=kind=>rows.reduce((sum,row)=>sum+investment(row,kind),0);
 for(const kind of ['physical','magic']){
  const users=group(kind);
  if(!users.length)continue;
  // A single off-profile item or a lone component is not enough to
  // divert purchases. A second investment can substantiate an off-meta build.
  const supported=p=>investment(p,kind)>=(p.weights[kind==='physical'?'ad':'ap']>=.25?1:1.5);
  const ahead=users.find(p=>supported(p)&&Number.isInteger(p.kills)&&Number.isInteger(live.scores?.kills)&&
   p.kills>=4&&p.kills>=live.scores.kills+3);
  if(focused)emit(kind,summarize(users[0],kind)+'。这是你选择的关注目标，实际伤害类型仍需核对','scoreboard',supported(users[0])?75:55);
  else if(ahead)emit(kind,summarize(ahead,kind)+'，公开击杀数为 '+ahead.kills+'。需留意这类输出投入','scoreboard',85);
  else if(users.length>=2){
   const strength=total(kind),other=total(kind==='magic'?'physical':'magic');
   // Weak or secondary signals are alternatives only, even if several
   // players bought components. A full-route change needs stronger support.
   const priority=strength>=2&&strength*1.5>=other&&users.some(supported)?65:55;
   emit(kind,users.slice(0,2).map(p=>summarize(p,kind)).join('。')+'。多名对手投入了这类输出装备','scoreboard',priority);
  }
 }
 for(const [key,label] of [['armor','护甲'],['resist','魔抗']]){
  const users=group(key);
  if(users.length>=2||focused&&users.length||users.some(p=>p.stats[key].length>=2))
   emit(key,users.slice(0,2).map(p=>summarize(p,key)).join('。')+'。对手已投入'+label+'装备','scoreboard',total(key)>=(focused?1:2)?70:60);
 }
 const [healing]=group('healing');
 if(healing)emit('healing',summarize(healing,'healing')+'。存在装备回复手段','scoreboard',60);
}
