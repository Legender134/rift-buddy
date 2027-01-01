// Run with pnpm exec electron scripts/benchmark-hex-ocr.cjs after packaging.
// Render synthetic cards in memory. No desktop, client, game or profile input.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {app,BrowserWindow,nativeImage}=require('electron');
const release=JSON.parse(fs.readFileSync('release/latest.json'));
const root=path.join(release.directory,'resources/app.asar');
const hash=file=>createHash('sha256').update(require('original-fs').readFileSync(file)).digest('hex');
assert.equal(hash(root),release.archiveSha256);
assert.equal(hash(path.join(path.dirname(root),'hex-ocr-worker.exe')),release.ocrWorkerSha256);
fs.mkdirSync('.local',{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.resolve('.local/hex-ocr-')));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');

async function paint({height:H,cards,spacing}){
 const canvas=document.createElement('canvas'),W=Math.round(H*16/9);
 canvas.width=W;canvas.height=H;
 const g=canvas.getContext('2d',{alpha:false});
 g.fillStyle='#13212c';g.fillRect(0,0,W,H);
 g.textAlign='center';g.textBaseline='middle';
 const count=cards.length,step=H*(spacing??(count===4 ? .30 : .345)),size=Math.round(H*(count===4 ? .088 : .095));
 for(const [i,card] of cards.entries()){
  const x=Math.round(W/2+(i-(count-1)/2)*step),y=Math.round(H*.4175);
  g.fillStyle='#1d263c';g.fillRect(x-.45*step,H*.22,step*.9,H*.46);
  if(card.png){
   const icon=new Image();icon.src=card.png;await icon.decode();
   g.drawImage(icon,Math.round(x-size/2),Math.round(y-H*.1025-size/2),size,size);
  }
  const font=Math.round(H*.023);
  g.fillStyle='#f5e7bb';g.font='bold '+font+'px "Microsoft YaHei UI"';
  const mid=Math.ceil(card.name.length/2);
  const lines=card.name.length*font>step*.65?[card.name.slice(0,mid),card.name.slice(mid)]:[card.name];
  for(const [j,line] of lines.entries())g.fillText(line,x,y+font*1.2*(j-(lines.length-1)/2),step*.8);
  g.fillStyle='#bbc4ce';g.font=Math.round(H*.015)+'px "Microsoft YaHei"';
  for(let j=0;j<4;j++)g.fillText(card.body.slice(j*14,j*14+14),x,y+H*(.055+j*.022),step*.8);
 }
 return canvas.toDataURL('image/png').split(',')[1];
}

function* fixtures(data){
 const catalog=data.augments.filter(a=>a.catalogEnabled!==false&&a.name.trim());
 const card=a=>({id:a.id,name:a.name,body:a.description.replace(/\s/gu,'').slice(0,56),
  png:'data:image/png;base64,'+fs.readFileSync(path.join(root,'data/images/augment',a.id+'.png')).toString('base64')});
 for(const [height,count] of [[1080,3],[720,4]]){
  const hand=i=>Array.from({length:count},(_,j)=>card(catalog[(i+j)%catalog.length]));
  for(let i=0;i<catalog.length;i+=count)yield {kind:'titles',height,cards:hand(i)};
  for(let i=0;i<24;i++){
   const cards=hand(i*7),column=i%count;
   cards[column].name='';
   yield {kind:'covered',height,cards};
   const controls=['回城','当前金币','防御力','死亡时间'];
   yield {kind:'mixed',height,cards:cards.map((c,j)=>column===j?{name:controls[j],id:null,body:'生命值和法力值'}:c)};
  }
  // The outer pair alone fits three and four columns at these spacings.
  // Exercise each possible pair without rewarding a guessed middle ID.
  const short=catalog.filter(a=>a.name.trim().length===4).slice(0,count).map(card);
  assert.equal(short.length,count);
  for(let i=0;i<count;i++)for(let j=i+1;j<count;j++){
   const cards=short.map((c,k)=>k===i||k===j?c:{...c,name:'',body:''});
   yield {kind:'two-titles',height,spacing:count===4 ? .255 : .3825,cards};
  }
  yield {kind:'empty',height,cards:[]};
 }
}

