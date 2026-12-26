import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createRequire} from 'node:module';
import {isDeepStrictEqual} from 'node:util';
import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as storage from '../services/storage.mjs';
import {startWindowObserver} from '../services/window-observer.mjs';
import {cacheMissingImages,loadImageOverrides} from '../services/image-cache.mjs';
import * as guideCore from '../src/core/guide.mjs';
import * as placement from '../src/core/window-placement.mjs';
import {publicClientGameId} from '../src/core/draft.mjs';
import {createSlots} from '../src/core/recommend.mjs';
import {harness} from './fixtures/auto-room-harness.mjs';

const root=process.cwd(),require=createRequire(new URL('../electron/main.cjs',import.meta.url));
const source=name=>readFileSync(new URL('../electron/'+name+'.cjs',import.meta.url),'utf8');
const main=source('main');
function section(start,end){
 const i=main.indexOf(start),j=main.indexOf(end,i+start.length);
 assert.ok(i>=0&&j>i,start);
 return main.slice(i,j);
}
const noop=()=>{},turn=()=>new Promise(resolve=>setImmediate(resolve));
async function directory(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rift-electron-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return dir;
}
const saveCode=section('function saveCurrentState(', 'const mainPeek=');
function settings(values={}){
 const context=vm.createContext({structuredClone,isDeepStrictEqual,saveTask:Promise.resolve(),stateRevision:0,
  state:storage.defaultState(),storeRoot:'.',storage:{saveState:async()=>{}},publishWindows:noop,
  observeRoomPreferences:noop,synchronizeSavedState:noop,...values});
 vm.runInContext(saveCode,context);
 return context;
}

test('queued guide selection keeps the preceding committed placement and preferences',async()=>{
 const gate=Promise.withResolvers(),writes=[],handlers={};
 const original=guideCore.selectGuide(null,{id:'Ashe',role:'bottom',mode:'rift'});
 const c=settings({state:{...storage.defaultState(),guide:original},storage:{async saveState(_,value){writes.push(value);await gate.promise;}},
  guideCore:{...guideCore,createGuideModel:(_,v)=>v},latestClient:{connected:false,phase:'Offline'},publicClientGameId,
  data:{},latestLive:null,guideRevision:0,selectionWriteRevision:0,appWindows:()=>[],guide:{show:()=>({})},
  manualGuideReference:null,guideSnapshot:()=>({}),guideConfirmedSlots:()=>[],guideRosterKey:()=>'',pollLive:async()=>{},
  upsertPreparation:rows=>rows,guard:(name,fn)=>{handlers[name]=fn;},reconcileKnownGuide:guide=>({guide})});
 vm.runInContext(section(' const setGuideState=', ' const syncHexGuide=')+section(" guard('open-guide'", " guard('update-guide'"),c);
 const moved=c.saveCurrentState(value=>({...value,guide:{...value.guide,compactBounds:{x:200,y:50},opacity:.65,clickThrough:false}}));
 await turn();
 const opened=handlers['open-guide']({id:'Lux',role:'mid',mode:'rift'});
 gate.resolve();await Promise.all([moved,opened]);
 assert.equal(writes.length,2);
 assert.equal(c.state.guide.selection.id,'Lux');assert.equal(c.state.guide.compactBounds.x,200);
 assert.equal(c.state.guide.opacity,.65);assert.equal(c.state.guide.clickThrough,false);
});

