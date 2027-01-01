// Preserve the 48-byte public summary for legacy callers. The scanner retains
// the returned object, so its comparisons can use every native thumbnail pixel.
const bandPixels=new WeakMap();
export const watchBandSize=Object.freeze({width:216,height:72});
const cellWidth=watchBandSize.width/6,cellHeight=watchBandSize.height/8;

export function computeBandSignature(bgraBuffer,width,height){
 const pixels=width*height;
 const signature=new Uint8Array(Math.min(48,pixels));
 const luminance=offset=>Math.round(0.114*bgraBuffer[offset]+0.587*bgraBuffer[offset+1]+0.299*bgraBuffer[offset+2]);
 if(width===watchBandSize.width&&height===watchBandSize.height){
  const full=new Uint8Array(pixels);
  // Visit each cell of the 6 × 8 summary in turn. Integer BT.601 weights keep
  // the rounded samples, their means and the grid in the same pass.
  for(let block=0;block<48;block++){
   const start=Math.floor(block/6)*cellHeight*width+block%6*cellWidth;
   let sum=0;
   for(let row=start;row<start+cellHeight*width;row+=width)for(let i=row;i<row+cellWidth;i++){
    const offset=i*4;
    const value=((114*bgraBuffer[offset]+587*bgraBuffer[offset+1]+299*bgraBuffer[offset+2]+500)/1000)|0;
    full[i]=value;
    sum+=value;
   }
   signature[block]=Math.round(sum/(cellWidth*cellHeight));
  }
  bandPixels.set(signature,full);
 }else if(width===24&&height===8){
  const full=new Uint8Array(192);
  for(let i=0;i<full.length;i++)full[i]=luminance(i*4);
  for(let i=0;i<full.length;i+=4)signature[i/4]=Math.round((full[i]+full[i+1]+full[i+2]+full[i+3])/4);
  bandPixels.set(signature,full);
 }else for(let i=0;i<signature.length;i++)signature[i]=luminance(Math.floor((i+0.5)*pixels/signature.length)*4);
 return signature;
}

// An identical high-detail signature allows a few extra native polls
// between full checks. A stable 48-byte summary alone is not sufficient.
export function sameBandPixels(prev,next){
 const a=bandPixels.get(prev),b=bandPixels.get(next);
 if(!a||!b||a.length!==watchBandSize.width*watchBandSize.height||a.length!==b.length)return false;
 const left=new Uint32Array(a.buffer),right=new Uint32Array(b.buffer);
 for(let i=0;i<left.length;i++)if(left[i]!==right[i])return false;
 return true;
}

// This is only an idle sampling hint. Keep full resolution if highlights or
// even a small, faint light stroke could be a title. Allow mid-tones in a
// shaded scene, but not a uniformly bright flash across the whole band.
export function dimSmoothBand(signature){
 const pixels=bandPixels.get(signature),{width:w,height:h}=watchBandSize;
 if(!pixels||pixels.length!==w*h)return false;
 // The 6 x 8 averages distinguish a substantial patch of shade from a
 // stray dark pixel. Keep the old limit for a band with no such patch.
 const limit=signature.some(mean=>mean<112)?192:128;
 let contrast=14;
 for(let i=0;i<pixels.length;i++){
  const value=pixels[i];
  if(value>=limit)return false;
  // In a brighter scene text can be partially faded into its background.
  // Treat even a very faint stroke as a reason to capture the current frame.
  if(value>=128)contrast=6;
 }
 for(let y=3;y<h-3;y++)for(let i=y*w+3,end=(y+1)*w-3;i<end;i++){
  const ceiling=pixels[i]-contrast;
  if(pixels[i-2]<=ceiling&&pixels[i+2]<=ceiling&&pixels[i-2*w]<=ceiling&&pixels[i+2*w]<=ceiling)return false;
  if(pixels[i-3]<=ceiling&&pixels[i+3]<=ceiling&&pixels[i-3*w]<=ceiling&&pixels[i+3*w]<=ceiling)return false;
 }
 return true;
}

// A 216 × 72 watch band covers 84% × 36% of the viewport. At this
// scale a title is only a few pixels tall. Look for two separated runs
// of light strokes on a darker panel, without trying to read any text.
// This hint is used only after confirmed empty frames. A hit, a flash or
// an unknown representation always asks the full reader to check now.
export function possibleCardRow(previous,next){
 const {width:w,height:h}=watchBandSize;
 const pixels=bandPixels.get(next);
 if(!pixels||pixels.length!==w*h||!previous||previous.length!==next.length)return true;
 let shift=0;
 for(let i=0;i<next.length;i++)shift+=next[i]-previous[i];
 if(Math.abs(shift)>=16*next.length)return true;
 // A title normally occupies 4–5 rows. Check for quiet panel material
 // above and below it. Health bars, damage numbers and spell trails also
 // have bright runs, but much less consistent surroundings.
 const offset=w*6;
 for(let y=6;y<h-6;y++){
  let first=-1;
  for(let x=7,i=y*w+x;x<w-7;x++,i++){
   const v=pixels[i];
   if(v<64||pixels[i-offset]>v-20||pixels[i+offset]>v-20)continue;
   let low=255,high=0;
   for(let j=i-7;j<=i+7;j+=2){
    const above=pixels[j-offset],below=pixels[j+offset];
    low=Math.min(low,above,below);high=Math.max(high,above,below);
    if(high>128||high-low>44)break;
   }
   if(high>128||high-low>44)continue;
   // Eleven light samples in a 9 × 3 patch allow tiny and faded glyphs.
   let strokes=0;
   for(let j=i-4;j<=i+4;j++){
    if(pixels[j-w]>=high+20)strokes++;
    if(pixels[j]>=high+20)strokes++;
    if(pixels[j+w]>=high+20)strokes++;
   }
   if(strokes<11)continue;
   if(first<0)first=x;
   else if(x-first>=20)return true;
  }
 }
 return false;
}

