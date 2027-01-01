import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import * as matcher from '../services/hex-card-matcher.mjs';
import {
 detectAugmentOffersFromOcrLines,fuseCardRecognition,matchAugmentByText,defaultHexCardSlots,
 watchBandSize,computeBandSignature,bandSignatureChanged,possibleCardRow,sameIdleBackground,
} from '../services/hex-card-matcher.mjs';
import {effectRegion,matchCardDescription,recoverCardDescriptions} from '../services/hex-card-description.mjs';
import {alignCardRow,locateCardRow} from '../services/hex-card-layout.mjs';
import {readHexOffers,resolveDuplicateCards} from '../services/hex-card-reader.mjs';
import {verifyTitleShapes,verifySmallTitles} from '../services/hex-title-shapes.mjs';
import {columnTitleHint,titleExtensions} from '../services/hex-title-matching.mjs';
import {planIconSearch} from '../services/hex-icon-search.mjs';
import {selectVerifiedIcon} from '../services/hex-icon-detail.mjs';
import {readTitlePixels,readTitleStrip,titleStrip} from '../services/hex-title-strips.mjs';

const enabled=game.augments.filter(a=>a.catalogEnabled!==false&&a.name.trim());
const named=name=>enabled.find(a=>a.name===name);
const line=(text,center,y=440,width=116,height=24)=>({text,x:center-width/2,y,width,height});

test('only a strong exclusive icon match can restore a dropped mark between two valid names',()=>{
 const plain=named('罪恶快感'),marked=named('罪恶快感！'),other=named('急救用具');
 const fuse=(text,...scores)=>{
  const candidates=scores.map(([row,score])=>({id:row.id,score}));
  return fuseCardRecognition({best:candidates[0],candidates},text,game.augments,{preferIds:new Set([plain.id,other.id])});
 };
 // One member of a shared artwork family agrees with the normalized title.
 const resolved=fuse('罪恶快感',[other,.94],[marked,.939],[plain,.5]);
 assert.equal(resolved.id,marked.id);
 assert.equal(resolved.method,'icon+ocr');
 assert.equal(resolved.candidates[0].id,marked.id);
 assert.equal(fuse('罪恶快感',[marked,.93],[plain,.91]).id,plain.id);
 assert.equal(fuse('罪恶快感',[marked,.78]).id,plain.id);
 assert.equal(fuse('罪恶快感！',[plain,.94]).id,marked.id);
 assert.equal(fuse('罪恶快感',[other,.94]).method,'conflict');
});

test('the two exact normalized matches get a full icon search without rescanning unrelated clear titles',()=>{
 const read=detectAugmentOffersFromOcrLines([
  line('罪恶快感',600),line('急救用具',960),line('罪恶快感！',1320),
 ],game.augments);
 const plan=planIconSearch(matcher,1920,1080,null,read.geometry,read.slots,false);
 assert.deepEqual(plan.layouts[0].specs.map(s=>[s.slot,s.searchGrid]),[[0,true],[2,true]]);
});

async function readNestedTitle(text,ink,options={}){
 const size={width:1920,height:1080},anchors=[line('双发快射',600),line('急救用具',960)];
 const rows=[...anchors,...(options.extra||[]),line(text,1320)];
 const worker={recognizeFrame:async()=>({status:'ok',rows})};
 const image={getSize:()=>size,crop:({width,height})=>({toBitmap(){
  const pixels=Buffer.alloc(width*height*4);
  const left=Math.floor((width-ink)/2),top=Math.floor((height-22)/2);
  for(let y=top;y<top+22;y++)for(let x=left;x<left+ink;x++){
   if(x%4!==2)pixels.fill(255,(y*width+x)*4,(y*width+x+1)*4);
  }
  return pixels;
 }})};
 const band={cropX:0,cropY:0,cropW:size.width,cropH:size.height,
  image:{resize:()=>({getSize:()=>size,toPNG:()=>Buffer.alloc(1)})}};
 const probes=[];
 const offers=await readHexOffers(image,band,{
  matcher,worker,augments:game.augments,items:game.items,stillCurrent:()=>true,
  inspectIcons:async(_,plan)=>({layout:0,icons:plan.layouts[0].specs.map(({slot,searchGrid})=>{
   probes.push([slot,searchGrid]);
   const scores=options.scores??[['无限循环往复',.95],['循环往复',.91]];
   const candidates=scores.map(([name,score])=>({...named(name),score}));
   return {slot,best:candidates[0],candidates,verified:options.verified===false?null:candidates[0]};
  })}),
 });
 return {probes,slot:offers.slots[2],ids:offers.slots.map(s=>s?.id)};
}

test('an embedded title needs an independent icon and visible prefix or extra ink',async()=>{
 const longer=named('无限循环往复').id;
 const read=await readNestedTitle('循环往复',158);
 assert.deepEqual(read.probes,[[2,true]]);
 assert.deepEqual(read.ids,[named('双发快射').id,named('急救用具').id,longer]);
 assert.equal(read.slot.candidates[0].id,longer);
 const partial=await readNestedTitle('环往复',96,{extra:[line('无',1256,440,20)]});
 assert.equal(partial.slot.id,longer);
 assert.equal((await readNestedTitle('环往复',96,{extra:[line('无',1256,520,20)]})).slot.id,null);
 assert.equal((await readNestedTitle('循环往复',96)).slot.id,null);
 assert.equal((await readNestedTitle('循环往复',158,{verified:false})).slot.id,null);
});

test('a genuine short title remains valid next to a close icon from the same family',async()=>{
 const scores=[['循环往复',.95],['无限循环往复',.94]];
 const short=await readNestedTitle('循环往复',96,{scores});
 assert.deepEqual(short.probes,[[2,true]]);
 assert.equal(short.slot.id,named('循环往复').id);
 const enlarged=await readNestedTitle('循环往复',160,{scores});
 assert.equal(enlarged.slot.id,short.slot.id);
 const siphon=await readNestedTitle('虹吸',44,{scores:[['虹吸',.94]]});
 assert.deepEqual(siphon.probes,[[2,true]]);
 assert.equal(siphon.slot.id,named('虹吸').id);
});

test('shared artwork and extra width cannot independently identify an upgrade',async()=>{
 const options={verified:false,scores:[['属性！',.95],['属性叠属性！',.95],['属性叠属性叠属性！',.95]]};
 const short=await readNestedTitle('属性！',58,options);
 assert.equal(short.slot.id,named('属性！').id);
 const covered=await readNestedTitle('属性！',126,options);
 assert.equal(covered.slot.id,null);
 assert.ok(covered.slot.candidates.some(c=>c.id===named('属性叠属性！').id));
});

test('only active longer names trigger the additional grid search across catalog changes',()=>{
 const rows=[{id:1,name:'虹吸'},{id:2,name:'灵魂虹吸',catalogEnabled:false},{id:3,name:'虹吸！'}];
 assert.equal(titleExtensions(rows).has(1),false);
 rows[1].catalogEnabled=true;
 assert.deepEqual(titleExtensions(rows).get(1).ids,[2]);
 assert.equal(titleExtensions(rows).has(2),false);
 rows[1].name='灵魂收割';
 assert.equal(titleExtensions(rows).has(1),false);
});

