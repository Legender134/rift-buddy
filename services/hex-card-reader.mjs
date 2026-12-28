import {readTitlePixels,readTitleStrip,titlePixels,titleStrip} from './hex-title-strips.mjs';
import {columnText,columnTitleHint,createTitleMatcher,titleExtensions} from './hex-title-matching.mjs';
import {recoverCardDescriptions} from './hex-card-description.mjs';
import {verifyTitleShapes,verifySmallTitles} from './hex-title-shapes.mjs';
import {alignCardRow,locateCardRow} from './hex-card-layout.mjs';
import {planIconSearch,searchIcons} from './hex-icon-search.mjs';

async function readRegion({image,cropX,cropY,cropW,cropH},width,worker){
 const resized=width===cropW?image:image.resize({width,quality:'best'});
 const size=resized.getSize();
 const sx=cropW/Math.max(1,size.width),sy=cropH/Math.max(1,size.height);
 let frame;
 if(worker.recognizeImage)frame=await worker.recognizeImage(resized);
 else if(worker.recognizeFrame)frame=await worker.recognizeFrame(resized.toPNG());
 else{
  const rows=await worker.recognizeLines(resized.toPNG());
  frame={rows,status:rows.length?'ok':'empty'};
 }
 return {
  status:frame.status,
  rows:frame.rows.map(l=>({text:l.text,x:cropX+l.x*sx,y:cropY+l.y*sy,width:l.width*sx,height:l.height*sy})),
 };
}

function readWideBand(band,worker){
 const {cropW}=band;
 const width=cropW>1680?1600:cropW<920?Math.min(1280,Math.round(cropW*1.35)):cropW;
 return readRegion(band,width,worker);
}

async function readTitles(band,worker,matcher,augments,options,stillCurrent,proposal){
 const {cropX,cropW,cropH}=band;
 const H=options.imageHeight;
 let focusRows;
 // Start with the normal title row at a readable scale. Preserve the full
 // original search range for custom HUD positions and inconclusive crops.
 if(worker.recognizeImage&&H>=480&&proposal){
  const h=Math.round(H*0.136);
  const y=Math.max(0,Math.min(cropH-h,Math.round(proposal.titleY-h*.44)-band.cropY));
  const focus=band.image.crop({x:0,y,width:cropW,height:h});
  const width=Math.round(Math.min(2520,cropW*2.4,cropW*1590/H));
  const frame=await readRegion({image:focus,cropX,cropY:band.cropY+y,cropW,cropH:h},width,worker);
  if(!stillCurrent())return null;
  if(frame.status!=='ok'&&frame.status!=='empty')return {status:frame.status};
  focusRows=frame.rows;
  const detected=matcher.detectAugmentOffersFromOcrLines(frame.rows,augments,options);
  if(detected.visible)return {status:frame.status,detected,focused:true,focusRows};
 }
 const frame=await readWideBand(band,worker);
 if(!stillCurrent())return null;
 return {status:frame.status,focusRows,wideRows:frame.rows,detected:matcher.detectAugmentOffersFromOcrLines(frame.rows,augments,options)};
}

async function inspect(image,plan,{inspectIcons,stillCurrent,matcher,getTemplates}){
 const result=await inspectIcons?.(image,plan);
 if(result||!stillCurrent())return result;
 const templates=await getTemplates();
 if(!stillCurrent())return null;
 const raw={...image.getSize(),format:'bgra',data:image.toBitmap()};
 return searchIcons(matcher,raw,templates,plan);
}

async function readMissing(image,specs,env,ocrStatus,rescue=false){
 const {worker,ocr,nativeImage,augments,stillCurrent}=env;
 const hits=new Map();
 if(!specs.length||ocrStatus==='no_language_pack'||worker?.engineInfo?.()?.engine===false)return hits;
 if(worker?.recognizeImage&&nativeImage?.createFromBitmap&&['ok','empty'].includes(ocrStatus)){
  const strip=titleStrip(image,specs,{rescue});
  if(!strip)return hits;
  const {width,height}=strip;
  const frame=await worker.recognizeImage(nativeImage.createFromBitmap(strip.buffer,{width,height}));
  if(stillCurrent()&&frame.status==='ok')return readTitleStrip(strip,frame.rows,augments);
 }else if(!rescue&&env.forceFallback&&ocrStatus==='unavailable'&&ocr?.recognizeCardTitlesWindows){
  // Only use the one-shot OS fallback if the persistent worker is unavailable.
  const {width:W,height:H}=image.getSize();
  const titles=specs.map(({titleRect:r})=>{
   const x=Math.max(0,Math.min(W-4,r.x)),y=Math.max(0,Math.min(H-4,r.y));
   return image.crop({x,y,width:Math.max(4,Math.min(W-x,r.width)),height:Math.max(4,Math.min(H-y,r.height))}).toPNG();
  });
  const texts=await ocr.recognizeCardTitlesWindows(titles);
  for(const [i,s] of specs.entries())if(texts[i])hits.set(s.slot,{text:texts[i],score:1});
 }
 return hits;
}

