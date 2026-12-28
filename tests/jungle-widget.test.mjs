import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {escape as e} from '../src/ui.mjs';
import {jungleGuidance,changeJungleNotes} from '../src/core/jungle-guidance.mjs';
import {jungleRouteMap,routeStepButton} from '../src/jungle-route-view.mjs';
import {junglePlanningView} from '../src/jungle-planning-view.mjs';
import game from '../data/game.json' with {type:'json'};
import {holdRenderDuringPointer} from '../src/pointer-render.mjs';
import {guideRenderContext} from '../src/guide-render-context.mjs';
const live={matched:true,mapId:11,queueId:420,teamSide:'blue',gameTime:120,skills:{Q:1,W:1,E:1,R:0},stats:{hp:600,maxHp:1000,resource:{type:'MANA',value:400,max:500}}};
const current=(notes={},time=120,matchId='9')=>jungleGuidance({data:game,champion:'Elise',notes,
 live:{...live,gameTime:time,level:3,skills:{Q:1,W:1,E:1,R:1}},matchId,role:'jungle',mode:'rift',patch:game.patch});
const make=(champion,notes,time=120)=>jungleGuidance({champion,notes,live:{...live,gameTime:time},role:'jungle',mode:'rift',patch:'16.20'});

async function renderer(jungle,time=120){
 let update,click;const calls=[],root={innerHTML:'',contains:()=>true,addEventListener:(type,handler)=>{if(type==='click')click=handler;}},api={bootstrap:async()=>({jungle,time}),onUpdate:fn=>{update=fn;},control:async(...args)=>calls.push(args)};
 const source=fs.readFileSync(new URL('../src/jungle.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
 await vm.runInNewContext(`(async()=>{${source}\n})()`,{document:{getElementById:()=>root,addEventListener(){}},window:{jungleWidget:api},setTimeout,clearTimeout,holdRenderDuringPointer,guideRenderContext,e,jungleRouteMap,routeStepButton,junglePlanningView,applyPresentation:()=>{},windowResizeGrip:'',installWindowResize:()=>{}});
 const action=(action,value)=>click({target:{closest:()=>({dataset:{action,value},isConnected:false})}});
 return {html:()=>root.innerHTML,update:(j,time)=>update({jungle:j,time}),click:value=>action('note',value),map:()=>action('map'),action,calls};
}
const route=html=>html.match(/<div class="route"[^>]*>([\s\S]*?)<\/div>/)?.[1]||'';
test('the actual jungle renderer replaces an early opening with recovery camps and keeps stage controls separate',async()=>{
 for(const champion of ['Elise','Lillia']){
  const view=await renderer(make(champion));assert.match(route(view.html()),/红BUFF/);assert.match(view.html(),/stage:rotation/);
  await view.click('stage:rotation');assert.deepEqual(view.calls,[['note','stage:rotation']]);
  const notes=changeJungleNotes({stage:'opening'},'situation','invaded',120);
  view.update(make(champion,notes),120);
  assert.match(view.html(),/野区中断恢复/);assert.match(route(view.html()),/三狼.*魔沼蛙.*蓝BUFF/);
  assert.doesNotMatch(route(view.html()),/红BUFF.*石甲虫/);assert.doesNotMatch(view.html(),/stage:rotation|stage:opening/);
  assert.match(view.html(),/入口已确认安全才走/);assert.match(view.html(),/data-value="resume"/);
  view.update(make(champion,{stage:'opening'},600),600);assert.match(view.html(),/野区首轮/);assert.match(route(view.html()),/红BUFF/);
  view.update(make(champion,{stage:'rotation'},120),120);assert.match(view.html(),/野区后续轮转/);assert.match(view.html(),/stage:opening/);
 }
});

test('jungle HUD shows the next full camp name, marks only manual progress and preserves explicit recovery',async()=>{
 const makeNotes=index=>({start:'red',stage:'opening',routeProgress:{key:'Nocturne-opening-red',index}});
 const view=await renderer(make('Nocturne'));
 assert.match(view.html(),/野区首轮 · 0\/6/);
 assert.doesNotMatch(view.html(),/camp-step is-done/);
 assert.match(view.html(),/起手参考 · 进度手动标记/);
 assert.match(view.html(),/data-value="start:red" aria-pressed="true"[^>]*>红区开/);
 assert.match(view.html(),/data-value="start:blue" aria-pressed="false"[^>]*>蓝区开/);
 view.update(make('Nocturne',makeNotes(2)),120);
 assert.match(view.html(),/野区首轮 · 2\/6/);
 assert.match(view.html(),/下步：锋喙鸟/);
 assert.match(view.html(),/>下一步 ›<\/button>/);
 assert.match(view.html(),/\.reset".*重置进度/);
 assert.equal(route(view.html()).match(/is-done/g).length,2);
 await view.map();
 assert.match(view.html(),/viewBox="0 182 512 280"/);
 assert.equal([...view.html().matchAll(/class="done"/g)].length,2);
 assert.match(view.html(),/class="current"><title>3\. 锋喙鸟/);
 view.update(make('Nocturne',makeNotes(6)),120);
 assert.match(view.html(),/野区首轮 · 6\/6/);
 assert.match(view.html(),/检查营地 \/ 回城/);
 assert.doesNotMatch(view.html(),/>下一步 ›<\/button>/);
 const recovery=make('Nocturne',changeJungleNotes(makeNotes(2),'situation','invaded',120));
 view.update(recovery,120);
 assert.match(view.html(),/jungle-warning.*确认入口安全/);
 assert.match(view.html(),/data-value="adopt:[^"]+"[^>]*>安全，采用/);
 assert.match(view.html(),/data-value="resume">取消/);
 assert.doesNotMatch(view.html(),/data-value="(?:start|half|step):/);
});

test('rotation advice appears once in the HUD without hiding the camp transition, map advice or a safety warning',async()=>{
 const small=current({stage:'rotation',rotationGoal:'small',half:'red'},220);
 const view=await renderer(small,220);
 const count=part=>view.html().split(part).length-1;
 assert.equal(count('只看两组小营地'),1);
 assert.equal(count('保留人形E'),1);
 assert.match(route(view.html()),/锋喙鸟.*石甲虫/);
 await view.map();
 assert.match(view.html(),/class="jungle-map"/);
 assert.equal(count('只看两组小营地'),1);
 await view.map();
 view.update(current({stage:'rotation',half:'red'},220),220);
 assert.equal(count('保留人形E'),1);
 assert.match(route(view.html()),/转三狼/);
 const alert={...small,lead:{title:'注意',text:'自身生命不足四成，先补给。'}};
 view.update(alert,220);
 assert.equal(count('只看两组小营地'),1);
 assert.equal(count('先补给'),1);
});

test('the inline planner keeps map preference, exposes lane checks and switches to rotation options',async()=>{
 const j=current(),view=await renderer(j);
 await view.map();await view.action('plan');
 assert.match(view.html(),/刷野节奏/);assert.match(view.html(),/intent:top/);
 assert.match(view.html(),/pace:farm/);assert.doesNotMatch(view.html(),/class="jungle-map"/);
 await view.map();assert.match(view.html(),/class="jungle-map"/);
 await view.action('lane');assert.match(view.html(),/observe:Elise-g9-none\.mid\.1/);
 assert.match(view.html(),/disabled>进退安全/);
 view.update(current({lane:'top',at:120,follow:true}),120);
 assert.match(view.html(),/top-120000\.follow\.0" aria-pressed="true"/);
 assert.match(view.html(),/90 秒失效/);
 await view.action('plan');view.update(current({stage:'rotation',rotationGoal:'mid'}),220);
 assert.match(view.html(),/rotationGoal:mid" aria-pressed="true"/);
 assert.match(view.html(),/rotationGoal:small/);assert.match(view.html(),/half:blue/);
 assert.match(view.html(),/stage:auto.*自动阶段/);
 assert.doesNotMatch(view.html(),/start:blue/);
 await view.action('route');assert.match(view.html(),/class="jungle-map"/);
 assert.deepEqual(view.calls,[],'pane navigation is local and never changes a plan');
});

test('the jungle window accepts only valid stage controls from its own renderer and persists the route plan',async t=>{
 const nativeRequire=createRequire(import.meta.url),handlers={},area={x:0,y:0,width:1920,height:1080},windows=[];
 let state={jungleNotes:{start:'red',half:'red',lane:'mid',at:100,pushed:true}};
 class Window extends EventEmitter{
  constructor(options){super();this.bounds=options;this.sent=[];this.webContents=new EventEmitter();this.webContents.mainFrame={};this.webContents.send=(...args)=>this.sent.push(args);this.webContents.setWindowOpenHandler=()=>{};windows.push(this);}
  getBounds(){return this.bounds;}setBounds(value){this.bounds=value;}isDestroyed(){return false;}isVisible(){return true;}showInactive(){}hide(){}setOpacity(){}setAlwaysOnTop(){}loadFile(){}destroy(){}
 }
 const module={exports:{}},peekTransitions=[],peek={folded:false,unfold(){this.folded=false;},fold(){this.folded=true;},active(){return this.folded;},visible:()=>false,destroy(){},sync(visible){peekTransitions.push(visible);}},resize={active:()=>false,cancel(){},control(){}};
 vm.runInNewContext(fs.readFileSync(new URL('../electron/jungle-window.cjs',import.meta.url),'utf8'),{module,setTimeout,clearTimeout,require:name=>name==='electron'?{BrowserWindow:Window,ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}}}:name==='./window-peek.cjs'?()=>peek:name==='./window-resize.cjs'?()=>resize:nativeRequire(name)});
 let now=120;
 const payload=()=>({phase:'InProgress',referenceRevision:7,model:{champion:{id:'Elise'},selection:{id:'Elise',role:'jungle',mode:'rift'},mode:'rift',matchId:'9',source:'OP.GG',jungle:current(state.jungleNotes,now),live:{...live,gameTime:now}}});
 const jungleWindow=module.exports({root:fileURLToPath(new URL('..',import.meta.url)),getState:()=>state,setState:async next=>{state=next;},getPayload:payload,getArea:()=>area,getGameBounds:()=>null,getScale:()=>1,isQuitting:()=>false,onChange:()=>{},showDetails:()=>{},diagnostic:()=>{}});
 jungleWindow.show();const win=windows[0],event={sender:win.webContents,senderFrame:win.webContents.mainFrame},control=handlers['jungle-control'];
 jungleWindow.publish();assert.equal(win.sent.at(-1)[0],'jungle-update');assert.equal(win.sent.at(-1)[1].interactionContext,guideRenderContext(payload()),'Reduced updates retain the same complete identity as bootstrap');
 const sent=win.sent.length;now=121;jungleWindow.publish();
 assert.equal(win.sent.length,sent,'clock-only updates do not repaint the HUD');
 await control(event,'note','start:blue');assert.equal(state.jungleNotes.start,'blue');assert.equal(state.jungleNotes.lane,'mid');
 await control(event,'note','stage:rotation');assert.equal(state.jungleNotes.stage,'rotation');assert.equal(state.jungleNotes.at,100);assert.equal(state.jungleNotes.pushed,true);
 await control(event,'note','situation:recalled');assert.equal(state.jungleNotes.stage,'rotation');assert.equal(state.jungleNotes.lane,undefined);
 await control(event,'note','resume');assert.equal(state.jungleNotes.stage,'rotation');assert.equal(state.jungleNotes.situation,undefined);
 await control(event,'note','stage:auto');assert.equal(state.jungleNotes.stage,undefined);
 await control(event,'note','rotationGoal:small');assert.equal(payload().model.jungle.route.steps.length,2);
 await control(event,'note','pace:early');await control(event,'note','intent:top');
 assert.equal(state.jungleNotes.stage,'opening');assert.equal(state.jungleNotes.intent,'top');
 const before=payload().model.jungle.route.laneAction;
 await control(event,'note','observe:'+before+'.bottom.1');
 const key=payload().model.jungle.route.laneAction;
 for(const field of ['follow','control','safe','pushed'])await control(event,'note','observe:'+key+'.'+field+'.1');
 assert.equal(payload().model.jungle.ready,true);
 await control(event,'note','observe:'+key+'.follow.1');assert.equal(state.jungleNotes.follow,true);
 jungleWindow.publish();const observed=win.sent.length;
 now=212;jungleWindow.publish();assert.equal(win.sent.length,observed+1);
 assert.equal(win.sent.at(-1)[1].jungle.ready,false);
 await assert.rejects(control(event,'note','observe:'+key+'.safe.1'),/兵线/);
 for(const bad of ['rotationGoal:other','intent:river','pace:invade','follow','lane:top','intent:top:extra','resume:','constructor:x',{},null])
  await assert.rejects(control(event,'note',bad),/标记不正确/);
 await assert.rejects(control(event,'note','stage:done'),/标记不正确/);
 await assert.rejects(control(event,'note','start:other'),/标记不正确/);
 assert.throws(()=>control({sender:{},senderFrame:{}},'note','stage:opening'),/不允许/);
 await t.test('a folded jungle tab receives one visibility decision per publication',async()=>{
  await control(event,'fold');
  jungleWindow.publish();assert.deepEqual(peekTransitions.splice(0),[true]);
  jungleWindow.publish({...payload(),model:{}});assert.deepEqual(peekTransitions.splice(0),[false]);
  state={...state,jungleWidget:{enabled:false}};
  jungleWindow.publish();assert.deepEqual(peekTransitions.splice(0),[false]);
 });
 jungleWindow.destroy();
});