test('the full local title index preserves punctuation variants, excludes disabled entries and invalidates same-size mutations',()=>{
 for(const a of enabled){
  assert.equal(matchAugmentByText(a.name,game.augments,1)[0]?.id,a.id,a.name);
 }
 const rows=[{id:1,name:'罪恶快感'},{id:2,name:'罪恶快感！'},{id:3,name:'残忍',catalogEnabled:false}];
 assert.equal(matchAugmentByText('罪恶 快感!',rows)[0].id,2);
 assert.equal(matchAugmentByText('【罪恶快感】',rows)[0].id,1);
 assert.deepEqual(matchAugmentByText('残忍',rows),[]);
 rows[2].catalogEnabled=true;
 assert.equal(matchAugmentByText('残忍',rows)[0].id,3);
 rows[2].name='锐利';
 assert.deepEqual(matchAugmentByText('残忍',rows),[]);
 assert.equal(matchAugmentByText('锐利',rows)[0].id,3);
 assert.deepEqual(matchAugmentByText('邦',game.augments),[]);
 assert.equal(fuseCardRecognition(null,'属性',game.augments).id,null);
 const decorated=named('属性！');
 assert.equal(fuseCardRecognition(null,'属性!',game.augments).id,decorated.id);
 const icon={...decorated,score:.93};
 assert.equal(fuseCardRecognition({best:icon,candidates:[icon]},'属性',game.augments).id,decorated.id);
 const raw=detectAugmentOffersFromOcrLines([line('属性',600),line('急救用具',960),line('虚幻武器',1320)],game.augments);
 assert.equal(raw.slots[0]?.id,null);
});

test('a complete wrapped title takes precedence over its shorter first line, without promoting adjacent description text',()=>{
 const target=named('属性叠属性叠属性！');
 const read=detectAugmentOffersFromOcrLines([
  line('属性叠属性',600,426),line('叠属性！',598,454),line('珠光护手',960),line('罪恶快感！',1320),
  line('参与击杀后获得移动速度',1320,520),line('获得额外的属性',600,520),
 ],game.augments,{preferIds:new Set([named('罪恶快感').id])});
 assert.equal(read.visible,true);
 assert.deepEqual(read.slots.map(s=>s.id),[target.id,named('珠光护手').id,named('罪恶快感！').id]);
});

test('a nested second line cannot replace the full title when both lines lost a glyph',()=>{
 const hand=(first,last)=>detectAugmentOffersFromOcrLines([
  first,last,line('珠光护手',960),line('罪恶快感！',1320),
 ],game.augments);
 const first=line('属性属性',600,426,94,21);
 for(const suffix of ['属性！','疊属性！']){
  const read=hand(first,line(suffix,604,452,56,20));
  assert.equal(read.slots[0].id,named('属性叠属性叠属性！').id);
  assert.ok(read.slots[0].ocrScore<.85,'a weak join still needs verification');
 }
 const broken=hand(line('属属性',600,426,95,20),line('属性！',603,451,45,20));
 assert.equal(broken.slots[0]?.id,null);
 assert.equal(broken.slots[0]?.ocrText,'');
 const single=hand(line('属性！',600,442),line('获得额外属性',600,496,100,13));
 assert.equal(single.slots[0].id,named('属性！').id);
});

function titleImage(...rows){
 const rect={x:0,y:0,width:92,height:44};
 const pixels=Buffer.alloc(rect.width*rect.height*4);
 for(const [x,y,w,h] of rows)for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  if(i%4===2)continue;
  const p=4*((y+j)*rect.width+x+i);
  pixels.fill(245,p,p+4);
 }
 const image={getSize:()=>rect,crop:()=>({toBitmap:()=>pixels})};
 return {image,rect};
}

test('two centered title lines are read in order and stay within a single OCR strip row',()=>{
 const {image,rect}=titleImage([22,5,48,14],[30,24,32,14]);
 const cell=readTitlePixels(image,rect);
 assert.deepEqual([cell.w,cell.h,cell.copies],[81,14,1]);
 assert.equal(cell.gray[48],0);
 assert.ok(cell.gray[49]>0);
 const strip=titleStrip(image,[{titleRect:rect,slot:2}]);
 assert.deepEqual(strip.rows,[{slot:2,copies:1,rowTop:0,glyph:24}]);
 assert.equal(strip.buffer.length,strip.width*strip.height*4);
});

test('a clipped edge, a description, unaligned lines or a speck cannot be joined as title text',()=>{
 for(const first of [[22,0,48,14],[22,5,48,7],[0,5,48,14],[42,5,8,2]]){
  const {image,rect}=titleImage(first,[30,24,32,14]);
  const region=readTitlePixels(image,rect);
  assert.equal(region?.width,rect.width);
 }
 const blank=titleImage();
 assert.equal(readTitlePixels(blank.image,blank.rect),null);
});

test('covered titles skip font discovery, but a faint center still receives the atlas check',async()=>{
 const rect={x:0,y:0,width:92,height:44},calls=[];
 const imageFor=ink=>({getSize:()=>rect,crop:({width,height})=>({toBitmap(){
  const pixels=Buffer.alloc(width*height*4);
  for(let y=6;y<18;y++)for(let x=20;x<60;x++)if(x%3){
   const at=(y*width+x)*4;
   pixels.fill(ink,at,at+3);
  }
  return pixels;
 }})});
 const best={id:1,name:'同名牌',score:.97};
 const checks=[{spec:{slot:1,titleRect:rect},icon:{best,candidates:[best]}}];
 const env={worker:{renderTitles:async names=>{calls.push(names);return null;},titlesPreparing:()=>true},
  nativeImage:{createFromBuffer:()=>assert.fail('unexpected image')},diagnosticOnly:true,stillCurrent:()=>true};
 assert.equal((await verifyTitleShapes(imageFor(0),checks,env)).size,0);
 assert.deepEqual(calls,[]);
 assert.equal((await verifyTitleShapes(imageFor(110),checks,env)).size,0);
 assert.deepEqual(calls,[['同名牌']]);
});

test('live frames never block on a preparing atlas and imported images can request a bounded wait',async()=>{
 const {image,rect}=titleImage([22,15,48,14]);
 const calls=[];
 const worker={renderTitles:async(names,opts)=>{calls.push([names,opts]);return null;},titlesPreparing:()=>true};
 const best={id:1,name:'同名牌',score:.95};
 const checks=[{spec:{slot:0,titleRect:rect},icon:{best,candidates:[best]}}];
 const env={worker,nativeImage:{createFromBuffer:()=>assert.fail('a missing atlas has no pixels')},stillCurrent:()=>true};
 for(const diagnosticOnly of [false,true]){
  const hits=await verifyTitleShapes(image,checks,{...env,diagnosticOnly});
  assert.equal(hits.size,0);
 }
 assert.deepEqual(calls,[
  [['同名牌'],{compact:false,wait:false}],
  [['同名牌'],{compact:false,wait:true}],
 ]);
});

