import {getBuild,validateRunePage} from './builds.mjs';
import {confidence,coreFits,coreRules,currentRuneRule,runeRules} from './matchup-rules.mjs';
import {publicPressures} from './matchup-pressures.mjs';
import {equipmentRoute,fixedEngine} from './route-profile.mjs';
import {adaptEquipment} from './adaptive-build.mjs';

// Build this table once for the public draft. User and source choices are
// then evaluated on exactly the same threats. No enemy purchase is inferred.
function pressureTable(rules,role,threats){
 const total=threats.reduce((sum,row)=>sum+row.weight,0);
 const active=rules.filter(rule=>!rule.role||rule.role===role);
 const table=threats.map(enemy=>({
  enemy,rules:active.filter(rule=>rule.tags.some(tag=>enemy.tags.has(tag))),
 }));
 return eligible=>{
  const hits=[];
  let sum=0,peak=0;
  for(const {enemy,rules} of table){
   let first=null,next=0;
   for(const rule of rules){
    if(!eligible(rule))continue;
    if(!first||rule.score>first.score){
     next=first?.score||0;
     first=rule;
    }else next=Math.max(next,rule.score);
   }
   if(!first)continue;
   // Secondary effects can support a page, not multiply its importance.
   // Combine coverage across opponents with the most relevant single risk.
   const strength=(first.score+.2*next)*(.7+.3*enemy.lane);
   sum+=strength*enemy.weight;
   peak=Math.max(peak,strength);
   hits.push({enemy:enemy.champion,rule:first,weight:strength*enemy.weight});
  }
  return {hits,score:.7*sum/total+.3*peak};
 };
}

const evidence=samples=>(.65+.35*confidence(samples))*samples/(samples+4);
function describe({option,hits},fields){
 hits.sort((a,b)=>b.weight-a.weight||a.enemy.localeCompare(b.enemy));
 return {...fields,samples:option.samples,confidence:confidence(option.samples),name:hits[0].rule.title,
  hits:hits.map(({enemy,rule})=>({enemy,why:rule.why,cost:rule.cost,title:rule.title}))};
}
function better(a,b){
 return !b||a.score>b.score||a.score===b.score&&a.option.samples>b.option.samples;
}

function runeAdvice(data,selection,build,threats){
 const relevant=runeRules.filter(rule=>currentRuneRule(data,rule));
 const evaluate=pressureTable(relevant,selection.role,threats);
 const current=build.runePage.selectedPerkIds;
 const baseline=evaluate(rule=>current.includes(rule.perk));
 let best=null;
 for(const option of build.runeOptions){
  if(option.source!=='OP.GG'||option.id===build.selectedRuneId||!(option.samples>0)||
     option.patch&&option.patch!==data.patch||!validateRunePage(option.page,data.runes))continue;
  const ids=option.page.selectedPerkIds;
  const match=evaluate(rule=>ids.includes(rule.perk));
  const switched=ids[0]!==current[0];
  const keyBenefit=match.hits.some(hit=>hit.rule.perk===ids[0]);
  // Do not replace the player's keystone just to gain a small secondary rune.
  if(switched&&!keyBenefit&&match.score<8)continue;
  const cost=switched?(keyBenefit?1:2.5):0;
  const score=match.score*evidence(option.samples)-cost;
  const row={...match,score,option};
  if(score>baseline.score+2&&better(row,best))best=row;
 }
 if(!best)return null;
 const {id,page}=best.option;
 return describe(best,{kind:'rune',id,page,previous:current,fields:{runeId:id,customRunePage:undefined}});
}

