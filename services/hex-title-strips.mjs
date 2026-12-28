// A second look at missing short Chinese titles. WinRT frequently skips a
// standalone two-glyph line. Repeat its pixels horizontally and read all
// uncertain titles in one small image, retaining the original column indices.
import {createTitleMatcher} from './hex-title-matching.mjs';

const NORMAL={glyph:24,floor:65,gain:1.62,gap:2};
const RESCUE=[
 {glyph:42,floor:52,gain:3.2,gap:2},
 {glyph:30,floor:50,gain:2.4,gap:18,copies:3},
];

export function titlePixels(image,rect,style=NORMAL){
 const {width:W,height:H}=image.getSize();
 const x=Math.max(0,Math.round(rect.x)),y=Math.max(0,Math.round(rect.y));
 const width=Math.min(W-x,Math.round(rect.width)),height=Math.min(H-y,Math.round(rect.height));
 if(width<6||height<6||width*height>256*1024)return null;
 const pixels=image.crop({x,y,width,height}).toBitmap();
 return measureTitle(pixels,width,height,style);
}

// A rendered dictionary batch shares a single BGRA buffer across all rows.
export function measureTitle(pixels,width,height,style=NORMAL){
 if(pixels.length!==width*height*4)return null;
 const gray=new Uint8Array(width*height);
 let left=width,right=-1,top=height,bottom=-1,ink=0;
 for(let i=0;i<gray.length;i++){
  const b=i*4;
  const lum=0.299*pixels[b+2]+0.587*pixels[b+1]+0.114*pixels[b];
  const value=Math.min(255,Math.max(0,Math.round((lum-style.floor)*style.gain)));
  gray[i]=value;
  if(value<=118)continue;
  const cx=i%width,cy=Math.floor(i/width);
  if(cx<left)left=cx;
  if(cx>right)right=cx;
  if(cy<top)top=cy;
  if(cy>bottom)bottom=cy;
  ink++;
 }
 const w=right-left+1,h=bottom-top+1;
 // Reject specks, flat patches and cut-off graphics before upscaling.
 if(w<6||h<6||w>h*13||w<h*0.55||ink<w*h*0.035||ink>w*h*0.88)return null;
 return sizedCell({gray,left,top,width,height,w,h},style);
}

function sizedCell(region,style){
 const {w,h,height}=region,{glyph,gap}=style;
 const scale=glyph/h;
 const scaled=Math.round(w*scale);
 const copies=style.copies??(scaled<glyph*3.6&&h<height*.65?3:1);
 return {...region,scale,scaled,copies,length:(scaled+gap)*copies-gap,glyph,gap};
}

// A wrapped title can end with another complete title. Join two centered
// lines before asking OCR or the glyph matcher to decide which tier it is.
// Ignore clipped rows, icon edges, descriptions and normal gaps in strokes.
export function readTitlePixels(image,rect,style=NORMAL){
 const cell=titlePixels(image,rect,style);
 if(!cell)return null;
 const {gray,left,top,width,height,w,h}=cell;
 if(h<15||h<height*.45||top<=1||top+h>=height-1)return cell;
 const lines=[];
 let line;
 for(let y=top;y<top+h;y++){
  let x0=width,x1=-1;
  for(let x=left;x<left+w;x++)if(gray[y*width+x]>118){
   x0=Math.min(x0,x);x1=x;
  }
  if(x1<0)continue;
  if(!line||y-line.last>Math.max(2,h*.075)){
   line={x0,x1,first:y,last:y};
   lines.push(line);
   if(lines.length>2)return cell;
  }
  line.x0=Math.min(line.x0,x0);line.x1=Math.max(line.x1,x1);line.last=y;
 }
 if(lines.length!==2)return cell;
 for(const row of lines){
  row.w=row.x1-row.x0+1;row.h=row.last-row.first+1;
  if(row.h<6||row.w<row.h*1.3)return cell;
 }
 const [a,b]=lines,newH=Math.max(a.h,b.h);
 if(Math.min(a.h,b.h)<newH*.68||Math.abs(a.x0+a.x1-b.x0-b.x1)>newH)return cell;
 const join=Math.max(1,Math.round(newH*.08)),newW=a.w+join+b.w;
 if(newW>newH*13)return cell;
 const joined=new Uint8Array(newW*newH);
 for(const row of lines){
  const x=row===a?0:a.w+join,y=Math.floor((newH-row.h)/2);
  for(let i=0;i<row.h;i++){
   const start=(row.first+i)*width+row.x0;
   joined.set(gray.subarray(start,start+row.w),(y+i)*newW+x);
  }
 }
 return sizedCell({gray:joined,left:0,top:0,width:newW,height:newH,w:newW,h:newH},{...style,copies:1});
}

