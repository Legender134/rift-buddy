// With only two visible titles the same outer span can mean three or
// four choices. Require an icon above every proposed cell and quiet gaps.
// Reuse the contrast mask from title detection without copying the image.
function sparseCardRow(groups,primary,{mask,cols,step,cropX,cropY,W,H}){
 const unit=H/step;
 const support=(cx,cy,radius)=>{
  const x0=Math.max(0,Math.round((cx-cropX)/step-unit*radius));
  const x1=Math.min(cols,Math.round((cx-cropX)/step+unit*radius));
  const y0=Math.max(0,Math.round((cy-cropY)/step-unit*.151));
  const y1=Math.min(mask.length/cols,Math.round((cy-cropY)/step-unit*.055));
  let mass=0;
  for(let y=y0;y<y1;y++)for(let i=y*cols+x0,end=y*cols+x1;i<end;i++)mass+=mask[i];
  return mass;
 };
 let best;
 for(const {y,tall,spans} of groups){
  if(spans.length!==2||tall<.014||tall>.035||y<H*.345||y>H*.485)continue;
  if(primary){
   // Keep a well-supported title row. Only reconsider rows with the
   // position and height of a body line below or a larger icon above.
   const dy=(primary.titleY-y)/H;
   const body=dy>.034&&primary.tall<tall;
   const icon=dy<-.068&&(primary.tall>=.032||primary.titleY<H*.345);
   if(!body&&!icon)continue;
  }
  const [a,b]=spans;
  if(spans.some(s=>s.width<.018||s.width>.25))continue;
  for(const n of [3,4])for(let i=0;i<n-1;i++)for(let j=i+1;j<n;j++){
   const gap=(b.center-a.center)/(j-i),left=a.center-gap*i,right=left+(n-1)*gap;
   if(gap<(n===4 ? .15 : .18)*H||gap>.48*H||left<.04*W||right>.96*W)continue;
   const error=Math.abs((left+right-W)/2)/H;
   if(error>.06)continue;
   const centersX=Array.from({length:n},(_,k)=>Math.round(left+k*gap));
   const evidence=centersX.map(x=>support(x,y,.047));
   // At most one faint icon. A bright horizontal bar or an extra icon in
   // the middle rules out this spacing even when both outer titles fit.
   const weakest=Math.min(...evidence);
   if(weakest<Math.max(4,unit*unit*.00002)||evidence.filter(v=>v>=unit*unit*.00014).length<n-1)continue;
   if(centersX.slice(1).some(x=>support(x-gap/2,y,.028)>weakest*.38))continue;
   const score=1-2*error-Math.abs(y/H-.419)*2-Math.abs(tall-.023)*13-Math.abs(gap/H-(n===4 ? .3 : .345));
   if(!best||score>best.score)best={score,cardCount:n,centersX,titleY:Math.round(y),spacing:Math.round(gap)};
  }
 }
 return best;
}