test('tiny title recovery is deferred, requires a strong compatible icon and rejects tied glyphs',async()=>{
 const {image,rect}=titleImage([22,15,48,14]);
 async function read({score=.96,second=score,same=false,current=true}={}){
  const calls=[],queries=[];
  const worker={renderTitles:async(names,options)=>{
   calls.push(options.fine?'fine':options.compact?'compact':'normal');
   return {names,stride:options.fine?192:options.compact?252:128};
  }};
  const nativeImage={createFromBuffer:({names,stride})=>{
   const width=92,height=stride*names.length,pixels=Buffer.alloc(width*height*4);
   for(const [i,name] of names.entries()){
    const w=stride===192&&(same||name==='乙')?48:16;
    for(let y=3;y<17;y++)for(let x=0;x<w;x++)if(x%4!==2){
     const pos=((i*stride+y)*width+22+x)*4;
     pixels.fill(245,pos,pos+4);
    }
   }
   return {getSize:()=>({width,height}),toBitmap:()=>pixels};
  }};
  const best={id:1,name:'甲',score},other={id:2,name:'乙',score:second};
  const checks=[{spec:{slot:2,titleRect:rect},icon:{best,candidates:[best,other]}}];
  const env={worker,nativeImage,stillCurrent:()=>true};
  assert.equal((await verifyTitleShapes(image,checks,env,queries)).size,0);
  assert.deepEqual(calls,['normal','compact']);
  const result=await verifySmallTitles(queries,{...env,stillCurrent:()=>current});
  if(score<.87)assert.deepEqual(calls,['normal','compact']);
  else assert.deepEqual(calls,['normal','compact','fine']);
  return result.get(2)?.id;
 }
 assert.equal(await read(),2);
 assert.equal(await read({score:.82}),undefined);
 assert.equal(await read({second:.9}),undefined);
 assert.equal(await read({same:true}),undefined);
 assert.equal(await read({current:false}),undefined);
});

test('any two aligned titles retain their actual slot indices in nominal three- and four-card rows',()=>{
 for(const count of [3,4]){
  const specs=defaultHexCardSlots(1920,1080,count);
  for(let i=0;i<count-1;i++)for(let j=i+1;j<count;j++){
   const read=detectAugmentOffersFromOcrLines([
    line('珠光护手',specs[i].centerX),line('虚幻武器',specs[j].centerX),
   ],game.augments);
   assert.equal(read.visible,true);
   assert.equal(read.slots.length,count,'slots '+i+','+j+' in '+count);
   assert.equal(read.slots[i]?.id,named('珠光护手').id);
   assert.equal(read.slots[j]?.id,named('虚幻武器').id);
   assert.deepEqual(read.missingSlots,specs.map(s=>s.slot).filter(k=>k!==i&&k!==j));
  }
 }
});

test('a shared icon cannot become a confident ID based on champion popularity alone',()=>{
 const names=['物理转魔法','魔法转物理'];
 const [a,b]=names.map(named);
 const candidates=[a,b].map(({id,name})=>({id,name,score:0.97}));
 const icon={slot:1,candidates,best:candidates[0],margin:0};
 const opts={preferIds:new Set([b.id])};
 const tentative=fuseCardRecognition(icon,'',game.augments,opts);
 assert.equal(tentative.id,null);
 assert.equal(tentative.confidence,'low');
 assert.equal(tentative.candidates[0].id,b.id);
 assert.equal(fuseCardRecognition(icon,a.name,game.augments,opts).id,a.id);
 assert.equal(fuseCardRecognition(icon,b.name,game.augments,opts).id,b.id);
});

test('icon confirmation combines distinct center and detail matches and declines contradictory close calls',()=>{
 const center={id:1,name:'甲',score:.93};
 const alt={id:2,name:'乙',score:.913};
 const detail=(candidate,score)=>({candidate,score});
 const icon={best:center,margin:.017};
 assert.equal(selectVerifiedIcon(icon,[detail(alt,.943),detail(center,.914)]),null);
 assert.equal(selectVerifiedIcon(icon,[detail(alt,.97),detail(center,.91)]),alt);
 const noisy={best:{...center,score:.861},margin:.063};
 assert.equal(selectVerifiedIcon(noisy,[detail(alt,.815),detail(noisy.best,.802)]),null);
 const clear={best:{...center,score:.98},margin:.01};
 const ranked=[detail(clear.best,.976),detail(alt,.953)];
 assert.equal(selectVerifiedIcon(clear,ranked),clear.best);
 assert.equal(selectVerifiedIcon({...clear,margin:0},ranked),null);
 assert.equal(selectVerifiedIcon(clear,[ranked[0],detail(alt,.976)]),null);
});

test('an incomplete title can separate punctuation variants only with one clear matching icon family',()=>{
 const rect={x:420,y:410,width:200,height:80};
 const plain=named('罪恶快感'),marked=named('罪恶快感！');
 const hint=(text,top,score=.93,other)=>{
  const best={id:top.id,score},candidates=other?[best,other]:[best];
  return columnTitleHint([line(text,520)],rect,{best,candidates},game.augments);
 };
 assert.equal(hint('罪快感',marked)?.id,marked.id);
 assert.equal(hint('罪快感',plain)?.id,plain.id);
 assert.equal(hint('罪恶快感',marked)?.id,marked.id);
 assert.equal(hint('罪恶快感！',plain),null);
 assert.equal(hint('快感',plain),null);
 assert.equal(hint('罪快感',plain,.88),null);
 assert.equal(hint('罪恶快',marked,.95,{id:plain.id,score:.94}),null);
 assert.equal(hint('罪恶快',named('急救用具'),.95,{id:marked.id,score:.94}),null);
});

test('a partial title is evidence only in the correct column and icon family',()=>{
 const rect={x:420,y:410,width:200,height:80};
 const best={...named('缩小引擎'),score:.94};
 const icon={best,candidates:[best]};
 const match=rows=>columnTitleHint(rows,rect,icon,game.augments);
 const weak=match([line('缟小引蘩',520)]);
 assert.equal(weak.id,best.id);
 assert.ok(weak.score<.64);
 assert.equal(match([line('缩小引擎',520)]).score,1);
 assert.equal(match([line('缩小引擎',520,512)]),null);
 assert.equal(match([line('缩小引擎',810)]),null);
 assert.equal(match([line('暗影疾奔',520)]),null);
 assert.equal(match([line('缩小引擎',520,440,45,7)]),null);
});