test('unrecoverable settings never overwrite the original or stop confirmed draft notifications',async t=>{
 const dir=await directory(t),file=path.join(dir,'settings.json'),published=[],seen=[];
 await fs.writeFile(file,'{broken');
 const copy=t.mock.method(fs,'copyFile',async()=>{throw Error('disk full');});
 const state=await storage.readState(dir);copy.mock.restore();
 assert.equal(state.recovery.backedUp,false);
 const c=settings({state,storage,storeRoot:dir,previousClient:{},previousPhase:'Lobby',
  latestClient:{connected:true,phase:'ChampSelect',session:{gameId:42,localPlayerCellId:1}},
  publicClientGameId,createSlots,validPartyCount:()=>false,selectionPartyCount:()=>1,markedPartyCount:()=>1,
  reconcilePartyRange:slots=>slots,rankedDraftPolicy:()=>({}),reconcileClientDraft:()=>({changed:false}),
  currentGame:{observe:noop},observeHexRound:async()=>{},prepareCurrentGuide:async()=>false,publicEnemyIds:()=>[],
  observeOpponentContext:noop,bindPendingOpponent:async()=>{},reconcileKnownGuide:()=>({}),guideSelectionChanged:()=>false,
  liveOnlyGuide:null,observedGuideActive:false,observeGuidePhase:async()=>seen.push('guide'),data:{champions:[]},
  companion:{sync:()=>seen.push('companion')},shouldHideMainForGame:()=>false,mainRelease:{restore:noop},
  mainDismissed:true,mainPeek:{active:()=>false},quitting:false,win:null,queueRoomAuto:noop,scanGameDisplay:noop,
  rendererLobbyContext:()=>null,roomCoordinator:{getMemberBindingRevision:()=>0},gameDisplay:{rendererFields:()=>({})},
  setImmediate:noop,publishWindows:(k,v)=>published.push([k,v])});
 const observe=vm.runInContext(section(' const forRenderer=', ' const roomCoordinator=')+
  '(async()=>{'+section('   const draftContext=reconcileClientDraft(state.draft', '   // A confirmed draft')+'})',c);
 await observe();await observe();
 assert.deepEqual(seen,['guide','companion','guide','companion']);
 assert.equal(published.length,2);
 for(const [channel,value] of published){
  assert.equal(channel,'client-update');assert.equal(value.phase,'ChampSelect');assert.equal(value.connected,true);
  assert.match(value.storageWarning,/停止覆盖/);assert.match(value.message,/检查磁盘/);
 }
 assert.equal(await fs.readFile(file,'utf8'),'{broken');
});

test('failed save belongs to its caller, barriers settle, unchanged settings skip persistence and IPC',async()=>{
 let writes=0,events=0;
 const c=settings({storage:{async saveState(){if(++writes===1)throw Error('full');}},publishWindows:()=>events++});
 // Create the original in the queue realm as it is in Electron.
 vm.runInContext('state={...state}',c);
 const change=value=>{value.preferences.autoSync=false;return value;};
 await assert.rejects(c.saveCurrentState(change),/full/);
 await c.saveTask;await c.saveTask;
 assert.equal(c.state.preferences.autoSync,true);assert.equal(events,0);
 await c.saveCurrentState(v=>v);assert.equal(writes,1);
 await c.saveCurrentState(change);await c.saveCurrentState(change);
 assert.equal(writes,2);assert.equal(events,1);assert.equal(c.stateRevision,1);
});

test('room proposals, changes, withdrawal and adoption reject stale ownership before publication',async t=>{
 const h=harness();t.after(()=>h.dispose());
 h.setClient({connected:true,phase:'Lobby',party:{status:'lobby',key:'party-aaaaaa',lobbyCount:2},own:{riotId:'Test#CN1'}});
 const joining=h.queueRoomAuto();
 for(let i=0;i<100&&!h.sockets.length;i++)await turn();
 const [socket]=h.sockets;socket.open();socket.welcome();await joining;
 const snapshot=h.handlers.get('room-status')(),vote=h.handlers.get('room-ballot');
 const publish=t.mock.method(h.roomUsagePublisher,'publish');
 for(const action of [{proposal:{lineup:[{champion:'Ashe',role:'bottom'}]}},{vote:null},{votes:[]},{toggleVote:'a'},{proposal:null},{accepted:{key:'a'}}]){
  for(const owner of [{roomId:'wrong'},{sessionGen:snapshot.sessionGen+1}]){
   await assert.rejects(vote({version:1,...owner,...action}),/房间或对局已变化/);
  }
 }
 const pending=vote({version:1,roomId:snapshot.room,sessionGen:snapshot.sessionGen,votes:[]});
 h.advanceRound();await assert.rejects(pending,/房间或对局已变化/);
 assert.equal(publish.mock.callCount(),0);
});

