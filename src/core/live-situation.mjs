import {purchasePlan,purchaseAction,inventorySlotsFull} from './purchase.mjs';
import {isFootwear,itemConflicts,resolvePurchasableItem} from './mechanics.mjs';
import {inventoryFulfillsItem,situationItemIssue,inventoryView} from './shop-inventory.mjs';
export {inventoryFulfillsItem,situationItemIssue} from './shop-inventory.mjs';
import {equipmentRoute} from './route-profile.mjs';
import {allyHealingReduction,canAdaptShop,healingReduction,observeShop,penetrationTarget,visiblePlayers} from './shop-pressure.mjs';

import {explainEquipment} from './equipment-explanations.mjs';
import {verifiedEquipmentEffect,hasEquipmentStat} from './equipment-notes.mjs';
export const SITUATION_ITEMS=['1029','1033','3047','3111','3140','3123','3916','3076','3035','4630','3190'];

export function pinnedSituationItem({data,id,mode,champion,inventory=[]}){
 const record=data.items[id],map=mode==='rift'?'11':'12';
 if(!SITUATION_ITEMS.includes(id)||!resolvePurchasableItem(id,data,map,champion)||!verifiedEquipmentEffect(record))return null;
 if(inventoryFulfillsItem({data,id,inventory}))return null;
 if(situationItemIssue({data,id,inventory}))return null;
 return record;
}
// Explain public scoreboard signals. A build tag is evidence of an investment,
// never a measurement of damage taken, hidden economy or the player's lane opponent.
export function assessSituation({data,champion,build,selection,live,enabled=true,bagView}){
 const map=selection.mode==='rift'?'11':'12',items=data.items;
 const stale=!items||!!(build.referenceStale||build.stale),synced=!!live;
 const inventoryKnown=synced&&Array.isArray(live.inventory)&&live.inventoryKnown!==false;
 const fastQueue=[480,490].includes(live?.queueId);
 const eligible=enabled&&inventoryKnown&&selection.mode==='rift'&&!stale&&canAdaptShop(live,build);
 const bag=inventoryKnown?live.inventory:[];
 const view=bagView??inventoryView(data,bag),{held}=view;
 const signals=[],candidates=[];
 const emit=(kind,evidence,source,priority)=>{
  const existing=signals.find(s=>s.kind===kind);
  if(!existing)signals.push({kind,evidence,source,priority});
  else if(priority>existing.priority)Object.assign(existing,{evidence,source,priority});
 };
 const manual={ad:['physical','你手动标记了普攻压力'],ap:['magic','你手动标记了魔法伤害压力'],control:['control','你手动标记了控制多'],heal:['healing','你手动标记了回血多'],burst:['survival','你手动标记了需要保命']};
 for(const c of selection.conditions||[])if(manual[c])emit(...manual[c],'manual',100);
 const publicEnemies=visiblePlayers(data,live,'enemy'),allies=visiblePlayers(data,live,'ally');
 const focused=publicEnemies.find(p=>p.champion===selection.threatId);
 const scope=focused?[focused]:selection.combatFocus==='lane'||selection.threatId?[]:publicEnemies;
 const enemies=eligible?scope.filter(p=>p.itemsKnown&&Array.isArray(p.inventory)):[];
 const protect=allies.find(p=>p.champion===selection.protectId);
 const name=p=>data.champions.find(c=>c.id===p.champion)?.name||'对手';
 if(enemies.length)observeShop(data,live,enemies,focused,emit);
 const covered=allyHealingReduction(data,live);
 const routeProfile=build.routeProfile||equipmentRoute({items:build.items,key:build.key,champion,data,support:build.support});
 if(protect&&(routeProfile.enchanter||routeProfile.tank&&build.support))emit('teamProtection',`你选择优先保护${name(protect)}`,'manual',90);
 signals.sort((a,b)=>b.priority-a.priority||a.kind.localeCompare(b.kind));
 const ownedTag=tag=>held.some(id=>hasEquipmentStat(items[id],tag)&&items[id]?.gold?.total>=1000);
 const available=id=>resolvePurchasableItem(id,data,map,champion)&&verifiedEquipmentEffect(items[id]);
 const add=(signal,id,reason,caution)=>{
  id=String(id);
  if(!available(id)||candidates.some(c=>c.id===id)||view.issue(id)||view.owns(id))return;
  if(covered&&signal.kind==='healing')caution='队友已购重伤，先沟通覆盖目标。'+caution;
  const item=items[id],decision=explainEquipment({data,hero:champion,profile:routeProfile,item,change:{evidence:signal.evidence,caution}});
  const plan=purchasePlan([{id}],items,inventoryKnown?bag:[],inventoryKnown?live.gold:null)[0],action=inventoryKnown?purchaseAction(plan,{id,name:item.name},live.gold,bag):null;
  candidates.push({...decision,id,name:item.name,cost:item.gold.total,description:item.description,kind:signal.kind,source:signal.source,priority:signal.priority,reason:`${signal.evidence}。${reason}`,caution,plan,action});
 };
 const {tank,magic,physical}=routeProfile;
 for(const signal of signals){
  if(signal.kind==='physical'&&!ownedTag('Armor')){
   const shoe=signal.source==='manual'&&(!selection.bootsId||build.boots===3047)&&
    !held.some(id=>id!=='1001'&&isFootwear(items[id],items));
   add(signal,shoe?'3047':'1029','护甲可降低物理承伤；先补低价防御，保留原核心路线。',shoe?'铁板靴主要针对普攻压力；技能或真实伤害未必适用。会推迟原路线成装。':'输出装投入不等于实际伤害来源；护甲不能抵挡魔法或真实伤害。会推迟原路线成装。');
  }
  if(signal.kind==='magic'&&!ownedTag('SpellBlock'))add(signal,'1033','抗魔斗篷提供魔法抗性，可作为本次回城的低价防御备选。','法强装备不代表所有伤害都是魔法；也不能抵挡真实伤害。会推迟原路线的成装时间。');
  const manualAshePoke=signal.source==='manual'&&champion==='Ashe'&&build.key==='pokeSupport';
  if(signal.kind==='healing'&&(tank||magic||physical||manualAshePoke)&&!healingReduction(data,bag))add(signal,tank?'3076':magic?'3916':'3123','先用重伤小件应对回复，不必立即为了重伤改掉整套核心。'+(manualAshePoke&&routeProfile.uncertain?'你手动选择了回复压力，艾希可用W或普攻施加物理重伤；这不证明当前路线主要是物理伤害。':routeProfile.reason),tank?'棘刺背心需要被对方普攻命中才能对攻击者施加重伤，无法可靠覆盖远处的治疗目标；先和队友分工。':magic?'湮灭宝珠需要自己造成魔法伤害；无法稳定命中时让队友负责，不建议全队重复购买。':'死刑宣告需要自己造成物理伤害；先和队友分工，不要只因对方有吸血就牺牲关键成装。');
  if(signal.kind==='armor'&&physical&&!itemConflicts(3036,held)&&
     items[penetrationTarget('armor',routeProfile,build.items)]?.from?.includes('3035'))add(signal,'3035','百分比护甲穿透小件适合应对已经投入护甲的目标，再按你的打法选择后续成装。'+routeProfile.reason,'仅在你经常需要打这些目标时提前购买；会推迟原核心，不能同时购买互斥的穿透成装。');
  if(signal.kind==='resist'&&magic&&!routeProfile.enchanter&&!held.some(id=>['3135','3137','3302'].includes(id))&&
     items[penetrationTarget('resist',routeProfile,build.items)]?.from?.includes('4630'))add(signal,'4630','枯萎珠宝提供百分比法术穿透，可应对已投入魔抗的目标。'+routeProfile.reason,'只看到了装备投入，没有读取对手实时抗性；后续法穿成装存在互斥关系，仍要保留输出核心。');
  if(signal.kind==='control')add(signal,'3140','水银饰带可手动解除部分控制，作为关键控制下的应对备选。','需要你主动使用，不能解除滞空；一般控制可考虑原路线的水银之靴，先确认究竟是哪种控制。');
  if(signal.kind==='teamProtection')add(signal,'3190','钢铁烈阳之匣的主动护盾可提供附近队友的团战保护，作为功能装备选。','需自己主动使用并贴近被保护队友；会占用辅助经济、推迟原增益装备，不根据击杀数推断队友需要护盾。');
 }
 // An emergency armor / MR component is sufficient; do not spend the entire
 // bag on every active signal. Manual targets and close-to-finished cores win.
 const fullBag=inventorySlotsFull(bag),automatic=eligible&&!fullBag;
 // Whole-team equipment tags alone do not justify diverting a core build.
 // Only an explicitly marked pressure or selected opponent can do that.
 const preferred=candidates.slice(0,4).find(c=>['physical','magic','healing'].includes(c.kind)&&
  !(c.kind==='healing'&&covered)&&(c.source==='manual'||!!focused&&(c.priority>=65||c.kind==='healing')))||null;
 const learned=enemies.length?`已读取 ${enemies.length} 名对手的公开装备${focused?' · 重点观察'+name(focused):''}；${signals.some(s=>s.source==='scoreboard')?'存在可考虑的局势备选':'暂未达到调整条件，继续原方案'}`:selection.combatFocus==='lane'&&!focused?'对线关注需要你选择目标；不会把装备领先的对手猜成你的对线英雄':'尚未确认双方公开装备，按原方案与手动局势参考';
 return {enabled,automatic,signals,candidates:candidates.slice(0,4),preferred:automatic?preferred?.id||null:null,
  enemies:publicEnemies.map(p=>({id:p.champion,name:name(p)})),allies:allies.map(p=>({id:p.champion,name:name(p)})),
  summary:stale?'装备或配置来源待复核，暂不自动改购买目标。保留原路线与手动备选':synced&&!inventoryKnown?'背包读取不完整，暂不调整购买目标；金币、技能与公开装备仍可查看':fastQueue?'当前为快速峡谷队列，保留手动参考；不自动套用常规匹配的局势规则':selection.mode!=='rift'?'海克斯保持模式专用方案，局势调整以手动判断为主':!enabled?'自动局势建议已关闭，保留手动调整':synced&&!eligible?'队列或双方资料尚未确认，保留原路线与手动备选':learned,
  caution:fullBag?'背包已有六个装备格，先在商店核对合成与腾格；不会自动改回城目标。':'装备投入和公开战绩不能证明伤害来源、经济领先或必胜；这是机制备选。',
  routeProfile,rulesPatch:data.patch,stale};
}
export function chooseSituationTarget({situation,mainNext,purchase,gold}){
 if(!situation.preferred)return null;
 const candidate=situation.candidates.find(c=>c.id===situation.preferred);if(!candidate)return null;
 const baseline=purchase.find(p=>p.id===mainNext?.id);
 // Finish a core already mostly paid for when it can be completed now.
 if(baseline&&(Number.isFinite(gold)&&baseline.remaining<=gold||baseline.credit>=Math.max(1,(mainNext?.cost||0)*.5)))return null;
 return candidate;
}