// Only compare with a confirmed empty scene. A few moving health bars or
// damage numbers can look like a one-letter reroll to bandSignatureChanged.
// Keep the original reference so a gradual transition cannot drift past it.
export function sameIdleBackground(previous,next){
 const a=bandPixels.get(previous),b=bandPixels.get(next);
 if(!a||!b||a.length!==watchBandSize.width*watchBandSize.height||a.length!==b.length)return false;
 // Require both a small change in total light and a small changed area.
 // Exit early on camera motion. Never suppress a possible row or an
 // emerging faint stroke on a smooth background.
 let total=0,changed=0;
 for(let i=0;i<a.length;i++){
  const d=Math.abs(a[i]-b[i]);
  total+=d;
  if(d>=8)changed++;
  if(total>a.length*1.25||changed>a.length*.02)return false;
 }
 return !dimSmoothBand(previous)&&!possibleCardRow(previous,next);
}

export function bandSignatureChanged(prev,next,threshold=2.5){
 if(!prev||!next||prev.length!==next.length)return true;
 const a=bandPixels.get(prev),b=bandPixels.get(next);
 if(a&&b){
  if(a.length!==b.length)return true;
  if(a.length===watchBandSize.width*watchBandSize.height){
   const {width,height}=watchBandSize;
   const deltas=[0,0,0];
   // Compare four adjacent samples at once. Unchanged cells need no
   // luminance calculations, notably during long waits on a static hand.
   const aw=new Uint32Array(a.buffer),bw=new Uint32Array(b.buffer);
   const stride=width/4;
   let strongest=0,center=0;
   for(let y=0;y<height;y+=3)for(let x=0;x<width;x+=4){
    const word=(y*width+x)/4;
    if(aw[word]===bw[word]&&aw[word+stride]===bw[word+stride]&&aw[word+stride*2]===bw[word+stride*2])continue;
    let sum=0,peak=0,local=0;
    for(let dy=0;dy<3;dy++)for(let i=(y+dy)*width+x,end=i+4;i<end;i++){
     const d=Math.abs(a[i]-b[i]);
     sum+=d;
     if(d>peak){
      peak=d;
      if(d>strongest){strongest=d;center=i;}
     }
     if(d>threshold)local+=d-threshold;
    }
    if(peak>threshold*7&&local>threshold*18&&local>peak+8)return true;
    deltas[Math.floor(x/(width/3))]+=sum;
   }
   if(deltas.some(delta=>delta>threshold*a.length/3))return true;
   return strongest>=threshold*5&&dimStroke(a,b,center,threshold);
  }
  const deltas=[0,0,0];
  for(let i=0;i<192;i++)deltas[(i%24)>>3]+=Math.abs(a[i]-b[i]);
  return deltas.some(delta=>delta>threshold*64);
 }
 let diff=0;
 for(let i=0;i<next.length;i++)diff+=Math.abs(prev[i]-next[i]);
 return diff>threshold*next.length;
}

// A single changed character can straddle the 4 × 3 cells while two
// cards share the same icon. Look once around the strongest change.
// Require a spread of strokes in both directions so a brightness pulse,
// small noise block or isolated cursor speck cannot trigger this fallback.
function dimStroke(a,b,at,threshold){
 const {width,height}=watchBandSize;
 const cx=at%width,cy=Math.floor(at/width);
 const x0=Math.max(0,cx-5),x1=Math.min(width-1,cx+5);
 const y0=Math.max(0,cy-3),y1=Math.min(height-1,cy+3);
 let strong=0,support=0,brightened=false,dimmed=false,left=cx,right=cx,top=cy,bottom=cy;
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
  const i=y*width+x,d=b[i]-a[i],magnitude=Math.abs(d);
  if(d>=2)brightened=true;
  if(d<=-2)dimmed=true;
  if(magnitude>threshold*4)strong++;
  if(magnitude>threshold*2)support++;
  if(magnitude>threshold){
   left=Math.min(left,x);
   right=Math.max(right,x);
   top=Math.min(top,y);
   bottom=Math.max(bottom,y);
  }
 }
 return brightened&&dimmed&&strong>=3&&support>=6&&Math.max(right-left,bottom-top)>=4;
}