test('stdout failure retries an unsuccessful kill without overlapping workers or accepting stale frames',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const workers=[],events=[],errors=[];let attempts=0;
 const observer=startWindowObserver({executable:'mock',onSnapshot:v=>events.push(v),onError:m=>errors.push(m),
  spawnChild:()=>{
   const worker=Object.assign(new EventEmitter(),{pid:10,stdin:new PassThrough(),stdout:new PassThrough(),
    kill(){if(++attempts===1)throw Error('pipe failure');return attempts>=3;}});
   workers.push(worker);return worker;
  }});
 t.after(()=>observer.stop());
 const first=workers[0];first.stdout.emit('error',Error('lost pipe'));
 const frame=JSON.stringify({client:null,game:null,gameProcessPresent:false,gameExclusiveFullscreen:false})+'\n';
 first.stdout.write(frame);
 t.mock.timers.tick(500);t.mock.timers.tick(1000);
 assert.equal(attempts,3);assert.equal(workers.length,1);assert.equal(errors.length,1);assert.equal(events.length,0);
 first.exitCode=1;t.mock.timers.tick(2000);t.mock.timers.tick(500);
 assert.equal(workers.length,2);first.emit('close');workers[1].stdout.write(frame);
 assert.equal(events.length,1);
});

function desktop(){
 const windows=[],handlers=new Map(),intervals=new Set(),timers=new Set();
 const area={x:0,y:0,width:1800,height:728},display={id:1,bounds:area,workArea:area,scaleFactor:1};
 const screen=Object.assign(new EventEmitter(),{getPrimaryDisplay:()=>display,getDisplayMatching:()=>display,getCursorScreenPoint:()=>({x:0,y:0})});
 class Window extends EventEmitter{
  constructor(options){
   super();this.options=options;this.visible=false;this.moves=0;this.topCalls=0;this.messages=[];
   this.bounds={x:0,y:0,...options};this.max=options.maxHeight??Infinity;
   this.webContents=Object.assign(new EventEmitter(),{id:windows.length+1,mainFrame:{},setWindowOpenHandler:noop,
    send:(...args)=>this.messages.push(args)});
   windows.push(this);
  }
  loadFile(file){this.file=file;}
  getBounds(){const {x,y,width,height}=this.bounds;return {x,y,width,height};}
  getContentBounds(){return this.getBounds();}
  setBounds(b){this.moves++;this.bounds={...b,height:Math.min(this.max,b.height)-(this.clamp||0)};}
  setMaximumSize(w,h){this.max=h;this.maxWidth=w;}
  setFocusable(){} isFocusable(){return false;} isFocused(){return false;} setMinimumSize(){} setIgnoreMouseEvents(){} setOpacity(){} setResizable(){}
  setAlwaysOnTop(on){this.top=on;this.topCalls++;} isAlwaysOnTop(){return !!this.top;}
  showInactive(){this.visible=true;this.emit('show');}
  isVisible(){return this.visible;} isMinimized(){return false;} isMaximized(){return false;}
  hide(){this.visible=false;this.emit('hide');}
  destroy(){this.destroyed=true;this.visible=false;this.emit('closed');}
  isDestroyed(){return !!this.destroyed;}
 }
 const electron={BrowserWindow:Window,screen,ipcMain:{handle:(k,fn)=>handlers.set(k,fn),removeHandler:k=>handlers.delete(k)}};
 const clock={setInterval(fn,ms){const t={fn,ms};intervals.add(t);return t;},clearInterval:t=>intervals.delete(t),
  setTimeout(fn,ms){const t={fn,ms};timers.add(t);return t;},clearTimeout:t=>timers.delete(t)};
 function load(name,globals={},modify=s=>s){
  const module={exports:{}};
  vm.runInNewContext(modify(source(name)),{module,process,...clock,...globals,
   require:n=>n==='electron'?electron:n.startsWith('./')&&n.endsWith('.cjs')?load(n.slice(2,-4)):require(n)});
  return module.exports;
 }
 const call=(win,key,...args)=>handlers.get(key)({sender:win.webContents,senderFrame:win.webContents.mainFrame},...args);
 const config={root,getArea:()=>area,getGameBounds:()=>area,getScale:()=>1,isActive:()=>true,isQuitting:()=>false,
  diagnostic:noop,onChange:noop,onHide:noop,getPreferences:()=>({}),setState:noop};
 return {windows,area,display,electron,load,call,intervals,timers,config};
}

