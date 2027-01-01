const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {hexCatalogDisabled}=require('../src/core/hex-catalog.mjs');
const {hexMicroOffset}=require('../src/core/hex-micro.mjs');
const {normalizePresentation}=require('../src/core/presentation.mjs');
const {readHexOffers,resolveDuplicateCards}=require('../services/hex-card-reader.mjs');
const {createIconThread}=require('../services/hex-icon-thread.mjs');
const VIEW_ROUNDING_TOLERANCE=4;
const MAX_PROBE_FRAMES=6;
const IDLE_CAPTURE_MS=420;
const MAX_MOTION_PROBES=4;
const MOTION_CHECK_MS=1800;
const INITIAL_OCR_RETRY_MS=500;
const MAX_OCR_RETRY_MS=2500;
const MAX_UNCERTAIN_OCR_RETRIES=5;
const EMPTY_SCAN_TIMEOUT_MS=1500;
const DIAGNOSTIC_TIMEOUT_MS=12000;
const recognizedIds=slots=>[...new Set((slots||[]).map(slot=>slot?.id).filter(id=>Number.isSafeInteger(id)&&id>0))];

// Zero-touch automatic ARAM: Mayhem augment overlay & owned-augment HUD:
// - Passively watches the foreground Hex game window, speeding up during selection.
// - Floats 3 or 4 click-through per-card supplement panels aligned to the in-game augment
//   windows with tier, owned-augment interactions and paired items.
// - Detects individual or full card rerolls and immediately re-recognizes changed slot(s).
// - Auto-syncs picked augments via OS cursor column when selection closes, rolls back
//   if the exact same offer reappears after hiding, and keeps the recent 3/4 offers for 1-click swap/pick.
// - Displays a compact, draggable HUD of owned augments and equipment.
// - Zero memory reading, zero DLL injection, zero automated game inputs.
module.exports=function createHexCardScanner({root,getData,getDataRevision=()=>undefined,getRound=()=>undefined,getHero,getOwned,getRecordedId=()=>undefined,getLiveInventory=()=>null,getPresentation=()=>undefined,
 getScanPosition=()=>'top',canRescan=()=>false,getGameBounds=()=>null,getCaptureBounds=()=>null,getMicroWindows=()=>undefined,getHudOffset=()=>null,isQuitting,
 readDiagnosticImage,
 onSaveHudOffset=async()=>{},onPick=async()=>false,onRemove=async()=>{},onClear=async()=>{},onResult=()=>{},onOfferClosed=()=>{},diagnostic=()=>{},probeStaticFrames=false}){
 const {BrowserWindow,ipcMain,screen,desktopCapturer,nativeImage}=require('electron');
 let win=null,ready=false,hudWin=null,hudReady=false;
 let overlayWanted=false,overlayManual=false,overlayDiagnostic=false;
 let templateCache=null,lastResult=null,lastHud=null,lastGeometry=null,scanning=false;
 let iconThread=null;
 const iconDirectory=()=>path.join(root,'data/images/augment');
 let offerRevision=0,scanLayoutVersion=0,scanMeasurement=null,lastScanPresentation=null;
 let hudLayoutVersion=0,hudInputs=null,hudEdit=null,diagnosticTimer=null;
 let hudAdjusting=false,hudExpectedBounds=null,hudMoveTimer=null,hudOffsetSave=null,hudResetting=0;
 let depsCache=null,ocrWorker=null,autoSession=null,watchTimer=null,warmupTimer=null;
 let emptyScanTimer=null,trackedHero=null,pendingPick=null,recordedScan=null,recentOffer=null;
 let lastScanContextKey=null;
 let lastBandSig=null,lastOfferBandSig=null,lastBandVisible=null,lastProbeSig=null,probeFrames=0,ocrRetryDelay=0;
 let comparisonInvalidated=false,checkingChangedHand=false,uncertainOcrRetries=0,titleRetries=0;
 let automaticRead=null,recheckTitles=false,restoreAfterMiss=false;
 let movingBackground=false,motionProbe=null,lastFullAt=0;
 let windowGeometryKey=null;
 let destroyed=false;
 let ctxVersion=0,captureVersion=0,captureGeometry=null,discoveryVersion=0;
 let ctx={active:false,foreground:false,gameId:null,hero:null,autoScan:true};
 // With discovery off, Alt+Q still tracks rerolls and confirms the end of
 // that hand. Do not start another screen read after it closes.
 const watchEnabled=()=>ctx.active&&(ctx.autoScan||!!trackedHero);
 const captureAllowed=()=>!destroyed&&!isQuitting()&&ctx.foreground&&!!syncCaptureGeometry();
 const sameCaptureBounds=(a,b)=>a.x===b.x&&a.y===b.y&&a.width===b.width&&a.height===b.height;
 const hitRegions=new Map();
 let pointerTimer=null,pointerInterval=0;

 function withPresentation(value){
  const presentation=getPresentation();
  return value&&presentation?{...value,presentation}:value;
 }
 function scanPayload(){
  const visible=depsCache?.hexOverlayState?.(lastResult);
  return visible?{...withPresentation(visible),layoutVersion:scanLayoutVersion,
   availableHeight:overlayDiagnostic?null:scanAnchor(lastGeometry).availableHeight,
   canRescan:!overlayDiagnostic&&canRescan()===true}:null;
 }
 const hudPayload=()=>lastHud?{...withPresentation(lastHud),layoutVersion:hudLayoutVersion}:null;
 const scanPosition=()=>getScanPosition()==='bottom'?'bottom':'top';
 function scanPresentationKey(value){
  const {theme,textScale}=normalizePresentation(value);
  return theme+'/'+textScale+'/'+scanPosition();
 }
 function publishScanLayout(){
  // A same-offer update may move a button or change its action. Retire its
  // old geometry before either changing native bounds or sending new markup.
  scanLayoutVersion++;
  if(lastResult&&!overlayDiagnostic&&!captureAllowed()){hideOverlay();return;}
  if(!win||win.isDestroyed()||!lastResult)return;
  resetRegions(win);
  win.setBounds(overlayBounds(lastGeometry,lastResult));
  if(!ready||!depsCache?.hexOverlayState)return;
  const payload=scanPayload();
  lastScanPresentation=scanPresentationKey(payload?.presentation);
  win.webContents.send('hex-scan-update',payload);
 }
 function readCaptureGeometry(previous){
  const game=getCaptureBounds();
  if(!game||!screen?.getDisplayMatching||!['x','y','width','height'].every(key=>Number.isFinite(game[key])))return null;
  const {id,scaleFactor=1,rotation,bounds}=screen.getDisplayMatching(game);
  if(previous&&id===previous.id&&scaleFactor===previous.scaleFactor&&rotation===previous.rotation&&
   sameCaptureBounds(game,previous.game)&&sameCaptureBounds(bounds,previous.bounds))return previous;
  const x=Math.max(bounds.x,game.x),y=Math.max(bounds.y,game.y);
  const width=Math.min(bounds.x+bounds.width,game.x+game.width)-x;
  const height=Math.min(bounds.y+bounds.height,game.y+game.height)-y;
  if(!(width>=320&&height>=200))return null;
  return {game:{...game},id,scaleFactor,rotation,bounds:{...bounds},crop:{x:x-bounds.x,y:y-bounds.y,width,height}};
 }
 function syncCaptureGeometry(){
  const next=readCaptureGeometry(captureGeometry);
  if(next===captureGeometry)return captureGeometry;
  // A return to an earlier rectangle cannot renew a capture from that rectangle.
  captureGeometry=next;
  captureVersion++;
  lastBandSig=null;lastBandVisible=null;lastProbeSig=null;probeFrames=0;ocrRetryDelay=0;movingBackground=false;
  // Accepted, displayed cards can reflow on a valid move. A window still loading
  // must wait for a fresh capture before it can present its initial result.
  if(!next||overlayWanted&&!overlayDiagnostic&&(!ready||lastResult?.error)){
   autoSession?.onDetection({visible:false,foreground:false});
   if(!overlayDiagnostic)hideOverlay();
  }else autoSession?.onDetection({visible:null});
  return captureGeometry;
 }
 const captureCurrent=version=>!!syncCaptureGeometry()&&captureVersion===version;
 function syncGeometry(){
  syncCaptureGeometry();
  if(!screen?.getDisplayMatching)return;
  const game=captureGeometry?.game||getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const rectKey=rect=>rect&&[rect.x,rect.y,rect.width,rect.height];
  const key=[rectKey(game),display.id,display.scaleFactor,rectKey(display.bounds),rectKey(display.workArea)].join('/');
  if(windowGeometryKey===key)return;
  windowGeometryKey=key;
  lastProbeSig=null;probeFrames=MAX_PROBE_FRAMES;
  if(overlayWanted&&!overlayDiagnostic&&ctx.foreground)publishScanLayout();
 }
 function onDisplayChange(){syncGeometry();syncTimers();syncHud().catch(()=>{});}
 const displayEvents=['display-added','display-removed','display-metrics-changed'];
 for(const event of displayEvents)screen?.on?.(event,onDisplayChange);
 function publishPresentation(){
  if(ready&&win?.isVisible()&&lastResult&&depsCache?.hexOverlayState&&lastScanPresentation!==scanPresentationKey(getPresentation())){
   publishScanLayout();
  }
  if(hudReady&&hudWin?.isVisible()&&lastHud){
   hudLayoutVersion++;
   if(hudInputs)hudInputs.presentation=scanPresentationKey(getPresentation());
   resetRegions(hudWin);
   if(!hudMoveTimer&&!hudOffsetSave&&!hudResetting)setHudBounds(ownedHudBounds(lastHud));
   hudWin.webContents.send('hex-hud-update',hudPayload());
  }
 }

 function sampleCursor(now=Date.now(),point=screen?.getCursorScreenPoint?.()){
  if(destroyed||!ctx.active||!ctx.foreground||overlayWanted&&overlayDiagnostic||!autoSession)return;
  if(autoSession.snapshot().phase!=='selecting')return;
  const hero=trackedHero||ctx.hero;
  if(hero&&offerBlocked(hero))return;
  const game=getGameBounds();
  if(point&&game)autoSession.noteCursor?.(point,game,now,lastGeometry);
 }

 function hitTest(){
  const cursor=screen?.getCursorScreenPoint?.();
  if(!cursor)return;
  sampleCursor(Date.now(),cursor);
  for(const [window,entry] of hitRegions){
   if(!window.isVisible())continue;
   const bounds=window.getContentBounds();
   const x=cursor.x-bounds.x,y=cursor.y-bounds.y;
   const inside=x>=0&&y>=0&&x<bounds.width&&y<bounds.height;
   const interactive=inside&&(window===win&&overlayDiagnostic?
    x>=bounds.width-84&&x<bounds.width-4&&y>=4&&y<32:entry.rows.some(r=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height));
   if(entry.interactive===interactive)continue;
   if(interactive)window.setIgnoreMouseEvents(false);
   else window.setIgnoreMouseEvents(true,{forward:true});
   entry.interactive=interactive;
  }
 }

 function syncPointerTimer(){
  // Forwarded moves handle button crossings. Poll as a fallback when the
  // pointer enters or leaves the entire native window between two events.
  const visible=[...hitRegions.keys()].filter(window=>window.isVisible());
  const interval=!visible.length?0:visible.includes(win)&&!overlayDiagnostic?16:60;
  if(interval===pointerInterval)return;
  clearInterval(pointerTimer);pointerTimer=null;
  pointerInterval=interval;
  if(interval){pointerTimer=setInterval(hitTest,interval);pointerTimer.unref?.();}
 }

 function resetRegions(window){
  const entry=hitRegions.get(window);
  if(!entry)return;
  entry.rows=[];
  if(entry.interactive&&!window.isDestroyed())window.setIgnoreMouseEvents(true,{forward:true});
  entry.interactive=false;
 }

 function trackPointer(window){
  const entry={rows:[],interactive:false};
  hitRegions.set(window,entry);
  window.setIgnoreMouseEvents(true,{forward:true});
  window.on('show',()=>{syncPointerTimer();hitTest();});
  window.on('hide',()=>{
   resetRegions(window);
   syncPointerTimer();
  });
  window.on('closed',()=>{hitRegions.delete(window);syncPointerTimer();});
 }

 function isSender(event,window){
  return !!window&&!window.isDestroyed()&&event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame;
 }

 function setRegions(event,window,rows){
  if(!isSender(event,window)||!Array.isArray(rows))return false;
  const entry=hitRegions.get(window);
  if(!entry)return false;
  entry.rows=rows.slice(0,256).filter(r=>r&&[r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.width>0&&r.height>0);
  if(window.isVisible())hitTest();
  return true;
 }

 function setScanRegions(event,rows,view){
  const maxButtons=lastResult?.slots?.length===4?4:3;
  if(!isSender(event,win)||!lastResult||!Array.isArray(rows)||rows.length>maxButtons)return false;
  if(lastResult.kind==='recorded'&&rows.length>1)return false;
  const scale=normalizePresentation(getPresentation()).textScale;
  if(!view||view.layoutVersion!==scanLayoutVersion||view.offerRevision!==lastResult.offerRevision||view.scale!==scale)return false;
  const before=win.getContentBounds();
  if(!Number.isFinite(view.width)||Math.abs(view.width-before.width)>VIEW_ROUNDING_TOLERANCE||!Number.isFinite(view.height)||view.height<=0)return false;
  scanMeasurement={revision:view.offerRevision,width:before.width,scale,height:Math.ceil(view.height)};
  const next=overlayBounds(lastGeometry,lastResult);
  if(next.height!==before.height||next.y!==before.y)win.setBounds(next);
  const bounds=win.getContentBounds();
  const maxRight=Math.max(bounds.width,next.width)+2,maxBottom=Math.max(bounds.height,next.height)+2;
  const buttons=overlayDiagnostic||lastResult.error||lastResult.kind==='recording'?[]:rows.filter(r=>r&&r.x>=0&&r.y>=0&&r.width<=96*scale&&r.height<=42*scale&&
   r.x+r.width<=maxRight&&r.y+r.height<=maxBottom);
  return setRegions(event,win,buttons);
 }

 async function loadDeps(){
  if(depsCache)return depsCache;
  const [matcher,ocr,tiers,autoMod,hudLayout,overlay]=await Promise.all([
   import('../services/hex-card-matcher.mjs'),
   import('../services/hex-card-ocr.mjs'),
   import('../src/core/hex-augment-tiers.mjs'),
   import('../src/core/hex-auto-session.mjs'),
   import('../src/core/hex-hud-layout.mjs'),
   import('../src/hex-overlay.mjs'),
  ]);
  if(destroyed)throw Error('Hex scanner destroyed');
  depsCache={matcher,ocr,tiers,autoMod,...hudLayout,hexOverlayState:overlay.hexOverlayState};
  if(!ocrWorker)ocrWorker=ocr.createPersistentOcrWorker({root});
  if(!iconThread&&ocrWorker?.recognizeImage)iconThread=createIconThread({imageDir:iconDirectory()});
  if(!autoSession){
   autoSession=autoMod.createHexAutoSession({closeConfirmFrames:3,autoCommitPick:true});
   if(trackedHero)autoSession.trackOffer?.();
  }
  return depsCache;
 }

 function ensureTemplates(matcher,data){
  const {version,augments}=data;
  if(templateCache&&templateCache.version===version&&templateCache.augments===augments)return templateCache.promise;
  const promise=matcher.loadAugmentTemplates({imageDir:iconDirectory(),augments:augments||[],withDetail:true});
  templateCache={version,augments,promise};
  promise.catch(()=>{if(templateCache?.promise===promise)templateCache=null;});
  return promise;
 }

 function scanAnchor(geometry){
  // The card coordinates are relative to the captured game. A guide window
  // can still refer to the previous monitor while the game is being moved.
  const game=(!overlayDiagnostic&&captureGeometry?.game)||getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const area=display.workArea;
  const anchor=game||area;
  // Keep our own text above both the game cards and the OCR band (24%).
  // A wrapped title or a body line must never pull the row down the screen.
  const title=geometry?.normTitleY;
  const fraction=Number.isFinite(title)?Math.max(.10,Math.min(.24,title-.17)):.24;
  const requested=scanPosition()==='bottom'?Math.round(anchor.y+anchor.height)-6:Math.round(anchor.y+anchor.height*fraction)-4;
  const edge=Math.min(area.y+area.height-6,requested);
  return {anchor,area,edge,availableHeight:Math.max(1,edge-Math.max(area.y+6,anchor.y+4))};
 }

 function overlayBounds(geometry=null,result=null){
  const {anchor,area,edge,availableHeight}=scanAnchor(geometry);
  const hasNotes=result?.notice||result?.verdict?.incompleteOffers||result?.verdict?.comparison||result?.verdict?.bestId===null||result?.verdict?.cards.some(card=>card.radarMatch);
  const scale=normalizePresentation(getPresentation()).textScale;
  const baseHeight=Math.min(182,Math.max(134,Math.round(anchor.height*.16)))+(hasNotes?64:0);
  const initialHeight=Math.max(baseHeight,Math.ceil((hasNotes?236:170)*scale));
  const heightFor=width=>{
   const measurement=scanMeasurement;
   // Windows can report a different content width than requested at fractional DPI.
   const current=measurement&&measurement.revision===result?.offerRevision&&Math.abs(measurement.width-width)<=8&&measurement.scale===scale;
   const measured=current?measurement.height:initialHeight;
   // Do not reuse a tall measurement after a move into a shorter viewport.
   // The minimal row needs a header, a full pick button and, on a failed
   // pick or an undecided hand, one status line above the buttons.
   const minRow=result?.notice||result?.verdict?.bestId===null?90:72;
   const limit=overlayDiagnostic?area.height:Math.max(availableHeight,Math.ceil(minRow*scale));
   return Math.min(Math.max(1,area.height-16),measured,limit);
  };
  let width,x;
  const count=geometry?.normCentersX?.length;
  const hasCardCenters=(count===3||count===4)&&geometry.normCentersX.every(Number.isFinite);
  if(hasCardCenters){
   const cFirst=geometry.normCentersX[0]*anchor.width;
   const cLast=geometry.normCentersX[count-1]*anchor.width;
   const cMid=(cFirst+cLast)/2;
   const spacing=Math.max(count===4?160:180,(cLast-cFirst)/(count-1));
   // N equal CSS grid columns have centers spaced by W/N -> W = N * spacing.
   width=Math.min(area.width-20,Math.max(count===4?640:540,Math.round(spacing*count)));
   x=Math.max(area.x+10,Math.min(area.x+area.width-width-10,Math.round(anchor.x+cMid-width/2)));
  }else{
   width=Math.min(area.width-24,Math.max(660,Math.round(anchor.height*0.92)));
   x=Math.max(area.x+12,Math.min(area.x+area.width-width-12,Math.round(anchor.x+(anchor.width-width)/2)));
  }
  const height=heightFor(width);
  const y=Math.max(area.y+6,edge-height);
  return {x,y,width,height};
 }

 function inventoryFor(hero){
  const liveInv=getLiveInventory(hero);
  const bag=Array.isArray(liveInv)?liveInv:liveInv?.inventory;
  const inventoryKnown=Array.isArray(bag)&&liveInv?.inventoryKnown!==false;
  const current=ctx.active&&ctx.hero===hero?ctx:{};
  const round=liveInv?.round??current.round;
  const champions=getData().champions;
  const team=rows=>[...new Set((Array.isArray(rows)?rows:[]).map(row=>{
   const id=row?.champion??row?.championId??row?.id??row;
   return champions.find(c=>c.id===id||Number.isInteger(id)&&c.key===id)?.id;
  }).filter(id=>id&&id!==hero))];
  return {liveInventory:inventoryKnown?bag:null,inventoryKnown,round:[1,2,3,4].includes(round)?round:null,
   allies:team(liveInv?.allies??current.allies),enemies:team(liveInv?.enemies??current.enemies)};
 }

 function decisionContext(hero,gameId){
  if(!ctx.active||!gameId||ctx.gameId!==gameId||!hero||ctx.hero!==hero)return null;
  const {liveInventory,...inputs}=inventoryFor(hero);
  return {...inputs,liveInventory:liveInventory?.map(({id,count})=>({id,count}))??null};
 }

 function showOverlay(result,geometry=null,{manual=false,inventory}={}){
  const diagnosticOnly=result.diagnosticOnly===true;
  if(!diagnosticOnly&&!captureAllowed())return;
  clearTimeout(emptyScanTimer);emptyScanTimer=null;
  // Delayed IPC from a diagnostic window must never act on a live scan.
  if(win&&!win.isDestroyed()&&overlayDiagnostic!==diagnosticOnly){
   const previous=win;
   win=null;ready=false;lastGeometry=null;
   hitRegions.delete(previous);
   syncPointerTimer();
   previous.destroy();
  }
  clearTimeout(diagnosticTimer);diagnosticTimer=null;
  if(diagnosticOnly){
   diagnosticTimer=setTimeout(()=>{if(overlayDiagnostic&&lastResult?.offerRevision===result.offerRevision)hideOverlay();},DIAGNOSTIC_TIMEOUT_MS);
   diagnosticTimer.unref?.();
  }
  overlayDiagnostic=diagnosticOnly;
  overlayWanted=true;overlayManual=!!manual;
  result.offerRevision=++offerRevision;
  scanMeasurement=null;
  lastResult=result;
  lastScanContextKey=scanContextKey(inventory);
  lastGeometry=geometry;
  if(!win||win.isDestroyed()){
   publishScanLayout();
   const bounds=overlayBounds(lastGeometry,result);
   win=new BrowserWindow({
    ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
    backgroundColor:'#00000000',title:'开黑搭子 · 海克斯选卡',icon:path.join(root,'assets/icon.png'),
    webPreferences:{preload:path.join(root,'electron/hex-scan-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
   });
   ready=false;
   win.setAlwaysOnTop(true,'screen-saver');
   trackPointer(win);
   win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   const url=pathToFileURL(path.join(root,'src/hex-scan.html')).href;
   win.webContents.on('will-navigate',(event,next)=>{if(next!==url)event.preventDefault();});
   const created=win;
   created.once('ready-to-show',()=>{
    if(created!==win||created.isDestroyed())return;
    const canShow=overlayDiagnostic||captureAllowed()&&(overlayManual||ctx.active);
    ready=true;
    if(overlayWanted&&lastResult&&depsCache?.hexOverlayState&&!isQuitting()&&canShow){
     created.setAlwaysOnTop(true,'screen-saver');
     publishScanLayout();
     if(overlayWanted&&lastResult)created.showInactive();
    }
   });
   created.on('close',event=>{if(created===win&&!isQuitting()){event.preventDefault();hideOverlay();}});
   created.on('closed',()=>{if(created===win){win=null;ready=false;hideOverlay();}});
   win.loadFile(path.join(root,'src/hex-scan.html'));
   return;
  }
  publishScanLayout();
  win.setAlwaysOnTop(true,'screen-saver');
  if(ready&&overlayWanted&&lastResult&&depsCache?.hexOverlayState)win.showInactive();
 }

 function hideOverlay(){
  clearTimeout(diagnosticTimer);diagnosticTimer=null;
  clearTimeout(emptyScanTimer);emptyScanTimer=null;
  overlayWanted=false;overlayManual=false;lastResult=null;lastGeometry=null;
  if(win&&!win.isDestroyed())win.hide();
 }
 function hideHud(){lastHud=null;hudInputs=null;if(hudWin&&!hudWin.isDestroyed()&&hudWin.isVisible())hudWin.hide();}
 function hide(){hideOverlay();hideHud();}

 function ownedHudBounds(plan,offset=getHudOffset(),microWindows=getMicroWindows()){
  const game=getGameBounds();
  const area=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds).workArea;
  const scale=normalizePresentation(getPresentation()).textScale;
  return depsCache.computeHexHudBounds(plan.ownedAugments.length,plan.items.length,game,area,
   {scale,nextItem:plan.nextItem,cue:plan.cue,recentOffer:plan.recentOffer,microWindows,offset});
 }

 function setHudBounds(bounds){
  hudAdjusting=true;
  hudExpectedBounds=bounds;
  try{hudWin.setBounds(bounds);}finally{hudAdjusting=false;}
 }

 const nearHudPosition=bounds=>hudExpectedBounds&&['x','y'].every(key=>Math.abs(bounds[key]-hudExpectedBounds[key])<=2);
 async function flushPendingPlacement(){
  if(hudMoveTimer&&hudWin){
   clearTimeout(hudMoveTimer);
   await rememberHudOffset(hudWin,true);
  }
  await hudOffsetSave;
 }
 async function rememberHudOffset(window,flush=false){
  hudMoveTimer=null;
  if(window!==hudWin||window.isDestroyed()||hudResetting||!flush&&isQuitting())return;
  const bounds=window.getBounds();
  if(nearHudPosition(bounds))return;
  const game=getGameBounds();
  const area=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds).workArea;
  hudExpectedBounds=bounds;
  const offset=hexMicroOffset(bounds,area,game);
  const save=(hudOffsetSave||Promise.resolve()).catch(()=>{}).then(()=>onSaveHudOffset(offset));
  hudOffsetSave=save;
  try{await save;}catch(error){diagnostic(`hex-hud placement not saved: ${error.message}`);}
  finally{
   if(hudOffsetSave===save){
    hudOffsetSave=null;
    if(hudWin?.isVisible()&&!hudMoveTimer&&!hudResetting&&!isQuitting())await syncHud();
   }
  }
 }

 async function resetHudPlacement(clear=()=>{}){
  hudResetting++;
  clearTimeout(hudMoveTimer);hudMoveTimer=null;
  let result;
  try{
   if(hudOffsetSave)await hudOffsetSave.catch(()=>{});
   result=await clear();
  }finally{hudResetting--;}
  hudExpectedBounds=null;
  if(!hudResetting&&hudWin&&!hudWin.isDestroyed()&&lastHud){
   hudLayoutVersion++;
   resetRegions(hudWin);
   setHudBounds(ownedHudBounds(lastHud,null));
   if(hudReady&&hudWin.isVisible())hudWin.webContents.send('hex-hud-update',hudPayload());
  }
  return result;
 }

 function buildRecentOfferPayload(data,hero,owned){
  if(!recentOffer||recentOffer.hero!==hero||(recentOffer.gameId||null)!==(ctx.gameId||null))return null;
  const ownedSet=new Set(owned||[]);
  const catalog=new Map((data.augments||[]).map(a=>[a.id,a]));
  const resolved=recentOffer.offers.map(id=>{
   const aug=catalog.get(id);
   return aug?{id:aug.id,name:aug.name,rarity:aug.rarity||'kGold'}:{id,name:`强化 #${id}`,rarity:'kGold'};
  });
  if(recentOffer.autoPickedId&&ownedSet.has(recentOffer.autoPickedId)){
   const alternatives=resolved.filter(a=>a.id!==recentOffer.autoPickedId&&!ownedSet.has(a.id));
   return alternatives.length?{mode:'swap',pickedId:recentOffer.autoPickedId,offers:alternatives}:null;
  }
  const candidates=resolved.filter(a=>!ownedSet.has(a.id));
  return candidates.length?{mode:'pick',pickedId:null,offers:candidates}:null;
 }

 async function reconcileRecentOfferOnOpen(hero,slots){
  if(!recentOffer||recentOffer.hero!==hero)return false;
  const ids=recognizedIds(slots);
  if(!ids.length)return false;
  const prev=recentOffer;
  recentOffer=null;
  let rolledBack=false;
  // If an auto-picked card reappears alongside another card from the same offer,
  // the popup was only temporarily minimized/occluded rather than picked.
  const overlap=ids.filter(id=>prev.offers.includes(id)).length;
  if(prev.autoPickedId&&ids.includes(prev.autoPickedId)&&overlap>=Math.min(2,prev.offers.length)&&
   (getOwned(hero)||[]).includes(prev.autoPickedId)){
   try{
    rolledBack=await onRemove(prev.autoPickedId,hero,ctx.gameId)!==false;
   }catch{}
  }
  syncHud().catch(()=>{});
  return rolledBack;
 }

 function hudGeometry(micro,offset){
  const rect=entry=>entry?.visible&&entry.bounds?
   [entry.bounds.x,entry.bounds.y,entry.bounds.width,entry.bounds.height].join(','):'';
  return [windowGeometryKey,offset?.x,offset?.y,rect(micro?.economy),rect(micro?.routes)].join('/');
 }
 // OCR and the owned HUD must invalidate on the same public inputs, even
 // when the player's inventory has not changed since the last frame.
 function scanContextKey(inventory){
  if(!inventory)return null;
  const bag=inventory.liveInventory?.map(item=>[item?.id,item?.count].join(':')).join(',')??'unknown';
  return [bag,inventory.round,inventory.allies?.join(','),inventory.enemies?.join(','),getDataRevision()].join('/');
 }
 async function syncHud(){
  if(destroyed||isQuitting()||!ctx.active||!ctx.foreground){hideHud();return;}
  try{
   const hudVersion=ctxVersion;
   const {tiers}=depsCache||await loadDeps();
   if(destroyed||hudVersion!==ctxVersion||!ctx.active||!ctx.foreground||isQuitting())return;
   const hero=ctx.hero||getHero();
   const round=getRound(hero),owned=round?.owned||getOwned(hero)||[];
   if(!hero||!owned.length&&!recentOffer){
    if(hero&&lastResult)refreshScanOwned(hero);
    hideHud();return;
   }
   const inventory=inventoryFor(hero),data=getData();
   const content=[ctx.gameId,hero,round?.context,round?.revision,owned.join(','),scanContextKey(inventory),
    data.version,data.patch].join('/');
   const presentation=scanPresentationKey(getPresentation()),offset=getHudOffset(),micro=getMicroWindows();
   const moving=hudMoveTimer||hudOffsetSave||hudResetting;
   const geometry=moving?null:hudGeometry(micro,offset);
   const rebuild=!lastHud||content!==hudInputs?.content||recentOffer!==hudInputs?.offer||data.imageOverrides!==hudInputs?.images;
   const changed=rebuild||presentation!==hudInputs?.presentation;
   if(!changed&&geometry===hudInputs.geometry&&hudWin&&!hudWin.isDestroyed()&&(!hudReady||hudWin.isVisible()))return;
   let nextHud=lastHud;
   if(rebuild){
    refreshScanOwned(hero,inventory);
    const recentPayload=buildRecentOfferPayload(data,hero,owned);
    let plan;
    if(owned.length){
     plan=tiers.buildHexOwnedEquipmentPlan({data,hero,owned,...inventory});
     if(!plan.ownedAugments.length&&!recentPayload){hideHud();return;}
    }else{
     const champ=data.champions?.find(c=>c.id===hero);
     if(!champ||!recentPayload){hideHud();return;}
     plan={hero:{id:champ.id,name:champ.name},patch:data.patch,ownedAugments:[],items:[],boot:null,reason:'',nextItem:null,cue:null,inventoryKnown:inventory.inventoryKnown};
    }
    nextHud={...plan,...(recentPayload?{recentOffer:recentPayload}:{}),images:data.imageOverrides||{}};
   }
   const previous=hudWin&&!hudWin.isDestroyed()?hudWin.getBounds():null;
   const bounds=previous&&moving?previous:ownedHudBounds(nextHud,offset,micro);
   hudInputs={content,presentation,geometry,offer:recentOffer,images:data.imageOverrides,round};
   lastHud=nextHud;
   const resized=!previous||bounds.width!==previous.width||bounds.height!==previous.height;
   if(changed||resized){hudLayoutVersion++;resetRegions(hudWin);}
   if(!hudWin||hudWin.isDestroyed()){
    hudWin=new BrowserWindow({
     ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
     backgroundColor:'#00000000',title:'开黑搭子 · 已选海克斯',icon:path.join(root,'assets/icon.png'),
     webPreferences:{preload:path.join(root,'electron/hex-hud-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
    });
    const created=hudWin;
    hudReady=false;
    hudExpectedBounds=bounds;
    hudWin.setAlwaysOnTop(true,'screen-saver');
    trackPointer(hudWin);
    hudWin.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    const url=pathToFileURL(path.join(root,'src/hex-hud.html')).href;
    hudWin.webContents.on('will-navigate',(event,next)=>{if(next!==url)event.preventDefault();});
    hudWin.once('ready-to-show',()=>{
     if(created!==hudWin||created.isDestroyed())return;
     hudReady=true;
     if(hudWin&&!hudWin.isDestroyed()&&lastHud&&ctx.active&&ctx.foreground&&!isQuitting()){
      hudWin.setAlwaysOnTop(true,'screen-saver');
      hudWin.webContents.send('hex-hud-update',hudPayload());
      hudWin.showInactive();
     }
    });
    hudWin.on('move',()=>{
     if(created!==hudWin||hudAdjusting||!hudReady||hudResetting||isQuitting()||nearHudPosition(created.getBounds()))return;
     clearTimeout(hudMoveTimer);
     hudMoveTimer=setTimeout(()=>rememberHudOffset(created),350);
    });
    hudWin.on('close',event=>{if(!isQuitting()){event.preventDefault();hudWin.hide();}});
    hudWin.on('closed',()=>{
     if(created!==hudWin)return;
     clearTimeout(hudMoveTimer);hudMoveTimer=null;
     hudExpectedBounds=null;hudWin=null;hudReady=false;
    });
    hudWin.loadFile(path.join(root,'src/hex-hud.html'));
    return;
   }
   if(['x','y','width','height'].some(key=>bounds[key]!==previous[key]))setHudBounds(bounds);
   if(hudReady){
    if(changed||resized||!hudWin.isVisible())hudWin.webContents.send('hex-hud-update',hudPayload());
    if(!hudWin.isVisible()){hudWin.setAlwaysOnTop(true,'screen-saver');hudWin.showInactive();}
   }
  }catch(error){
   diagnostic(`hex-hud sync skipped: ${error.message}`);
  }
 }

 async function captureGameImage(imagePath=null,{probe=false,geometry,stillCurrent}={}){
  if(imagePath){
   const read=readDiagnosticImage??require('./diagnostic-image.cjs');
   const img=await read(imagePath,nativeImage);
   return {image:img,displayId:null,captureBounds:null,gameBounds:null};
  }
  geometry??=syncCaptureGeometry();
  const version=captureVersion;
  stillCurrent??=()=>captureCurrent(version);
  if(!geometry||!stillCurrent())return null;
  const {game,id,scaleFactor,bounds,crop}=geometry;
  const sf=scaleFactor||1;
  const {x:displayX,y:displayY,width:displayW,height:displayH}=bounds;
  const rawW=Math.max(1,Math.round(displayW*sf)),rawH=Math.max(1,Math.round(displayH*sf));
  const gameRawW=Math.max(1,Math.round(game.width*sf)),gameRawH=Math.max(1,Math.round(game.height*sf));
  let cap=Math.min(1,1920/gameRawW,1080/gameRawH,3840/rawW,2160/rawH);
  if(probe)cap=Math.min(cap,480/rawW,270/rawH);
  const targetSize={width:Math.max(1,Math.round(rawW*cap)),height:Math.max(1,Math.round(rawH*cap))};
  if(!stillCurrent())return null;
  const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:targetSize});
  if(!stillCurrent())return null;
  const source=sources.find(s=>String(s.display_id)===String(id))||
   (sources.length===1&&!sources[0].display_id&&screen.getAllDisplays?.().length===1?sources[0]:null);
  if(!source&&sources.length)return null;
  if(!source||source.thumbnail.isEmpty())throw Error('屏幕捕获失败，请确认游戏处于无边框或窗口模式');
  const full=source.thumbnail;
  const displayId=source.display_id||id;
  const fullSize=full.getSize();
  const scaleX=fullSize.width/displayW,scaleY=fullSize.height/displayH;
  const rx=Math.round(crop.x*scaleX),ry=Math.round(crop.y*scaleY);
  const rw=Math.round((crop.x+crop.width)*scaleX)-rx;
  const rh=Math.round((crop.y+crop.height)*scaleY)-ry;
  if(rw<=0||rh<=0)throw Error('屏幕捕获失败，请确认游戏处于无边框或窗口模式');
  const captureBounds={x:displayX+rx/scaleX,y:displayY+ry/scaleY,width:rw/scaleX,height:rh/scaleY};
  const image=rx===0&&ry===0&&rw===fullSize.width&&rh===fullSize.height?full:full.crop({x:rx,y:ry,width:rw,height:rh});
  return {image,displayId,captureBounds,gameBounds:{...game}};
 }


 function cropTitleBand(img){
  const {width:W,height:H}=img.getSize();
  const cropX=Math.round(W*0.08),cropW=Math.max(1,Math.round(W*0.84));
  const cropY=Math.round(H*0.24),cropH=Math.max(1,Math.round(H*0.36));
  const image=img.crop({x:cropX,y:cropY,width:cropW,height:cropH});
  return {image,cropX,cropY,cropW,cropH};
 }

 function titleBandSignature({image},matcher){
  const tiny=image.resize({...(matcher.watchBandSize||{width:24,height:8}),quality:'good'});
  const {width,height}=tiny.getSize();
  return matcher.computeBandSignature(tiny.toBitmap(),width,height);
 }

 function offerBlocked(hero){
  return !!pendingPick&&pendingPick.hero===hero||getRecordedId(hero)!==undefined;
 }
 function closeTrackedOffer(){
  const hero=trackedHero;
  trackedHero=null;pendingPick=null;recordedScan=null;lastOfferBandSig=null;
  comparisonInvalidated=false;uncertainOcrRetries=0;
  restoreAfterMiss=false;recheckTitles=false;titleRetries=0;
  if(!overlayDiagnostic)hideOverlay();
  if(hero)onOfferClosed(hero,ctx.gameId);
 }
 function observeOffer(hero,slots){
  if(!hero||!recognizedIds(slots).length)return false;
  trackedHero=hero;comparisonInvalidated=false;uncertainOcrRetries=0;
  restoreAfterMiss=false;
  return true;
 }

 function retireComparisonOverlay(){
  if(overlayDiagnostic)return;
  scanLayoutVersion++;
  hideOverlay();
  if(ready&&win&&!win.isDestroyed())win.webContents.send('hex-scan-update',null);
 }
 function invalidateComparison(hero,gameId){
  if(trackedHero!==hero||comparisonInvalidated||getRecordedId(hero)!==undefined)return;
  comparisonInvalidated=true;
  retireComparisonOverlay();
  onResult({hero,gameId,slots:[],verdict:null,comparisonInvalidated:true});
 }

 function backOffOcr(){
  ocrRetryDelay=Math.min(MAX_OCR_RETRY_MS,ocrRetryDelay?ocrRetryDelay*2:INITIAL_OCR_RETRY_MS);
 }

 async function detectFromImage(capture,{hero,owned,forceFallback=false,titleBand=null,diagnosticOnly=false,unchangedOffer=false,stillCurrent}){
  const {image:img,captureBounds,gameBounds}=capture;
  const {matcher,ocr,tiers}=await loadDeps();
  if(!stillCurrent())return null;
  const data=getData(),catalog=data.augments,revision=getDataRevision();
  // A manual scan can precede the automatic warm-up. Start the catalog
  // worker while WinRT is loading instead of chaining two cold starts.
  if(forceFallback)iconThread?.warmup(data);
  const ref=hero?data.hexBuilds?.[hero]:null;
  const preferIds=new Set([...(ref?.augmentIds||[]),...((ref?.augmentStats?.rows||ref?.poolEvidence?.rows||[]).filter(r=>r.games>0).map(r=>r.id))]);

  const read=await readHexOffers(img,titleBand||cropTitleBand(img),{
   matcher,ocr,worker:ocrWorker,nativeImage,augments:catalog||[],items:data.items,preferIds,
   inspectIcons:iconThread?(image,plan)=>iconThread.inspect(data,image,plan):null,
   getTemplates:()=>ensureTemplates(matcher,data),stillCurrent,forceFallback,diagnosticOnly,unchangedOffer,
  });
  if(!read||!stillCurrent())return null;
  // A player may correct an owned augment while OCR is in flight. Read
  // live choices alongside inventory, but keep an imported image's inputs.
  // A status-only update can reuse the same catalog and fresh scores.
  const current=revision===getDataRevision()?data:getData();
  if(current.augments!==catalog)return null;
  if(!diagnosticOnly)owned=getOwned(hero);
  const {visible,slots,geometry,ocrFailed,retryTitles}=read;
  if(!visible&&!forceFallback)return {visible,ocrFailed,retryTitles,result:{slots:[],verdict:null}};
  // A delayed font or OCR retry may add missing columns, but must not undo
  // a manual correction on the same verified hand. Explicit rescans and
  // changed hands deliberately start fresh.
  if(visible&&unchangedOffer&&!diagnosticOnly&&!forceFallback){
   const previous=autoSession.snapshot().activeSlots;
   if(previous?.length===slots.length)for(const [index,slot] of previous.entries()){
    if(slot?.manualOverride)slots[index]=slot;
   }
   resolveDuplicateCards(slots);
  }

  const champ=current.champions?.find(c=>c.id===hero)||null;
  const offers=recognizedIds(slots);
  const inventory=inventoryFor(hero);
  const expectedCount=slots?.length===4?4:3;
  const verdict=champ&&offers.length&&(diagnosticOnly||!offerBlocked(hero))?tiers.evaluateHexOffers({data:current,hero,offers,owned,expectedCount,...inventory}):null;
  // Convert from the actual captured DIP rectangle to game-relative coordinates.
  // Keeping those ratios lets a cached result follow a moved game window.
  const gameGeometry=(geometry?.normCentersX?.length===3||geometry?.normCentersX?.length===4)&&captureBounds&&gameBounds?{
   ...geometry,
   normCentersX:geometry.normCentersX.map(x=>(captureBounds.x+x*captureBounds.width-gameBounds.x)/gameBounds.width),
   normTitleY:(captureBounds.y+geometry.normTitleY*captureBounds.height-gameBounds.y)/gameBounds.height,
  }:geometry;
  return {
   visible,geometry:gameGeometry,inventory,ocrFailed,retryTitles,
   result:{
    kind:'cards',hero:hero||null,heroName:champ?.name||'当前英雄',owned:[...(owned||[])],
    slots:slots||[],verdict,changedSlots:[],
    images:current.imageOverrides||{},scannedAt:new Date().toISOString(),
   },
  };
 }

 async function scan({hero=getHero(),owned=getOwned(hero),imagePath=null,diagnosticOnly=Boolean(imagePath),show=true}={}){
  // A hotkey during a background capture deserves one fresh frame. All
  // callers wait on the same ticket and only the first can take the reader.
  if(automaticRead&&!imagePath&&!diagnosticOnly&&ctx.foreground&&!offerBlocked(hero)){
   const version=ctxVersion,captured=captureVersion;
   await automaticRead.promise;
   if(version!==ctxVersion||captured!==captureVersion)return null;
  }
  if(destroyed||scanning||isQuitting()||Boolean(imagePath)!==Boolean(diagnosticOnly))return null;
  const geometrySnapshot=diagnosticOnly?null:syncCaptureGeometry();
  if(!diagnosticOnly&&(!ctx.foreground||!geometrySnapshot))return null;
  if(!diagnosticOnly&&(ctx.hero&&hero!==ctx.hero||offerBlocked(hero)))return null;
  const {gameId,hero:contextHero}=ctx;
  const scanVersion=ctxVersion,scanCaptureVersion=captureVersion;
  const stillCurrent=()=>!destroyed&&!isQuitting()&&(diagnosticOnly?ctxVersion===scanVersion:(
   ctx.foreground&&ctxVersion===scanVersion&&ctx.gameId===gameId&&ctx.hero===contextHero&&captureCurrent(scanCaptureVersion)));
  scanning=true;
  try{
   const capture=await captureGameImage(imagePath,{geometry:geometrySnapshot,stillCurrent});
   if(!capture||!stillCurrent())return null;
   const titleBand=cropTitleBand(capture.image);
   const {matcher}=await loadDeps();
   if(!stillCurrent())return null;
   const sig=titleBandSignature(titleBand,matcher);
   const unchangedOffer=!!lastOfferBandSig&&!matcher.bandSignatureChanged(lastOfferBandSig,sig);
   checkingChangedHand=!diagnosticOnly&&!!lastOfferBandSig&&!unchangedOffer;
   const detection=await detectFromImage(capture,{hero,owned,forceFallback:true,titleBand,diagnosticOnly,unchangedOffer,stillCurrent});
   if(!detection||!stillCurrent()||!diagnosticOnly&&offerBlocked(hero))return null;
   const {result,geometry,inventory}=detection;
   Object.assign(result,{diagnosticOnly:Boolean(diagnosticOnly),gameId:gameId||null});
   const hasCards=!!result.verdict?.cards.length;
   if(!hasCards)result.error=recognizedIds(result.slots).length?'未确认本局英雄，暂不能比较强化':
    ocrWorker?.engineInfo?.()?.engine===false?'中文识别不可用，图标未能确认选项':
    detection.ocrFailed?'文字识别暂未完成，请重试':
    detection.visible===null?'暂未读全选项，请等卡牌显示完整后重试':'未识别到强化选项';
   if(checkingChangedHand&&!hasCards)invalidateComparison(hero,gameId);
   if(!stillCurrent())return null;
   if(hasCards&&!diagnosticOnly&&observeOffer(hero,result.slots)){
    if(await reconcileRecentOfferOnOpen(hero,result.slots)&&stillCurrent()){
     const updatedOwned=[...(getOwned(hero)||[])];
     result.owned=updatedOwned;
     result.verdict=depsCache.tiers.evaluateHexOffers({data:getData(),hero,offers:recognizedIds(result.slots),owned:updatedOwned,expectedCount:result.slots?.length===4?4:3,...inventory});
    }
    if(!stillCurrent())return null;
    const action=autoSession.onDetection({visible:true,slots:result.slots});
    if(!show&&lastResult&&(checkingChangedHand||action.action==='update'))retireComparisonOverlay();
    lastOfferBandSig=sig;
    lastBandSig=null;lastProbeSig=null;
    // A manual hit can interrupt a longer idle wait. Start following the
    // identified hand immediately, including its first reroll.
    scheduleWatch();
   }
   if(!stillCurrent())return null;
   if(show)showOverlay(result,geometry,{manual:true,inventory});
   else if(emptyScanTimer&&!overlayDiagnostic)hideOverlay();
   if(show&&!diagnosticOnly&&!hasCards){
    // Do not let the last successful signature suppress recovery behind
    // the empty notice, even if the same IDs are read again after it expires.
    restoreAfterMiss=true;
    lastBandSig=null;lastProbeSig=null;titleRetries=0;
    emptyScanTimer=setTimeout(()=>{
     if(stillCurrent()&&lastResult===result)hideOverlay();
    },EMPTY_SCAN_TIMEOUT_MS);
    emptyScanTimer.unref?.();
   }
   if(!stillCurrent())return null;
   onResult(result);
   return stillCurrent()?result:null;
  }catch(error){
   if(!stillCurrent())return null;
   if(checkingChangedHand)invalidateComparison(hero,gameId);
   diagnostic(`hex-scan failed: ${error.message}`);
   return {error:error.message};
  }finally{
   checkingChangedHand=false;scanning=false;
  }
 }

 async function autoTick(){
  if(scanning||!watchEnabled()||!ctx.foreground||isQuitting()||(overlayWanted&&overlayDiagnostic))return;
  const geometrySnapshot=syncCaptureGeometry();
  if(!geometrySnapshot)return;
  const tickVersion=ctxVersion,tickCaptureVersion=captureVersion,discovery=discoveryVersion;
  const {gameId,hero:contextHero}=ctx;
  const hero=contextHero||trackedHero||getHero();
  const stillCurrent=()=>!destroyed&&ctxVersion===tickVersion&&discovery===discoveryVersion&&ctx.active&&ctx.foreground&&!isQuitting()
   &&ctx.hero===contextHero&&ctx.gameId===gameId&&(ctx.hero||trackedHero||getHero())===hero&&captureCurrent(tickCaptureVersion);
  scanning=true;
  automaticRead=Promise.withResolvers();
  try{
   const {matcher}=await loadDeps();
   if(!stillCurrent())return;
   const phase=autoSession.snapshot().phase;
   const recheck=recheckTitles&&!offerBlocked(hero);
   // Only a fresh recognition can contribute to closing a tracked hand.
   const confirmingClose=phase!=='idle'&&lastBandVisible===false;
   let probeSignature=null;
   const fast=probeStaticFrames&&ocrWorker?.isNative?.();
   // Don't run desktop-sized OCR on every camera movement. Only the idle
   // phase may use negative visual evidence. Rerolls, ambiguous reads and
   // the three confirmations that close a hand always use the normal path.
   const idle=phase==='idle'&&!trackedHero&&!lastOfferBandSig&&lastBandVisible===false&&
    !comparisonInvalidated&&!ocrRetryDelay&&!recheck&&probeStaticFrames&&(fast||!!ocrWorker?.recognizeImage);
   const moving=phase==='idle'&&!trackedHero&&!lastOfferBandSig&&movingBackground;
   const sampleMotion=moving&&idle&&canSampleMotion(geometrySnapshot);
   const smooth=sampleMotion&&matcher.dimSmoothBand(lastBandSig);
   // Only an unchanged, complete hand can extend the fast probe sequence.
   // For an overdue full check, avoid asking the OS for a thumbnail first.
   const settled=phase==='selecting'&&lastBandVisible===true&&lastResult?.slots?.length>=3&&lastResult.slots.every(s=>s?.id);
   const overdue=sampleMotion&&Date.now()-lastFullAt>=MOTION_CHECK_MS;
   const limit=sampleMotion?(smooth?1:MAX_MOTION_PROBES):
    fast&&lastProbeSig&&settled&&!comparisonInvalidated?13:MAX_PROBE_FRAMES;
   if(probeStaticFrames&&lastBandSig&&(!moving||sampleMotion)&&!overdue&&phase!=='paused'&&!confirmingClose&&!ocrRetryDelay&&!recheck&&probeFrames<limit){
    probeFrames++;
    const probe=await captureGameImage(null,{probe:true,geometry:geometrySnapshot,stillCurrent});
    if(!probe||!stillCurrent())return;
    probeSignature=titleBandSignature(cropTitleBand(probe.image),matcher);
    // Resampling a full capture and an OS thumbnail can produce different
    // edge pixels. Compare like resolutions and anchor gradual change to
    // the last verified frame, never to a succession of ignored probes.
    if(sampleMotion){
     // A faint stroke on a smooth background needs an immediate full
     // check. Defer at most once there, including completely dim titles.
     const size=probe.image.getSize();
     const age=Date.now()-lastFullAt;
     if(size.width>=240&&size.height>=135&&age>=0&&age<MOTION_CHECK_MS&&
      (smooth?matcher.dimSmoothBand(probeSignature):!matcher.possibleCardRow(motionProbe||lastBandSig,probeSignature))){
      motionProbe=probeSignature;
      return;
     }
    }else if(lastProbeSig){
     const changed=matcher.bandSignatureChanged(lastProbeSig,probeSignature);
     if(!changed&&(probeFrames<=MAX_PROBE_FRAMES||matcher.sameBandPixels(lastProbeSig,probeSignature)))return;
     if(changed&&idle&&matcher.sameIdleBackground(lastProbeSig,probeSignature))return;
    }
    checkingChangedHand=!!lastOfferBandSig;
   }
   const capturedAt=Date.now();
   sampleCursor(capturedAt);
   const capture=await captureGameImage(null,{geometry:geometrySnapshot,stillCurrent});
   if(!stillCurrent())return;
   if(!capture){
    if(checkingChangedHand)throw Error('无法确认强化画面所在的显示器');
    return;
   }
   probeFrames=0;lastFullAt=capturedAt;motionProbe=null;
   const titleBand=cropTitleBand(capture.image);
   const sig=titleBandSignature(titleBand,matcher);
   const bandChanged=matcher.bandSignatureChanged(lastBandSig,sig);
   const extraRead=idle&&!!probeSignature;
   if(bandChanged&&idle&&matcher.sameIdleBackground(lastBandSig,sig)){
    movingBackground=false;
    lastProbeSig??=probeSignature;
    return extraRead;
   }
   movingBackground=phase==='idle'&&!!lastBandSig&&bandChanged;
   if(probeSignature||bandChanged)lastProbeSig=probeSignature;
   if(phase!=='paused'&&!confirmingClose&&!ocrRetryDelay&&!recheck&&!bandChanged)return extraRead;
   // Compare with the last detected hand even if the OCR cache was reset.
   const unchangedOffer=!!lastOfferBandSig&&(lastOfferBandSig===lastBandSig?
    !bandChanged:!matcher.bandSignatureChanged(lastOfferBandSig,sig));
   checkingChangedHand=!!lastOfferBandSig&&!unchangedOffer;
   const detection=await detectFromImage(capture,{hero,titleBand,unchangedOffer,stillCurrent});
   if(!detection||!stillCurrent())return;
   const {visible,geometry,result,inventory,ocrFailed}=detection;
   Object.assign(result,{diagnosticOnly:false,gameId:gameId||null});
   const hasCards=visible===true&&!!result.verdict?.cards.length;
   if(checkingChangedHand&&!hasCards)invalidateComparison(hero,gameId);
   if(!stillCurrent())return;
   recheckTitles=false;
   if(ocrFailed){
    backOffOcr();
    if(!visible){autoSession.onDetection({visible:null});return;}
   }else{
    if(bandChanged){
     uncertainOcrRetries=0;
     // A single stray word over a moving game is still the same unresolved
     // opening. Do not grant two more fast retries on every background change.
     if(phase!=='idle'||visible!==null||lastBandVisible!==null||!lastBandSig)titleRetries=0;
    }
    // Showing a partial hand clears uncertainty about the previous hand,
    // but it must not renew the font warm-up allowance on a static image.
    const partial=visible===true&&result.slots.some(slot=>!slot?.id);
    const uncertainOpening=visible===null&&(!lastOfferBandSig||restoreAfterMiss);
    if(detection.retryTitles&&titleRetries<2&&!offerBlocked(hero)){
     titleRetries++;
     backOffOcr();
    }else if(visible===null&&comparisonInvalidated&&uncertainOcrRetries<MAX_UNCERTAIN_OCR_RETRIES){
     uncertainOcrRetries++;
     backOffOcr();
    }else{
     ocrRetryDelay=0;
     // A fading title can be unreadable even after the font atlas is ready.
     // Allow two fresh full frames at the normal cadence, never a permanent
     // OCR loop. A clear screen or an already recorded hand needs no retry.
     if((partial||uncertainOpening)&&titleRetries<2&&!offerBlocked(hero)){
      titleRetries++;
      recheckTitles=true;
     }
    }
    lastBandSig=sig;
    lastBandVisible=visible;
   }

   if(visible===null){
    autoSession.onDetection({visible:null});
   }else if(visible){
    const blocked=offerBlocked(hero);
    if(hasCards||blocked&&trackedHero)lastOfferBandSig=sig;
    if(hasCards&&!blocked&&await reconcileRecentOfferOnOpen(hero,result.slots)&&stillCurrent()){
     const updatedOwned=[...(getOwned(hero)||[])];
     result.owned=updatedOwned;
     result.verdict=depsCache.tiers.evaluateHexOffers({data:getData(),hero,offers:recognizedIds(result.slots),owned:updatedOwned,expectedCount:result.slots?.length===4?4:3,...inventory});
    }
    if(!stillCurrent())return;
    const action=autoSession.onDetection({visible:true,slots:hasCards?result.slots:[],foreground:true,now:capturedAt});
    if(blocked)return;
    if(hasCards&&(comparisonInvalidated||restoreAfterMiss||action.action==='show'||action.action==='update')&&observeOffer(hero,result.slots)){
     if(!stillCurrent())return;
     result.changedSlots=action.changedSlots||[];
     showOverlay(result,geometry,{inventory});
     if(stillCurrent())onResult(result);
    }else if(overlayWanted&&!overlayDiagnostic&&geometry){
     const previous=overlayBounds(lastGeometry,lastResult),next=overlayBounds(geometry,lastResult);
     if(!lastGeometry||['x','y','width','height'].some(key=>Math.abs(next[key]-previous[key])>2)){
      lastGeometry=geometry;
      publishScanLayout();
     }
    }
   }else{
    const closingHero=trackedHero||hero;
    const closingOffers=recognizedIds(autoSession.snapshot().activeSlots);
    const alreadyRecorded=!!closingHero&&offerBlocked(closingHero);
    const action=autoSession.onDetection({visible:false,foreground:true,now:capturedAt});
    if(action.action==='picked'||action.action==='hide'){
     closeTrackedOffer();
     if(!alreadyRecorded&&closingHero&&closingOffers.length){
      let autoPickedId=null;
      if(action.action==='picked'&&!(getOwned(closingHero)||[]).includes(action.id)){
       try{
        if(await onPick(action.id,closingHero,ctx.gameId,{trackOffer:false})===true)autoPickedId=action.id;
       }catch(error){diagnostic(`hex auto-pick skipped: ${error.message}`);}
      }
      if(stillCurrent()){
       const currentOwned=getOwned(closingHero)||[];
       if(closingOffers.some(id=>!currentOwned.includes(id))){
        recentOffer={hero:closingHero,gameId:ctx.gameId||null,offers:closingOffers,autoPickedId};
       }
       if(autoPickedId||recentOffer)await syncHud();
      }
     }
    }
    return extraRead&&visible===false&&!ocrFailed;
   }
  }catch(error){
   if(!stillCurrent())return;
   if(checkingChangedHand){
    invalidateComparison(hero,gameId);
    if(!stillCurrent())return;
    autoSession.onDetection({visible:null});
    backOffOcr();
   }
   diagnostic(`hex auto-watch tick skipped: ${error.message}`);
  }finally{
   checkingChangedHand=false;scanning=false;
   automaticRead.resolve();automaticRead=null;
  }
 }

 function canSampleMotion({crop,bounds,scaleFactor}){
  // For a small window go straight to full resolution, avoiding two
  // requests when a display-sized thumbnail cannot show enough detail.
  const scale=Math.min(scaleFactor||1,480/bounds.width,270/bounds.height);
  return crop.width*scale>=240&&crop.height*scale>=135;
 }

 function scheduleWatch(extraRead=false){
  clearTimeout(watchTimer);watchTimer=null;
  if(!watchEnabled()||!captureAllowed())return;
  const selecting=autoSession?.snapshot().phase==='selecting';
  const fast=probeStaticFrames&&ocrWorker?.isNative?.();
  // A thumbnail and its immediate full confirmation are two desktop
  // requests. Pay for both only after a negative result, never on a hand.
  const idleDelay=fast&&recheckTitles?300:IDLE_CAPTURE_MS*(extraRead?2:1);
  const interval=Math.max(ocrRetryDelay,selecting?(fast?145:320):idleDelay);
  watchTimer=setTimeout(async()=>{
   const extra=await autoTick().catch(()=>false);
   scheduleWatch(extra);
  },interval);
  watchTimer.unref?.();
 }

 function syncTimers(){
  const shouldRun=watchEnabled()&&captureAllowed();
  if(shouldRun){
   if(!watchTimer)scheduleWatch();
  }else{
   clearTimeout(watchTimer);watchTimer=null;
   if(!ctx.active||isQuitting()){
    iconThread?.stop();templateCache=null;
    ocrWorker?.stop?.();
   }
  }
 }

 function continuesUnknownGame(hero){
  return !!hero&&ctx.active&&ctx.gameId===null&&hero===(ctx.hero||trackedHero);
 }

 function setContext(next={}){
  if(destroyed)return;
  const active=!!next.active,foreground=!!next.foreground;
  // Keep a known identity while observation briefly loses metadata about the
  // still-active game. A newly observed game must provide its own hero.
  const gameId=next.gameId||(active&&ctx.active?ctx.gameId:null);
  const gameIdChanged=gameId!==ctx.gameId;
  const hero=next.hero||(active&&ctx.active&&!gameIdChanged?ctx.hero:null);
  const heroChanged=hero!==ctx.hero;
  if(overlayWanted&&overlayDiagnostic&&active&&(!ctx.active||gameIdChanged||heroChanged||foreground&&!ctx.foreground))hideOverlay();
  const deactivated=ctx.active&&!active;
  const identified=active&&gameIdChanged&&gameId!==null&&continuesUnknownGame(hero);
  const changedGame=!identified&&(gameIdChanged||heroChanged||deactivated);
  if(changedGame){closeTrackedOffer();recentOffer=null;}
  if(identified){
   for(const result of [lastResult,pendingPick?.result,recordedScan?.result]){
    if(result?.hero===hero&&result.gameId===null&&!result.diagnosticOnly)result.gameId=gameId;
   }
   if(recentOffer?.hero===hero&&recentOffer.gameId===null)recentOffer.gameId=gameId;
  }
  if(gameIdChanged||heroChanged||ctx.active!==active||ctx.foreground!==foreground){
   ctxVersion++;hudEdit=null;
   clearTimeout(warmupTimer);warmupTimer=null;
   lastBandSig=null;lastBandVisible=null;
   lastProbeSig=null;probeFrames=0;ocrRetryDelay=0;movingBackground=false;
   hideHud();
  }
  const autoScan=next.autoScan!==false;
  if(ctx.autoScan!==autoScan&&!trackedHero){
   discoveryVersion++;
   clearTimeout(warmupTimer);warmupTimer=null;
   lastBandSig=null;lastBandVisible=null;lastProbeSig=null;probeFrames=0;ocrRetryDelay=0;movingBackground=false;
  }
  ctx={active,foreground,gameId,hero,autoScan,round:next.round,allies:next.allies,enemies:next.enemies};
  if(changedGame){
   autoSession?.reset();
   if(!overlayDiagnostic)hideOverlay();
   if(!ctx.active)hideHud();
  }else if(!ctx.foreground){
   autoSession?.onDetection({visible:false,foreground:false});
   if(!overlayDiagnostic)hideOverlay();
   hideHud();
  }
  syncGeometry();
  if(ctx.active&&ctx.foreground){
   if(watchEnabled()&&!warmupTimer&&!ocrWorker?.isReady?.()){
    const warmupVersion=ctxVersion;
    warmupTimer=setTimeout(()=>{
     warmupTimer=null;
     loadDeps().then(()=>{
      if(!destroyed&&watchEnabled()&&warmupVersion===ctxVersion&&!isQuitting()){
       iconThread?.warmup(getData());
       return ocrWorker?.warmup?.();
      }
     }).catch(()=>{});
    },250);
    warmupTimer.unref?.();
   }
   syncHud().catch(()=>{});
  }
  syncTimers();
 }

 function destroy(){
  if(destroyed)return;
  destroyed=true;
  for(const event of displayEvents)screen?.removeListener?.(event,onDisplayChange);
  clearTimeout(warmupTimer);warmupTimer=null;
  for(const name of ['hex-scan-bootstrap','hex-hud-bootstrap','hex-scan-close','hex-scan-rescan','hex-scan-regions','hex-hud-regions','hex-scan-pick','hex-hud-pick','hex-hud-dismiss','hex-hud-remove','hex-hud-clear','hex-scan-override'])ipcMain.removeHandler(name);
  clearTimeout(watchTimer);watchTimer=null;
  clearTimeout(emptyScanTimer);emptyScanTimer=null;
  clearTimeout(diagnosticTimer);diagnosticTimer=null;
  clearTimeout(hudMoveTimer);hudMoveTimer=null;hudOffsetSave=null;
  clearInterval(pointerTimer);pointerTimer=null;
  iconThread?.stop();iconThread=null;templateCache=null;
  ocrWorker?.destroy?.();ocrWorker=null;
  if(win&&!win.isDestroyed())win.destroy();
  if(hudWin&&!hudWin.isDestroyed())hudWin.destroy();
  win=null;ready=false;hudWin=null;hudReady=false;
 }

 ipcMain.handle('hex-scan-bootstrap',event=>isSender(event,win)&&lastResult&&(overlayDiagnostic||captureAllowed())?scanPayload():null);
 ipcMain.handle('hex-hud-bootstrap',event=>isSender(event,hudWin)?hudPayload():null);
 ipcMain.handle('hex-scan-close',event=>{if(!isSender(event,win))return false;hideOverlay();return true;});
 ipcMain.handle('hex-scan-rescan',event=>isSender(event,win)&&!overlayDiagnostic?scan({show:true}):null);
 ipcMain.handle('hex-scan-regions',setScanRegions);
 ipcMain.handle('hex-hud-regions',(event,rows,view)=>{
  if(!isSender(event,hudWin)||!lastHud||view?.layoutVersion!==hudLayoutVersion)return false;
  const {width,height}=hudWin.getContentBounds();
  if(!Number.isFinite(view.width)||!Number.isFinite(view.height)||
   Math.abs(view.width-width)>VIEW_ROUNDING_TOLERANCE||Math.abs(view.height-height)>VIEW_ROUNDING_TOLERANCE)return false;
  return setRegions(event,hudWin,rows);
 });
 function refreshScanOwned(hero,inventory=inventoryFor(hero)){
  if(!lastResult||lastResult.error||lastResult.diagnosticOnly||lastResult.hero!==hero||offerBlocked(hero))return;
  const owned=[...(getOwned(hero)||[])];
  const prevOwned=lastResult.owned||[];
  const contextKey=scanContextKey(inventory);
  if(contextKey===lastScanContextKey&&owned.length===prevOwned.length&&owned.every((id,idx)=>id===prevOwned[idx]))return;
  const offers=(lastResult.slots||[]).map(s=>s?.id).filter(Boolean);
  const verdict=depsCache?.tiers&&hero&&offers.length
   ?depsCache.tiers.evaluateHexOffers({data:getData(),hero,offers,owned,expectedCount:lastResult.slots?.length===4?4:3,...inventory})
   :lastResult.verdict;
  lastResult={...lastResult,owned,verdict};
  lastScanContextKey=contextKey;
  if(win&&depsCache?.hexOverlayState)publishScanLayout();
 }

 function syncRound(hero,{restore=true}={}){
  if(!hero||ctx.hero&&ctx.hero!==hero)return;
  const id=getRecordedId(hero);
  if(id!==undefined){
   if(recentOffer?.hero===hero)recentOffer=null;
   trackedHero=hero;
   autoSession?.trackOffer?.();
   syncTimers();
   if(!overlayWanted||overlayDiagnostic||lastResult?.hero!==hero||lastResult?.kind==='recorded')return;
   const previous=pendingPick?.result||lastResult;
   if(previous?.kind==='cards'&&!previous.error)recordedScan={result:previous,geometry:lastGeometry,manual:overlayManual};
   const name=getData().augments?.find(augment=>augment.id===id)?.name||previous?.verdict?.cards?.find(card=>card.id===id)?.name||'强化 #'+id;
   lastResult={kind:'recorded',id,name,hero,images:previous?.images,offerRevision};
   scanMeasurement=null;
   publishScanLayout();
   return;
  }
  if(recordedScan?.result.hero!==hero){
   if(!overlayDiagnostic&&lastResult?.kind==='recorded'&&lastResult.hero===hero)hideOverlay();
   return;
  }
  const comparison=recordedScan;
  recordedScan=null;
  lastBandSig=null;lastProbeSig=null;
  if(!restore){if(!overlayDiagnostic)hideOverlay();return;}
  // Backgrounding and a confirmed close remove the old surface. OCR will
  // present a comparison again only when it sees a valid foreground hand.
  if(overlayDiagnostic||!ctx.foreground||lastResult?.kind!=='recorded')return;
  const inventory=inventoryFor(hero),owned=getOwned(hero)||[];
  const offers=recognizedIds(comparison.result.slots);
  const verdict=depsCache.tiers.evaluateHexOffers({data:getData(),hero,offers,owned,expectedCount:comparison.result.slots?.length===4?4:3,...inventory});
  showOverlay({...comparison.result,owned,verdict},comparison.geometry,{manual:comparison.manual,inventory});
 }

 ipcMain.handle('hex-scan-pick',async(event,id,layoutVersion)=>{
  if(!isSender(event,win)||!win.isVisible()||overlayDiagnostic||!captureAllowed()||layoutVersion!==scanLayoutVersion||!lastResult||pendingPick)return false;
  const {hero}=lastResult,recordedId=getRecordedId(hero);
  if(checkingChangedHand&&recordedId===undefined)return false;
  const card=lastResult.verdict?.cards?.find(card=>card.id===id);
  if(recordedId!==undefined?lastResult.kind!=='recorded'||recordedId!==id:!card)return false;
  if(recordedId!==undefined||(getOwned(hero)||[]).includes(id)){
   await onRemove(id,hero,ctx.gameId);
   syncRound(hero);
   await syncHud();
   refreshScanOwned(hero);
   return true;
  }
  const pending={hero,result:lastResult};
  pendingPick=pending;
  lastResult={kind:'recording',id,name:card.name,hero,images:lastResult.images,offerRevision};
  scanMeasurement=null;
  publishScanLayout();
  try{
   if(await onPick(id,hero,ctx.gameId)!==true)throw Error('未能记录本轮强化，请重试');
   if(pendingPick===pending){syncRound(hero);await syncHud();}
   return true;
  }catch(error){
   if(pendingPick===pending){
    if(comparisonInvalidated){lastBandSig=null;lastProbeSig=null;}
    else if(lastResult?.kind==='recording'){
     lastResult={...pending.result,notice:error?.message||'未能记录本轮强化，请重试'};
     publishScanLayout();
    }
   }
   return false;
  }finally{
   if(pendingPick===pending)pendingPick=null;
  }
 });
 async function editHud(event,layoutVersion,operation,id){
  if(hudEdit||!isSender(event,hudWin)||!hudWin.isVisible()||!lastHud||!ctx.active||!ctx.foreground)return false;
  const hero=lastHud.hero?.id,gameId=ctx.gameId,version=ctxVersion,layout=hudLayoutVersion;
  const offer=recentOffer,round=hudInputs?.round;
  if(!hero||hero!==(ctx.hero||getHero())||layoutVersion!==undefined&&layoutVersion!==layout)return false;
  if(operation==='pick'&&(!offer||offer!==hudInputs?.offer||offer.hero!==hero||offer.gameId!==gameId||
   !lastHud.recentOffer?.offers.some(row=>row.id===id)))return false;
  if(operation==='remove'&&!lastHud.ownedAugments.some(row=>row.id===id))return false;
  const token={};
  hudEdit=token;
  const sameContext=()=>hudEdit===token&&!destroyed&&!isQuitting()&&version===ctxVersion&&ctx.active&&ctx.foreground&&
   ctx.gameId===gameId&&(ctx.hero||getHero())===hero&&isSender(event,hudWin);
  const current=()=>sameContext()&&layout===hudLayoutVersion&&offer===recentOffer&&hudWin.isVisible()&&!!lastHud;
  try{
   if(!current())return false;
   let accepted=true;
   if(operation==='pick'){
    const swapFrom=lastHud.recentOffer.pickedId??undefined;
    // One guarded store operation owns both sides of a correction.
    accepted=await onPick(id,hero,gameId,{trackOffer:false,swapFrom,round,current});
   }else if(operation==='remove')accepted=await onRemove(id,hero,gameId,{round,current});
   else if(operation==='clear')accepted=await onClear(hero,gameId,{round,current});
   if(accepted===false||!current())return false;
   if(operation!=='remove')recentOffer=null;
   else if(offer?.autoPickedId===id)recentOffer={...offer,autoPickedId:null};
   syncRound(hero);
   const updatedOffer=recentOffer;
   const refreshed=syncHud(),updatedLayout=hudLayoutVersion;
   await refreshed;
   if(!sameContext()||updatedLayout!==hudLayoutVersion||updatedOffer!==recentOffer)return false;
   refreshScanOwned(hero);
   return true;
  }finally{if(hudEdit===token)hudEdit=null;}
 }
 ipcMain.handle('hex-hud-pick',(event,id,layout)=>editHud(event,layout,'pick',id));
 ipcMain.handle('hex-hud-dismiss',(event,layout)=>editHud(event,layout,'dismiss'));
 ipcMain.handle('hex-hud-remove',(event,id,layout)=>editHud(event,layout,'remove',id));
 ipcMain.handle('hex-hud-clear',(event,layout)=>editHud(event,layout,'clear'));
 ipcMain.handle('hex-scan-override',(event,payload)=>{
  if(!isSender(event,win)||!overlayDiagnostic&&!captureAllowed())return null;
  if(payload===undefined)return lastResult;
  if(!lastResult||!depsCache?.tiers||!payload||typeof payload!=='object'||!overlayDiagnostic&&(checkingChangedHand||offerBlocked(lastResult.hero)))return null;
  const {slot,id,offerRevision:expectedRevision}=payload;
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==offerRevision)return null;
  const slotCount=lastResult.slots?.length===4?4:3;
  if(!Number.isInteger(slot)||slot<0||slot>=slotCount||!Number.isSafeInteger(id)||id<=0)return null;
  const data=getData(),augment=Array.isArray(data?.augments)?data.augments.find(row=>row?.id===id):null;
  if(!augment||augment.catalogEnabled===false||hexCatalogDisabled(data,augment))return null;
  const slots=Array.from({length:slotCount},(_,index)=>lastResult.slots?.[index]??null);
  slots[slot]={slot,id:augment.id,name:augment.name,confidence:1,manualOverride:true};
  resolveDuplicateCards(slots,slot);
  const offers=recognizedIds(slots);
  const inventory=inventoryFor(lastResult.hero);
  const verdict=depsCache.tiers.evaluateHexOffers({data,hero:lastResult.hero,offers,owned:lastResult.owned,expectedCount:slotCount,...inventory});
  const {error,...comparison}=lastResult;
  clearTimeout(emptyScanTimer);emptyScanTimer=null;
  const changedSlots=slots.flatMap((s,i)=>i===slot||s?.id!==lastResult.slots?.[i]?.id?[i]:[]);
  lastResult={...comparison,slots,verdict,changedSlots};
  lastScanContextKey=scanContextKey(inventory);
  publishScanLayout();
  if(!overlayDiagnostic){
   observeOffer(lastResult.hero,slots);
   autoSession.onDetection({visible:true,slots});
   syncTimers();
   onResult(lastResult);
  }
  return lastResult;
 });

 return {scan,setContext,decisionContext,continuesUnknownGame,syncRound,tracksOffer:hero=>trackedHero===hero,
  checkingOffer:hero=>checkingChangedHand&&trackedHero===hero,syncHud,publishPresentation,resetHudPlacement,flushPendingPlacement,hide,destroy};
};
