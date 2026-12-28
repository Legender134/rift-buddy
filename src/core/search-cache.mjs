// Search explores far more teams than it displays. Memoize scalar scores only;
// retaining every team's analysis and play instructions grows the worker heap
// by hundreds of MB in a wide draft. Eviction changes work, never scoring.
export function rememberSearchValue(cache,key,value,limit){
 // Starting a new Map iterator for every eviction repeatedly walks the
 // deleted prefix. Retire a small FIFO batch on overflow instead.
 if(cache.size>=limit&&!cache.has(key)){
  const keep=limit-Math.ceil(limit/16);
  for(const oldest of cache.keys()){
   cache.delete(oldest);
   if(cache.size<=keep)break;
  }
 }
 cache.set(key,value);
}
