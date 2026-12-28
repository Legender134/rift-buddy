// Pure icon search shared by the background thread and its inline fallback.
// All rectangles in the plan use game coordinates. The worker only sees the
// band that encloses the possible icon crops, plus grid-search padding.
function slotFromGeometry({centersX,titleY,spacing},slot,W,H){
 const size=Math.max(24,Math.round(H*(centersX.length===4?0.088:0.095)));
 const cx=centersX[slot],cy=titleY-H*0.1025;
 const width=Math.round(Math.min(spacing*0.85||H*0.23,H*0.23));
 const height=Math.round(H*0.072);
 return {
  slot,
  iconRect:{
   x:Math.max(0,Math.min(W-size,Math.round(cx-size/2))),
   y:Math.max(0,Math.min(H-size,Math.round(cy-size/2))),
   width:size,height:size,
  },
  titleRect:{x:Math.round(cx-width/2),y:Math.round(titleY-height/2),width,height},
 };
}

export function planIconSearch(matcher,W,H,proposal,geometry,slots,forceFallback,confirmRow=false,extensions=null){
 const layouts=[];
 function add(geometry,probeSlots=null,suggested=false){
  const specs=geometry.centersX.flatMap((_,index)=>{
   const slot=slots[index];
   // Exact short titles may be the visible part of a longer name.
   const checkTitle=slot?.candidates?.[1]?.score===1||extensions?.has(slot?.id);
   if(!confirmRow&&slot?.id&&slot.ocrScore>=.85&&!checkTitle)return [];
   return [{...slotFromGeometry(geometry,index,W,H),searchGrid:confirmRow||checkTitle||!slot?.id}];
  });
  layouts.push({geometry,specs,probeSlots:probeSlots||specs,suggested});
 }
 if(geometry)add(geometry);
 else{
  if(proposal)add(proposal,null,true);
  for(const cardCount of [3,4]){
   const probeSlots=matcher.defaultHexCardSlots(W,H,cardCount);
   const centersX=probeSlots.map(s=>s.centerX),spacing=centersX[1]-centersX[0],titleY=Math.round(H*.4175);
   add({cardCount,centersX,titleY,spacing,normCentersX:centersX.map(x=>x/W),
    normTitleY:titleY/H,normSpacing:spacing/H,imageWidth:W,imageHeight:H},probeSlots);
  }
 }
 return {layouts,unit:H,probe:!geometry,forceFallback};
}

export function cropIconBand(image,plan){
 const {width:W,height:H}=image.getSize();
 const rects=plan.layouts.flatMap(l=>l.specs.map(s=>s.iconRect));
 const padding=Math.ceil(H*.065)+6;
 const x=Math.max(0,Math.min(...rects.map(r=>r.x))-padding);
 const y=Math.max(0,Math.min(...rects.map(r=>r.y))-padding);
 const width=Math.min(W,Math.max(...rects.map(r=>r.x+r.width))+padding)-x;
 const height=Math.min(H,Math.max(...rects.map(r=>r.y+r.height))+padding)-y;
 if(!(width>0&&height>0&&width*height<=12*1024*1024))return null;
 const pixels=image.crop({x,y,width,height}).toBitmap();
 if(pixels.length!==width*height*4)return null;
 // Electron buffers may share their backing store. Only transfer bytes we
 // own, so a transfer can neither detach the image nor include a pool tail.
 return {x,y,width,height,format:'bgra',data:Uint8Array.from(pixels)};
}

function relative(slot,image){
 if(!image.x&&!image.y)return slot;
 const rect=slot.iconRect;
 return {...slot,iconRect:{...rect,x:rect.x-image.x,y:rect.y-image.y}};
}

function selectLayout(matcher,image,templates,{layouts,unit,probe,forceFallback}){
 if(!probe)return 0;
 let best=-1,bestScore=-Infinity;
 for(const [index,layout] of layouts.entries()){
  const slots=layout.probeSlots.map(s=>relative(s,image));
  const {visible,slotScores}=matcher.quickDetectHexCards(image,templates,{slots,unit});
  if(layout.suggested){
   // A proposed title baseline can only direct a search. The reader still
   // requires independent card evidence before showing a hand.
   if(visible||slotScores.filter(s=>s.score>=.43).length>=2)return index;
   continue;
  }
  if(!visible&&!forceFallback)continue;
  const support=slotScores.reduce((sum,s)=>sum+Math.max(0,s.score-.58),0)/slots.length;
  const score=Number(visible)+support;
  if(score>bestScore){bestScore=score;best=index;}
 }
 return best;
}

function identifyIcon(matcher,rawImage,templates,spec,unit){
 const {searchGrid}=spec;
 const hit=matcher.matchSingleHexCardSlot(rawImage,templates,spec,{searchGrid:false,includeTies:true,snapToPixels:searchGrid,unit});
 if(!searchGrid||hit.best?.score>=0.94)return hit;
 const grid=matcher.matchSingleHexCardSlot(rawImage,templates,spec,{includeTies:true,unit});
 return (hit.best?.score??-1)>(grid.best?.score??-1)?hit:grid;
}

export function searchIcons(matcher,image,templates,plan){
 const layout=selectLayout(matcher,image,templates,plan);
 if(layout<0)return {layout,icons:[]};
 const icons=plan.layouts[layout].specs.map(spec=>{
  const hit=identifyIcon(matcher,image,templates,relative(spec,image),plan.unit);
  const verified=matcher.verifyIconDetail?.(image,hit,templates);
  if(image.x||image.y){
   hit.iconRect={...hit.iconRect,x:hit.iconRect.x+image.x,y:hit.iconRect.y+image.y};
  }
  return {...hit,verified};
 });
 return {layout,icons};
}