test('immediate quit flushes the latest user move and a fresh settings read restores it',async t=>{
 const d=desktop(),dir=await directory(t),gate=Promise.withResolvers();
 const c=settings({storage,storeRoot:dir,helper:{shutdown:async()=>{}},app:new EventEmitter(),cleanupDone:false,cleaningUp:false,
  quitting:false,statusTimer:null,liveTimer:null,lcuEvents:null,windowObserver:null,postgameLifecycle:null,usageCache:null,guide:null,hexScanner:null,
  clearInterval,setTimeout:()=>({}),diagnostic:noop});
 const mainWindow=new d.electron.BrowserWindow({x:33,y:60,width:1200,height:700});
 c.companion=d.load('client-companion')({...d.config,placement,getWindow:()=>mainWindow,
  savePlacement:async patch=>{await gate.promise;return c.saveCurrentState(s=>({...s,preferences:{...s.preferences,...patch}}));}});
 c.companion.bindWindow();mainWindow.emit('will-move');mainWindow.bounds.x=321;mainWindow.emit('move');
 const done=Promise.withResolvers();c.app.quit=done.resolve;
 vm.runInContext(main.slice(main.indexOf("app.on('before-quit'")),c);
 c.app.emit('before-quit',{preventDefault:noop});await turn();
 assert.equal(c.cleanupDone,false);assert.equal(d.timers.size,0);
 gate.resolve();await done.promise;
 assert.equal((await storage.readState(dir)).preferences.mainBounds.x,321);
});

test('sidebar updates maximum sizes on monitor transition and converges after native clamping',()=>{
 const d=desktop(),side=d.load('client-companion')({...d.config,getWindow:()=>null,placement,getClient:()=>({connected:true,phase:'Lobby'})});
 const anchor={x:0,y:0,width:1180,height:1000};
 side.observe(anchor);const [win]=d.windows;win.emit('ready-to-show');
 assert.equal(win.max,728);
 Object.assign(d.area,{width:2320,height:1200});d.display.id=2;win.clamp=5;
 for(let i=0;i<12;i++)side.observe(anchor);
 assert.equal(win.max,1200);assert.equal(win.maxWidth,2320);
 assert.equal(win.getBounds().height,995);assert.equal(win.moves,1);
 side.destroy();
});

test('requested economy window recovers with data, polls only while visible and respects close',async()=>{
 const d=desktop(),value={model:{mode:'hex',champion:{id:'Ahri'},matchId:'5',
  equipment:{available:true,ally:{players:[]},enemy:{players:[]}},hexMicroRoutes:[]}};
 const micro=d.load('hex-micro-windows')({...d.config,getPreferences:()=>({guideHexRoutes:false}),
  getState:()=>({selection:{mode:'hex'}}),getPayload:()=>value});
 micro.show();const [win]=d.windows;
 assert.equal(d.intervals.size,0);win.emit('ready-to-show');
 assert.ok(win.isVisible());assert.equal(d.intervals.size,1);
 micro.publish({});assert.equal(win.isVisible(),false);assert.equal(d.intervals.size,0);
 micro.publish();assert.equal(win.isVisible(),true);assert.equal(d.intervals.size,1);
 await d.call(win,'hex-micro-control','economy','hide');micro.publish();
 assert.equal(win.isVisible(),false);assert.equal(d.intervals.size,0);micro.destroy();
});

test('hidden jungle renderer keeps its original release deadline through eligible publications',()=>{
 const d=desktop(),jungle=d.load('jungle-window')({...d.config,idleReleaseMs:101,
  getState:()=>({selection:{mode:'rift'}}),getPayload:()=>({phase:'InProgress',model:{jungle:{}}})});
 jungle.show();const [win]=d.windows;win.emit('ready-to-show');jungle.hide();
 const timer=[...d.timers].find(t=>t.ms===101);
 for(let i=0;i<20;i++)jungle.publish();
 assert.ok(d.timers.has(timer));timer.fn();assert.equal(win.isDestroyed(),true);jungle.destroy();
});

