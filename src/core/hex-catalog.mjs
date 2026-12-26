import baseline from './hex-pool-baseline.json' with {type:'json'};

const membership=new WeakMap();
function inCatalog(rows,augment){
 if(!Array.isArray(rows))return false;
 let entry=membership.get(rows);
 if(entry?.length!==rows.length){
  const index=new Map();
  for(const row of rows){
   if(!index.has(row.id))index.set(row.id,new Set());
   index.get(row.id).add(row.key);
  }
  entry={length:rows.length,index};membership.set(rows,entry);
 }
 return entry.index.get(augment.id)?.has(augment.key);
}

export function hexCatalogDisabled(data,augment){
 const source=`https://raw.communitydragon.org/${data.patch}/game/maps/modespecificdata/kiwi.bin.json`;
 if(!augment||data.augmentError||data.augmentVersion&&data.augmentVersion!==data.version||data.sources?.augmentDescriptions!==source)return false;
 if(!inCatalog(data.augments,augment))return false;
 if(typeof augment.catalogEnabled==='boolean')return augment.catalogEnabled===false;
 return baseline.patches[data.patch]?.disabled[augment.id]?.key===augment.key;
}
