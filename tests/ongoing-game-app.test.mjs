import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {historyCardsView} from '../src/match-history-view.mjs';
import {privateHistoryState} from '../src/match-history-tools-view.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {createOngoingGameController} from '../src/ongoing-game-controller.mjs';
import {createMatchHistoryService} from '../services/match-history.mjs';
const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const from=source.indexOf('function acceptOngoingClient('),to=source.indexOf('async function ongoingAction(',from),code=source.slice(from,to);
const routeCode=source.slice(source.indexOf('function changeRoute('),source.indexOf('let ongoingObservedPhase='));
function runWithRoute(sourceText,context){
 const defaults={overlay:{firstElementChild:null},clearOngoingPresentation(){},historyHoverTab:null,historyTooltips:{close(){}}};
 for(const [key,value] of Object.entries(defaults))if(!Object.hasOwn(context,key))context[key]=value;
 vm.runInContext(routeCode+sourceText,context);
}
test('client update notifications preserve ordinary sync and switch only the main window when enabled',()=>{
 let starts=0,observations=0;const context=vm.createContext({ongoingObservedPhase:'Offline',ongoing:{state:{settings:{autoRoute:false,enabled:true}},observeClient:()=>observations++,start:()=>starts++},windowLayout:{docked:false},overlay:{firstElementChild:null},route:'draft',closeOverlay:()=>{},render:()=>{}});
 runWithRoute(code,context);assert.doesNotThrow(()=>context.acceptOngoingClient({phase:'ChampSelect'}));assert.equal(starts,0);assert.equal(observations,1);
 context.ongoing.state.settings.autoRoute=true;context.acceptOngoingClient({phase:'Lobby'});context.acceptOngoingClient({phase:'ChampSelect'});assert.equal(context.route,'ongoing');assert.equal(starts,1);
 context.windowLayout.docked=true;context.acceptOngoingClient({phase:'Lobby'});context.acceptOngoingClient({phase:'ChampSelect'});assert.equal(starts,1);
 context.windowLayout.docked=false;context.ongoing.state.settings.enabled=false;context.acceptOngoingClient({phase:'Lobby'});context.acceptOngoingClient({phase:'ChampSelect'});assert.equal(starts,1);
});

for(const phase of ['ChampSelect','GameStart','InProgress'])test(`automatic ${phase} navigation preserves an open manual dialog and consumes that cycle's navigation`,()=>{
 const feedback={kind:'feedback',draft:'尚未提交的反馈'},overlay={firstElementChild:feedback},observed=[];let starts=0,renders=0,closes=0;
 const context=vm.createContext({ongoingObservedPhase:'Lobby',ongoing:{state:{settings:{autoRoute:true,enabled:true}},observeClient:value=>observed.push(value),start:()=>starts++},windowLayout:{docked:false},overlay,route:'history',closeOverlay:()=>{closes++;overlay.firstElementChild=null;},render:()=>renders++});
 runWithRoute(code,context);const client={phase};context.acceptOngoingClient(client);
 assert.equal(context.route,'history');assert.equal(overlay.firstElementChild,feedback);assert.equal(feedback.draft,'尚未提交的反馈');assert.deepEqual([starts,renders,closes],[0,0,0]);
 assert.equal(observed[0],client);assert.equal(context.ongoingObservedPhase,phase,'observing a blocked transition must still consume its phase');
 overlay.firstElementChild=null;
 for(const next of [phase,'GameStart','InProgress','Reconnect','InProgress'])context.acceptOngoingClient({phase:next});
 assert.equal(context.route,'history');assert.deepEqual([starts,renders,closes],[0,0,0],'closing the dialog must not revive navigation later in the same cycle');
 context.acceptOngoingClient({phase:'Lobby'});context.acceptOngoingClient({phase:'ChampSelect'});
 assert.equal(context.route,'ongoing');assert.deepEqual([starts,renders,closes],[1,1,1]);assert.equal(observed.length,8);
});