test('equipment resize waits for persistence, propagates failure and folds into the postgame peek',async()=>{
 const d=desktop(),gate=Promise.withResolvers(),state=guideCore.selectGuide(null,{id:'Ashe',role:'bottom',mode:'rift'});
 const guide=d.load('guide-window')({...d.config,getState:()=>state,getModel:()=>({mode:'rift',live:{matched:true}}),
  getPreferences:()=>({guideAfterGame:'collapse',guideAutoShow:false}),currentSelection:()=>state.selection,
  getGameId:()=>1,prepareCurrent:async()=>true,setState:()=>gate.promise});
 guide.show();for(const win of d.windows)win.emit('ready-to-show');
 await guide.phase('InProgress',true);
 const gear=guide.window();let finished=false;
 const resize=d.call(gear,'guide-control','resize-key',{axis:'width',delta:10}).finally(()=>{finished=true;});
 await turn();assert.equal(finished,false);
 gate.reject(Error('unwritable'));await assert.rejects(resize,/unwritable/);
 await guide.phase('EndOfGame',true);
 assert.equal(gear.isVisible(),false);
 const tab=d.windows.find(w=>w.file.endsWith('peek.html'));tab.emit('ready-to-show');
 assert.equal(tab.isVisible(),true);
 assert.ok(d.windows.every(w=>w===tab||!w.isVisible()));guide.destroy();
});

test('automatic main hide restores only its own surviving window, without focus',()=>{
 const d=desktop(),w=new d.electron.BrowserWindow({});
 const release=d.load('main-window-release')({getWindow:()=>w,canRelease:()=>true,isBusy:()=>true});
 release.request(w);release.restore(true);assert.equal(w.visible,true);
 w.hide();release.request(w);release.restore(false);assert.equal(w.visible,false);
 release.restore(true);assert.equal(w.visible,false);assert.equal(d.timers.size,0);
});

test('postgame close and reset require the current report even for same-game replacement',()=>{
 const d=desktop(),post=require('./postgame-window.cjs')({root,electron:d.electron,idleReleaseMs:0});
 const report={gameId:'123',teams:[]};post.show(report);const [w]=d.windows;w.emit('ready-to-show');
 const old=d.call(w,'postgame-bootstrap',true).owner;
 post.show(report);
 assert.equal(d.call(w,'postgame-close',old),false);assert.equal(d.call(w,'postgame-reset',old),false);
 const next=d.call(w,'postgame-bootstrap',true).owner;
 assert.equal(d.call(w,'postgame-close',{...next,gameId:'124'}),false);assert.ok(w.isVisible());
 assert.equal(d.call(w,'postgame-close',next),true);assert.equal(w.isVisible(),false);post.destroy();
});

function hudFixture({onPick=async()=>true}={}){
 const d=desktop(),calls={plans:0,serializations:0,bounds:[]},access={};
 let revision=0,owned=[9],inventory=[],offset=null;
 const data={patch:'1',imageOverrides:{item:'url'},champions:[{id:'Ahri'},{id:'Lux'}],augments:[{id:9},{id:10}]};
 const deps={tiers:{buildHexOwnedEquipmentPlan:({hero,owned})=>{
  calls.plans++;return {hero:{id:hero},ownedAugments:owned.map(id=>({id})),items:[]};
 }},computeHexHudBounds:(_a,_b,game,_area,options)=>{
  calls.bounds.push(options);return {x:game.x,y:0,width:240,height:150};
 },hexOverlayState:v=>v};
 const create=d.load('hex-card-scanner',{access,deps,JSON:{stringify(value){
  if(value?.ownedAugments||value===data.imageOverrides)calls.serializations++;
  return JSON.stringify(value);
 }}},s=>s.replace(' function destroy(){',
  ' depsCache=deps;access.recent=value=>{recentOffer=value;};access.show=showOverlay; function destroy(){'));
 const scanner=create({...d.config,getHero:()=>null,getOwned:()=>owned,getData:()=>data,getDataRevision:()=>revision,
  getLiveInventory:()=>inventory,getHudOffset:()=>offset,onSaveHudOffset:v=>{offset=v;},onPick});
 const active={gameId:'1',hero:'Ahri',active:true,foreground:true};
 scanner.setContext(active);
 const [hud]=d.windows;hud.emit('ready-to-show');
 return {...d,active,calls,scanner,hud,access,offset:()=>offset,change:()=>revision++,setInventory:v=>inventory=v};
}

