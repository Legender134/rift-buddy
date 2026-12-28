// Secondary evidence for a shared icon. Cache only locally rendered catalog
// glyphs, never pixels from a player's screen or OCR text from past frames.
import {measureTitle,readTitlePixels,titlePixels} from './hex-title-strips.mjs';

const COLUMNS=40,ROWS=12,MAX_TITLES=384;
const templates=new WeakMap();

function shape(region){
 if(!region)return null;
 const {gray,left,top,width,w,h}=region;
 // Distribute each source pixel across a small normalized grid. Centering
 // and unit normalization make tint and intensity largely immaterial.
 const cells=new Float32Array(COLUMNS*ROWS);
 for(let y=0;y<h;y++){
  const fy=(y+.5)*ROWS/h-.5,iy=Math.max(0,Math.floor(fy)),dy=Math.max(0,fy-iy);
  const row=iy*COLUMNS,nextRow=Math.min(ROWS-1,iy+1)*COLUMNS;
  for(let x=0;x<w;x++){
   const value=gray[(y+top)*width+left+x];
   if(!value)continue;
   const fx=(x+.5)*COLUMNS/w-.5,ix=Math.max(0,Math.floor(fx)),dx=Math.max(0,fx-ix);
   const next=Math.min(COLUMNS-1,ix+1);
   cells[row+ix]+=value*(1-dx)*(1-dy);
   cells[row+next]+=value*dx*(1-dy);
   cells[nextRow+ix]+=value*(1-dx)*dy;
   cells[nextRow+next]+=value*dx*dy;
  }
 }
 const mean=cells.reduce((sum,x)=>sum+x,0)/cells.length;
 let norm=0;
 for(let i=0;i<cells.length;i++){cells[i]-=mean;norm+=cells[i]*cells[i];}
 if(!norm)return null;
 const inv=1/Math.sqrt(norm);
 for(let i=0;i<cells.length;i++)cells[i]*=inv;
 return {cells,ratio:w/h,height:h};
}

function similarity(a,b){
 const delta=Math.abs(Math.log(a.ratio/b.ratio));
 if(delta>0.42)return -1;
 let dot=0;
 for(let i=0;i<a.cells.length;i++)dot+=a.cells[i]*b.cells[i];
 return dot-0.42*delta;
}

// Row boundaries mirror RenderTitles in the native helper. Older workers
// keep the ordinary two-row atlas and decline the optional second pass.
const NORMAL=[0,64,128],COMPACT=[0,40,80,104,128,152,176,200,224,252];
const FINE=[0,24,48,72,96,120,144,168,192];
const FAINT={floor:42,gain:2.5,gap:2,glyph:24};
async function loadNames(queries,{worker,nativeImage,stillCurrent,diagnosticOnly},rows){
 let tables=templates.get(worker);
 if(!tables){tables={normal:new Map(),compact:new Map(),fine:new Map()};templates.set(worker,tables);}
 const compact=rows===COMPACT,fine=rows===FINE;
 const cache=fine?tables.fine:compact?tables.compact:tables.normal;
 const stride=rows.at(-1),names=queries.flatMap(q=>q.candidates.map(c=>c.name));
 // Similar widths reduce blank pixels and PNG work in each batch.
 const pending=[...new Set(names)].filter(name=>!cache.has(name)).sort((a,b)=>a.length-b.length);
 for(let i=0;i<pending.length;i+=8){
  const batch=pending.slice(i,i+8);
  const png=await worker.renderTitles(batch,fine?{fine:true}:{compact,wait:!!diagnosticOnly&&!compact&&i===0});
  if(!png||!stillCurrent())break;
  const image=nativeImage.createFromBuffer(png);
  const {width,height}=image.getSize();
  if(!width||width>560||height!==stride*batch.length)break;
  const pixels=image.toBitmap();
  if(pixels.length!==width*height*4)break;
  for(const [index,name] of batch.entries()){
   const variants=[];
   for(let j=1;j<rows.length;j++){
    const y=index*stride+rows[j-1],height=rows[j]-rows[j-1];
    const row=pixels.subarray(y*width*4,(y+height)*width*4);
    const sample=shape(measureTitle(row,width,height));
    if(sample)variants.push(sample);
   }
   if(cache.size>=MAX_TITLES)cache.delete(cache.keys().next().value);
   cache.set(name,variants);
  }
 }
 return cache;
}