function recoverWideTitles(slots,geometry,alt,unresolved,{matcher,augments,preferIds}){
 if(!alt.visible||!alt.geometry||alt.slots.length!==slots.length)return;
 const tolerance=geometry.imageHeight*.04;
 if(Math.abs(geometry.titleY-alt.geometry.titleY)>tolerance||
    geometry.centersX.some((x,i)=>Math.abs(x-alt.geometry.centersX[i])>tolerance))return;
 if(!slots.some((slot,i)=>slot?.id&&slot.id===alt.slots[i]?.id))return;
 for(const {spec:{slot},icon} of unresolved){
  const hit=alt.slots[slot];
  if(slots[slot].id||!hit?.id||hit.ocrScore<.9||slots.some(s=>s?.id===hit.id))continue;
  if(!icon.candidates.some(c=>c.id===hit.id&&c.score>=.8&&icon.best.score-c.score<=.025))continue;
  const resolved=matcher.fuseCardRecognition(icon,hit.ocrText,augments,{preferIds});
  if(resolved.id===hit.id)slots[slot]=resolved;
 }
}

// Equipment shops and choice cards can both be laid out in three columns.
// Names such as 贪欲九头蛇 can also look like a clipped 升级：贪欲九头蛇.
// With fewer than two independent titles, require a matching card icon.
const itemNames=new WeakMap();
const label=name=>String(name||'').normalize('NFKC').replace(/[\s:·]/gu,'');
function needsCardEvidence(slots,items){
 let catalog=items&&typeof items==='object'?itemNames.get(items):null;
 if(!catalog&&items&&typeof items==='object'){
  const names=new Set(Object.values(items).map(i=>label(i?.name)).filter(Boolean));
  const prefixes=new Set();
  for(const name of names)if(name.length>3)prefixes.add(name.slice(0,-1));
  catalog={names,prefixes};
  itemNames.set(items,catalog);
 }
 let ordinary=0,overlap=0;
 for(const slot of slots){
  if(!slot?.id)continue;
  const name=label(slot.candidates?.find(c=>c.id===slot.id)?.name);
  const text=label(slot.ocrText);
  const clipped=slot.ocrScore<1&&catalog?.prefixes.has(text);
  if(catalog?.names.has(text)||catalog?.names.has(name)||clipped||name.startsWith('升级')&&!text.startsWith('升级'))overlap++;
  else ordinary++;
 }
 return overlap>0&&ordinary<2;
}

// Electron returns a copy on every toBitmap call. Reuse the title band
// for layout and native-scale OCR only within the lifetime of this read.
function shareBandPixels(band){
 const {image}=band;
 let pixels;
 return {...band,image:{
  getSize:()=>image.getSize(),crop:rect=>image.crop(rect),resize:size=>image.resize(size),
  toPNG:()=>image.toPNG(),toBitmap:()=>pixels??=image.toBitmap(),
 }};
}

// The first OCR layout already rejects duplicate IDs. Independent recovery
// passes and a manual correction can still put one ID into two columns.
// Preserve a single explicit correction or exact title. Never break a tie
// by column order, since the cursor is used to record the chosen card.
export function resolveDuplicateCards(slots,corrected=-1){
 for(let i=0;i<slots.length;i++){
  const id=slots[i]?.id;
  if(!id||!slots.some((s,j)=>j>i&&s?.id===id))continue;
  const same=slots.flatMap((s,j)=>s?.id===id?[j]:[]);
  const manual=same.filter(j=>slots[j].manualOverride);
  const exact=same.filter(j=>slots[j].ocrScore===1&&['ocr','icon+ocr'].includes(slots[j].method));
  const priority=manual.length?manual:exact;
  const keep=same.includes(corrected)?corrected:priority.length===1?priority[0]:-1;
  for(const j of same)if(j!==keep){
   const {name,manualOverride,...slot}=slots[j];
   slots[j]={...slot,id:null,method:'ambiguous',confidence:'low'};
  }
 }
}