function drawRow(buffer,stride,rowTop,cell){
 const {gray,left,top,width,w,h,scale,scaled,copies,length,glyph,gap}=cell;
 const originX=Math.floor((stride-length)/2);
 for(let y=0;y<glyph;y++){
  const fy=Math.max(0,(y+0.5)/scale-0.5),iy=Math.floor(fy),dy=fy-iy;
  const a=(top+iy)*width+left,b=(top+Math.min(h-1,iy+1))*width+left;
  const offset=((rowTop+14+y)*stride+originX)*4;
  for(let x=0;x<scaled;x++){
   const fx=Math.max(0,(x+0.5)/scale-0.5),ix=Math.min(w-1,Math.floor(fx)),dx=fx-ix;
   const next=Math.min(w-1,ix+1);
   const upper=gray[a+ix]*(1-dx)+gray[a+next]*dx;
   const lower=gray[b+ix]*(1-dx)+gray[b+next]*dx;
   const value=255-Math.round(upper*(1-dy)+lower*dy);
   for(let i=0;i<copies;i++){
    const p=offset+(x+i*(scaled+gap))*4;
    buffer[p]=buffer[p+1]=buffer[p+2]=value;
   }
  }
 }
}

export function titleStrip(image,slots,{rescue=false}={}){
 const cells=[];
 let height=0;
 for(const spec of slots.slice(0,4)){
  for(const style of rescue?RESCUE:[NORMAL]){
   const cell=readTitlePixels(image,spec.titleRect,style);
   if(!cell)continue;
   const rowTop=height;
   height+=cell.glyph+28;
   cells.push({...cell,slot:spec.slot,rowTop});
  }
 }
 if(!cells.length)return null;
 const width=Math.max(120,...cells.map(c=>c.length+32));
 const buffer=Buffer.alloc(width*height*4,255);
 for(const cell of cells)drawRow(buffer,width,cell.rowTop,cell);
 return {buffer,width,height,rows:cells.map(({slot,copies,rowTop,glyph})=>({slot,copies,rowTop,glyph}))};
}

const clean=s=>s.normalize('NFKC').replace(/[\s"'“”‘’【】]/gu,'').toLowerCase();

function readRepeated(text,copies,matchTitle){
 const raw=clean(text);
 if(!raw||raw.length>48)return null;
 if(copies===1)return matchTitle(raw);
 // The outer copies can be clipped by OCR. Require agreement between at
 // least two copies, or a single complete dictionary title with no extras.
 for(let n=copies;n>=2;n--){
  if(raw.length%n)continue;
  const chunk=raw.slice(0,raw.length/n);
  if(chunk.repeat(n)===raw)return matchTitle(chunk);
 }
 const single=matchTitle(raw);
 if(single?.score===1)return single;
 for(let length=2;length<=4;length++){
  if(raw.length>copies*(length+1)||raw.length<2*length)continue;
  for(let i=0;i+2*length<=raw.length;i++){
   const chunk=raw.slice(i,i+length);
   if(raw.indexOf(chunk,i+length)<0)continue;
   const hit=matchTitle(chunk);
   if(hit?.score===1)return hit;
  }
 }
 return null;
}

export function readTitleStrip(strip,lines,augments){
 const matchTitle=createTitleMatcher(augments);
 const hits=new Map(),conflicts=new Set();
 for(const [i,row] of strip.rows.entries()){
  const glyph=row.glyph??NORMAL.glyph,top=row.rowTop??i*(glyph+28);
  const text=lines.filter(l=>l.y+l.height/2>=top&&l.y+l.height/2<top+glyph+28)
   .sort((a,b)=>Math.abs(a.y-b.y)>glyph*.4?a.y-b.y:a.x-b.x)
   .map(l=>l.text).join('');
  const hit=readRepeated(text,row.copies,matchTitle);
  if(!hit||hit.ambiguous)continue;
  const prev=hits.get(row.slot);
  if(prev&&hit.id!==prev.id)conflicts.add(row.slot);
  if(!prev||hit.score>prev.score)hits.set(row.slot,hit);
 }
 for(const slot of conflicts)hits.delete(slot);
 return hits;
}
