import {getBuild,validateRunePage} from './builds.mjs';
import {changeCompanionPlan} from './companion-plan.mjs';
import {publicMatchupOpponent,matchupPlan} from './matchup-plans.mjs';
import {enemyPressures} from './matchup-pressures.mjs';
import {keepsSourceCore} from './matchup-advice.mjs';
import {confidence,coreFits,coreRules,currentRuneRule,matchingRule,matchupRune,runeRules} from './matchup-rules.mjs';
export {MATCHUP_PRESSURE_GROUPS} from './matchup-pressures.mjs';
export {contextualPreparationChoices} from './matchup-advice.mjs';
import {fingerprint} from './catalog-review.mjs';
import {selectedOpponentBuild} from './opponent-build-source.mjs';
import {validReferenceForUse} from './builds.mjs';
import {normalizeBuildSource} from './build-source.mjs';

export const MATCHUP_PREPARATION_PATCH='16.20';
export const MATCHUP_PREPARATION_REVIEWED_AT='2026-10-09';

const has=(page,id)=>page.selectedPerkIds.includes(id);
const clean=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const runeTriggers={
 8112:'电刑需要不同攻击或技能实际命中；无法安全接续时不预支爆发。',
 8010:'征服者需要持续攻击或技能命中来叠层；对手退出、回击或隐身时停止追击。',
 8008:'致命节奏需要持续安全普攻；被控或失去攻击距离时不能预支叠层收益。',
 8005:'强攻需要对同一英雄连续触发攻击；只做一次试探或切换目标时可能无法兑现。',
 8021:'迅捷步法需要先积累充能并命中攻击，提供续航和移动帮助；不会解除或免疫控制。',
 8439:'余震需要定身实际生效；控制被黑盾、法术盾或回击处理时不能预设触发。',
 8351:'冰川增幅需要定身实际生效，其减伤保护友军而非自己；控制落空时没有这项保护。',
 8465:'守护者需要与受保护友军保持触发条件，并达到伤害触发条件；独自追击时不能预支护盾。',
 8229:'奥术彗星偏向技能消耗，但彗星仍可能被走位躲掉。',
 8369:'先攻要求先造成伤害；被对手先手消耗时不能预支收益。',
 8230:'风暴掠袭者的狂涌需要在 3 秒内对一名英雄造成相当于其 25% 最大生命值的伤害；达不到伤害门槛时不能依赖加速撤离，移速也不能解除击退或定身。',
};
function triggerNotes(page,data){
 const rune=matchupRune(data.runes,page.selectedPerkIds[0]);
 const notes=[runeTriggers[page.selectedPerkIds[0]]||clean(rune?.shortDesc||rune?.longDesc).slice(0,260)];
 if(has(page,8473))notes.push('骸骨镀层针对触发后的短时间多段伤害，可能先被消耗掉；不覆盖整场战斗。');
 if(has(page,8444))notes.push('复苏之风用于受到英雄伤害后的续航，不能代替即时抗爆发或躲避控制。');
 if(has(page,8453))notes.push('复苏强化治疗与护盾，需要实际产生对应效果；不是伤害减免。');
 return notes.filter(Boolean);
}

function sourcePage(option,ref){return {...option,kind:option.source==='OP.GG'?ref?.opponent?'OP.GG 所选对手完整页':'OP.GG 同位置完整页':option.source==='个人自选'?'个人自选，无统计样本':'机制完整页',patch:option.patch||MATCHUP_PREPARATION_PATCH,opponent:option.source==='OP.GG'?ref?.opponent:null,samples:option.samples||0};}
function coreSelection(data,selection,core,index){
 const next={...selection,variant:'default',loadoutId:'default',coreIndex:index,coreId:'core-'+core.items.join('-'),coreAuto:undefined,laterIds:[]};
 const b=getBuild(data.champions.find(c=>c.id===selection.id),selection.role,data,next);
 if(!b.reference||b.selectedCoreId!==next.coreId||!core.items.every(id=>b.items.some(i=>Number(i.id)===id)))return null;
 return {selection:{...next,runeId:b.selectedRuneId,skillId:b.selectedSkillId||undefined},build:b};
}