function confirmedIcon(slot,verified){
 const candidates=[verified,...slot.candidates.filter(c=>c.id!==verified.id)].slice(0,4);
 return {...slot,id:verified.id,confidence:'medium',method:'icon',iconScore:verified.score,
  ocrScore:slot.id===verified.id?slot.ocrScore:null,candidates};
}

function confirmedTitle(slot,hit){
 const candidates=[hit,...slot.candidates.filter(c=>c.id!==hit.id)].slice(0,4);
 return {...slot,id:hit.id,confidence:hit.score>=.68?'high':'medium',method:'icon+title',candidates};
}

// A clipped prefix can leave a different valid name. Width and competing
// icons may veto that reading, but never identify the longer title alone.
function reviewShortTitle(slot,icon,extensions,image,rect,H,rows){
 // Conflicts keep the leading icon and the leading OCR hit in that order.
 const id=slot.id??(slot.method==='conflict'?slot.candidates[1]?.id:null);
 const family=extensions.get(id);
 if(!family||!slot.ocrText)return null;
 if(slot.ocrScore===1&&icon.verified?.id===id&&icon.best?.id===id)return null;
 const {short,ids}=family;
 const near=c=>icon.best.score-c.score<=.025;
 const longer=icon.best?.score>=.78&&icon.candidates.some(c=>ids.includes(c.id)&&near(c))&&
  !icon.candidates.some(c=>c.id===id&&near(c));
 // Scale the conservative single-line and wrapped bounds with the
 // game viewport. Ignore tall graphics touching the title crop edges.
 const region=readTitlePixels(image,rect);
 const tooWide=r=>r&&r.h<=.039*H&&r.w>H*(short.length+.75)*.027;
 const wrapped=region&&region.h>=H*.044&&region.top>1&&region.top+region.h<region.height-1&&
  region.w>H*short.length*.019&&slot.ocrScore!==1;
 if(!longer&&!tooWide(region)&&!wrapped)return null;
 const {verified}=icon;
 if(longer&&verified&&verified.id===icon.best.id&&ids.includes(verified.id)&&verified.score>=.82){
  // A separate OCR fragment may preserve the missing prefix.
  const seen=slot.ocrText+columnText(rows,rect);
  const extra=Array.from(seen).some(c=>
   /\p{Script=Han}/u.test(c)&&!short.includes(c)&&verified.name?.includes(c));
  const inset=Math.round(rect.height*.18);
  const center={...rect,y:rect.y+inset,height:rect.height-2*inset};
  if(extra||tooWide(region)||tooWide(titlePixels(image,center)))return {verified};
 }
 return {ids};
}

