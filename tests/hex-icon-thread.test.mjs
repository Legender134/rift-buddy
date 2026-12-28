import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import game from '../data/game.json' with {type:'json'};
import * as matcher from '../services/hex-card-matcher.mjs';
import {cropIconBand,planIconSearch,searchIcons} from '../services/hex-icon-search.mjs';
import {createIconThread} from '../services/hex-icon-thread.mjs';
import {iconDetail,verifyIconDetail} from '../services/hex-icon-detail.mjs';

const imageDir=path.resolve('data/images/augment');

function synthetic(width,height,pixels=Buffer.alloc(width*height*4,Buffer.from([38,24,15,255]))){
 return {
  width,height,data:pixels,format:'bgra',
  getSize:()=>({width,height}),
  crop:({x,y,width:w,height:h})=>{
   assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=width&&y+h<=height);
   const dst=Buffer.alloc(w*h*4);
   for(let row=0;row<h;row++){
    const start=((y+row)*width+x)*4;
    dst.set(pixels.subarray(start,start+w*4),row*w*4);
   }
   return synthetic(w,h,dst);
  },
  toBitmap:()=>pixels,
 };
}

async function addIcons(image,specs,ids){
 for(const [i,id] of ids.entries()){
  const source=matcher.decodePng(await fs.readFile(path.join(imageDir,id+'.png')));
  const {x,y,width,height}=specs[i].iconRect;
  for(let py=0;py<height;py++)for(let px=0;px<width;px++){
   const sx=Math.floor((px+.5)*source.width/width),sy=Math.floor((py+.5)*source.height/height);
   const offset=4*(sy*source.width+sx),dest=4*((py+y)*image.width+x+px);
   const opacity=source.data[offset+3]/255;
   for(let c=0;c<3;c++)image.data[dest+c]=Math.round(opacity*source.data[offset+2-c]+(1-opacity)*image.data[dest+c]);
  }
 }
}

test('the icon band and the native worker preserve full-frame matches for three, four and shifted offers',async t=>{
 const pool=createIconThread({imageDir});
 t.after(()=>pool.stop());
 pool.warmup(game);
 const templates=await matcher.loadAugmentTemplates({imageDir,augments:game.augments,withDetail:true});
 for(const [width,height,ids,delta] of [[1280,720,[1048,1205,1004],0],[1920,810,[2157,3159,1030,2087],0],[1920,1080,[3159,1048,1004],116]]){
  const image=synthetic(width,height);
  const centersX=matcher.defaultHexCardSlots(width,height,ids.length).map(s=>s.centerX);
  const geometry={centersX,titleY:Math.round(height*.4175)+delta,spacing:centersX[1]-centersX[0],cardCount:ids.length};
  const plan=planIconSearch(matcher,width,height,delta?geometry:null,null,[],true);
  const specs=plan.layouts.find(p=>p.geometry.cardCount===ids.length).specs;
  await addIcons(image,specs,ids);
  const band=cropIconBand(image,plan);
  assert.ok(band.data.byteLength<image.data.byteLength/3);
  const expected=searchIcons(matcher,image,templates,plan);
  assert.equal(expected.icons.length,ids.length);
  assert.deepEqual(searchIcons(matcher,band,templates,plan),expected);
  const actual=await pool.inspect(game,image,plan);
  assert.deepEqual(actual,expected);
  assert.equal(image.toBitmap().byteLength,width*height*4);
  for(const [i,icon] of actual.icons.entries()){
   assert.ok(icon.candidates.some(candidate=>candidate.id===ids[i]));
   if(icon.verified)assert.equal(icon.verified.id,ids[i]);
  }
 }
});

test('fine detail does not turn shared, nearly tied or blank images into a guess',()=>{
 const image=synthetic(80,80);
 assert.equal(iconDetail(image),null);
 for(let i=0;i<image.data.length;i+=4)image.data[i+1]=(i%101)*2;
 const feature=iconDetail(image);
 const candidates=[{id:1,name:'甲乙',score:.97},{id:2,name:'乙丙',score:.97}];
 const templates=candidates.map(c=>({...c,detail:feature}));
 const icon={best:candidates[0],margin:0,candidates,iconRect:{x:0,y:0,width:80,height:80}};
 assert.equal(verifyIconDetail(image,icon,templates),null);
 assert.equal(verifyIconDetail(image,icon,[templates[0]]),null);
 const reversed=Float32Array.from(feature,v=>-v);
 assert.equal(verifyIconDetail(image,icon,[templates[0],{...templates[1],detail:reversed}])?.id,1);
});

test('worker restart, fallback and stop retire only the corresponding request and send catalog fields only',async()=>{
 const image=synthetic(640,360);
 const plan=planIconSearch(matcher,640,360,null,null,[],true);
 const workers=[];
 const pool=createIconThread({imageDir,spawn:options=>{
  const worker=Object.assign(new EventEmitter(),{
   options,ref(){},unref(){},postMessage(message){this.message=message;},
   async terminate(){this.stopped=true;},
  });
  workers.push(worker);
  return worker;
 }});
 const data={version:1,augments:[{id:91,name:'冷却',rarity:'gold',custom:'ignored'},{id:2,catalogEnabled:false}],private:'ignored'};
 const first=pool.inspect(data,image,plan);
 assert.deepEqual(workers[0].options,{imageDir,augments:[{id:91,name:'冷却',rarity:'gold'}]});
 assert.deepEqual(Object.keys(workers[0].message),['image','plan']);
 assert.equal(pool.inspect(data,image,plan),null);
 const replacement={...data,version:2};
 const next=pool.inspect(replacement,image,plan);
 assert.ok(workers[0].stopped);
 assert.equal(await first,null);
 workers[0].emit('message',{layout:9});
 workers[1].emit('message',{layout:1});
 assert.deepEqual(await next,{layout:1});
 const pending=pool.inspect(replacement,image,plan);
 workers[1].emit('error',new Error('worker unavailable'));
 assert.equal(await pending,null);
 assert.equal(pool.inspect(replacement,image,plan),null);
 assert.equal(workers.length,2);
 pool.stop();
 const last=pool.inspect(data,image,plan);
 pool.stop();
 assert.equal(await last,null);
 assert.ok(workers[2].stopped);
});