// Estimate title baselines from bright, horizontally separated text clusters.
// This only proposes a crop. It cannot identify a card or confirm an offer.
export function locateCardRow({image,cropW:width,cropH:height,cropX,cropY},W,H){
 if(H<320||width*height>4096*2048)return null;
 const pixels=image.toBitmap();
 if(!pixels||pixels.length!==width*height*4)return null;
 const step=Math.max(1,Math.round(H/480));
 const cols=Math.ceil(width/step);
 const lines=Math.ceil(height/step);
 if(cols>1800||lines>512)return null;
 const mask=new Uint8Array(cols*lines);
 const counts=new Uint16Array(lines);
 const first=Math.max(0,Math.round((.287*H-cropY)/step));
 const last=Math.min(lines,Math.round((.563*H-cropY)/step));
 const margin=Math.round(.023*H);
 const offset=4*width*margin;
 const minCount=Math.max(4,Math.ceil(.011*H/step));
 for(let row=first;row<last;row++){
  const y=row*step;
  if(y<margin||y>=height-margin)continue;
  const rowStart=4*y*width;
  let n=0;
  for(let col=0;col<cols;col++){
   const p=rowStart+col*step*4;
   const g=pixels[p+1];
   if(g<118)continue;
   const rb=pixels[p+2]+pixels[p];
   if(rb<192||Math.min(pixels[p+1-offset],pixels[p+1+offset])>g-52)continue;
   mask[row*cols+col]=1;n++;
  }
  counts[row]=n;
 }
 const groups=[];
 const xCounts=new Uint16Array(cols);
 const bridge=Math.max(1,Math.round(.0025*H/step));
 for(let row=first;row<last;){
  if(counts[row]<minCount){row++;continue;}
  const start=row;
  let stop=row++;
  while(row<last&&row-stop<=bridge+1){
   if(counts[row]>=minCount)stop=row;
   row++;
  }
  const tall=(stop+1-start)*step/H;
  if(tall<.008||tall>.074)continue;
  xCounts.fill(0);
  for(let y=start;y<=stop;y++){
   const p=y*cols;
   for(let x=0;x<cols;x++)xCounts[x]+=mask[p+x];
  }
  const spans=[];
  const maxGap=Math.round(H*.031/step);
  for(let x=0;x<cols;){
   if(!xCounts[x]){x++;continue;}
   const left=x;
   let right=x,mass=xCounts[x++];
   while(x<cols&&x-right<=maxGap){
    if(xCounts[x]){right=x;mass+=xCounts[x];}
    x++;
   }
   if((right-left+1)*step<H*.01||mass<Math.max(5,.00004*(H/step)**2))continue;
   spans.push({center:cropX+(left+right)*step/2,width:(right-left+1)*step/H,mass});
  }
  const y=cropY+(start+stop)*step/2;
  if(spans.length>=2&&spans.length<=12)groups.push({tall,y,spans});
 }
 let best=null,small=null;
 for(const {spans} of groups){
  for(const n of [4,3])for(let i=0;i<=spans.length-n;i++){
   const candidates=spans.slice(i,i+n);
   const x0=candidates[0].center,x1=candidates[n-1].center;
   const delta=(x1-x0)/(n-1);
   if(delta<H*(n===4 ? .15 : .18)||delta>H*.48||candidates.some(c=>c.width*H>delta*.94))continue;
   const error=Math.abs((x0+x1)/2-W/2)/H;
   const residual=Math.max(...candidates.map((c,j)=>Math.abs(x0+j*delta-c.center)/H));
   if(error>.078||residual>.035)continue;
   // Look for the same columns above the description. In a typical hand
   // the icon row is followed by the (sometimes wrapped) title and body text.
   const centers=Array.from({length:n},(_,idx)=>x0+delta*idx);
   const aligned=groups.map(group=>{
    const cells=centers.map(x=>group.spans.find(span=>Math.abs(span.center-x)<=.032*H));
    const count=cells.filter(Boolean).length;
    const wide=cells.filter(c=>c&&c.width>=.076).length;
    return {...group,cells,count,wide};
   }).filter(g=>g.count>=Math.max(2,n-1));
   // A raised card can make the title baseline taller than usual. Reward
   // the row just above a paragraph instead of reading the paragraph as
   // a wrapped title. Require the same spacing across the whole hand.
   for(const heading of aligned){
    if(heading.count!==n||heading.tall<.014||heading.tall>.041||
     heading.y<.345*H||heading.y>.49*H)continue;
    for(const body of aligned){
     const gap=(body.y-heading.y)/H;
     if(body.count!==n||gap<.038||gap>=.075)continue;
     // A multi-line block can sit lower and survive a larger hover lift.
     // With a single lower line, keep an icon above a long title distinct.
     if((gap>=.068||heading.tall>.037)&&body.tall<=.037)continue;
     const wider=body.cells.filter((cell,j)=>cell.width>=.145&&cell.width>=1.35*heading.cells[j].width).length;
     // One description may be shorter, or one title unusually long.
     const continues=wider===n-1&&aligned.some(g=>
      g.y>body.y&&g.y-body.y<.038*H&&g.tall<heading.tall);
     if(wider===n||wider===n-1&&(body.tall>=.026||continues)){
      body.paragraph=true;heading.hasParagraph=true;
     }
    }
   }
   for(const group of aligned){
    if(group.paragraph)continue;
    const {y,tall,count,wide}=group;
    // Body text can confirm column spacing but cannot win as a title.
    // Very small fonts can use fewer than 1.4% of the screen. Keep
    // these rows only when an icon and a shorter line of body text
    // independently confirm every column, including the inner two.
    if(tall<.014){
     const icons=aligned.some(g=>g.count===n&&g.tall>=.032&&y-g.y>=.068*H&&y-g.y<=.141*H);
     const body=aligned.some(g=>g.count===n&&g.tall<tall*.8&&g.y>y&&g.y-y<=.12*H);
     if(tall<.012||count!==n||!icons||!body)continue;
    }
    const icon=aligned.find(g=>{const d=(y-g.y)/H;return d>=.068&&d<=.141&&g.tall>=.022&&g.wide<Math.floor(n*.75);});
    const wrapped=tall>.037;
    const heightError=wrapped?Math.max(0,Math.abs(tall-.05)-.005):Math.abs(tall-.023);
    const below=group.hasParagraph||aligned.some(g=>g.y>y&&g.y-y<=.12*H&&g.tall<tall*.8);
    const dx=error*2+residual*3+Math.abs(delta/H-(n===4 ? .30 : .345))*.6;
    const score=n*.13-dx-Math.abs(y/H-.419)*1.1-heightError*21+(icon?.count||0)*.035+(below ? .07 : 0)-
     (n-count)*.09-(wrapped&&!wide ? .33 : 0)-(wrapped&&y<.355*H ? .19 : 0);
    const prior=tall<.014?small:best;
    if(prior&&prior.score>=score)continue;
    const centersX=centers.map((x,j)=>{
     const sums=aligned.map(g=>g.cells[j]?.center).filter(Number.isFinite).sort((a,b)=>a-b);
     return Math.round(sums[Math.floor(sums.length/2)]||x);
    });
    const row={score,tall,hasParagraph:group.hasParagraph,cardCount:n,centersX,titleY:Math.round(y),spacing:Math.round(delta)};
    if(tall<.014)small=row;else best=row;
   }
  }
 }
 // Thin strokes can recover a missing proposal, not replace a readable row.
 if(!best||best.score<.1)best=small;
 if(!best?.hasParagraph)best=sparseCardRow(groups,best,{mask,cols,step,cropX,cropY,W,H})||best;
 if(!best||best.score<.1)return null;
 const {cardCount,centersX,titleY,spacing}=best;
 return {cardCount,centersX,titleY,spacing,normCentersX:centersX.map(x=>x/W),
  normTitleY:titleY/H,normSpacing:spacing/H,imageWidth:W,imageHeight:H};
}

