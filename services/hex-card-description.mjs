// Some cards share the same icon down to the last pixel. A readable effect
// below a damaged title can distinguish them. Never use numbers (patches,
// scaling and player stats change them) or use body text to locate a hand.
const letters=value=>String(value??'').slice(0,768)
 .replace(/[^\p{Script=Han}]/gu,'').replaceAll('氵去','法').replaceAll('亻尔','你');
const indexByCatalog=new WeakMap();

// Some shop effects and augment descriptions share entire sentences.
// With a single damaged character, at least one half is still exact.
const itemIndexes=new WeakMap();

function matchAt(source,start,text){
 let i=0;
 while(i<text.length&&source[start+i]===text[i])i++;
 if(i===text.length)return true;
 const rest=text.slice(i+1);
 return source.startsWith(rest,start+i)||source.startsWith(rest,start+i+1)||
  source.startsWith(text.slice(i),start+i+1);
}

function itemPassage(text,items,effect){
 if(!items||typeof items!=='object')return false;
 let source=itemIndexes.get(items);
 if(source===undefined){
  // A new game data generation replaces the items object.
  // Two separators prevent one edit from joining different items.
  source=Object.values(items).map(row=>letters(row?.description)).join('\n\n');
  itemIndexes.set(items,source);
 }
 if(source.includes(text))return true;
 // An exact augment fragment outweighs an approximate item match.
 if(effect.includes(text))return false;
 const half=text.length>>1;
 for(const offset of [0,half]){
  const anchor=offset?text.slice(half):text.slice(0,half);
  for(let i=source.indexOf(anchor);i>=0;i=source.indexOf(anchor,i+1)){
   // Only an edit before the anchor can shift the start.
   const start=i-offset;
   if(matchAt(source,start,text))return true;
   if(offset&&(matchAt(source,start+1,text)||matchAt(source,start-1,text)))return true;
  }
 }
 return false;
}


// Match a skill binding only when the brackets and the entire effect survive.
// Numbers vary by patch and level. Similar letters and missing keys stay unknown.
function keyedEffect(value){
 const raw=String(value??'').slice(0,768).normalize('NFKC').toUpperCase().replace(/\s/gu,'');
 if(!/[【〖〔\[(][QWER][】〗〕\])]技能/u.test(raw))return '';
 return raw.replace(/[^\p{Script=Han}A-Z]/gu,'').replaceAll('氵台','治').replaceAll('扌支','技');
}

function effectIndex(augments){
 const old=indexByCatalog.get(augments);
 if(old&&old.snapshot.length===augments.length&&augments.every((a,i)=>
  old.snapshot[i].id===a?.id&&old.snapshot[i].description===a?.description))return old;
 const phrases=new Map(),pairs=new Map(),skills=new Map();
 const snapshot=augments.map(a=>{
  const id=a?.id,description=a?.description;
  const text=letters(description);
  const key=keyedEffect(description);
  if(key)skills.set(key,skills.has(key)?null:id);
  for(let i=0;i<text.length-1;i++){
   const pair=text.slice(i,i+2);
   if(!pairs.has(pair))pairs.set(pair,new Set());
   pairs.get(pair).add(id);
  }
  for(let i=0;i<=text.length-4;i++){
   const phrase=text.slice(i,i+4);
   if(!phrases.has(phrase))phrases.set(phrase,id);
   else if(phrases.get(phrase)!==id)phrases.set(phrase,null);
  }
  return {id,description,text};
 });
 const index={snapshot,phrases,pairs,skills};
 indexByCatalog.set(augments,index);
 return index;
}

// Fragments from neighboring lines can contribute the right words in reverse
// order. The leading effect must still beat the runner-up when its bigrams
// are read in sequence. Keep only one row of the common-subsequence table.
function leadsInOrder(reference,observed,runnerUp){
 const matches=new Uint8Array(observed.length+1);
 for(let i=1;i<reference.length;i++){
  const pair=reference.slice(i-1,i+1);
  let previous=0;
  for(let j=1;j<matches.length;j++){
   const old=matches[j];
   matches[j]=pair===observed[j-1]?previous+1:Math.max(old,matches[j-1]);
   previous=old;
  }
  if(matches[observed.length]>runnerUp)return true;
 }
 return false;
}

// At small HUD scales a damaged glyph can erase four overlapping runs.
// Score distinct adjacent pairs against every effect, including alternatives
// outside the icon family. Repetition never adds evidence.
function partialEffect(text,pairs,snapshot){
 if(text.length<10||text.length>160)return null;
 const counts=new Map(),seen=new Set();
 for(let i=0;i<text.length-1;i++){
  const pair=text.slice(i,i+2);
  if(seen.has(pair))continue;
  seen.add(pair);
  for(const id of pairs.get(pair)||[])counts.set(id,(counts.get(id)||0)+1);
 }
 const [[id,count]=[],second]=[...counts].sort((a,b)=>b[1]-a[1]);
 if(!id||count<Math.max(6,text.length*.4)||count-(second?.[1]||0)<3)return null;
 if(second&&!leadsInOrder(snapshot.find(row=>row.id===id).text,[...seen],second[1]))return null;
 return id;
}

