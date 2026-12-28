// The small inner descriptor rejects the decorative frame, but many icons
// are identical in that region. Only use a wider view as a second check
// near the winning crop, never as a way to rank a whole screen.
const SIZE=28;
const points=[];
for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
 const u=(x+.5)/SIZE,v=(y+.5)/SIZE;
 if((u-.5)**2+(v-.5)**2<=.485**2)points.push(u,v);
}
const coords=Float32Array.from(points);
const length=coords.length/2;

// Equal red/blue weights work on both the original RGBA icons and BGRA
// screen crops. Alpha removes RGB noise from transparent source pixels.
function brightness(data,offset){
 return (data[offset]+2*data[offset+1]+data[offset+2])*data[offset+3];
}

export function iconDetail(image,rect=null,output=new Float32Array(length)){
 const {width,height,data}=image;
 const {x,y,width:w,height:h}=rect||{x:0,y:0,width,height};
 if(w<8||h<8||x<0||y<0||x+w>width||y+h>height)return null;
 const dx=.24*w/SIZE,dy=.24*h/SIZE;
 let sum=0;
 for(let i=0;i<length;i++){
  const cx=x+coords[i*2]*w,cy=y+coords[i*2+1]*h;
  const left=Math.floor(cx-dx),right=Math.floor(cx+dx);
  const top=Math.floor(cy-dy)*width,bottom=Math.floor(cy+dy)*width;
  const value=(brightness(data,(top+left)*4)+brightness(data,(top+right)*4)+
   brightness(data,(bottom+left)*4)+brightness(data,(bottom+right)*4))/(16*255);
  output[i]=value;
  sum+=value;
 }
 const mean=sum/length;
 let energy=0;
 for(let i=0;i<length;i++){output[i]-=mean;energy+=output[i]*output[i];}
 if(energy<length*8)return null;
 const inv=1/Math.sqrt(energy);
 for(let i=0;i<length;i++)output[i]*=inv;
 return output;
}

export function verifyIconDetail(image,icon,templates){
 if(!(icon.best?.score>=.78)||!icon.candidates?.length)return null;
 const atlas=new Map(templates.map(t=>[t.id,t.detail]));
 const options=icon.candidates.filter(c=>icon.best.score-c.score<=.10)
  .map(c=>({candidate:c,vector:atlas.get(c.id),score:-1}));
 if(options.some(o=>!o.vector))return null;
 const {x,y,width:w,height:h}=icon.iconRect;
 const buffer=new Float32Array(length);
 for(const scale of [.96,1,1.04])for(const dx of [-.018,0,.018])for(const dy of [-.018,0,.018]){
  const width=w*scale,height=h*scale;
  const sample=iconDetail(image,{x:x+(w-width)/2+w*dx,y:y+(h-height)/2+h*dy,width,height},buffer);
  if(!sample)continue;
  for(const option of options){
   let dot=0;
   for(let i=0;i<length;i++)dot+=sample[i]*option.vector[i];
   if(dot>option.score)option.score=dot;
  }
 }
 options.sort((a,b)=>b.score-a.score);
 return selectVerifiedIcon(icon,options);
}

// The center crop and the wider detail view have different failure modes.
// A smaller lead is sufficient when both find a strong, distinct winner.
// If they disagree, a narrow lead in either view is insufficient.
export function selectVerifiedIcon(icon,[first,second]){
 if(!first?.candidate.name?.trim())return null;
 const peak=icon.best.score,agrees=first.candidate.id===icon.best.id;
 const gap=first.score-(second?.score??0);
 if(agrees&&peak>=.94&&icon.margin>=.006&&first.score>=.93&&gap>=.012)return first.candidate;
 const deficit=Math.max(0,peak-first.candidate.score);
 if(first.score>=.90&&gap>=.025+deficit*.5&&first.candidate.score>=.78)return first.candidate;
 if((icon.margin>=.045&&peak>=.93||icon.margin>=.06&&peak>=.83)&&
    (agrees||peak>=.90&&first.score<.89)&&icon.best.name?.trim())return icon.best;
 return null;
}