// This layer only reads the supplied frame. Game state, recording picks and
// publishing the overlay stay in the scanner, behind its context checks.
export async function readHexOffers(image,source,env){
 const {matcher,worker,augments,stillCurrent,preferIds,forceFallback,unchangedOffer}=env;
 const {width:W,height:H}=image.getSize();
 const band=worker?.recognizeImage?shareBandPixels(source):source;
 const proposal=worker?.recognizeImage?locateCardRow(band,W,H):null;
 let ocrStatus='unavailable',detected,focusRows,wideRows,focused=false;
 if(worker&&W>=320&&H>=200){
  try{
   const frame=await readTitles(band,worker,matcher,augments,{imageWidth:W,imageHeight:H,unchangedOffer},stillCurrent,proposal);
   if(!frame||!stillCurrent())return null;
   ocrStatus=frame.status;focused=!!frame.focused;focusRows=frame.focusRows;wideRows=frame.wideRows;
   detected=alignCardRow(frame.detected,proposal);
  }catch{if(!stillCurrent())return null;}
 }
 const noLanguage=ocrStatus==='no_language_pack'||worker?.engineInfo?.()?.engine===false;
 const ocrFailed=!noLanguage&&ocrStatus!=='ok'&&ocrStatus!=='empty';
 let {slots=[],geometry=null,visible=false}=detected||{};
 const fallback=!visible&&(forceFallback||noLanguage||ocrStatus==='unavailable'||proposal&&!ocrFailed);
 if(!fallback&&(!visible||!geometry))return {slots,geometry,visible,ocrFailed};
 const confirmRow=!fallback&&needsCardEvidence(slots,env.items);
 const extensions=titleExtensions(augments);
 const plan=planIconSearch(matcher,W,H,proposal,fallback?null:geometry,fallback?[]:slots,forceFallback,confirmRow,extensions);
 if(!fallback&&!plan.layouts[0].specs.length)return {slots,geometry,visible,ocrFailed};
 const readStrip=specs=>readMissing(image,specs.filter(s=>!slots[s.slot]?.id||slots[s.slot].ocrScore<.85),env,ocrStatus).catch(()=>new Map());
 // Once OCR has anchored the hand, image matching and the missing-title
 // strip can run concurrently. Never send OCR strings or preferences out.
 const [result,earlyHits]=await Promise.all([
  inspect(image,plan,env),fallback?null:readStrip(plan.layouts[0].specs),
 ]);
 if(!result||!stillCurrent())return null;
 if(result.layout<0)return {slots,geometry,visible,ocrFailed};
 const selected=plan.layouts[result.layout];
 if(fallback){
  geometry=selected.geometry;
  slots=Array(geometry.cardCount).fill(null);
  visible=true;
 }
 const hits=earlyHits??await readStrip(selected.specs);
 if(!stillCurrent())return null;
 const checks=[],small=[];
 for(const [i,spec] of selected.specs.entries()){
  const idx=spec.slot,prev=slots[idx],hit=hits.get(idx),icon=result.icons[i];
  const text=hit&&(!prev?.id||hit.score>prev.ocrScore)?hit.text:prev?.ocrText;
  slots[idx]=matcher.fuseCardRecognition(icon,text||'',augments,{preferIds});
  const current=slots[idx];
  if(current.method==='icon'||!current.id&&current.method!=='conflict'&&!current.ocrText){
   const {verified}=icon;
   if(verified)slots[idx]=confirmedIcon(current,verified);
   else if(current.method==='icon'){
    slots[idx]={...current,id:null,confidence:'low',method:'ambiguous'};
   }
  }
  const review=reviewShortTitle(slots[idx],icon,extensions,image,spec.titleRect,H,focusRows??wideRows);
  if(review){
   if(review.verified)slots[idx]=confirmedIcon(current,review.verified);
   else{
    slots[idx]={...current,id:null,confidence:'low',ocrScore:null,method:'ambiguous'};
    checks.push({spec,icon,extensions:review.ids});
   }
   continue;
  }
  if(slots[idx].id)continue;
  const hint=columnTitleHint(focusRows??wideRows,spec.titleRect,icon,augments);
  if((hint?.score>=.9||hint?.variant)&&current.method!=='conflict'&&!slots.some(s=>s?.id===hint.id)){
   const corroborated=matcher.fuseCardRecognition(icon,hint.text,augments,{preferIds});
   if(corroborated.id===hint.id){slots[idx]=corroborated;continue;}
  }
  checks.push({spec,icon,hint});
 }
 if(checks.length){
  const verified=await verifyTitleShapes(image,checks,env,small).catch(()=>new Map());
  if(!stillCurrent())return null;
  for(const [idx,hit] of verified){
   const slot=slots[idx];
   const check=checks.find(c=>c.spec.slot===idx);
   if(check?.extensions){
    if(!check.extensions.includes(hit.id)||hit.score<.62)continue;
   }else if(slot.method==='conflict'&&slot.ocrText&&slot.ocrText.normalize('NFKC')!==hit.name.normalize('NFKC')){
    // Rescue a dropped character only when both text comparisons agree
    // and that title is nearly tied for the best icon. Retain real conflicts.
    const text=createTitleMatcher(augments)(slot.ocrText);
    const icon=check?.icon;
    const near=icon?.candidates.some(c=>c.id===hit.id&&icon.best.score-c.score<=.025);
    if(!near||!text||text.ambiguous||text.id!==hit.id||text.score<.82||hit.score<.62)continue;
   }
   slots[idx]=confirmedTitle(slot,hit);
  }
 }
 // Only unresolved titles pay for a larger contrast-enhanced pass. Require
 // agreement on both identity and icon family for any non-exact OCR result.
 const unresolved=checks.filter(({spec,extensions})=>!extensions&&!slots[spec.slot].id&&slots[spec.slot].method!=='conflict');
 if(unresolved.length&&worker?.recognizeImage&&!noLanguage&&!ocrFailed){
  const retry=await readMissing(image,unresolved.map(c=>c.spec),env,ocrStatus,true).catch(()=>new Map());
  if(!stillCurrent())return null;
  for(const {spec,icon} of unresolved){
   const hit=retry.get(spec.slot);
   if(!hit||slots.some(s=>s?.id===hit.id))continue;
   const agrees=icon.candidates.some(c=>c.id===hit.id&&c.score>=.72&&icon.best.score-c.score<=.055);
   if(!agrees&&hit.score<1)continue;
   const resolved=matcher.fuseCardRecognition(icon,hit.text,augments,{preferIds});
   if(resolved.id===hit.id)slots[spec.slot]=resolved;
  }
 }
 // A clean title may be easier at the native scale than in the enlarged
 // focus band. Only revisit a real, unresolved text region, at most once.
 if(focused&&!confirmRow&&unresolved.some(({spec,icon})=>
  !slots[spec.slot].id&&icon.best?.score>=.8&&titlePixels(image,spec.titleRect))){
  const wide=await readWideBand(band,worker).catch(()=>null);
  if(!stillCurrent())return null;
  if(wide?.status==='ok'){
   wideRows=wide.rows;
   const alt=matcher.detectAugmentOffersFromOcrLines(wide.rows,augments,{imageWidth:W,imageHeight:H});
   recoverWideTitles(slots,geometry,alt,unresolved,env);
  }
 }
 // A contradictory short hit must not be retried as ordinary missing text.
 for(const check of checks)if(check.extensions&&!slots[check.spec.slot].id)unresolved.push(check);
 // Body text is a last resort for a nearly tied icon on an established
 // hand. Reuse existing OCR first, then at most one bounded crop.
 if(worker?.recognizeImage&&!ocrFailed&&!noLanguage&&unresolved.length){
  await recoverCardDescriptions({slots,geometry,augments,items:env.items,unresolved,wideRows,focusRows,requireIcons:confirmRow},async rect=>{
   const {cropX:x,cropY:y,cropW:width,cropH:height}=rect;
   const region={...rect,image:image.crop({x,y,width,height})};
   const body=await readRegion(region,rect.width,worker);
   return stillCurrent()&&body.status==='ok'?body.rows:null;
  }).catch(()=>{});
  if(!stillCurrent())return null;
 }
 if(small.length){
  const pending=small.filter(({slot})=>!slots[slot].id&&slots[slot].method!=='conflict');
  const extra=await verifySmallTitles(pending,env).catch(()=>new Map());
  if(!stillCurrent())return null;
  for(const [idx,hit] of extra){
   const allowed=checks.find(c=>c.spec.slot===idx)?.extensions;
   if(allowed&&!allowed.includes(hit.id))continue;
   if(!slots.some(s=>s?.id===hit.id))slots[idx]=confirmedTitle(slots[idx],hit);
  }
 }
 resolveDuplicateCards(slots);
 const unsupportedShop=(confirmRow||needsCardEvidence(slots,env.items))&&!result.icons.some(icon=>{
  const id=slots[icon.slot]?.id;
  return id&&(icon.verified?.id===id||icon.candidates.some(c=>c.id===id&&c.score>=.84&&icon.best.score-c.score<=.055));
 });
 // A single title or accidental texture in a manual screenshot is not a
 // confirmed hand. Keep corrections available without ranking guessed IDs.
 const solitary=fallback&&new Set(slots.map(slot=>slot?.id).filter(Boolean)).size<2&&
  slots.filter(s=>s.iconScore>=.72).length<2;
 if(unsupportedShop||solitary){
  visible=unchangedOffer?null:false;
  geometry=null;
  slots=slots.map(slot=>({...slot,id:null,confidence:'low'}));
 }
 const retryTitles=visible&&slots.some(slot=>!slot?.id)&&worker?.titlesPreparing?.()===true;
 return {slots,geometry,visible,ocrFailed,retryTitles};
}