test('item-name columns need visual support and explicit upgrade names remain valid',async()=>{
 const read=async(names,icons=[],score=.94)=>{
  const W=1920,H=1080;
  const band={image:{},cropX:0,cropY:0,cropW:W,cropH:H};
  const image={getSize:()=>({width:W,height:H})};
  const worker={recognizeFrame:async()=>({status:'ok',rows:names.map((s,i)=>line(s,600+360*i,450))})};
  band.image={resize:()=>({getSize:()=>({width:W,height:H}),toPNG:()=>Buffer.alloc(1)})};
  return readHexOffers(image,band,{
   matcher,worker,augments:game.augments,items:game.items,stillCurrent:()=>true,
   inspectIcons:async(_,plan)=>({layout:0,icons:plan.layouts[0].specs.map(({slot})=>{
    const best=icons[slot]?{...named(icons[slot]),score}:null;
    return {slot,best,candidates:best?[best]:[],margin:best?.score||0};
   })}),
  });
 };
 const short=['死亡之舞','风暴狂涌','贪欲九头蛇'];
 const shop=await read(short);
 assert.equal(shop.visible,false);
 assert.ok(shop.slots.every(s=>!s?.id));
 const overlap=['残忍','终极九头蛇','沃格勒特的巫师帽'];
 assert.equal((await read(overlap)).visible,false);
 const weak=await read(short,short.map(n=>'升级：'+n),.76);
 assert.equal(weak.visible,false);
 assert.equal((await read(['','死亡之','急救用具'])).visible,false);
 const supported=await read(overlap,overlap);
 assert.equal(supported.visible,true);
 assert.deepEqual(supported.slots.map(s=>s.id),overlap.map(n=>named(n).id));
 const upgrades=short.map(n=>'升级：'+n);
 assert.deepEqual((await read(upgrades)).slots.map(s=>s.id),upgrades.map(n=>named(n).id));
});

test('a dropped glyph in a repeated title stays closer to the complete name than the embedded shorter tier',()=>{
 const top=matchAugmentByText('属性属性叠属性！',game.augments,2);
 assert.equal(top[0].name,'属性叠属性叠属性！');
 assert.equal(top[1].name,'属性叠属性！');
 assert.ok(top[0].score>top[1].score);
 const rows=[{id:1,name:'同名'},{id:2,name:'同名'}];
 assert.deepEqual(matchAugmentByText('同名',rows).map(c=>c.id),[1,2]);
 assert.equal(fuseCardRecognition(null,'同名',rows).id,null);
});

test('a decorated short title can confirm a close icon, while a genuine conflict retains both corrections',()=>{
 const candidates=['狂热者','双生火焰','邦！'].map((name,i)=>({...named(name),score:i===2?.94:.956}));
 const icon={slot:1,best:candidates[0],candidates};
 assert.equal(fuseCardRecognition(icon,'邦!',game.augments).id,named('邦！').id);
 const conflict=fuseCardRecognition(icon,'终极唤醒',game.augments);
 assert.equal(conflict.id,null);
 assert.equal(conflict.method,'conflict');
 assert.equal(conflict.candidates[1].id,named('终极唤醒').id);
});

test('an offset four-card row keeps its unrecognized first column and rejects unrelated layout hints',()=>{
 const geometry={imageWidth:1280,imageHeight:960,centersX:[297,506,715,921],titleY:414,cardCount:4};
 const detected=detectAugmentOffersFromOcrLines([
  line('全凭身法',506,404),line('坦克引擎',716,404),line('穿针引线',921,404),
 ],game.augments,{imageWidth:1280,imageHeight:960});
 const aligned=alignCardRow(detected,geometry);
 assert.equal(aligned.visible,true);
 assert.deepEqual(aligned.missingSlots,[0]);
 assert.deepEqual(aligned.slots.map(s=>s?.slot),[undefined,1,2,3]);
 assert.deepEqual(aligned.slots.slice(1).map(s=>s.id),['全凭身法','坦克引擎','穿针引线'].map(n=>named(n).id));
 assert.equal(alignCardRow(detected,{...geometry,titleY:527}),detected);
 assert.equal(alignCardRow(detected,{...geometry,centersX:[331,611,881]}),detected);
});

test('secondary OCR maps repeated short text back to only the supplied missing slots',()=>{
 const strip={rows:[{slot:0,copies:3},{slot:3,copies:3}]};
 const hits=readTitleStrip(strip,[
  line('大力大力大力',90,10),line('残忍',35,65),line('残忍',105,65),line('残忍',170,65),
 ],game.augments);
 assert.deepEqual([...hits].map(([i,hit])=>[i,hit.id]),[[0,named('大力').id],[3,named('残忍').id]]);
 const blank=readTitleStrip(strip,[line('装备商店',70,12)],game.augments);
 assert.equal(blank.size,0);
});

function bandFixture(centers=[],thin=false,visible=centers){
 const width=1200,height=thin?900:700,cropX=94,cropY=height*.24,cropW=1010,cropH=height*.36;
 const pixels=Buffer.alloc(cropW*cropH*4,0);
 const rect=(cx,cy,w,h,v)=>{
  for(let y=cy-cropY-h/2;y<cy-cropY+h/2;y++)for(let x=cx-cropX-w/2;x<cx-cropX+w/2;x++){
   const i=(y*cropW+x)*4;
   pixels[i]=pixels[i+1]=pixels[i+2]=v;pixels[i+3]=255;
  }
 };
 for(const cx of centers){
  if(thin){
   rect(cx,282,68,40,210);
   for(let x=-24;x<=24;x+=12)rect(cx+x,366,8,12,218);
   for(let x=-36;x<=36;x+=12)rect(cx+x,426,8,8,155);
   continue;
  }
  rect(cx,232,32,32,225);
  if(visible.includes(cx))for(let x=-24;x<=24;x+=12)rect(cx+x,304,8,16,235);
  for(let x=-42;x<=42;x+=12)rect(cx+x,356,8,10,145);
 }
 const image={getSize:()=>({width:cropW,height:cropH}),toBitmap:()=>pixels,
  crop:({width,height})=>({resize:()=>({getSize:()=>({width,height})})})};
 return {width,height,rect,band:{image,cropX,cropY,cropW,cropH}};
}

test('visual layout estimates centered title columns without treating a blank frame as a hand',()=>{
 for(const centers of [[395,600,805],[330,510,690,870]]){
  const {width,height,band}=bandFixture(centers);
  const row=locateCardRow(band,width,height);
  assert.equal(row.cardCount,centers.length);
  assert.ok(Math.abs(row.titleY-304)<4);
  assert.ok(row.centersX.every((x,i)=>Math.abs(x-centers[i])<3));
 }
 const {width,height,band}=bandFixture();
 assert.equal(locateCardRow(band,width,height),null);
});

test('two surviving titles use independent icon columns to resolve the same outer span as three or four slots',()=>{
 for(const centers of [[330,600,870],[330,510,690,870]]){
  for(const [i,x] of centers.entries())for(const [j,z] of centers.entries()){
   if(j<=i)continue;
   const {width,height,band}=bandFixture(centers,false,[x,z]);
   const proposal=locateCardRow(band,width,height);
   assert.equal(proposal?.cardCount,centers.length);
   assert.ok(Math.abs(proposal.titleY-304)<4);
   assert.ok(proposal.centersX.every((v,k)=>Math.abs(v-centers[k])<3));
   const detected=detectAugmentOffersFromOcrLines([line('连锁反应',x,304),line('飞升仪式',z,304)],
    game.augments,{imageWidth:width,imageHeight:height});
   const fixed=alignCardRow(detected,proposal);
   assert.equal(fixed.slots[i]?.id,named('连锁反应').id);
   assert.equal(fixed.slots[j]?.id,named('飞升仪式').id);
  }
 }
});

