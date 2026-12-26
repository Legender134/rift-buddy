import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './hex-data-current.mjs';
import {profile} from './rules.mjs';
import {evaluateHexOffers,hexHeroAugmentTiers} from './hex-augment-tiers.mjs';
import {hexStatIndex} from './hex-stat-index.mjs';
import {hexAugmentAcquisition} from './hex-acquisition.mjs';
import {createAugmentComparison} from './hex-compare.mjs';
import {hexAugmentReference} from './hex-augment-reference.mjs';
import {currentHexReview,hexChampionReview} from './hex-review.mjs';
import {hexRouteItemFingerprint} from './hex-routes.mjs';
import {reviewedHexMechanic as reviewed} from './hex-mechanics.mjs';
const apAttackers=new Set('Azir Diana Ekko Fizz Gwen Kayle Nidalee Shyvana Teemo TwistedFate'.split(' '));
const labels={preferred:'优先参考',conditional:'看条件选',reference:'资料参考',conflict:'机制冲突',owned:'已标记选过'};
const activeRecord=(data,id)=>{
 const raw=data.augments.find(a=>a.id===id);return raw?hexAugmentReference(raw,{patch:data.patch}):null;
};
const itemRows=(data,ids)=>ids.flatMap(id=>{const item=data.items[id],review=currentHexReview(data.patch);return item?.maps?.['12']&&item.inStore&&item.gold?.purchasable!==false&&(!review||review.items[id]===hexRouteItemFingerprint(item))?[{id,name:item.name}]:[];});

function equipmentImpact(data,champion,p,records){
 const has=id=>records.some(a=>a.id===id),rows=[];
 const add=(id,title,why,ids=[])=>rows.push({augment:id,title,why,items:itemRows(data,ids),patch:data.patch,kind:'mechanic'});
 if(has(1002))add(1002,'优先检查装备效果冷却','装备急速只影响可适用的装备效果。法强路线可把中娅作为自保备选，不能据此认为所有装备都值得买。',p?.damageWeights.ap>=.5?[3157]:[]);
 if(has(1129))add(1129,'保留法强，确认普攻空间','强化收益来自法强与实际普攻。当前本来就穿插普攻的法强英雄可比较纳什；纯远程施法不要为此强行近身。',p?.damageWeights.ap>=.5&&apAttackers.has(champion.id)?[3115]:[]);
 if(has(1047))add(1047,'重新比较暴击属性','已经获得暴击几率后，再比较攻击力、攻速和暴击伤害。英雄被动的暴击、溢出与转化规则需要分别核对。');
 if(has(1048))add(1048,'技能暴击不等于必须换AD装','先保住技能所需的伤害属性，再利用已具备的暴击条件。不要因为技能能暴击就把法强英雄整套换成攻击力装备。');
 if(has(1205))add(1205,'额外AD转为AP，先核对加成','这会改变攻击力装备的收益；当前英雄的AP加成、普攻伤害与装备特效仍要分别判断，不自动替换已有方案。');
 if(has(1004))add(1004,'围绕基础技能重新规划','终极技能无法使用。若已有终极刷新或大招工具人，先处理强化冲突，再考虑基础技能伤害与生存。');
 return rows;
}

export function hexEquipmentImpact({data,hero,owned=[]}){
 if(!isCurrentHexData(data))return [];
 const champion=data.champions.find(c=>c.id===hero);if(!champion)return [];
 const p=hexChampionReview(champion,data.patch)==='current'?profile(champion):null,records=[...new Set(owned)].slice(0,HEX_OWNED_LIMIT).map(id=>activeRecord(data,id)).filter(a=>reviewed(a,data.patch));
 return equipmentImpact(data,champion,p,records);
}

// Preserve slot order and the public advice shape. The same scored cards
// drive the overview, actual manual offers and the scanner.
export function createHexRecommendations({data,hero}){
 if(!isReadableHexData(data))return ()=>({rows:[],bestChoice:null,equipment:[],source:null,pending:HEX_DATA_PENDING});
 const champion=data.champions.find(c=>c.id===hero);
 const heroReviewed=!!champion&&hexChampionReview(champion,data.patch)==='current';
 if(!champion){
  const compare=createAugmentComparison({champion,augments:data.augments,patch:data.patch});
  return args=>({rows:compare(args).map(row=>({...row,level:'reference',label:labels.reference,priority:0,fromSource:false,mechanicReviewed:false})),bestChoice:null,equipment:[],source:null});
 }
 return (args={})=>{
  const {options=[],liveOfferIds=options,owned=[],limit=6}=args;
  const input={...args,data,hero,owned};
  const index=hexStatIndex(data),ref=index.refs.get(hero);
  const verdict=liveOfferIds.length?evaluateHexOffers({...input,offers:liveOfferIds}):null;
  const cards=verdict?.cards??hexHeroAugmentTiers(input).all.filter(card=>!card.owned&&!card.conflicts.length&&
   (card.supported||card.opggFeatured)&&hexAugmentAcquisition(data,index.catalog.get(card.id)).manualOption&&
   (!args.linksOnly||card.synergies.length)).slice(0,Math.max(0,Math.min(12,limit)));
  const rows=cards.map(card=>{
   const record=index.catalog.get(card.id);
   const level=card.conflicts.length?'conflict':card.owned?'owned':!card.supported?'reference':
    card.recommended||['S','A'].includes(card.tier)?'preferred':'conditional';
   const cautions=[...card.conflicts,...card.cautions];
   if(record?.descriptionStatus==='partial')cautions.push('动态数值或适用技能未完全展开，以局内说明为准');
   if(card.owned)cautions.push('你已标记选过这一项');
   const interactions=card.synergies.filter(text=>text.startsWith('联动已选'));
   return {...card,level,label:labels[level],priority:card.score,fromSource:card.opggFeatured,
    reasons:card.why,cautions,interactions,markedReasons:interactions,
    mechanicReviewed:reviewed(record,data.patch),heroReviewed};
  });
  return {rows,bestChoice:verdict?.bestId??null,verdict,equipment:hexEquipmentImpact({data,hero,owned}),
   source:ref?{patch:ref.patch,name:ref.source,url:ref.sourceUrl,fetchedAt:ref.fetchedAt}:null};
 };
}
export function hexRecommendations(args){return createHexRecommendations(args)(args);}

export function resolveHexAugmentInput(value,augments){
 const text=String(value||'').normalize('NFKC').trim();
 if(!text||text.length>128)throw Error('从列表选择局内实际出现的强化');
 const match=text.match(/^(.*) · #(\d+)$/),records=match?augments.filter(a=>a.id===Number(match[2])&&a.name.normalize('NFKC')===match[1]):augments.filter(a=>a.name.normalize('NFKC')===text);
 if(records.length!==1)throw Error('从列表选择局内实际出现的强化');
 return records[0].id;
}
