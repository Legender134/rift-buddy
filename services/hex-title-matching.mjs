const normalizeName=text=>String(text||'').toLowerCase().replace(/[\s·•:：\-—_'"“”‘’()（）\[\]【】,.，。!?！？]/g,'');
function levenshteinSimilarity(a,b){
 const aLen=a.length,bLen=b.length;
 const row=new Uint16Array(bLen+1);
 for(let j=0;j<=bLen;j++)row[j]=j;
 for(let i=1;i<=aLen;i++){
  const ca=a.charCodeAt(i-1);
  let diagonal=row[0];
  row[0]=i;
  for(let j=1;j<=bLen;j++){
   const above=row[j];
   const sub=diagonal+(ca!==b.charCodeAt(j-1)?1:0);
   let best=above+1;
   if(row[j-1]+1<best)best=row[j-1]+1;
   if(sub<best)best=sub;
   row[j]=best;
   diagonal=above;
  }
 }
 return 1-row[bLen]/Math.max(aLen,bLen);
}

function diceSimilarity(a,b){
 if(a===b)return 1;
 const aLen=a.length,bLen=b.length;
 const minLen=aLen<bLen?aLen:bLen,maxLen=aLen<bLen?bLen:aLen;
 if(minLen<2)return 0;
 const ratio=minLen/maxLen;
 // A short title embedded in a longer OCR line may be a different tier.
 // Keep the prefix rescue for clipped text, without overriding a closer
 // edit match to the complete line.
 if(ratio>=.65&&(a.includes(b)||b.includes(a)))return Math.min(.96,ratio+(aLen>bLen ? .08 : .25));
 const grams=new Map();
 for(let i=0;i<aLen-1;i++){const g=(a.charCodeAt(i)<<16)|a.charCodeAt(i+1);grams.set(g,(grams.get(g)||0)+1);}
 let overlap=0;
 for(let i=0;i<bLen-1;i++){const g=(b.charCodeAt(i)<<16)|b.charCodeAt(i+1);const c=grams.get(g)||0;if(c>0){overlap++;grams.set(g,c-1);}}
 const dice=(2*overlap)/(aLen+bLen-2);
 return minLen>=3&&maxLen-minLen<=2?Math.max(dice,levenshteinSimilarity(a,b)*0.94):dice;
}

// Keep punctuation for disambiguation. Some live titles are identical after
// punctuation removal, including two different "罪恶快感" augments.
const literal=text=>String(text??'').normalize('NFKC').toLowerCase().replace(/[\s'"“”‘’\[\]【】]/gu,'');
const indexes=new WeakMap();
const empty=[];

function titleIndex(augments){
 const rows=Array.isArray(augments)?augments:empty;
 const cached=indexes.get(rows);
 if(cached&&rows.length===cached.snapshot.length&&rows.every((a,i)=>{
  const prev=cached.snapshot[i];
  return prev?.id===a?.id&&prev?.name===a?.name&&prev?.enabled===(a?.catalogEnabled!==false);
 }))return cached;

 const index={snapshot:[],byChar:new Map(),byId:new Map(),exact:new Map()};
 for(const aug of rows){
  const {id,name}=aug||{},enabled=aug?.catalogEnabled!==false;
  index.snapshot.push({id,name,enabled});
  if(!name||!enabled)continue;
  const clean=normalizeName(name);
  if(!clean)continue;
  const row={id,name,clean,literal:literal(name),order:index.snapshot.length};
  index.byId.set(id,row);
  if(!index.exact.has(clean))index.exact.set(clean,[]);
  index.exact.get(clean).push(row);
  for(const ch of new Set(clean)){
   if(!index.byChar.has(ch))index.byChar.set(ch,[]);
   index.byChar.get(ch).push(row);
  }
 }
 // A short complete title can also be the visible part of a longer
 // title, including upgrades with identical icons.
 index.extensions=new Map();
 for(const row of index.byId.values()){
  if(row.clean.length<2)continue;
  const [first]=row.clean;
  const longer=index.byChar.get(first).filter(other=>
   other.clean.length>row.clean.length&&other.clean.includes(row.clean));
  if(longer.length)index.extensions.set(row.id,{short:row.clean,ids:longer.map(o=>o.id)});
 }
 indexes.set(rows,index);
 return index;
}

export function titleExtensions(augments){
 return titleIndex(augments).extensions;
}

function matches(text,index,topK){
 const clean=normalizeName(text);
 const cleanLen=clean.length;
 if(!cleanLen||!topK)return [];
 const canonical=literal(text);
 const verbatim=[],variants=[];
 for(const row of index.exact.get(clean)||[]){
  // A bare single glyph is too common on the HUD. Only admit an explicit
  // decorated title (e.g. 邦！) when its punctuation also survived OCR.
  if(cleanLen===1&&(canonical.length<2||canonical!==row.literal))continue;
  // A cropped HUD label such as 英雄属性 can end in the two plain
  // characters of a decorated title. Leave it for visual verification.
  const hit={id:row.id,name:row.name,score:1};
  if(cleanLen===2&&row.literal.length>2&&canonical===clean)hit.requiresIcon=true;
  (row.literal===canonical?verbatim:variants).push(hit);
 }
 const exact=verbatim.concat(variants);
 if(cleanLen===1||exact.length>=topK)return exact.slice(0,topK);

 // A positive Dice or edit similarity needs at least one common character.
 // Retain catalog order for stable ties independently of OCR character order.
 const possible=new Set();
 for(const ch of clean){
  const entries=index.byChar.get(ch);
  if(entries)for(const row of entries)possible.add(row);
 }
 const scored=[];
 for(const row of possible){
  const target=row.clean,targetLen=target.length;
  if(targetLen<2||clean===target)continue;
  const minLen=Math.min(cleanLen,targetLen),maxLen=Math.max(cleanLen,targetLen);
  if(maxLen>=7*minLen-6)continue;
  const score=diceSimilarity(clean,target);
  if(score>0.25)scored.push({row,score:Math.round(score*10000)/10000});
 }
 scored.sort((a,b)=>b.score-a.score||a.row.order-b.row.order);
 for(const {row,score} of scored){
  exact.push({id:row.id,name:row.name,score});
  if(exact.length>=topK)break;
 }
 return exact;
}

export function matchAugmentByText(text,augments,topK=3){
 return matches(text,titleIndex(augments),topK);
}

export function createTitleMatcher(augments){
 const index=titleIndex(augments);
 return function title(text){
  const clean=normalizeName(text);
  if(!clean.length||clean.length>16)return null;
  const viable=matches(text,index,4).filter(m=>{
   const length=normalizeName(m.name).length;
   const required=Math.min(clean.length,length)<=2?0.99:length===3?0.66:0.64;
   return m.score>=required;
  });
  if(!viable.length)return null;
  const best=viable[0];
  const close=viable[1]&&best.score-viable[1].score<=0.02;
  const ambiguous=!!close&&(best.score!==1||literal(text)!==literal(best.name)||literal(best.name)===literal(viable[1].name));
  return {id:best.id,name:best.name,score:best.score,candidates:viable,text:String(text).trim(),ambiguous,requiresIcon:!!best.requiresIcon};
 };
}

// A narrow crop with a single legible name cannot establish an offer.
// After an independent layout fit, reuse only text centered in this slot.
// Weak hints may corroborate a glyph match, never identify a card alone.
export function columnText(rows,rect){
 if(!rows?.length)return '';
 const {x,y,width,height}=rect;
 const lines=rows.filter(l=>l.height>=height*.14&&l.height<=height*.75&&
  Math.abs(l.x+l.width/2-x-width/2)<width*.32&&Math.abs(l.y+l.height/2-y-height/2)<height*.42);
 if(!lines.length||lines.length>2)return '';
 const text=lines.sort((a,b)=>Math.abs(a.y-b.y)>height*.17?a.y-b.y:a.x-b.x).map(l=>l.text).join('');
 return text&&text.length<=32?text:'';
}

export function columnTitleHint(rows,rect,icon,augments){
 if(!(icon?.best?.score>=.85))return null;
 const text=columnText(rows,rect);
 if(!text)return null;
 const [hit,next,third]=matches(text,titleIndex(augments),3);
 if(!hit||hit.score<.46)return null;
 if(next&&hit.score-next.score<.10){
  // Two names that differ only in punctuation can share a damaged OCR
  // spelling. Only the closest icon family may break this tie.
  if(hit.score<.7||hit.score!==next.score||third&&hit.score-third.score<.1||
   normalizeName(text).length<3||normalizeName(hit.name)!==normalizeName(next.name)||
   icon.best.score<.9)return null;
  const top=[hit,next].filter(h=>icon.candidates.some(c=>c.id===h.id&&icon.best.score-c.score<=.025));
  if(top.length!==1||!icon.candidates.some(c=>c.id===top[0].id&&icon.best.score-c.score<=.005))return null;
  if(hit.score===1&&literal(text)!==normalizeName(text)&&literal(text)!==literal(top[0].name))return null;
  return {...top[0],text,variant:true};
 }
 if(!icon.candidates.some(c=>c.id===hit.id&&icon.best.score-c.score<=.025))return null;
 return {...hit,text};
}

export function fuseCardRecognition(iconResult,ocrText,augments,{preferIds=null}={}){
 const index=titleIndex(augments);
 const iconCandidates=(iconResult?.candidates||[]).filter(c=>index.byId.has(c.id));
 const iconBest=index.byId.has(iconResult?.best?.id)?iconResult.best:iconCandidates[0]||null;
 const iconScore=iconBest?.score??-1;
 const tiedIcon=iconBest?(iconCandidates.length?iconCandidates:[iconBest]).filter(c=>iconBest.score-c.score<=0.005):[];
 const distinctSecond=iconCandidates.find(c=>iconBest&&iconBest.score-c.score>0.005);
 const distinctMargin=iconBest?(distinctSecond?iconBest.score-distinctSecond.score:iconBest.score):0;
 const ocrCandidates=matches(ocrText,index,4).filter(c=>
  !c.requiresIcon||iconScore>=.85&&tiedIcon.some(t=>t.id===c.id));
 const ocrBest=ocrCandidates[0]||null;
 const ocrScore=ocrBest?.score??0;

 let id=null,confidence='low',method='none';
 const normalized=normalizeName(ocrText);
 const exact=ocrScore===1&&(normalizeName(ocrCandidates[1]?.name)!==normalized||
  literal(ocrText)===literal(ocrBest.name)&&literal(ocrBest.name)!==literal(ocrCandidates[1]?.name));
 const overlaps=ocrCandidates.filter(o=>o.score>=0.45&&ocrScore-o.score<=0.03&&tiedIcon.some(t=>t.id===o.id));
 const tiedOcrHit=overlaps.length===1?overlaps[0]:null;
 const uncertainText=!exact&&ocrCandidates.length>1&&ocrScore-ocrCandidates[1].score<=0.02;
 const nearExact=exact&&iconCandidates.some(c=>c.id===ocrBest.id&&iconScore-c.score<=.025);
 // A missing mark can turn one valid title into another. Only a single
 // matching icon family with a clear lead can restore the lost punctuation.
 const droppedMark=exact&&literal(ocrText)===normalized&&tiedOcrHit?.score===1&&
  tiedOcrHit.id!==ocrBest.id&&iconScore>=.85&&!nearExact;
 const conflict=ocrScore>=.82&&iconScore>=.8&&!nearExact&&!tiedOcrHit&&!tiedIcon.some(t=>t.id===ocrBest.id);
 if(conflict){
  method='conflict';
 }else if(exact&&!droppedMark&&(!tiedOcrHit||!tiedIcon.some(t=>t.id===ocrBest.id))){
  id=ocrBest.id;confidence='high';method='ocr';
 }else if(tiedOcrHit&&iconScore>=0.48){
  id=tiedOcrHit.id;confidence='high';method='icon+ocr';
 }else if(!uncertainText&&ocrScore>=0.82&&(!iconBest||iconScore<0.8||tiedIcon.length>1)){
  id=ocrBest.id;confidence='high';method='ocr';
 }else if((iconScore>=0.85&&distinctMargin>=0.01||iconScore>=0.72&&distinctMargin>=0.02)&&(ocrScore<0.64||iconScore>=0.84&&distinctMargin>=0.03)){
  if(tiedIcon.length===1){
   id=iconBest.id;confidence='high';method='icon';
  }else{
   method='ambiguous';
  }
 }else if(!uncertainText&&ocrScore>=0.64){
  id=ocrBest.id;confidence='medium';method='ocr';
 }else if(iconScore>=0.65&&tiedIcon.length===1&&distinctMargin>=0.025){
  id=iconBest.id;confidence='medium';method='icon';
 }else if(!uncertainText&&ocrScore>=0.6){
  id=ocrBest.id;confidence='medium';method='ocr';
 }

 const selectedName=id&&index.byId.get(id)?.clean;
 const selectedScore=selectedName&&(normalized.length>=2||exact)
  ?Math.round(diceSimilarity(normalized,selectedName)*10000)/10000:null;
 const mergedCandidates=[];
 const seen=new Set();
 // Hero preferences may order corrections, never decide which shared icon the player saw.
 const alternatives=preferIds&&tiedIcon.length>1?[...tiedIcon].sort((a,b)=>Number(preferIds.has(b.id))-Number(preferIds.has(a.id))):tiedIcon;
 const preferred=id?[{id,name:index.byId.get(id)?.name||'',score:method==='ocr'?ocrScore:iconScore}]:[];
 if(method==='conflict')preferred.push(iconBest,ocrBest);
 for(const c of [...preferred,...alternatives,...iconCandidates,...ocrCandidates]){
  if(!c?.id||seen.has(c.id))continue;
  seen.add(c.id);
  mergedCandidates.push({id:c.id,name:c.name||index.byId.get(c.id)?.name||`#${c.id}`,score:c.score??0});
  if(mergedCandidates.length>=4)break;
 }

 return {
  slot:iconResult?.slot??0,
  id,confidence,method,
  iconScore:iconBest?iconScore:null,
  ocrText:String(ocrText||'').trim(),
  ocrScore:selectedScore,
  candidates:mergedCandidates,
 };
}