test('20 steady HUD heartbeats do no plan, serialization, IPC or native topmost work and geometry moves independently',async()=>{
 const f=hudFixture(),{scanner,active,calls,hud}=f;
 const before=[calls.plans,calls.serializations,hud.topCalls,hud.messages.length,calls.bounds.length];
 assert.equal(calls.plans,1);
 for(let i=0;i<20;i++)scanner.setContext(active);
 await turn();
 assert.deepEqual([calls.plans,calls.serializations,hud.topCalls,hud.messages.length,calls.bounds.length],before);
 f.area.x=200;scanner.setContext(active);
 assert.equal(hud.getBounds().x,200);assert.equal(calls.plans,1);
 f.setInventory([{id:123,count:1}]);await scanner.syncHud();assert.equal(calls.plans,2);
 f.change();await scanner.syncHud();assert.equal(calls.plans,3);
 hud.bounds.x=250;hud.emit('move');await scanner.flushPendingPlacement();
 assert.equal(f.offset().x,50);scanner.destroy();
});

test('a delayed HUD swap cannot add the original hero to a new game, and bounds include the swap offer',async()=>{
 const gate=Promise.withResolvers(),operations=[];
 const f=hudFixture({onPick:async(id,hero,gameId,opts)=>{
  assert.equal(opts.swapFrom,9);await gate.promise;
  if(!opts.current())return false;
  operations.push({id,hero,gameId});return true;
 }});
 f.access.recent({hero:'Ahri',gameId:'1',offers:[9,10],autoPickedId:9});await f.scanner.syncHud();
 assert.equal(f.calls.bounds.at(-1).recentOffer.mode,'swap');
 const layout=f.call(f.hud,'hex-hud-bootstrap').layoutVersion;
 assert.equal(await f.call(f.hud,'hex-hud-pick',10,layout-1),false);
 const pick=f.call(f.hud,'hex-hud-pick',10,layout);
 f.scanner.setContext({...f.active,hero:'Lux',gameId:'2'});gate.resolve();
 assert.equal(await pick,false);assert.deepEqual(operations,[]);f.scanner.destroy();
});

test('diagnostics expire, clear on live entry and expose a guarded close',()=>{
 const f=hudFixture();
 const show=()=>f.access.show({diagnosticOnly:true,hero:'Ahri',verdict:{cards:[]},slots:[]});
 show();const overlay=f.windows.at(-1);overlay.emit('ready-to-show');assert.ok(overlay.isVisible());
 const expiry=[...f.timers].find(t=>t.ms===12000);expiry.fn();assert.equal(overlay.isVisible(),false);
 show();assert.equal(f.call(overlay,'hex-scan-close'),true);assert.equal(overlay.isVisible(),false);
 f.scanner.setContext({active:false});show();assert.ok(overlay.isVisible());
 f.scanner.setContext(f.active);assert.equal(overlay.isVisible(),false);f.scanner.destroy();
});

test('diagnostic decode only sees byte- and pixel-bounded screenshots',async t=>{
 const read=require('./diagnostic-image.cjs'),dir=await directory(t),file=path.join(dir,'test.png');
 let decodes=0;
 const native={createFromBuffer:()=>{decodes++;return {isEmpty:()=>false,getSize:()=>({width:1280,height:720})};}};
 const png=Buffer.alloc(60);png.set([137,80,78,71,13,10,26,10]);png.write('IHDR',12);png.writeUInt32BE(8000,16);png.writeUInt32BE(4320,20);
 await fs.writeFile(file,png);await assert.rejects(read(file,native),/分辨率/);
 await fs.truncate(file,17*1024*1024);await assert.rejects(read(file,native),/MiB/);
 assert.equal(decodes,0);
 png.writeUInt32BE(1280,16);png.writeUInt32BE(720,20);await fs.writeFile(file,png);
 await read(file,native);assert.equal(decodes,1);
});

test('rejected downloads release bodies and a changed corrupt cache entry is repaired once',async t=>{
 const dir=await directory(t),folder=path.join(dir,'champion');
 await fs.mkdir(folder);
 const file=path.join(folder,'Ahri.png'),data={champions:[{id:'Ahri',icon:'https://ddragon.leagueoflegends.com/portrait.png'}],items:{},augments:[],spells:{},runes:[]};
 const png=Buffer.alloc(128);png.set([137,80,78,71,13,10,26,10]);
 await fs.writeFile(file,png);
 const open=t.mock.method(fs,'open');
 for(let i=0;i<2;i++)assert.ok((await loadImageOverrides(dir,data))['champion/Ahri']);
 assert.equal(open.mock.callCount(),1);open.mock.restore();
 await fs.writeFile(file,Buffer.alloc(1024));
 assert.deepEqual(await loadImageOverrides(dir,data),{});
 let cancelled=0;
 const options={root:dir,bundleRoot:dir,data};
 for(const ok of [false,true]){
  const result=await cacheMissingImages({...options,fetchImage:async()=>({ok,headers:{get:()=>ok?'2000001':'42'},body:{cancel:async()=>cancelled++}})});
  assert.equal(result.failed,1);
 }
 assert.equal(cancelled,2);
 assert.equal((await cacheMissingImages({...options,fetchImage:async()=>new Response(png)})).saved,1);
 assert.deepEqual(await fs.readFile(file),png);
});

