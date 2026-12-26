import {getBuild,validCurrentHexReference} from './builds.mjs';
import {ownedAugmentIds} from './augment-equipment-impact.mjs';
import {equipmentRoute} from './route-profile.mjs';
import {configurationKey} from './configuration-key.mjs';
import {createItemSet} from './item-sets.mjs';
import {isCurrentHexData} from './hex-data-current.mjs';

const caches=new WeakMap();
const nameOf=(build,data)=>{
 if(build.sharedEquipment)return '队友共享';
 const named=build.loadoutOptions.find(option=>option.id===build.loadoutId)?.name;if(named)return named;
 if(build.selectedRune?.source==='个人自选')return '自选配置';
 if(!build.reference)return '机制默认';
 if(build.hexEquipmentPlan?.items.some(i=>i.signature))return '已选强化联动';
 if(build.sourceCoreChanged)return 'OP.GG · 来源路线已调整';
 if(build.sourceOpponent)return 'OP.GG · 对'+(data.champions.find(hero=>hero.id===build.sourceOpponent)?.name||build.sourceOpponent);
 if(build.selectedCoreIndex>0)return 'OP.GG · '+(data.items[build.reference.core[build.selectedCoreIndex]?.items[0]]?.name||'备选')+'路线';
 if(build.selectedRuneId&&build.selectedRuneId!==build.runeOptions[0]?.id)return (build.selectedRune?.source==='OP.GG'?'OP.GG · ':'常用出装 · ')+build.selectedRune.name;
 return 'OP.GG 常用';
};
// Each row is a complete, materialized preparation. Switching never merges a
// previous row's manual rune, item, spell or skill overrides into the next row.
export function configurationChoices(data,selection,currentBuild){
 if(currentBuild?.unavailable||selection.mode==='hex'&&!isCurrentHexData(data)&&!validCurrentHexReference(data.hexBuilds?.[selection.id],data.champions.find(hero=>hero.id===selection.id),data))return [];
 const owned=selection.mode==='hex'?ownedAugmentIds(selection):[];
 const hero=data.champions.find(value=>value.id===selection.id);if(!hero)return [];
 const base={...(owned.length?{ownedAugmentIds:owned}:{}),id:selection.id,role:selection.role,mode:selection.mode,...(selection.comboId?{comboId:selection.comboId,creativePlan:selection.creativePlan}:{})};
 const dependencies=[data.hexItemStats,data.items,data.runes,data.spells,data.builds,data.buildSources,data.catalog,data.catalogInfo,data.hexBuilds,data.augments,data.sources,data.patch,data.version,data.augmentVersion,data.augmentError];
 const key=JSON.stringify([configurationKey(base),owned,selection.readOnly===true,selection.localReference===true,data.flashSlot,data.clientFlashSlot,data.buildSource?.region,data.buildSource?.tier]);
 let cache=caches.get(data.champions);
 if(!cache||dependencies.some((value,index)=>value!==cache.dependencies[index])){cache={dependencies,values:new Map()};caches.set(data.champions,cache);}
 // Cache only the alternatives. Round information and overrides belong to
 // this call, even when the current equipment matches a cached alternative.
 const row=(id,s,build,name)=>({id,selection:s,build,name,fingerprint:JSON.stringify([build.runePage,build.summoners,createItemSet(hero,build,data),build.skillOrder,build.first,build.priority])});
 const current=currentBuild||getBuild(hero,base.role,data,selection);
 const active=row('current',selection,current,nameOf(current,data));
 const withCurrent=rows=>[active,...rows.filter(choice=>choice.fingerprint!==active.fingerprint)];
 if(cache.values.has(key))return withCurrent(cache.values.get(key));
 const standard={...base,loadoutId:'default',...(base.mode==='rift'?{coreAuto:true}:{})},ordinary=getBuild(hero,base.role,data,standard),rows=[],seen=new Set();
 const append=(id,s,build,name)=>{
  const choice=row(id,s,build,name);
  if(seen.has(choice.fingerprint))return;
  seen.add(choice.fingerprint);rows.push(choice);
 };
 append('default',standard,ordinary,nameOf(ordinary,data));
 for(const option of ordinary.loadoutOptions){const s={...base,loadoutId:option.id};append('loadout:'+option.id,s,getBuild(hero,base.role,data,s),(option.id===ordinary.combo?.preferred?'组合配置 · ':'')+option.name);}
 const represented=new Set([ordinary.routeProfile?.archetype]);
 const routes=(ordinary.reference?.core||[]).map((core,index)=>{
  const {archetype}=equipmentRoute({data,champion:hero.id,key:ordinary.key,items:core.items,support:ordinary.support});
  const distinct=!represented.has(archetype);
  represented.add(archetype);
  return {index,core,distinct};
 }).slice(1).sort((a,b)=>Number(b.distinct)-Number(a.distinct));
 for(const {index,core} of routes.slice(0,3)){
  const s={...standard,coreIndex:index,coreId:'core-'+core.items.join('-')};
  const build=getBuild(hero,base.role,data,s);append(s.coreId,s,build,build.sourceCoreChanged?'OP.GG · 来源路线已调整':'OP.GG · '+(data.items[core.items[0]]?.name||'路线')+'路线');
 }
 for(const rune of ordinary.runeOptions.filter(value=>value.source==='OP.GG').slice(0,5)){
  const s={...standard,runeId:rune.id};append('rune:'+rune.id,s,getBuild(hero,base.role,data,s),'OP.GG · '+rune.name);
 }
 cache.values.set(key,rows);if(cache.values.size>12)cache.values.delete(cache.values.keys().next().value);
 return withCurrent(rows);
}

// Avatar selection always starts with the ordinary role's source configuration.
export function heroClickSelection(data,context){
 if(context.mode!=='rift')return context;
 // A new avatar click is a fresh role default, not an adoption of a lineup's
 // saved runes/items or an earlier hero's manual overrides.
 return {id:context.id,role:context.role,mode:'rift',loadoutId:'default',coreIndex:0,coreAuto:true,conditions:[],...(context.readOnly?{readOnly:true}:{}),...(context.localReference?{localReference:true}:{})};
}