test('a raised title above a dense description keeps the fourth card in its own column',()=>{
 const {width,height,band,rect}=bandFixture();
 const centers=[321,507,693,879];
 for(const [i,x] of centers.entries()){
  rect(x,i===1?296:304,i===3?86:58,14,237);
  for(const y of [332,342,352])rect(x,y,132,8,168);
 }
 const proposal=locateCardRow(band,width,height);
 assert.equal(proposal?.cardCount,4);
 assert.ok(Math.abs(proposal.titleY-300)<4);
 const outer=detectAugmentOffersFromOcrLines([line('连锁反应',321,297,58,14),line('飞升仪式',879,297,58,14)],
  game.augments,{imageWidth:width,imageHeight:height});
 const fixed=alignCardRow(outer,proposal);
 assert.deepEqual(fixed.slots.map(s=>s?.id),[named('连锁反应').id,undefined,undefined,named('飞升仪式').id]);
 assert.deepEqual(fixed.missingSlots,[1,2]);
});

test('one long title does not make a lower description the title row for all four cards',()=>{
 const {width,height,band,rect}=bandFixture();
 const centers=[321,507,693,879];
 for(const [i,x] of centers.entries()){
  rect(x,i===1?296:304,i===1?124:58,14,237);
  for(const y of [332,342,352])rect(x,y,132,8,168);
  if(i<2)rect(x,368,78,12,161);
 }
 const proposal=locateCardRow(band,width,height);
 assert.equal(proposal?.cardCount,4);
 assert.ok(Math.abs(proposal.titleY-300)<4);
 assert.ok(proposal.centersX.every((x,i)=>Math.abs(x-centers[i])<3));
});

test('a raised title row stays above a paragraph even when one line is only slightly wider',()=>{
 // Change the hover height, the separation before the paragraph and its
 // line wrapping independently. The intended heading is at y=295–297.
 for(const [count,lift,titleHeight,y,lines,h] of [[3,10,18,326,3,10],[3,8,16,336,3,8],[4,6,16,330,1,16]]){
  const {width,height,band,rect}=bandFixture();
  const centers=count===3?[376,600,824]:[321,507,693,879];
  for(const [i,x] of centers.entries()){
   rect(x,i===1?300-lift:300,i===2?116:62,titleHeight,237);
   for(let j=0;j<lines;j++)rect(x,y+j*(h+2),i===2?144:162,h,168);
   if(lines===1)rect(x,y+h+9,112,10,166);
  }
  const row=locateCardRow(band,width,height);
  assert.equal(row?.cardCount,count);
  assert.ok(Math.abs(row.titleY-(300-lift/2))<=2);
  assert.ok(row.centersX.every((x,i)=>Math.abs(x-centers[i])<3));
 }
});

test('a narrow graphic over an isolated line of long names does not turn the names into body text',()=>{
 for(const [y,h] of [[246,16],[252,28]]){
  const {width,height,band,rect}=bandFixture();
  for(const x of [376,600,824]){
   rect(x,y,38,h,219);
   rect(x,296,118,16,232);
  }
  const row=locateCardRow(band,width,height);
  assert.equal(row?.cardCount,3);
  assert.ok(Math.abs(row.titleY-296)<3);
 }
});

test('when a description repeats a title, compare the baselines of competing three and four-card layouts',()=>{
 const opts={imageWidth:1920,imageHeight:1200};
 const left=line('急速之追求',545,480,117,26),right=line('神圣干预',1411,464,96,26);
 const row=detectAugmentOffersFromOcrLines([
  left,line('罪恶快感！',971,481,110,26),line('罪恶快感',1113,534,72,18),right,
 ],game.augments,opts);
 assert.deepEqual(row.slots.map(s=>s?.id),['急速之追求','罪恶快感！','神圣干预'].map(n=>named(n).id));
 const four=detectAugmentOffersFromOcrLines([
  right,line('罪恶快感！',977,534,80,18),left,line('罪恶快感',1113,481,98,26),
 ],game.augments,opts);
 assert.deepEqual(four.slots.map(s=>s?.id),[named('急速之追求').id,undefined,named('罪恶快感').id,named('神圣干预').id]);
});

test('an ambiguous body fragment cannot move a confirmed rightmost title to a phantom fourth card',()=>{
 const proposal={imageWidth:1920,imageHeight:810,titleY:338,cardCount:3,centersX:[690,968,1244]};
 const detected=detectAugmentOffersFromOcrLines([
  line('牙仙子',691,324,56,18),line('罪恶快',1057,376,32,12),line('翻倍时间',1245,334,74,18),
 ],game.augments,proposal);
 assert.equal(detected.slots.length,4);
 assert.equal(detected.slots[2].confidence,'low');
 const fixed=alignCardRow(detected,proposal);
 assert.deepEqual(fixed.slots.map(s=>s?.id),[named('牙仙子').id,undefined,named('翻倍时间').id]);
 assert.deepEqual(fixed.missingSlots,[1]);
 for(const change of [
  row=>{row.slots[0].confidence='medium';},
  row=>{row.slots[2].id=named('罪恶快感！').id;},
  row=>{row.missingSlots=[];},
 ]){
  const row=structuredClone(detected);change(row);
  assert.equal(alignCardRow(row,proposal),row);
 }
});

test('a gap between labels alone cannot infer a fourth slot from a blank or an uninterrupted bar',()=>{
 for(const fill of [0,235]){
  const {width,height,band}=bandFixture([330,510,690,870],false,[330,870]);
  const pixels=band.image.toBitmap(),stride=band.cropW*4;
  pixels.fill(fill,(216-band.cropY)*stride,(248-band.cropY)*stride);
  pixels.fill(0,(330-band.cropY)*stride);
  assert.equal(locateCardRow(band,width,height),null);
 }
});

test('a small four-column title row keeps the right edge in slot four when only the outer names are readable',()=>{
 const centers=[240,480,720,960];
 const {width,height,band}=bandFixture(centers,true);
 const detected=detectAugmentOffersFromOcrLines([line('连锁反应',240,366),line('飞升仪式',960,366)],
  game.augments,{imageWidth:width,imageHeight:height});
 const proposal=locateCardRow(band,width,height);
 assert.equal(proposal?.cardCount,4);
 assert.ok(Math.abs(proposal.titleY-366)<3);
 const anchored=alignCardRow(detected,proposal);
 assert.equal(anchored.slots.length,4);
 assert.equal(anchored.slots[3].id,named('飞升仪式').id);
 assert.deepEqual(anchored.missingSlots,[1,2]);
 // No supporting description row. Thin text alone must not create a hand.
 band.image.toBitmap().fill(0,(400-band.cropY)*band.cropW*4);
 assert.notEqual(locateCardRow(band,width,height)?.titleY,proposal.titleY);
});