export function matchupPreparation({data,selection,enemyIds=[],targetId='',publicContext='',build=null}={}){
 const enemy=publicMatchupOpponent(data,enemyIds,targetId),champion=data?.champions.find(c=>c.id===selection?.id);
 if(!enemy||!champion||selection.mode!=='rift')return null;
 const b=build||getBuild(champion,selection.role,data,selection),tags=enemyPressures(enemy,data),mechanism=matchupPlan({data,champion,role:selection.role,enemyId:enemy.id});
 const candidate=selectedOpponentBuild(data,champion.id,selection.role,enemy.id),scoped=validReferenceForUse(candidate,champion,selection.role,data,{allowOlder:true,opponent:enemy.id})?candidate:null;
 const choiceSelection=scoped?{...selection,sourceOpponent:enemy.id,variant:'default',loadoutId:'default'}:{...selection};
 if(!scoped)delete choiceSelection.sourceOpponent;
 const choices=scoped||selection.sourceOpponent?getBuild(champion,selection.role,data,choiceSelection):b;
 let base=b;if(!b.reference){try{base=getBuild(champion,selection.role,data,{...selection,variant:'default',loadoutId:'default',coreIndex:0,coreId:undefined,laterIds:[]});}catch{base=null;}}
 if(scoped||selection.sourceOpponent)base=choices;
 const context=fingerprint([selection,publicContext,enemyIds,targetId,data.version,data.buildSource,b.selectedRuneId,b.selectedCoreId,b.loadoutId,choices.runeOptions.map(o=>[o.id,o.page,o.patch,o.samples]),base?.reference]);
 const ranked=choices.runeOptions.filter(o=>(!scoped||o.source==='OP.GG')&&validateRunePage(o.page,data.runes)).map(option=>{const rule=matchingRule(runeRules,r=>has(option.page,r.perk)&&currentRuneRule(data,r),tags,selection.role);return {option,rule,score:rule?.score||0};}).sort((a,c)=>c.score-a.score||(c.option.id===b.selectedRuneId)-(a.option.id===b.selectedRuneId)||(c.option.source==='OP.GG')-(a.option.source==='OP.GG')||(c.option.samples||0)-(a.option.samples||0));
 const runes=[],families=new Set();
 for(const row of ranked){
  if(runes.length===2)break;const {option,rule}=row,family=rule?.key||[option.page.selectedPerkIds[0],option.page.subStyleId,'reference'].join(':');if(families.has(family))continue;families.add(family);
  runes.push({id:option.id,name:option.name,page:option.page,selected:option.id===b.selectedRuneId&&(!scoped||b.sourceOpponent===enemy.id),title:rule?.title||'同位置的另一套完整页',why:rule?.why||'当前没有命中这套完整页的专门对位取舍，可按实际触发条件比较；不是对位排名。',cost:rule?.cost||'更换基石、副系或碎片会改变收益；请核对与当前页的全部差异。',triggers:[...triggerNotes(option.page,data),...(mechanism?.runeCondition?[mechanism.runeCondition]:[])],source:sourcePage(option,choices.reference),matched:!!rule,selection:{...choiceSelection,runeId:option.id}});
 }
 const coreRows=(base?.reference?.core||[]).map((core,index)=>{const rule=matchingRule(coreRules,r=>coreFits(data,core.items,r),tags,selection.role);return {core,index,rule,score:(rule?.score||0)*(.65+.35*confidence(core.samples))};}).sort((a,c)=>c.score-a.score||(c.core.samples||0)-(a.core.samples||0));
 const cores=[],coreSeen=new Set();
 for(const {core,index,rule} of coreRows){
  if(cores.length===2)break;const id='core-'+core.items.join('-');if(coreSeen.has(id))continue;
  if(base.unavailableCoreRoutes?.[index]||!keepsSourceCore(data,{...choiceSelection,laterIds:[]},base,core.items))continue;
  const preview=coreSelection(data,choiceSelection,core,index);if(!preview)continue;coreSeen.add(id);
  cores.push({id,index,confidence:confidence(core.samples),items:core.items.map(id=>data.items[id]),title:rule?.title||'同位置常用核心路线',why:rule?.why||'当前没有命中专门的对位装备取舍；保留常用核心或按实际局势比较其他路线。',cost:[rule?.cost||'当前三件来源不代表固定后期六件，核心与符文样本不是联合统计。',mechanism?.equipmentCondition,'选择核心会清除旧的后期装备计划。'].filter(Boolean).join(' '),source:{...core,kind:scoped?'OP.GG 所选对手核心':base.reference.source,patch:base.reference.patch,opponent:scoped?.opponent,samples:core.samples||0},selected:b.selectedCoreId===id&&b.loadoutId==='default'&&(!scoped||b.sourceOpponent===enemy.id),switchesLoadout:b.loadoutId!=='default',page:preview.build.runePage,priority:preview.build.priority,selection:preview.selection});
 }
 const skills=choices.skillChoices.filter(o=>o.source==='OP.GG').slice(0,3).map(o=>({...o,selected:b.selectedSkillId===o.id&&(!scoped||b.sourceOpponent===enemy.id),source:sourcePage(o,choices.reference),selection:{...choiceSelection,skillId:o.id}}));
 return {context,sourceScoped:!!scoped,sourceFilter:normalizeBuildSource(data.buildSource),sourcePatch:scoped?.patch,enemy:{id:enemy.id,name:enemy.name},champion:{id:champion.id,name:champion.name},role:selection.role,current:{page:b.runePage,runeName:b.selectedRune?.name,coreId:b.selectedCoreId,loadoutId:b.loadoutId,items:b.items.filter(item=>!item.tags?.includes("Boots")).slice(0,3),triggers:b.runePage?triggerNotes(b.runePage,data):[]},runes,cores,skills,
  patch:MATCHUP_PREPARATION_PATCH,reviewedAt:MATCHUP_PREPARATION_REVIEWED_AT,stale:data.patch!==MATCHUP_PREPARATION_PATCH,sourceUrl:base?.reference?.sourceUrl||null,
  sourceNote:scoped?`OP.GG 对 ${enemy.name} 的条件统计；每套完整符文、核心与加点各有自己的样本。用途和代价仍按机制整理，不代表统计最优、联合配置胜率或三人组合胜率，也不推断敌方实际分路。`:'取舍按英雄、装备和符文机制整理；完整页与核心取自当前英雄位置的数据。来源样本不是针对所选对手的样本，也不是符文与核心联合胜率。',sourceUrls:[`https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.version)}/data/zh_CN/champion/${enemy.id}.json`,`https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.version)}/data/zh_CN/runesReforged.json`,`https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.version)}/data/zh_CN/item.json`]};
}

export function selectMatchupPreparation({data,selection,enemyIds,targetId,publicContext,context,kind,id}={}){
 const model=matchupPreparation({data,selection,enemyIds,targetId,publicContext});
 if(!model||model.context!==context)throw Error('英雄、位置、对手或来源已变化，请重新比较配置');
 const choice=(kind==='rune'?model.runes:kind==='core'?model.cores:kind==='skill'?model.skills:[]).find(o=>o.id===id);
 if(!choice)throw Error('这套对手备选已变化，请重新比较');
 if(kind==='rune')return changeCompanionPlan(data,choice.selection,'rune',id);
 if(kind==='skill')return changeCompanionPlan(data,choice.selection,'skill',id);
 return changeCompanionPlan(data,choice.selection,'core',choice.index);
}
