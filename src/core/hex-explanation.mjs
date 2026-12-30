import {formatHexPoints} from './hex-format.mjs';

export const HEX_NO_CLEAR_CHOICE='当前证据不足，暂无法区分优先级';
const confidence=games=>games>=500?'充足':games>=100?'一般':games>0?'偏少':'仅机制参考';
export const compareHexScores=(a,b)=>b.rankingScore-a.rankingScore||a.id-b.id;

export function explainHexCard(card,{source,mechanism,hasPartner}){
 const measured=Number.isFinite(card.winRate);
 const sample=measured&&card.lowSample?'偏少':confidence(measured?card.games:0);
 const single=measured?'单卡统计':card.withheld?'来源隐藏胜率':'无本英雄统计';
 const joint=card.comboStat;
 const combo=joint?(joint.scope==='hero'?'本英雄联合统计':'跨英雄联合统计'):
  mechanism.synergies.length?'机制推演联动':hasPartner?'暂无双卡联合记录':'暂无已选记录';
 const fit=card.equipmentFit;
 const gear=fit?.reasons.map(note=>(fit.routeScore?'流派适配':fit.transitionCost?'装备转型成本':'已购装备协同')+' · '+note)||[];
 const why=[...card.conflicts,...gear,...mechanism.synergies,...mechanism.reasons];
 if(card.limitedSample)why.push(card.games+' 局不足以单独判断强弱，先看能否触发');
 const cautions=fit?.transitionCost||fit?.routeScore<0?[...card.cautions,...gear]:card.cautions;
 if(measured)why.push(source+(source.includes('AramHex')?' · 结算持有 ':' · 单卡 ')+card.games+' 局，胜率 '+card.winRate.toFixed(1)+'%，较基准 '+formatHexPoints(card.delta)+'，平滑后 '+formatHexPoints(card.smoothedDelta));
 else why.push(single+'，仅供机制参考');
 if(joint)why.push(combo+' · 配 '+joint.partnerName+' 胜率 '+joint.winRate.toFixed(1)+'%，差值 '+formatHexPoints(joint.delta)+'，联合局数未知，仅作弱参考');
 return {why,cautions,confidence:sample,evidenceStatus:{single,combo,source,confidence:sample,
  mechanism:gear.length||mechanism.reasons.length||mechanism.synergies.length?'机制推演':'未确认技能适配'},
  whenToPick:card.conflicts.length?'大招不可用时跳过':mechanism.playstyle||cautions[0]||'能满足说明中的触发条件时'};
}

export function explainHexDecision({cards,incompleteOffers,recognized,targetCount}){
 const count=targetCount===4?'四张':'三张';
 const eligible=cards.filter(c=>!c.conflicts.length&&!c.owned).sort(compareHexScores);
 const [leader,second]=eligible;
 const rerollSuggested=!incompleteOffers&&cards.every(c=>!c.owned&&c.conflicts.length);
 const unproven=c=>c.delta===null||c.limitedSample;
 const weak=eligible.filter(c=>!unproven(c)&&(c.smoothedDelta<=-1.2||['C','D'].includes(c.tier)));
 const unknown=eligible.filter(unproven);
 const uncertain=weak.length>=2&&unknown.length>0&&weak.length+unknown.length===eligible.length;
 const allWeak=eligible.length===cards.length&&eligible.every(c=>!unproven(c)&&['C','D'].includes(c.tier));
 const gap=second?leader.rankingScore-second.rankingScore:Infinity;
 const reference=!incompleteOffers&&leader?.supported&&gap>0?leader:null;
 const best=allWeak||uncertain?null:reference;
 const tied=!incompleteOffers&&leader?.supported&&gap===0&&!allWeak&&!uncertain;
 const decisionLabel=!best&&!tied?'':gap<2?'差距接近按玩法任选':
  best?.delta!==null&&!best?.lowSample&&best?.games>=100&&best.score>=54&&gap>=6?'明确首选':'优先参考';
 if(best)best.recommended=true;
 for(const card of eligible){
  if(uncertain&&unproven(card))card.whenToPick='其余选项历史偏弱，仅按机制与当前打法取舍';
  if(!best||card===best)continue;
  card.whenToPick+='，可替代【'+best.name+'】'+(card.delta!==null&&best.delta!==null?
   '，综合分低 '+(best.score-card.score).toFixed(1)+' 分':'，缺少可直接比较的单卡统计');
 }
 const conflict=cards.find(c=>c.conflicts.length);
 let summary=HEX_NO_CLEAR_CHOICE;
 if(incompleteOffers)summary=(conflict?'【'+conflict.name+'】'+conflict.conflicts[0]+'。':'')+
  (recognized<targetCount?'仅识别到 '+recognized+'/'+targetCount+' 张候选，请补全其余选项后再比较首选':'候选数量不匹配，请重新确认'+count+'候选');
 else if(rerollSuggested)summary=count+'均与已选强化冲突，可考虑刷新';
 else if(uncertain)summary=unknown.map(c=>'【'+c.name+'】').join('、')+(unknown.some(c=>c.limitedSample)?'样本不足':'无本英雄统计')+
  '，参考机制适配；其余'+(weak.length===2?'两':'三')+'项历史偏弱';
 else if(allWeak)summary=count+'候选的历史表现均偏弱，实际刷新结果未知。';
 else if(best)summary=decisionLabel+' · 推荐【'+best.name+'】 · '+best.tier+'级 · '+(best.delta===null?'仅机制参考':
  best.limitedSample?'仅 '+best.games+' 局，优先看机制':(best.evidenceStatus?.source?.includes('AramHex')?'持有胜率 ':'单卡胜率 ')+best.winRate.toFixed(1)+'% · 置信度'+best.confidence);
 else if(tied)summary=decisionLabel;
 return {bestId:best?.id??null,summary,rerollSuggested,decisionLabel,reference:uncertain?null:reference};
}