async function benchmark(){
 const win=new BrowserWindow({show:false,focusable:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 const page=win.webContents;
 const policy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:">';
 await page.loadURL('data:text/html;charset=UTF-8,'+encodeURIComponent(policy));
 const data=JSON.parse(fs.readFileSync(path.join(root,'data/game.json')));
 const {computeBandSignature,possibleCardRow,watchBandSize}=require(path.join(root,'services/hex-card-matcher.mjs'));
 let image;
 const scanner=require(path.join(root,'electron/hex-card-scanner.cjs'))({
  root,getData:()=>data,getHero:()=>'Ahri',getOwned:()=>[],isQuitting:()=>false,readDiagnosticImage:async()=>image,
 });
 const groups={},errors=[];
 let coldMs;
 try{
  for(const fixture of fixtures(data)){
   const {kind,height,cards}=fixture;
   const png=await page.executeJavaScript('('+paint.toString()+')('+JSON.stringify(fixture)+')');
   image=nativeImage.createFromBuffer(Buffer.from(png,'base64'));
   assert.equal(image.getSize().height,height);
   // Exercise discovery independently from the forced diagnostic OCR path.
   // Comparing a hand to itself excludes the bright-flash shortcut.
   if(cards.length){
    const thumb=image.resize({width:480,height:270,quality:'good'});
    const band=thumb.crop({x:38,y:65,width:403,height:97}).resize({...watchBandSize,quality:'good'});
    const signature=computeBandSignature(band.toBitmap(),watchBandSize.width,watchBandSize.height);
    assert.ok(possibleCardRow(signature,signature),'Idle probe missed a '+height+'p '+kind+' hand');
   }
   const start=performance.now();
   const result=await scanner.scan({hero:'Ahri',owned:[],diagnosticOnly:true,imagePath:'synthetic',show:false});
   const elapsed=performance.now()-start;
   assert.ok(Array.isArray(result?.slots),result?.error);
   const expected=cards.map(c=>c.id),got=result.slots.map(s=>s?.id??null);
   const stats=groups[height+'-'+kind]??={frames:0,complete:0,correct:0,missed:0,wrong:0,times:[]};
   const complete=(got.length===expected.length||!cards.length)&&
    expected.every((id,i)=>got[i]===id)&&!got.some((id,i)=>id&&id!==expected[i]);
   stats.frames++;
   if(complete)stats.complete++;
   for(let i=0;i<Math.max(got.length,expected.length);i++){
    if(got[i]&&got[i]!==expected[i]){stats.wrong++;errors.push({height,kind,expected,got});}
    else if(expected[i])stats[got[i]?'correct':'missed']++;
   }
   if(kind==='two-titles'&&(got.length!==expected.length||cards.some((c,i)=>c.name&&got[i]!==c.id))){
    errors.push({height,kind,expected,got,visible:cards.map(c=>!!c.name)});
   }
   if((!complete||expected.includes(null))&&result.verdict?.bestId)errors.push({height,kind,incompleteWinner:result.verdict.bestId});
   if(coldMs===undefined)coldMs=Math.round(elapsed);
   else stats.times.push(elapsed);
  }
 }finally{scanner.destroy();win.destroy();}
 for(const stats of Object.values(groups)){
  const times=stats.times.sort((a,b)=>a-b);
  const quantile=q=>Math.round(times[Math.floor(times.length*q)]||0);
  stats.p50ms=quantile(.5);stats.p95ms=quantile(.95);
  delete stats.times;
 }
 console.log(JSON.stringify({version:release.version,patch:data.patch,coldMs,groups,errors:errors.slice(0,5)},null,2));
 assert.equal(errors.length,0,'Incorrect synthetic ID or winner on an incomplete hand');
 for(const [name,g] of Object.entries(groups))if(/^\d+-titles$/.test(name)){
  assert.ok(g.complete>=g.frames*.95,'Check the Chinese OCR pack and missed hands in '+name);
 }
}

app.whenReady().then(benchmark).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