test('layout and native OCR share one bitmap per read and never reuse pixels across frames',async()=>{
 const {width,height,band}=bandFixture();
 let copies=0,frames=0;
 band.image.toBitmap=()=>Buffer.alloc(band.cropW*band.cropH*4,++copies);
 const image={getSize:()=>({width,height})};
 const worker={recognizeImage:async crop=>{
  assert.equal(crop.toBitmap()[0],++frames);
  return {status:'empty',rows:[]};
 }};
 const env={worker,matcher,augments:game.augments,stillCurrent:()=>true};
 for(let i=0;i<2;i++)assert.equal((await readHexOffers(image,band,env)).visible,false);
 assert.equal(copies,2);
 assert.equal(frames,2);
});

test('a shared icon needs distinctive effect text in its own column before it can fill a damaged title',()=>{
 const geometry={imageWidth:1920,imageHeight:1080,centersX:[600,960,1320],spacing:360,titleY:450};
 const candidates=['有始有终','牙仙子'].map(name=>({id:named(name).id,score:.965}));
 const icon={best:candidates[0],candidates};
 const phrase=(text,cx=960,y=514)=>line(text,cx,y,200,18);
 const match=(rows,ref=icon,data=game.augments)=>matchCardDescription(rows,geometry,1,ref,data);
 const first=phrase('获得先攻和黑暗收割基石符文。');
 const second=phrase('爆裂敌人会掉落牙齿。');
 const more=phrase('拾取牙齿会提供给你永久的穿甲和法术穿透。',960,540);
 assert.equal(match([first]),candidates[0]);
 assert.equal(match([more,second]),candidates[1]);
 assert.equal(match([first,more]),null,'different effects in one column');
 assert.equal(match([phrase(first.text,600)]),null,'adjacent slot');
 assert.equal(match([phrase(first.text,960,441)]),null,'title text');
 assert.equal(match([phrase('获得50%额外攻击力')]),null);
 assert.equal(match([phrase(named('终极唤醒').description)]),null,'unrelated effect');
 assert.equal(match([first],{...icon,best:{score:.8}}),null);
 assert.equal(match([more],{...icon,candidates:[candidates[0]]}),null);
 assert.equal(match([more],{...icon,candidates:[candidates[0],{...candidates[1],score:.948}]}),null,
  'a real description paired with a nearby but different icon is insufficient');
 const catalog=candidates.map((c,i)=>({...c,name:'测试'+i,description:i?more.text:first.text}));
 assert.equal(match([first],icon,catalog),candidates[0]);
 catalog[1].description=first.text;
 assert.equal(match([first],icon,catalog),null,'same-size dataset change and identical descriptions');
 const rect=effectRegion(geometry,[{spec:{slot:1}}]);
 assert.ok(rect.cropX>geometry.centersX[0]&&rect.cropX+rect.cropW<geometry.centersX[2]);
 assert.ok(rect.cropY>geometry.titleY&&rect.cropY+rect.cropH<700);
});

test('small effect text can lose glyphs, but repetitions and effects differing only by a number remain ambiguous',()=>{
 const geometry={centersX:[600,960,1320],spacing:360,titleY:450,imageHeight:1080};
 const read=(text,names)=>{
  const candidates=names.map(name=>({id:named(name).id,score:.968}));
  return matchCardDescription([line(text,960,516,216,16)],geometry,1,{best:candidates[0],candidates},game.augments);
 };
 const similar=['大法师','缩小射线'];
 assert.equal(read('攻击会巨扌《伤与体型削减15％攻',similar)?.id,named('缩小射线').id);
 assert.equal(read('体型削减体型削减体型削减体型削减',similar),null);
 assert.equal(read('获得近战250/远程150攻击距离。',['更万用的瞄准镜','最万用的瞄准镜']),null);
});

test('shop effects cannot identify a missing augment, including a single damaged glyph',()=>{
 const geometry={centersX:[600,960,1320],spacing:360,titleY:450,imageHeight:1080};
 const read=(text,names=['吵闹鬼','防护面纱'],items=game.items)=>{
  const candidates=names.map(name=>({id:named(name).id,score:.968}));
  return matchCardDescription([line(text,960,516,236,16)],geometry,1,{best:candidates[0],candidates},game.augments,items)?.id;
 };
 const spell='提供一层法术护盾来格挡下一个敌方技能。';
 assert.equal(read('50攻击力 15穿甲 250生命值 废除 '+spell),undefined);
 for(const text of [spell,spell.replace('一层','一屋'),spell.replace('格挡','格'),spell.replace('敌方','敌敌方')]){
  assert.equal(read(text),undefined,text);
 }
 assert.equal(read(named('防护面纱').description),named('防护面纱').id);
 // Lightfoot boots omit 和. An exact augment fragment beats a near match.
 assert.equal(read('50移动速度和50%减速抗性。',['练腿日','防护面纱']),named('练腿日').id);
 assert.equal(read(spell,undefined,{}),named('防护面纱').id,'a different data generation must not inherit the old item text');
 assert.equal(read(spell),undefined);
});

test('effect fragments cannot win by combining common words in reverse order',()=>{
 const geometry={centersX:[600,960,1320],spacing:360,titleY:450,imageHeight:1080};
 const read=(names,text,catalog=game.augments)=>{
  const candidates=names.map(name=>({id:named(name).id,score:.968}));
  return matchCardDescription([line(text,960,516,225,16)],geometry,1,{best:candidates[0],candidates},catalog)?.id;
 };
 const group=['重量级打击手','神射法师'];
 assert.equal(read(group,'获得20–80（随等级）法术强度。 你的攻击造成相当于你3.'),undefined);
 for(const name of group)assert.equal(read(group,named(name).description),named(name).id);
 const transformation=['质变：黄金阶','质变：棱彩阶','质变：混沌'];
 const phrase='获得1个随机棱彩阶强化符文。';
 // Every four-character run is shared, but the complete effect is unique.
 assert.equal(read(transformation,phrase),named('质变：棱彩阶').id);
 assert.equal(read(transformation,'获得1个随机阶强化符文。'),undefined);
 assert.equal(read(transformation,phrase,[...game.augments,{id:9001,description:phrase+'并且回复生命值。'}]),undefined);
});

