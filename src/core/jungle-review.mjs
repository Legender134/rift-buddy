import {JUNGLE_PROFILES} from './jungle-plans.mjs';
import {additionalKits} from './jungle-kits.mjs';

export const JUNGLE_GUIDANCE_PATCH='16.24';
// Only these two editions have been checked. A numerically intermediate
// patch, a future build, or a stale local ability reference is not a review.
const previous='16.20';
const sourceVersion='16.24.1';
const noMana=new Set(['Aatrox','Belveth','Briar','DrMundo','RekSai','Rengar','Rumble','Shyvana','Viego','Zac']);
const transform=new Set(['Jayce','Nidalee','Elise']);
const scaling=new Set(['Nocturne','Diana','Fiddlesticks','Evelynn']);
const openings={
 LeeSin:'Q',Nocturne:'QE',Diana:'QE',Ivern:'QE',JarvanIV:'EQ',Vi:'Q',Sejuani:'QW',Poppy:'EQ',
 Kindred:'Q',Amumu:'QE',Maokai:'WQ',Nunu:'WE',Graves:'WE',Trundle:'WE',Lillia:'EQ',
};

const reviewed=new Map();
for(const [champion,p] of Object.entries({...JUNGLE_PROFILES,...additionalKits})){
 const farmUntilR=!!p.farmUntilR||scaling.has(champion)||p.style==='scale';
 const style=p.style||(champion==='Ivern'?'mark':p.routes?'duel':p.early?'early':farmUntilR?'scale':'farm');
 const url='https://ddragon.leagueoflegends.com/cdn/'+sourceVersion+'/data/zh_CN/champion/'+champion+'.json';
 reviewed.set(champion,{...p,style,farmUntilR,entry:p.entry??openings[champion]??'',
  early:p.early||style==='early'||style==='duel',resourceFree:noMana.has(champion),
  transformR:transform.has(champion),stances:champion==='Udyr',sources:[url,...(p.sources||[])]});
}
export const JUNGLE_SOURCES=Object.fromEntries(Array.from(reviewed,([id,p])=>[id,p.sources]));

function sameMechanic(a,b){
 if(!a?.name||a.name!==b?.name||typeof a.description!=='string'||typeof b.description!=='string'||!a.description)return false;
 if(a.description===b.description)return true;
 // championFull keeps markup. The compact snapshot and ability catalogue
 // remove tags and normalize whitespace.
 const plain=text=>text.replace(/<[^>]*>|&nbsp;|\s/g,'');
 return plain(a.description)===plain(b.description);
}

export function jungleReview(champion,patch,data){
 const legacy=patch===previous;
 const versioned=legacy||patch===JUNGLE_GUIDANCE_PATCH;
 const matching=!data||data.patch===patch&&(legacy||data.version===sourceVersion);
 const stale=!versioned||!matching;
 const legacyKit=Object.hasOwn(JUNGLE_PROFILES,champion)?JUNGLE_PROFILES[champion]:null;
 const profile=legacy?legacyKit:reviewed.get(champion);
 const rules={patch:legacy?previous:JUNGLE_GUIDANCE_PATCH,legacy,stale};
 if(stale||legacy)return {...rules,profile:stale?null:profile};
 const unchecked={...rules,profile:null,unchecked:true};
 if(!profile||!Array.isArray(data?.champions))return unchecked;
 const hero=data.champions.find(h=>h?.id===champion);
 const source=hero?.mechanicSource,spells=source?.spells,mirror=hero?.mechanics;
 const matched=!!source&&source.champion===champion&&source.patch===patch&&source.version===data.version&&
  source.dataDragonURL==='https://ddragon.leagueoflegends.com/cdn/'+sourceVersion+'/data/zh_CN/championFull.json'&&
  sameMechanic(source.passive,mirror?.passive)&&Array.isArray(mirror?.spells)&&mirror.spells.length===4&&
  Array.isArray(spells)&&spells.length===4&&spells.every((s,i)=>sameMechanic(s,mirror.spells[i])&&
   Number.isInteger(s.maxrank)&&s.maxrank>0&&s.maxrank<=6&&s.maxrank===mirror.spells[i].maxrank);
 if(!matched)return unchecked;
 const reference=data.abilityReference;
 const record=reference?.version===data.version&&reference.patch===patch&&Array.isArray(reference.champions)?
  reference.champions.find(c=>c?.id===champion):null;
 const ability=record?.source?.url===profile.sources[0]&&Array.isArray(record.abilities)?record:null;
 return {...rules,profile,spells,ability};
}

// Only use positive costs agreed by both local catalogues at learned ranks.
// Energy kits may restore energy between skills, so check just the opener.
// No cooldown, regeneration, recast, refund or current form is inferred.
export function entryCost(review,skills,resource){
 const {profile,spells,ability}=review;
 const unit=resource?.type==='ENERGY'?'能量':resource?.type==='MANA'?'法力':null;
 if(!unit||!profile?.entry||profile.transformR||ability?.resource!==unit)return null;
 const keys=resource.type==='ENERGY'?profile.entry[0]:profile.entry;
 let cost=0;
 for(const key of keys){
  const rank=skills?.[key],spell=spells?.['QWER'.indexOf(key)];
  const actual=ability.abilities.find(a=>a?.key===key);
  if(!spell||!Number.isInteger(rank)||rank<1||rank>spell.maxrank||!sameMechanic(spell,actual)||
   actual.maxRank!==spell.maxrank||!Array.isArray(actual.metrics)||!Array.isArray(spell.cost))return null;
  const base=spell.cost[rank-1],value=actual.metrics.find(m=>m?.label===unit+'消耗')?.values?.[rank-1];
  if(!Number.isFinite(base)||base<=0||base!==value)return null;
  cost+=base;
 }
 return {keys,cost,unit,short:resource.value<cost};
}