function choose({candidates,peak,samples,hint},normal,compact,fine){
 if(!samples.length||candidates.some(c=>!normal.get(c.name)?.length))return null;
 const ranked=candidates.map(({id,name,score})=>{
  let best=-1;
  for(const atlas of [normal,compact,fine]){
   for(const template of atlas?.get(name)||[]){
    for(const sample of samples)best=Math.max(best,similarity(sample,template));
   }
  }
  return {id,name,score:best-Math.max(0,peak-score-.035)*2};
 }).sort((a,b)=>b.score-a.score);
 // Require absolute support as well as separation. The second pass tests
 // more variants, so it needs stronger evidence than the ordinary atlas.
 const margin=ranked[0].score-(ranked[1]?.score??-1);
 const corroborated=peak>=.85&&margin>=.20;
 const threshold=compact&&!corroborated ? .62 : .57;
 const first=ranked[0];
 if(fine){
  const icon=candidates.find(c=>c.id===first.id);
  return first.score>=.65&&margin>=.15&&peak-icon.score<=.025?first:null;
 }
 if(first.score>=threshold&&margin>=.10)return first;
 if(compact&&hint?.id===first.id&&peak>=.90){
  if(first.score>=.49&&margin>=.15||first.score>=.65&&margin>=.055)return first;
 }
 return null;
}

function faintTitle(image,rect){
 // A low icon can touch the top of the title rectangle. Inspect the
 // central text band separately without moving the inferred card slot.
 const inset=Math.round(rect.height*.18);
 return shape(titlePixels(image,{...rect,y:rect.y+inset,height:rect.height-2*inset},FAINT));
}

export async function verifyTitleShapes(image,checks,env,small=[]){
 const {nativeImage,worker,stillCurrent}=env;
 const matches=new Map();
 if(!worker?.renderTitles||!nativeImage?.createFromBuffer)return matches;
 const queries=[];
 for(const {spec,icon,hint} of checks){
  if(!(icon.best?.score>=.72))continue;
  const candidates=icon.candidates.filter(c=>icon.best.score-c.score<=.08&&c.name?.trim()&&c.name.length<=16);
  if(!candidates.length)continue;
  const raw=readTitlePixels(image,spec.titleRect);
  const sample=shape(raw);
  // Do not start font discovery or wait for a dictionary on a covered
  // title. Preserve the stronger threshold for a faint-only match.
  const faint=sample?null:faintTitle(image,spec.titleRect);
  if(!sample&&!faint)continue;
  queries.push({slot:spec.slot,rect:spec.titleRect,hint,faint,samples:sample?[sample]:[],candidates,peak:icon.best.score});
 }
 if(!queries.length)return matches;
 const normal=await loadNames(queries,env,NORMAL);
 if(!stillCurrent())return matches;
 const remaining=[];
 for(const query of queries){
  const hit=choose(query,normal);
  if(hit){matches.set(query.slot,hit);continue;}
  const faint=query.faint||faintTitle(image,query.rect);
  if(faint){
   query.samples.push(faint);
   const focused=choose(query,normal);
   if(focused&&focused.score>=.62){matches.set(query.slot,focused);continue;}
  }
  if(query.samples.length)remaining.push(query);
 }
 if(!remaining.length||worker.titlesPreparing?.())return matches;
 const compact=await loadNames(remaining,env,COMPACT);
 if(!stillCurrent())return matches;
 for(const query of remaining){
  const hit=choose(query,normal,compact);
  if(hit)matches.set(query.slot,hit);
  else if(query.peak>=.87&&query.samples.some(s=>s.height<=18))small.push(query);
 }
 return matches;
}

// Defer the extra atlas until the original OCR strip and body pass have
// finished. Removing a column early changes the raster seen by its neighbors.
export async function verifySmallTitles(queries,env){
 const matches=new Map(),tables=templates.get(env.worker);
 if(!queries.length||!tables)return matches;
 const fine=await loadNames(queries,env,FINE);
 if(!env.stillCurrent())return matches;
 for(const query of queries){
  if(!query.candidates.every(c=>fine.get(c.name)?.length))continue;
  const hit=choose(query,tables.normal,tables.compact,fine);
  if(hit)matches.set(query.slot,hit);
 }
 return matches;
}