test('only a complete bracketed skill effect resolves shared icons with identical Chinese wording',()=>{
 const geometry={centersX:[600,960,1320],spacing:360,titleY:450,imageHeight:1080};
 const family=['面包和黄油','面包和果酱','面包和奶酪','重型','厄运','鞭挞','力量'];
 const candidates=family.map(name=>({id:named(name).id,score:.97}));
 const read=(text,rows=candidates,data=game.augments)=>matchCardDescription([line(text,960,516,216,16)],geometry,1,{best:rows[0],candidates:rows},data)?.id;
 for(const name of family){
  const a=named(name);
  assert.equal(read(a.description),a.id);
  assert.equal(read(a.description.replace(/[0-9]+/gu,'42').replace('【','〖').replace('】','〕').toLowerCase()),a.id);
 }
 assert.equal(read('你的〔Ｗ〗技能获得15技能急速。'),named('面包和果酱').id);
 for(const text of ['你的(0)技能获得100技能急速','你的Q技能获得100技能急速','你的【Q】技能获得','你的【Q】技能获得1技能急速以及治疗','你的【Q】技能获得E技能急速','你的【R】技能获得100技能急速',
  named('重型').description.replace('获得Q','获得W'),named('重型').description.replace('获得Q','获得')]){
  assert.equal(read(text),undefined,text);
 }
 const ref=named('面包和果酱');
 assert.equal(read(ref.description,candidates.filter(c=>c.id!==ref.id)),undefined);
 assert.equal(read(ref.description,candidates.map(c=>c.id===ref.id?{...c,score:.9}:c)),undefined);
 const catalog=game.augments.map(a=>({...a}));
 catalog.find(a=>a.id===ref.id).catalogEnabled=false;
 assert.equal(read(ref.description,candidates,catalog),undefined);
 catalog.find(a=>a.id===ref.id).catalogEnabled=true;
 assert.equal(read(ref.description,candidates,catalog),ref.id);
 catalog.find(a=>a.name==='面包和黄油').description=ref.description.replace('100','50');
 assert.equal(read(ref.description,candidates,catalog),undefined);
});

test('description recovery reuses existing lines and is bounded to one crop for a confirmed hand',async()=>{
 const geometry={imageWidth:1920,imageHeight:1080,centersX:[420,780,1140,1500],spacing:360,titleY:450};
 const candidates=['有始有终','牙仙子'].map(name=>({id:named(name).id,score:.95}));
 const icon={best:candidates[0],candidates};
 const missing=()=>({id:null,method:'ambiguous',candidates});
 const unresolved=[1,3].map(slot=>({spec:{slot},icon}));
 const slots=[{id:7,ocrScore:1},missing(),missing(),missing()];
 const rows=[line(named('有始有终').description,780,515),line('爆裂敌人会掉落牙齿。拾取牙齿会提供给你永久的穿甲和法术穿透。',1500,518,210,18)];
 const context={slots,geometry,augments:game.augments,unresolved};
 let reads=0;
 const read=async()=>{reads++;return rows;};
 await recoverCardDescriptions(context,read);
 assert.equal(reads,0,'a single title cannot authorize a description search');
 slots[2]={id:9,ocrScore:1};
 await recoverCardDescriptions(context,read);
 assert.equal(reads,1);
 assert.deepEqual(slots.map(s=>s.id),[7,candidates[0].id,9,candidates[1].id]);
 slots[1]=missing();slots[3]=missing();
 await recoverCardDescriptions({...context,wideRows:rows},read);
 assert.equal(reads,1,'do not reread a known row');
 assert.deepEqual(slots.map(s=>s.id),[7,candidates[0].id,9,candidates[1].id]);
 // A valid effect from an unrelated card cannot fill a clipped title.
 slots[1]=missing();
 const guarded={...unresolved[0],extensions:[candidates[1].id]};
 await recoverCardDescriptions({...context,unresolved:[guarded],wideRows:rows},read);
 assert.equal(slots[1].id,null);
});

test('shop-like titles require two distinct strong icon and text matches before trying an effect crop',async()=>{
 const names=['防护面纱','残忍','溢流','注魔'];
 const cards=names.map(name=>named(name)),candidates=cards.slice(2).map(c=>({id:c.id,score:.96}));
 const geometry={imageWidth:1920,imageHeight:1080,centersX:[600,960,1320],spacing:360,titleY:450};
 const confirmed={id:cards[0].id,method:'icon+ocr',iconScore:.95,ocrScore:1};
 const context={geometry,augments:game.augments,requireIcons:true,unresolved:[{spec:{slot:2},icon:{best:candidates[0],candidates}}]};
 let reads=0;
 const read=async()=>{reads++;return [line(cards[2].description,1320,514,220,18)];};
 for(const less of [{id:cards[0].id},{method:'ocr'},{iconScore:.72},{ocrScore:.7},{}]){
  const slots=[confirmed,{...confirmed,id:cards[1].id,...less},{id:null,candidates}];
  await recoverCardDescriptions({...context,slots},read);
  assert.equal(slots[2].id,Object.keys(less).length?null:cards[2].id);
 }
 assert.equal(reads,1);
});

test('independent repairs cannot turn one card into two clickable positions',()=>{
 const exact={id:7,slot:0,method:'ocr',ocrScore:1};
 const image={id:7,slot:1,method:'icon',candidates:[{id:7},{id:9}]};
 const pair=[exact,image,null];
 resolveDuplicateCards(pair);
 assert.equal(pair[0],exact);
 assert.equal(pair[1].id,null);
 assert.deepEqual(pair[1].candidates,image.candidates);
 const tied=[image,exact,{...exact,slot:2},{id:5}];
 resolveDuplicateCards(tied);
 assert.deepEqual(tied.map(c=>c.id),[null,null,null,5]);
 const overridden=[exact,image,{id:7,slot:2,manualOverride:true}];
 resolveDuplicateCards(overridden);
 assert.deepEqual(overridden.map(c=>c.id),[null,null,7]);
});

test('idle thumbnail distinguishes aligned titles from scattered effects and fails open on flashes',()=>{
 const {width,height}=watchBandSize;
 const signature=data=>computeBandSignature(data,width,height);
 const baseline=Buffer.alloc(width*height*4,76);
 const paint=(image,x,y,w,h,value)=>{
  for(let row=y;row<y+h;row++)image.fill(value,4*(row*width+x),4*(row*width+x+w));
 };
 const background=Buffer.from(baseline);
 for(let i=0;i<40;i++)paint(background,(i*59)%204,(i*37)%68,9,1,165);
 const before=signature(baseline);
 assert.equal(possibleCardRow(before,signature(background)),false);
 assert.equal(possibleCardRow(before,signature(Buffer.alloc(baseline.length,110))),true);
 assert.equal(possibleCardRow(before,new Uint8Array(48)),true);
 for(const count of [3,4])for(const y of [20,35,50]){
  for(let omitted=0;omitted<count;omitted++){
   const pixels=Buffer.from(baseline);
   for(let i=0;i<count;i++)if(i!==omitted){
    const x=Math.round(width/2+(i-(count-1)/2)*42);
    paint(pixels,x-5,y,10,3,101);
    paint(pixels,x-2,y,2,3,76);
   }
   assert.equal(possibleCardRow(before,signature(pixels)),true,'faded titles, including just the two outer choices');
  }
 }
});