test('navigation invalidates both source listeners, including repeated main-frame reloads',()=>{
 const {createWindowSourceTracker}=require('./kernel/window-source-tracker.cjs');
 const tracker=createWindowSourceTracker({requireBuildSource:s=>s}),sender=new EventEmitter();
 for(let i=0;i<20;i++){
  const binding=tracker.noteWindowSource(sender,'fixture',i);
  sender.emit('did-start-navigation',{},'',false,true);
  assert.equal(tracker.sourceBindingCurrent(binding),false);
  assert.equal(sender.listenerCount('destroyed')+sender.listenerCount('did-start-navigation'),0);
 }
});

test('client writer holds one waiter during polling, releases it on timeout and supersession',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout']});
 const c=vm.createContext({setTimeout,clearTimeout,Date,applyingRunes:true});
 const queue=vm.runInContext(section('let importingItemSet=false;', 'let mainExplicitInGame=')+
  '({waitClientWriteDone,notifyClientWriteDone,clientWriteWaiters})',c);
 const blocked=queue.waitClientWriteDone(Date.now()+45000,()=>true);
 for(let i=0;i<899;i++){t.mock.timers.tick(50);assert.equal(queue.clientWriteWaiters.size,1);}
 t.mock.timers.tick(50);await assert.rejects(blocked,/配置正在处理/);
 assert.equal(queue.clientWriteWaiters.size,0);
 let current=true;
 const pending=queue.waitClientWriteDone(Date.now()+45000,()=>current);
 current=false;t.mock.timers.tick(50);await pending;assert.equal(queue.clientWriteWaiters.size,0);
});

test('display scans publish only transitions in visible fields',async()=>{
 let mode='borderless',time=0,updates=0;
 const display=require('./kernel/game-display-coordinator.cjs').createGameDisplayCoordinator({
  helper:{displayContext:async()=>({phase:'Lobby',directory:'fixture'}),transportCurrent:()=>true},
  canSetGameDisplay:()=>true,readGameDisplayMode:async()=>mode,getState:()=>({preferences:{}}),
  getLatestClient:()=>({connected:true,phase:'Lobby'}),getLatestHistoryTransport:()=>1,
  getObservedWindows:()=>({gameProcessPresent:false}),now:()=>time,publishClientUpdate:()=>updates++});
 for(mode of ['borderless','borderless','fullscreen','fullscreen','borderless']){
  time+=9000;display.scan();await turn();
 }
 assert.equal(updates,2);
});

test('incremental build sources project once, standalone build changes remain available',()=>{
 const messages=[],data={builds:{x:1},buildSources:{primary:{}}};
 const c=vm.createContext({...require('./kernel/data-projection.cjs'),data,sharedDataFields:new Map(),
  dataRevision:0,publishWindows:(_,v)=>messages.push(v)});
 vm.runInContext(section('function publishData(', 'const {installClientDictionary}'),c);
 c.publishData(['builds','buildSources']);
 assert.deepEqual(Object.keys(messages[0].changes),['buildSources']);
 data.builds={x:2};c.publishData(['builds','buildSources']);
 assert.deepEqual(Object.keys(messages[1].changes),['builds']);
});

test('late updater discovery publishes paused status without blocking boot or taking over a transfer',async()=>{
 for(const busy of [true,false]){
  const gate=Promise.withResolvers(),events=[];
  const updater=require('./kernel/app-updater-coordinator.cjs').createAppUpdaterCoordinator({
   updater:()=>({partial:()=>gate.promise}),app:{getVersion:()=>1},compareVersions:(a,b)=>a-b,
   isQuitting:()=>false,publishProgress:v=>events.push(v),startBackgroundSweeps:false});
  const running=updater.discoverPaused();
  assert.equal(updater.getStatus().phase,'idle');
  if(busy)updater.setStatus({phase:'downloading'});
  gate.resolve({release:{version:2},received:10});await running;
  assert.equal(updater.getStatus().phase,busy?'downloading':'paused');
  assert.equal(events.length,busy?0:1);
 }
});