// For a complete source triple without personal late items the same pure
// condition resolver used by getBuild is sufficient. Avoid constructing all
// pages, skill orders and item explanations just to reject an altered core.
export function keepsSourceCore(data,selection,build,items,routeProfile){
 if(!selection.conditions?.length||build?.reference?.laterBasis!=='all-orders'||
    selection.laterIds?.length||build.loadoutId!=='default')return true;
 const {sequence}=adaptEquipment({items,boots:build.boots,key:build.key,champion:selection.id,
  conditions:selection.conditions,support:build.support,lockedIds:selection.lockedIds,
  bootsSelected:!!build.selectedBootsId,sourceCombination:true,routeProfile,data});
 return items.every(id=>sequence.includes(id));
}

function coreAdvice(data,selection,build,threats){
 const evaluate=pressureTable(coreRules,selection.role,threats);
 const selected=build.reference.core[build.selectedCoreIndex];
 if(!selected)return null;
 const shown=build.items.map(item=>Number(item.id));
 const current=selected.items.filter(id=>shown.includes(id));
 const baseline=evaluate(rule=>coreFits(data,current,rule));
 const later=(selection.laterIds||[]).map(Number);
 const pinned=[...(selection.lockedIds||[]),...later].map(Number).filter(id=>shown.includes(id));
 const preserve=current.filter(id=>fixedEngine(id,build.routeProfile));
 const personal=pinned.length||later.length||selection.bootsId||
  selection.conditions?.length&&build.reference.laterBasis!=='all-orders';
 const rows=[];
 for(const [index,option] of build.reference.core.entries()){
  if(index===build.selectedCoreIndex||build.unavailableCoreRoutes?.[index]||!(option.samples>0))continue;
  const {items}=option;
  const match=evaluate(rule=>coreFits(data,items,rule));
  const score=match.score*evidence(option.samples);
  if(score<=baseline.score+2||!preserve.every(id=>items.includes(id))||later.some(id=>items.includes(id)))continue;
  const shared=current.filter(id=>items.includes(id)).length;
  if(current.length&&shared===0)continue;
  const profile=equipmentRoute({items,key:build.key,champion:selection.id,data,support:build.support});
  if(profile.kind!==build.routeProfile.kind||
     profile.archetype!==build.routeProfile.archetype&&(selection.coreId||selection.coreIndex>0||profile.kind==='physical'))continue;
  const cost=Math.max(0,current.length-shared-1)+(profile.archetype!==build.routeProfile.archetype?1:0);
  if(score-cost<=baseline.score+2)continue;
  rows.push({...match,score:score-cost,option,index,profile});
 }
 rows.sort((a,b)=>b.score-a.score||b.option.samples-a.option.samples||a.index-b.index);
 for(const row of rows){
  const {items}=row.option,id='core-'+items.join('-');
  const fields={coreId:id,coreIndex:row.index,coreAuto:undefined};
  // Conditions may silently replace a member of the suggested triple. Only
  // show a preview if applying just these fields produces the advertised core
  // while preserving the rest of the user's actual equipment.
  if(!keepsSourceCore(data,selection,build,items,row.profile))continue;
  if(personal){
   const preview=getBuild(data.champions.find(c=>c.id===selection.id),selection.role,data,{...selection,...fields});
   if(preview.selectedCoreId!==id||preview.sourceCoreChanged||selection.bootsId&&preview.boots!==build.boots||
      !pinned.every(p=>preview.items.some(item=>Number(item.id)===p)))continue;
  }
  return describe(row,{kind:'core',id,items,previous:current,fields});
 }
 return null;
}

// Preview only, with no saved-configuration or client side effects.
export function contextualPreparationChoices({data,selection,build,enemies=[]}={}){
 if(!build?.reference||!build.runePage||build.reference.patch!==data.patch||build.loadoutId!=='default'||
    selection.sharedEquipment||selection.readOnly||selection.mode!=='rift')return [];
 const threats=publicPressures(data,enemies,selection.role);
 if(!threats.length||build.sourceOpponent&&!threats.some(row=>row.champion===build.sourceOpponent))return [];
 return [runeAdvice(data,selection,build,threats),coreAdvice(data,selection,build,threats)].filter(Boolean);
}