test('empty-scene tolerance never suppresses an emerging row, dim stroke, broad transition or unknown sample',()=>{
 const {width,height}=watchBandSize;
 const signature=pixels=>computeBandSignature(pixels,width,height);
 const base=Buffer.alloc(width*height*4,78);
 base.fill(220,0,20);
 const before=signature(base);
 const changed=Buffer.from(base);
 const mark=(x,y,w,h,value)=>{
  for(let j=y;j<y+h;j++)changed.fill(value,(j*width+x)*4,(j*width+x+w)*4);
 };
 mark(34,17,12,1,170);
 assert.equal(sameIdleBackground(before,signature(changed)),true);
 mark(70,37,9,3,116);
 mark(142,37,9,3,116);
 assert.equal(sameIdleBackground(before,signature(changed)),false);
 const dim=Buffer.alloc(base.length,50),faint=Buffer.from(dim);
 faint.fill(80,width*15*4,(width*15+4)*4);
 assert.equal(sameIdleBackground(signature(dim),signature(faint)),false);
 assert.equal(sameIdleBackground(before,signature(Buffer.alloc(base.length,81))),false);
 assert.equal(sameIdleBackground(before,new Uint8Array(48)),false);
});

test('a tiny title edit in any card triggers re-reading while uniform noise and isolated specks do not',()=>{
 const {width,height}=watchBandSize;
 const pixels=Buffer.alloc(width*height*4,40);
 const signature=data=>computeBandSignature(data,width,height);
 const first=signature(pixels);
 assert.equal(first.length,48);
 assert.equal(bandSignatureChanged(first,signature(Buffer.alloc(pixels.length,42))),false);
 assert.equal(bandSignatureChanged(first,signature(Buffer.alloc(pixels.length,43)),3),false);
 assert.equal(bandSignatureChanged(first,signature(Buffer.alloc(pixels.length,43))),true);
 for(const x of [0,43,89,108,154,width-4]){
  const next=Buffer.from(pixels);
  const start=(width*33+x)*4;
  next.fill(142,start,start+4);
  assert.equal(bandSignatureChanged(first,signature(next)),false);
  next.fill(72,start+4,start+16);
  assert.equal(bandSignatureChanged(first,signature(next)),true);
 }
});

test('dim strokes across sampling cells reveal a same-icon reroll without accepting a flash or a small noisy block',()=>{
 const {width,height}=watchBandSize;
 const pixels=Buffer.alloc(width*height*4,120);
 const signature=data=>computeBandSignature(data,width,height);
 const first=signature(pixels);
 const compare=(x,y,change)=>{
  const next=Buffer.from(pixels);
  change.forEach((row,dy)=>row.forEach((delta,dx)=>{
   const offset=((y+dy)*width+x+dx)*4;
   next.fill(120+delta,offset,offset+3);
  }));
  const other=signature(next);
  assert.equal(bandSignatureChanged(other,first),bandSignatureChanged(first,other));
  return bandSignatureChanged(first,other);
 };
 // Downsampled one-character change in a pair with identical artwork.
 const stroke=[
  [3,-5,-5,0],[0,-9,-9,0],[-3,-8,-12,0],
  [-4,-9,-24,-3],[-3,-5,-16,-2],[0,-2,-3,0],
 ];
 for(const x of [2,82,146,width-6]){
  assert.equal(compare(x,33,stroke),true);
  assert.equal(compare(x,33,stroke.map(row=>row.map(d=>Math.trunc(d/3)))),false);
  assert.equal(compare(x,33,Array.from({length:3},()=>Array(8).fill(16))),false);
  assert.equal(compare(x,33,Array.from({length:4},()=>[14,-15,16,-13])),false);
 }
});

test('optimized watch bands preserve all 48 cell means and retain differences even at equal mean brightness',()=>{
 const {width,height}=watchBandSize;
 const pixels=Buffer.alloc(width*height*4);
 const expected=Uint8Array.from({length:48},(_,k)=>40+3*k);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const offset=(y*width+x)*4;
  const block=Math.floor(y*8/height)*6+Math.floor(x*6/width);
  pixels.fill(expected[block],offset,offset+3);
  pixels[offset+3]=255;
 }
 const a=computeBandSignature(pixels,width,height);
 assert.deepEqual(a,expected);
 const b=computeBandSignature(pixels,width,height);
 assert.equal(bandSignatureChanged(a,b),false);
 for(let i=0;i<4;i++)pixels.fill(expected[0]+(i%2?-32:32),i*4,i*4+3);
 const c=computeBandSignature(pixels,width,height);
 assert.deepEqual(c,expected);
 assert.equal(bandSignatureChanged(b,c),true);
});

test('native idle probes distinguish flashes, faint strokes and single-pixel drift',()=>{
 const {width,height}=watchBandSize;
 const pixels=Buffer.alloc(width*height*4,42);
 const read=()=>computeBandSignature(pixels,width,height);
 const original=read(),legacy=computeBandSignature(Buffer.alloc(24*8*4,42),24,8);
 assert.equal(matcher.dimSmoothBand(original),true);
 assert.equal(matcher.dimSmoothBand(legacy),false);
 assert.equal(matcher.dimSmoothBand(null),false);
 assert.equal(matcher.sameBandPixels(original,read()),true);
 assert.equal(matcher.sameBandPixels(original,original.slice()),false);
 assert.equal(matcher.sameBandPixels(legacy,legacy),false);
 const at=(width*16+43)*4;
 pixels.fill(43,at,at+3);
 const almost=read();
 assert.deepEqual(almost,original);
 assert.equal(bandSignatureChanged(original,almost),false);
 assert.equal(matcher.sameBandPixels(original,almost),false);
 pixels.fill(56,at,at+3);
 assert.equal(matcher.dimSmoothBand(read()),false,'even a dim stroke warrants a full read');
 pixels.fill(127);
 assert.equal(matcher.dimSmoothBand(read()),true);
 pixels.fill(128,0,3);
 assert.equal(matcher.dimSmoothBand(read()),false,'bright edges also count');
});

test('only a shaded area can admit mid-tones, and bright highlights and faint strokes end sampling',()=>{
 const {width,height}=watchBandSize;
 const bytes=Buffer.alloc(width*height*4,142);
 const sample=()=>matcher.dimSmoothBand(computeBandSignature(bytes,width,height));
 assert.equal(sample(),false,'a flash or a uniform bright surface has no shaded region');
 bytes.fill(10,0,3);
 assert.equal(sample(),false,'an isolated dark pixel cannot qualify');
 bytes.fill(142,0,3);
 for(let row=0;row<height;row++)bytes.fill(96,row*width*4,(row*width+width/3)*4);
 assert.equal(sample(),true);
 const p=(width*24+156)*4;
 bytes.fill(148,p,p+3);
 assert.equal(sample(),false,'a six-level light stroke may be fading in');
 bytes.fill(142,p,p+3);
 bytes.fill(192,0,3);
 assert.equal(sample(),false,'even a corner highlight needs the full capture');
});

test('stale narrow OCR callbacks cannot proceed to full-frame fallback, icon matching or a verdict',async()=>{
 const {width,height,band}=bandFixture([395,600,805]);
 let current=true,reads=0;
 const result=await readHexOffers({getSize:()=>({width,height})},band,{
  matcher:{},worker:{recognizeImage:async()=>{reads++;current=false;return {status:'empty',rows:[]};}},
  augments:game.augments,forceFallback:true,stillCurrent:()=>current,
  getTemplates:()=>assert.fail('a stale screen must not launch an icon scan'),
 });
 assert.equal(result,null);
 assert.equal(reads,1);
});
