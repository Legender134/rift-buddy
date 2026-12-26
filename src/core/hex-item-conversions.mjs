import review from './hex-item-conversions.json' with {type:'json'};
import {isReadableHexData} from './hex-data-current.mjs';
import {filterMutuallyExclusiveItems,resolvePurchasableItem} from './mechanics.mjs';
import {augmentMechanism} from './augment-equipment-impact.mjs';
import {hexCatalogDisabled} from './hex-catalog.mjs';
import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';

const number=n=>String(Math.round(n*100)/100);
// Read the displayed coefficient from this snapshot. Some values are rounded
// on the card, so never substitute an old patch's hidden precision.
const conversions=[
 ['ad-ap','FlatPhysicalDamageMod','攻击力','法术强度',/每点攻击力转化为([\d.]+)法术强度/],
 ['ap-ad','FlatMagicDamageMod','法术强度','攻击力',/每点法术强度转化为([\d.]+)攻击力/],
 ['hp-lethality','FlatHPPoolMod','生命值','穿甲',/每([\d.]+)生命值转为([\d.]+)穿甲/],
 ['mana','FlatMPPoolMod','法力值','法术强度',/每([\d.]+)法力值转为([\d.]+)法术强度/],
 ['ad-speed','FlatPhysicalDamageMod','攻击力','攻击速度',/每([\d.]+)攻击力转为([\d.]+)%攻击速度/],
 ['speed-haste','PercentAttackSpeedMod','攻击速度','技能急速',/转化率：([\d.]+)技能急速每1%攻击速度/],
];
function currentConversion(augment){
 const spec=conversions.find(([kind])=>kind===augmentMechanism(augment));
 if(!spec)return null;
 const [,stat,input,output,pattern]=spec,match=augment.tooltip?.description?.replace(/\s/g,'').match(pattern);
 if(!match)return null;
 const ratio=match.length===2?Number(match[1]):Number(match[2])/Number(match[1]);
 if(!Number.isFinite(ratio)||ratio<=0||ratio>100)return null;
 const inputUnit=input==='攻击速度'?'%':'',unit=output==='攻击速度'?'%':'';
 return {id:augment.id,title:input+'转为'+output,stat,input,output,ratio,unit,inputUnit,
  ratioText:`每1${inputUnit}${input}转为约${ratio}${unit}${output}`,
  caution:'按当版强化说明的显示精度估算，未计其他修正、上限或动态效果。'};
}
// This is the conversion layer of an item's explicit base stat, never a live
// panel total, hero fit score or a ranking of which item the player should buy.
export function hexItemConversions({data,hero,mode='hex',owned=[],options=[],liveOfferIds=options,preparedItems=[],inventory=[],inventoryKnown=false}){
 if(mode!=='hex'||!isReadableHexData(data)||!data.champions.some(c=>c.id===hero))return [];
 const marks=[...new Set(owned)].slice(0,HEX_OWNED_LIMIT),held=new Set(inventoryKnown===true&&Array.isArray(inventory)?inventory.slice(0,12).filter(i=>Number.isInteger(i?.count)&&i.count>0&&i.count<=6).map(i=>Number(i.id)):[]),ids=[...new Set([...preparedItems.map(i=>Number(i?.id??i)),...held])].slice(0,30);
 const others=id=>marks.some(other=>other!==id&&/转化为|转为|转换为/.test((data.augments.find(a=>a.id===other)?.description||'').replace(/\s+/g,'')));
 return [...new Set([...marks,...liveOfferIds.slice(0,4)])].flatMap(id=>{
  const a=data.augments.find(a=>a.id===id),rule=currentConversion(a);
  if(!rule)return [];
  const selected=marks.includes(id),disabled=hexCatalogDisabled(data,a);
  if(disabled&&!selected)return [];
  const multiple=others(rule.id),items=filterMutuallyExclusiveItems([...held,...ids]).flatMap(id=>{
   const item=data.items[id],amount=item?.stats?.[rule.stat]*(rule.inputUnit?100:1);
   if(Number(item?.id)!==id||!resolvePurchasableItem(id,data,'hex',hero)||!Number.isFinite(amount)||amount<=0||amount>100000)return [];
   const converted=amount*rule.ratio;if(!Number.isFinite(converted))return [];
   const conversion=multiple?null:{input:amount,output:Math.round(converted*100)/100,inputStat:rule.input,outputStat:rule.output,unit:rule.unit,basis:'catalogue-example'};
   const brief=(selected?'':'若选择，')+(multiple?'另有转换效果，结算顺序尚未核对；不合算单件结果。':`图鉴基础项示例：${number(amount)}${rule.inputUnit}${rule.input}→约${number(converted)}${rule.unit}${rule.output}；原属性转出，非本局增量。`);
   return [{id,name:item.name,description:item.description,core:false,conversion,brief}];
  });
  if(!items.length)return [];
  const equipped=items.filter(i=>held.has(i.id)),planned=items.filter(i=>!held.has(i.id)),state=equipped.length?planned.length?'mixed':'held':'prepared';
  return [{id:hero+'-item-'+a.id,hero,kind:'item-synergy',conversion:true,title:rule.title,summary:(selected?'已选':'若选')+' · '+rule.ratioText,brief:(selected?'已选。':'若选择。')+rule.ratioText+'；原属性转出。',play:[multiple?'还有其他转换效果，结算顺序未核对，暂停单件换算。':rule.ratioText+'；所列数字只对应每件装备明示的基础属性。'],caution:rule.caution,
   augment:{id:a.id,name:a.name},optionalAugments:[],state:selected?'owned':'offered',catalogDisabled:disabled,patch:data.patch,pendingItems:0,equipmentState:state,
   gear:[...(equipped.length?[{when:'本人已装备 · 图鉴示例',why:rule.ratioText,items:equipped}]:[]),...(planned.length?[{when:'当前方案 · 若购买',why:rule.ratioText,items:planned}]:[])],
   basis:'DDragon图鉴基础项示例，未核对本模式装备修正，非本局增量。缺项不代表不转换；动态效果和复合转换未合算，不代表英雄适配或购买建议。',
   sources:[{name:'当前强化规则',url:data.sources.augmentDescriptions},{name:'官方模式说明',url:review.source.official},{name:'当前装备基础属性',url:data.sources.items}]}];
 });
}