export function matchCardDescription(rows,{centersX,spacing,titleY,imageHeight:H},slot,icon,augments,items){
 if(!rows?.length||!(icon.best?.score>=.85))return null;
 const center=centersX[slot];
 const lines=rows.filter(r=>{
  const dy=(r.y+r.height/2-titleY)/H;
  return dy>=.036&&dy<=.176&&r.height>=.006*H&&r.height<=.033*H&&
   Math.abs(r.x+r.width/2-center)<=spacing*.28&&r.x>=center-spacing*.51&&r.x+r.width<=center+spacing*.51;
 });
 if(!lines.length||lines.length>9)return null;
 const body=lines.sort((a,b)=>Math.abs(a.y-b.y)>.006*H?a.y-b.y:a.x-b.x).map(l=>l.text).join('');
 const text=letters(body);
 if(text.length<8)return null;
 const {phrases,snapshot,pairs,skills}=effectIndex(augments);
 const candidate=id=>{
  const index=id?augments.findIndex(a=>a?.id===id):-1;
  if(index<0||augments[index].catalogEnabled===false||!augments[index].name?.trim())return null;
  const credible=icon.candidates.find(c=>c.id===id&&icon.best.score-c.score<=.005);
  return credible&&!itemPassage(text,items,snapshot[index].text)?credible:null;
 };
 const key=skills.size&&keyedEffect(body);
 if(key)return candidate(skills.get(key));
 const votes=new Map(),seen=new Set();
 for(let i=0;i<=text.length-4;i++){
  const phrase=text.slice(i,i+4),id=phrases.get(phrase);
  if(!id||seen.has(phrase))continue;
  seen.add(phrase);
  votes.set(id,(votes.get(id)||0)+1);
 }
 // Require several distinct four-character runs unique to a single entry
 // across the whole catalog, not just the visually similar candidates.
 const [[owner,count]=[],second]=[...votes].sort((a,b)=>b[1]-a[1]);
 if(second&&second[1]>1)return null;
 let id=owner;
 if(!owner||count<4||count<text.length*.22){
  // An entire sentence can be unique even when none of its four-character
  // runs are. Never use that shortcut for a missing skill letter or a prefix.
  const exact=text.length>=9&&snapshot.find(a=>a.text===text);
  if(exact&&(owner===exact.id||!owner&&!/[a-z]/iu.test((body+exact.description).normalize('NFKC')))&&
   !snapshot.some(a=>a.id!==exact.id&&a.text.includes(text)))id=exact.id;
  else{
   id=partialEffect(text,pairs,snapshot);
   if(!id||owner&&owner!==id)return null;
  }
 }
 return candidate(id);
}

export function effectRegion({centersX,spacing,titleY,imageWidth:W,imageHeight:H},pending){
 const centers=pending.map(({spec})=>centersX[spec.slot]);
 const cropX=Math.max(0,Math.round(Math.min(...centers)-spacing*.47));
 const cropY=Math.max(0,Math.round(titleY+H*.032));
 const cropW=Math.min(W,Math.round(Math.max(...centers)+spacing*.47))-cropX;
 const cropH=Math.min(H-cropY,Math.round(H*.15));
 if(cropW<16||cropH<12||cropW*cropH>2048*1024)return null;
 return {cropX,cropY,cropW,cropH,width:Math.round(Math.min(2048,cropW*2.8,cropW*1690/H))};
}

export async function recoverCardDescriptions({slots,geometry,augments,items,unresolved,wideRows,focusRows,requireIcons=false},read){
 // Item names can also be augment titles. In that case both anchors must
 // have strong, independent icon and text evidence before reading a third.
 const anchors=slots.filter(s=>s?.id&&(requireIcons?
  s.method==='icon+ocr'&&s.iconScore>=.9&&s.ocrScore>=.9:
  s.ocrScore>=.8||s.method==='icon+title'));
 if(anchors.length<2||!anchors.some(s=>s.id!==anchors[0].id))return;
 const pending=[];
 const recover=(rows,{spec:{slot},icon,extensions})=>{
  const hit=matchCardDescription(rows,geometry,slot,icon,augments,items);
  if(!hit||extensions&&!extensions.includes(hit.id)||slots.some(s=>s?.id===hit.id))return false;
  const candidates=[hit,...slots[slot].candidates.filter(c=>c.id!==hit.id)].slice(0,4);
  slots[slot]={...slots[slot],id:hit.id,confidence:'medium',method:'icon+description',candidates};
  return true;
 };
 for(const check of unresolved){
  const {spec,icon}=check;
  if(slots[spec.slot].id||!(icon.best?.score>=.85))continue;
  if(icon.candidates.filter(c=>icon.best.score-c.score<=.005).length<2)continue;
  if(!recover(wideRows,check)&&!recover(focusRows,check))pending.push(check);
 }
 const rect=pending.length&&effectRegion(geometry,pending);
 if(!rect)return;
 const rows=await read(rect);
 if(rows)for(const check of pending)recover(rows,check);
}