// Only re-anchor a partial OCR result if every identified title agrees with
// a distinct visual column. In particular, the rightmost three titles of
// a shifted four-card hand must not be reported as slots 0, 1 and 2.
export function alignCardRow(detected,proposal){
 if(!proposal||!detected?.visible||!detected.geometry)return detected;
 const {centersX,titleY}=detected.geometry,H=proposal.imageHeight;
 if(Math.abs(titleY-proposal.titleY)>H*.035)return detected;
 const slots=Array(proposal.cardCount).fill(null);
 let found=0,confirmed=0,skipped=false;
 for(const [i,slot] of detected.slots.entries()){
  if(!slot)continue;
  const index=proposal.centersX.findIndex(x=>Math.abs(centersX[i]-x)<=H*.042);
  // A stray fragment of a description can match several titles at once
  // and invent a column. Only drop an unconfirmed outlier when the row
  // is incomplete and two high-confidence titles independently agree.
  if(index<0&&!skipped&&!slot.id&&slot.confidence==='low'&&detected.missingSlots?.length){
   skipped=true;continue;
  }
  if(index<0||slots[index])return detected;
  if(slot.id&&slot.confidence==='high')confirmed++;
  slots[index]={...slot,slot:index};
  found++;
 }
 if(found<2||skipped&&confirmed<2)return detected;
 return {...detected,slots,geometry:proposal,missingSlots:slots.flatMap((s,i)=>s?[]:[i])};
}