test('signed capture specifies its kind and manual sessions must reconfirm immediately before promotion',async()=>{
 const handlers={},checks=[],promoted=[];
 const session={valid:()=>true,confirmActivation:async()=>{checks.push('confirm');return ()=>false;}};
 const feedObservation={
  manual:()=>true,captureManualSession:()=>session,
  capture:(_check,options)=>{checks.push(options.kind);return ()=>true;}
 };
 const c=vm.createContext({process,path,guard:(k,h)=>handlers[k]=h,feedObservation,optionalFeedRevision:0,
  updating:false,feedWriterBusy:()=>false,storeRoot:'fixture',catalogStore:{revision:()=>1,isMutating:()=>false},
  data:{},preserveGameContext:()=>()=>true,dataService:{collectSnapshot:async()=>({}),atomicJSON:async()=>{}},
  validateGenerationGame:noop,pureGameSnapshot:v=>v,fs:{unlink:async()=>{},readFile:async()=>''},
  feedHash:()=>1,prepareBaseData:async()=>({data:{}}),renameSync:()=>promoted.push(true)});
 vm.runInContext(section(' const canActivateOptionalFeed=', ' let publishedBase=')+
  'canActivateOptionalFeed.capture();'+section(" guard('update-data'", " guard('check-data-feed'"),c);
 await assert.rejects(handlers['update-data'](),/选人或对局/);
 assert.deepEqual(checks,['signed','confirm']);assert.deepEqual(promoted,[]);
 session.valid=()=>false;
 await assert.rejects(handlers['update-data'](),/本局结束后/);
 assert.deepEqual(checks,['signed','confirm']);
});

test('renderer edits still reject oversized input before discarding unused fields',()=>{
 const state={...storage.defaultState(),discarded:'界'.repeat(Math.ceil(storage.STATE_MAX_BYTES/3))};
 assert.throws(()=>storage.validateState(state,{forMerge:true}),/保存空间/);
});

test('the main Hex store rejects an old hero, stale revision and expired correction before either mutation',async()=>{
 const record={context:'round',gameId:'7',hero:'Lux',owned:[1],revision:3},edits=[];
 const data={champions:[{id:'Lux'},{id:'Ahri'}],augments:[{id:1},{id:2}]};
 const c=vm.createContext({data,state:{},publicClientGameId:()=> '7',latestClient:{},latestLive:null,
  currentGame:{current:()=>({id:'Lux'})},activeHexLive:()=>null,hexRoundForHero:s=>s.live,
  isCurrentHexData:()=>true,isReadableHexData:()=>false,hexAugmentAcquisition:()=>({manualOption:true}),
  hexRounds:{snapshot:()=>({live:record}),change:value=>{edits.push(value.operation);return {live:{...record,revision:4}};}},
  publishHexRound:noop,hexScanner:null,syncHexGuide:async()=>{}});
 const {add,remove}=vm.runInContext(section(' const addHexOwnedAugment=', ' const syncHexScannerContext=')+
  '({add:pickFromScanner,remove:removeHexOwnedAugments})',c);
 const opts={trackOffer:false,swapFrom:1,round:record,current:()=>true};
 assert.equal(await add(2,'Ahri','7',opts),false);
 assert.equal(await remove('Lux',1,'6',opts),false);
 assert.equal(await add(2,'Lux','7',{...opts,round:{...record,revision:2}}),false);
 assert.equal(await add(2,'Lux','7',{...opts,current:()=>false}),false);
 c.isCurrentHexData=()=>false;
 assert.equal(await add(2,'Lux','7',opts),false);
 c.isCurrentHexData=()=>true;
 c.currentGame.current=()=>null;
 assert.equal(await add(2,'Lux','7',opts),false);
 c.currentGame.current=()=>({id:'Lux'});
 assert.deepEqual(edits,[]);
 assert.equal(await add(2,'Lux','7',opts),true);assert.deepEqual(edits,['remove','own']);
});