const actionCode=source.slice(source.indexOf('async function ongoingAction('),source.indexOf('async function historyAction('));
test('runtime note editor exposes a named dialog and a named close button',async()=>{
 const overlay={innerHTML:''},context=vm.createContext({overlay,e:String,
  button:(action,_,icon,cls,extra)=>`<button data-action="${action}" ${extra||''}></button>`,
  ongoing:{state:{roster:{players:[{key:'a',puuid:'player-a'}]},players:{},settings:{streamer:false},notes:{}}}});
 vm.runInContext(actionCode,context);await context.ongoingAction('ongoing-note',{dataset:{player:'a'}});
 assert.match(overlay.innerHTML,/role="dialog" aria-modal="true" aria-label="本次运行备注"/);
 assert.match(overlay.innerHTML,/data-action="close" aria-label="关闭备注"/);
});
for(const event of ['revocation','disconnect','account change'])test(event+' closes a standalone note editor synchronously and clears history during a pending renderer sync',async()=>{
 const own={connected:true,phase:'Lobby',playerName:'same'},first='a'.repeat(32),next='b'.repeat(32);
 const overlay={innerHTML:'',querySelector:selector=>selector==='#ongoing-note-input'&&overlay.innerHTML.includes('ongoing-note-input')};
 const history=createHistoryController({request:async op=>op==='page'?{handle:'page',player:{puuid:'own'},games:[],session:first}:{}});
 const c=vm.createContext({createOngoingGameController,historyRequest:async()=>{throw Error('unexpected request');},history,client:own,
  analyzeAkariHistory:()=>null,analyzeAkariTeam:()=>null,inferHistoricalGroups:()=>[],compactAkariTimeline:v=>v,
  championUsage:null,route:'ongoing',data:null,windowLayout:{docked:false},app:{querySelectorAll:()=>[]},
  markResultStale(){},cancelRecommendation(){},queueCompanionRecommendation(){},results:[],offset:0,
  overlay,closeOverlay(){overlay.innerHTML='';},ongoingTooltips:{close(){}},e:String,button:()=>'',syncing:true,sharedClient:null,
  api:{onClient(fn){c.notify=fn;}},sync:()=>assert.fail('sync must stay blocked')});
 const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 vm.runInContext(section('function acceptChampionUsage(','const historyTooltips=')+
  section('let ongoingPainted=','const ongoingTooltips=')+section('function clearOngoingPresentation(','async function ongoingAction(')+
  actionCode+section('api.onClient?.(value=>{','const ready=await api.ready?.()')+'globalThis.controller=ongoing;',c);
 c.acceptChampionUsage({revision:1,session:first});await history.open({query:'test'});
 const state=c.controller.state;state.roster={players:[{key:'a',puuid:'other'}]};state.players.a={page:{games:[]}};
 c.controller.note('a','private text');await c.ongoingAction('ongoing-note',{dataset:{player:'a'}});
 assert.match(overlay.innerHTML,/private text/);assert.equal(history.state.tabs.length,1);
 if(event==='disconnect')c.notify({connected:false,phase:'Offline'});
 else c.acceptChampionUsage({revision:2,session:event==='revocation'?'':next});
 assert.equal(overlay.innerHTML,'');assert.equal(history.state.tabs.length,0);
 assert.equal(state.roster,null);assert.deepEqual(state.players,{});assert.deepEqual(state.notes,{});
});
test('external postgame navigation stops realtime polling before opening the match',async()=>{
 const api={onMainPage(fn){api.navigate=fn;}},trace=[];
 const context=vm.createContext({api,route:'ongoing',windowLayout:{docked:false},ongoing:{stop:()=>trace.push('stop')},clearOngoingPresentation:()=>trace.push('presentation'),
  history:{openOwnGame:async id=>trace.push(['review',id])},closeOverlay(){},render(){},toast:assert.fail});
 const entry=source.split('\n').find(line=>line.includes('api.onMainPage?.('));runWithRoute(entry,context);
 api.navigate({route:'invalid'});assert.deepEqual(trace,[]);
 api.navigate({route:'history',gameId:27});assert.deepEqual(trace,['presentation','stop',['review',27]]);assert.equal(context.route,'history');
});
test('precise review temporarily shows an excluded game without altering the filter, sample or replay',async()=>{
 const win={id:1,self:{result:'win',champion:22},participants:[],teams:[],queue:420},loss={...win,id:7,self:{...win.self,result:'loss'}};
 const page={handle:'a',player:{puuid:'player-a'},games:[win,loss],start:0,count:20,hasMore:false,server:'',source:'lcu'};
 const calls=[],history=createHistoryController({analyze:rows=>rows.map(g=>g.id),request:async(op,p)=>{
  calls.push(op);if(op==='page')return page;if(op==='detail'){assert.equal(p.id,7);return {game:loss};}
  if(op==='profile')return {};if(op==='timeline')return {timeline:{frames:[],events:[]}};assert.fail(op);
 }});
 const tab=await history.open({puuid:'player-a'});history.filter('result','win');
 const data={champions:[],items:{},spells:{},runes:[],augments:[]},positions=[];let afterTick=false;
 const context=vm.createContext({history,route:'ongoing',ongoing:{stop(){},state:{settings:{streamer:false},roster:{players:[{key:'a',puuid:'player-a'}]},players:{a:{page}}}},render(){},nextTick:async()=>{afterTick=true;},document:{querySelector:selector=>({scrollIntoView(){assert.ok(afterTick);positions.push(selector);}})}});
 runWithRoute(actionCode,context);await context.ongoingAction('ongoing-preview',{dataset:{player:'a',id:'7'}});
 const cards=historyCardsView(history.state,data);assert.deepEqual(cards.items.map(card=>card.id),[7,1]);
 assert.match(cards.items[0].html,/该对局不符合当前筛选，已临时显示/);
 assert.match(cards.items[0].html,/data-history-expanded="true"/);
 assert.deepEqual(positions,['[data-history-match="7"]']);assert.deepEqual(history.visible().map(g=>g.id),[1]);assert.deepEqual(tab.analysis,[1]);assert.equal(tab.filter.result,'win');assert.ok(!calls.some(op=>op.startsWith('replay')));
 await history.detail(7,'toggle');assert.deepEqual(historyCardsView(history.state,data).items.map(card=>card.id),[1]);assert.equal(tab.filter.result,'win');
});
test('ongoing match 7 opens from two loaded pages without replacing the history page or sample',async()=>{
 const own={puuid:'a'.repeat(36),summonerId:1,gameName:'测试',tagLine:'TEST'};
 const players=Array.from({length:10},(_,i)=>({participantId:i+1,player:i?{puuid:String(i).repeat(36),summonerId:i+1}:own}));
 const raw=id=>({gameId:id,queueId:420,gameDuration:1200,gameCreation:1700000000000-id*1000,gameVersion:'16.20',gameType:'MATCHED_GAME',mapId:11,teams:[],participantIdentities:players,
  participants:players.map(({participantId,player},i)=>({participantId,puuid:player.puuid,championId:22+i,teamId:i<5?100:200,stats:{kills:1,deaths:0,assists:2,win:id!==7}}))});
 const backendReads=[],lateDetail=Promise.withResolvers(),detailStarted=Promise.withResolvers();
 const service=createMatchHistoryService({
  discover:async()=>({port:23456,password:'synthetic',region:'unconfigured-fixture'}),
  sgp:async()=>assert.fail('Unexpected backend request'),
  request:async(_auth,path,verb='GET')=>{
   assert.equal(verb,'GET');
   if(path==='/lol-summoner/v1/current-summoner'||path.startsWith('/lol-summoner/v2/'))return own;
   if(path==='/lol-gameflow/v1/gameflow-phase')return 'Lobby';
   if(path==='/lol-lobby/v2/lobby')return {localMember:own,members:[own],gameConfig:{queueId:420}};
   if(path.includes('/matches?')){const params=new URLSearchParams(path.split('?')[1]),start=Number(params.get('begIndex')),end=Number(params.get('endIndex'));return {games:{games:Array.from({length:end-start+1},(_,i)=>raw(start+i+1))}};}
   if(path==='/lol-match-history/v1/games/7'){backendReads.push(path);return raw(7);}
   if(path==='/lol-match-history/v1/games/8'){detailStarted.resolve();await lateDetail.promise;return raw(8);}
   if(path==='/lol-match-history/v1/game-timelines/7')return {frames:[]};
   if(/^\/lol-(ranked|champion-mastery|summoner\/v1\/summoner-profile)/.test(path))return {};
   assert.fail(path);
  },
 });
 const calls=[],request=(op,payload)=>{calls.push({op,...payload});return service.execute(op,payload);};
 const ongoing=createOngoingGameController({settings:{count:40,details:0,source:'lcu'},request,analyze:()=>null,infer:()=>[]});
 await ongoing.refresh();
 const member=ongoing.state.roster.players[0],entry=ongoing.state.players[member.key];
 assert.equal(entry.page.start,20);assert.equal(entry.page.games.length,40);assert.equal(entry.page.games[6].id,7);
 const analyzed=[],history=createHistoryController({analyze:games=>{const ids=games.map(game=>game.id);analyzed.push(ids);return ids;},request});
 const tab=await history.open({puuid:own.puuid,source:'lcu'}),data={champions:[],items:{},spells:{},runes:[],augments:[]},scrolled=[],notices=[];
 const context=vm.createContext({history,ongoing,route:'history',render(){},toast:(...args)=>notices.push(args),nextTick:async()=>{},
  document:{querySelector:selector=>historyCardsView(history.state,data).items.some(card=>selector===`[data-history-match="${card.id}"]`)
   ?{scrollIntoView:()=>scrolled.push(selector)}:null}});
 runWithRoute(source.slice(source.indexOf('async function ongoingAction('),source.indexOf('let stateRecovery=')),context);
 await context.historyAction('history-next',{dataset:{}});
 history.filter('result','win');
 const {page,analysis,filter,options,ticket}=tab,before=calls.length,beforeAnalyses=analyzed.length;
 assert.notEqual(page.handle,entry.page.handle);
 assert.deepEqual(page.games.map(game=>game.id),Array.from({length:20},(_,i)=>21+i));
 context.route='ongoing';
 await context.ongoingAction('ongoing-preview',{dataset:{player:member.key,id:'7'}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(history.current(),tab);
 assert.equal(tab.page,page);assert.equal(tab.analysis,analysis);assert.equal(tab.filter,filter);assert.equal(tab.options,options);assert.equal(tab.ticket,ticket);
 assert.equal(analyzed.length,beforeAnalyses);
 assert.equal(calls.slice(before).some(call=>call.op==='page'||call.op.startsWith('replay')),false);
 assert.deepEqual(calls.slice(before).filter(call=>call.op==='detail'),[{op:'detail',handle:entry.page.handle,id:7}]);
 assert.deepEqual(calls.slice(before).filter(call=>call.op==='timeline'),[{op:'timeline',handle:entry.page.handle,id:7}]);
 assert.deepEqual(backendReads,['/lol-match-history/v1/games/7']);
 assert.deepEqual(notices,[]);assert.deepEqual(scrolled,['[data-history-match="7"]']);
 const cards=historyCardsView(history.state,data).items;
 assert.deepEqual(cards.map(card=>card.id),[7,...analysis]);assert.match(cards[0].html,/data-history-expanded="true"/);assert.match(cards[0].html,/该对局不在当前页，已临时显示/);
 assert.doesNotMatch(historyCardsView(privateHistoryState({...history.state,streamer:true}),data).items[0].html,/测试#TEST/);
 assert.ok(tab.details[7].complete);
 assert.ok(tab.details[7].timeline);
 await history.detail(7,'toggle');assert.deepEqual(historyCardsView(history.state,data).items.map(card=>card.id),analysis);
 assert.equal(tab.details[7],undefined);assert.deepEqual(tab.timelines,{});
 context.route='ongoing';
 const pending=context.ongoingAction('ongoing-preview',{dataset:{player:member.key,id:'8'}});
 await detailStarted.promise;
 assert.ok(tab.details[8].loading);
 const second=await history.open({puuid:players[1].player.puuid,source:'lcu'});
 lateDetail.resolve();await pending;
 assert.notEqual(second,tab);assert.equal(history.current(),second);assert.equal(tab.details[8],undefined);
 assert.deepEqual(second.details,{});assert.equal(tab.analysis,analysis);assert.equal(tab.page,page);
 assert.ok(!calls.some(call=>call.op==='timeline'&&call.id===8));
});
for(const action of ['ongoing-history','ongoing-preview'])test(action+' never continues against a switched, closed or reloaded player tab',async()=>{
 for(const change of ['switch','close','reload','navigate']){
  let release,details=0;const game={id:7,self:{champion:22},participants:[],teams:[]};
  const history=createHistoryController({request:async(op,p)=>{
   if(op==='profile')return p.handle==='player-a'?new Promise(resolve=>release=resolve):{};
   if(op==='detail'){details++;return {game};}
   return {handle:p.puuid,player:{puuid:p.puuid},games:[],start:0,count:20,hasMore:false,server:'',source:'lcu'};
  }});
  const context=vm.createContext({history,route:'ongoing',ongoing:{stop(){},state:{settings:{streamer:false,source:'lcu',count:20},roster:{server:'',players:[{key:'a',puuid:'player-a'}]},players:{a:{page:{games:[game],source:'lcu',start:0,count:20,handle:'player-a'}}}}},render(){},document:{querySelector:()=>null}});
  runWithRoute(actionCode,context);
  const pending=context.ongoingAction(action,{dataset:{player:'a',id:'7',champion:'22',position:'BOTTOM'}});
  while(!release)await new Promise(resolve=>setImmediate(resolve));
  const original=history.current();
  if(change==='navigate')context.route='draft';
  else if(change==='reload')await history.load(original,{puuid:'player-b',handle:undefined});
  else {await history.open({puuid:'player-b'});if(change==='close')history.close(original.id);}
  const selected=history.current();release({});await pending;
  assert.equal(details,0,change+' must cancel the stale preview');
  assert.equal(selected.page.games.length,0,change+' must not inject or collect the previous player games');
  assert.deepEqual(selected.filter,{excludePve:true},change+' must not apply the previous player filters');
 }
});
