'use strict';

function projectRendererData(data) {
 if (!data || typeof data !== 'object') return data;
 // Renderer data state (`src/renderer-data-state.mjs`) always derives `builds`
 // deterministically from `buildSources` + `buildSource` via `selectBuildSource`.
 // Omitting the redundant `builds` projection avoids serializing a duplicate
 // multi-megabyte map when `buildSources` is already carried in the snapshot.
 if (data.buildSources && Object.keys(data.buildSources).length > 0 && Object.hasOwn(data, 'builds')) {
  const {builds: _omitted, ...projected} = data;
  return projected;
 }
 return data;
}

// Large game tables are JSON documents. Sending them as individual strings
// avoids a second property-by-property walk through the context bridge.
// The client, user settings, room and account state never enter this path.
const gameTables=['hexBuilds','buildSources','opponentBuildSources','champions','items','augments','runes','spells','patchNotes',
 'pairStatistics','catalog','catalogInfo','rankings','abilityReference','historicalAbilityReference','spellbook',
 'communityHexRoutes','hexRankings','hexItemStats','communityRadar','hexStatistics','imageOverrides'];

function gameValue(value,depth=0){
 if(value===null||typeof value==='string'||typeof value==='boolean')return true;
 if(typeof value==='number')return Number.isFinite(value)&&!Object.is(value,-0);
 if(depth>=64||typeof value!=='object'||typeof value.toJSON==='function')return false;
 if(Array.isArray(value)){
  if(Object.keys(value).length!==value.length)return false;
  for(let i=0;i<value.length;i++)if(!gameValue(value[i],depth+1))return false;
  return true;
 }
 const proto=Object.getPrototypeOf(value);
 if(proto!==Object.prototype&&proto!==null)return false;
 for(const key of Object.keys(value))if(!gameValue(value[key],depth+1))return false;
 return true;
}

// Capture the revision and table references in the same turn. A replacement
// while yielding gets one fresh ordinary snapshot, never a mix of revisions
// or an unbounded retry loop during a feed update.
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
const ordinary=({data,revision})=>({data:projectRendererData(data),revision});
async function rendererSnapshot(read,format,{turn=nextTurn,budgetMs=10}={}){
 const initial=read();
 if(format!=='game-json')return ordinary(initial);
 const {revision}=initial,data={...projectRendererData(initial.data)},jsonFields=[];
 let start=performance.now();
 for(const name of gameTables){
  const value=data[name];
  if(!value||typeof value!=='object')continue;
  try{
   if(gameValue(value)){
    data[name]=JSON.stringify(value);
    jsonFields.push(name);
   }
  }catch{} // Unusual nesting or a cycle can still cross via structured clone.
  if(performance.now()-start>=budgetMs){
   await turn();
   const latest=read();
   if(latest.data!==initial.data||latest.revision!==revision)return ordinary(latest);
   start=performance.now();
  }
 }
 return {data,jsonFields,revision};
}

module.exports = {projectRendererData, rendererSnapshot};
