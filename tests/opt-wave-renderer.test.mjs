import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createRoomActionHandler} from '../src/controllers/room-actions.mjs';
import {createSharedPreparationController} from '../src/controllers/shared-preparation.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {historyCardsView,matchHistoryView} from '../src/match-history-view.mjs';
import {rebaseWindowState} from '../src/core/window-state.mjs';
import {createRendererDataState} from '../src/renderer-data-state.mjs';
import {createOngoingGameController} from '../src/ongoing-game-controller.mjs';
import {ongoingGameView} from '../src/ongoing-game-view.mjs';
import {inferHistoricalGroups} from '../src/core/akari/bridge.mjs';
import {createNationalReferenceController} from '../src/national-reference-controller.mjs';
import {hexMicroRoutesView,hexEconomyCells,hexEconomyView} from '../src/hex-micro-view.mjs';
import {hexOptionLimit} from '../src/hex-view.mjs';
import {preserveHexInput} from '../src/overlay.mjs';
import {createFeedbackUI} from '../src/feedback-view.mjs';

const source=async file=>(await fs.readFile(new URL('../src/'+file,import.meta.url),'utf8')).replaceAll('\r','');
const app=await source('app.mjs');
function part(from,to,code=app){
 const start=code.indexOf(from),end=code.indexOf(to,start+1);
 assert.ok(start>=0&&end>start,from);
 return code.slice(start,end);
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const game=id=>({id,queue:420,self:{id:1,champion:22,result:'win'},participants:[],teams:[]});
const assets={champions:[],items:{},runes:[],spells:{},augments:[]};

for(const action of ['room-vote','propose-result'])test(action+' checks both room owners before any visible effect',async()=>{
 for(const change of ['leave','rejoin','wrong-room','wrong-gen','push','valid']){
  const origin={room:'123456',sessionGen:7,mode:'host'},other={...origin,room:'654321'},rejoined={...origin,sessionGen:8};
  const state={client:{},room:origin,data:assets,slots:[],results:[{}],resultsSignature:'ok'};
  const gate=Promise.withResolvers(),effects=[];
  const controller=createRoomActionHandler({state,api:{roomBallot:input=>{
   assert.equal(input.roomId,origin.room);assert.equal(input.sessionGen,7);return gate.promise;
  }},taskOwnRole:()=>'',localPickEligibility:()=>({}),roomBallotBoard:()=>[{key:'a'}],publicDraftContext:()=>[],
  currentParty:()=>[],includePublicPreselection:()=>false,recommendationInput:()=>({}),recommendationKey:()=> 'ok',
  roomResultProposal:()=>({slots:[]}),resultProposalContext:()=>'',resultProposalSnapshots:{set:()=>effects.push('cache')},
  applyRoomSnapshot:value=>{effects.push('apply');state.room=value;},toast:()=>effects.push('toast'),render:()=>effects.push('render')});
  const work=controller.handleAction(action,{dataset:{key:'a',index:'0'}});
  if(change==='leave')state.room=other;
  if(change==='rejoin')state.room=rejoined;
  if(change==='push')state.room={...origin,newer:true};
  gate.resolve(change==='wrong-room'?other:change==='wrong-gen'?rejoined:{...origin});
  await work;
  if(change==='push')assert.equal(state.room.newer,true);
  else if(change==='valid')assert.ok(effects.includes('apply'));
  else assert.deepEqual(effects,[]);
 }
});

test('a team favorite never crosses a draft, role, selection or favorite replacement',async()=>{
 const branch=part("else if(action==='open-favorite')","else if(action==='auto-sync')");
 for(const field of ['game','cell','mode','role','revision','favorite','edited']){
  const gate=Promise.withResolvers(),favorite={type:'team',id:'a'};
  const state={client:{connected:true,phase:'ChampSelect',game:12,mode:{id:'rift'},session:{localPlayerCellId:1}},
   data:assets,saved:{favorites:[favorite]},selectionUiRevision:1,role:'mid',preparationGameId:c=>c.game,taskOwnRole:()=>state.role,
   sync:()=>gate.promise,hexFavoriteIsCurrent:()=>true,preservePlayerPosition:assert.fail,restoreTeamFavorite:assert.fail};
  const open=vm.runInNewContext("(async()=>{const action='open-favorite',el={dataset:{index:0}};if(false){}"+branch+"})",state);
  const pending=open();
  if(field==='game')state.client.game++;
  if(field==='cell')state.client.session.localPlayerCellId++;
  if(field==='mode')state.client.mode.id='hex';
  if(field==='role')state.role='top';
  if(field==='revision')state.selectionUiRevision++;
  if(field==='favorite')state.saved.favorites[0]={...favorite,id:'b'};
  if(field==='edited')favorite.style='balanced';
  gate.resolve();await assert.rejects(pending,/已变化/);
 }
});

test('an unrelated save rebase keeps the unchanged team favorite loadable during champion select',async()=>{
 const gate=Promise.withResolvers(),favorite={type:'team',id:'a',slots:[{role:'mid',champion:'Lux'}]};
 const state={client:{connected:true,phase:'ChampSelect',game:12,mode:{id:'rift'},session:{localPlayerCellId:1}},
  data:assets,saved:{favorites:[favorite],preferences:{}},selectionUiRevision:1,preparationGameId:c=>c.game,taskOwnRole:()=>'mid',
  sync:()=>gate.promise,hexFavoriteIsCurrent:()=>true,preservePlayerPosition(){},localPickEligibility:()=>({}),slots:[],
  restoreTeamFavorite:f=>({slots:f.slots,configurations:[],conflicts:[],loadedMembers:1}),
  changeRoute:route=>state.route=route,invalidate(){},toast(){}};
 const open=vm.runInNewContext("(async()=>{const action='open-favorite',el={dataset:{index:0}};if(false){}"+
  part("else if(action==='open-favorite')","else if(action==='auto-sync')")+"})",state);
 const pending=open();
 state.saved=rebaseWindowState(state.saved,state.saved,{...state.saved,preferences:{autoCheck:false}});
 assert.notEqual(state.saved.favorites[0],favorite);
 gate.resolve();await pending;
 assert.equal(state.route,'draft');assert.deepEqual(state.slots,favorite.slots);
});

test('background player pages repaint history tabs and Vue openTabs while inactive card events stay local',async()=>{
 const page=puuid=>({player:{name:puuid,puuid},handle:puuid,games:[],start:0,count:20});
 const gates=[Promise.withResolvers(),Promise.withResolvers()],paints=[];
 let notify;
 const state={route:'history',data:assets,historyCardsView,presentHistorySearchResults(){},closeOverlay(){},updateHistoryCards:assert.fail,
  createHistoryController:options=>{notify=options.onChange;return createHistoryController(options);},
  analyzeAkariHistory:null,historyRequest:async(op,{puuid})=>op!=='page'?{}:puuid?gates.shift().promise:page('own'),
  render:()=>paints.push({html:matchHistoryView(history.state,assets,{vueCards:true}),...cards(history.state)})};
 const {history,cards,historyAction}=vm.runInNewContext(part('let historyAssetGeneration=', 'function refreshHistoryAnalysis(')+
  part('const history=createHistoryController(', 'function acceptChampionUsage(')+part('async function historyAction(', 'let stateRecovery=')+
  '({history,cards:currentHistoryCards,historyAction})',state);
 const own=await history.open();
 for(const puuid of ['teammate','offline']){
  const gate=gates[0],before=paints.length;
  const pending=historyAction('history-player',{dataset:{puuid}},true);
  const tab=history.state.tabs.at(-1);
  assert.equal(paints.length,before+1);
  assert.deepEqual(paints.at(-1).openTabs,history.state.tabs.map(t=>t.id));
  assert.ok(paints.at(-1).html.includes('data-action="history-tab" data-id="'+tab.id+'"'));
  if(puuid==='offline')gate.reject(Error('offline'));else gate.resolve(page(puuid));
  await pending;
  assert.equal(paints.length,before+2);assert.equal(paints.at(-1).tab,own.id);
  if(puuid==='offline')assert.equal(tab.error,'offline');else assert.match(paints.at(-1).html,/>teammate<\/button>/);
  for(const type of ['detail','replay','analysis','profile'])notify({type,tabId:tab.id});
  assert.equal(paints.length,before+2);
 }
});

test('postgame review waits for its page only and yields to a later filter or review',async()=>{
 const pages=[],details=[],profile=Promise.withResolvers();
 const c=createHistoryController({request:async(op,input)=>{
  if(op==='page'){const gate=Promise.withResolvers();pages.push(gate);return gate.promise;}
  if(op==='profile')return profile.promise;
  if(op==='detail'){details.push(input.id);return {game:game(input.id)};}
  return {timeline:{}};
 }});
 const page={handle:'h',games:[game(1),game(2)]};
 const one=c.openOwnGame(1);c.filter('champion',22);pages[0].resolve(page);await one;
 assert.equal(c.current().filter.champion,22);assert.deepEqual(details,[]);
 const earlier=c.openOwnGame(1),later=c.openOwnGame(2);
 pages[2].resolve(page);await later;
 c.filter('champion',9);pages[1].resolve(page);profile.resolve({});await earlier;
 assert.deepEqual(details,[2]);assert.equal(c.current().filter.champion,9);
 const departed=c.openOwnGame(1);c.clearReview();pages[3].resolve(page);await departed;
 assert.deepEqual(details,[2]);
});

test('late replacement cannot change the lineup behind a reopened drawer or close feedback',async()=>{
 for(const view of ['reopened','feedback','current']){
  const gate=Promise.withResolvers(),actions=[],original=[{title:'original'}],replacement=[{title:'new'}];
  let accept;
  const state={overlay:{firstElementChild:{}},route:'draft',windowLayout:{docked:false},companionTab:'plan',selectionRequestContext:()=>1,
   generating:false,results:original,resultsSignature:'same',resultDraftSignature:'same',recommendationKey:()=> 'same',recommendationInput:()=>({}),
   recommendationRun:0,calculateRecommendation:(_,check)=>{accept=check;return gate.promise;},resultCreativePlan(){},render(){actions.push('render');},
   showResult(){actions.push('result');},closeOverlay(){actions.push('close');},toast:assert.fail};
  const click=vm.runInNewContext(part('let hexHeroSelectionRevision=', 'async function chooseHexHero(')+
   "(async()=>{const action='replace-member',el={dataset:{index:0},closest:()=>({})};if(false){}"+
   part("else if(action==='replace-member')","else if(action==='go-draft')")+"})",state);
  const work=click();
  if(view==='feedback')state.overlay.firstElementChild={feedback:true};
  if(view==='reopened'){
   state.overlay.firstElementChild=null;
   state.overlay.firstElementChild={displayed:state.results[0]};
  }
  const accepted=accept(replacement);
  // A worker can settle just before the drawer changes, so check the commit independently.
  gate.resolve({rows:replacement});await work;
  if(view==='reopened')assert.equal(state.results[0],state.overlay.firstElementChild.displayed);
  assert.equal(state.results,view==='current'?replacement:original);
  assert.equal(accepted,view==='current');assert.equal(state.generating,false);
  assert.deepEqual(actions,view==='current'?['render','close','render','result']:['render','render']);
 }
});

test('a fresh revision requested from a recovery continuation is not stranded or retried forever',async()=>{
 let calls=0;
 const data={...assets,patch:'16.20',catalogInfo:{}};
 const store=createRendererDataState({requestSnapshot:async()=>({revision:Math.min(2,++calls),data}),
  catalog:{prepare:()=>({}),install(){},inspect:()=>({})},images:{prepare(){},install(){}},projectSource(){}});
 store.bootstrap({data});
 await store.waitForRevision(1);await store.waitForRevision(2);
 assert.equal(store.revision(),2);
 await assert.rejects(store.waitForRevision(3),/尚未追上/);await tick();assert.equal(calls,3);
});

test('a stale snapshot rejects only its original demand and gives a newer revision one retry',async()=>{
 const started=Promise.withResolvers(),first=Promise.withResolvers();
 const data={...assets,patch:'16.20',catalogInfo:{}};
 let calls=0;
 const store=createRendererDataState({requestSnapshot:async()=>{
  if(++calls===1){started.resolve();return first.promise;}
  return {revision:4,data};
 },catalog:{prepare:()=>({}),install(){},inspect:()=>({})},images:{prepare(){},install(){}},projectSource(){}});
 store.bootstrap({data});
 const old=assert.rejects(store.waitForRevision(3),/尚未追上/);
 await started.promise;
 const latest=store.waitForRevision(4);
 first.resolve({revision:2,data});
 await Promise.all([old,latest]);await tick();
 assert.equal(store.revision(),4);assert.equal(calls,2);
});

test('one explicit replay dispatch per tab ticket, handle and game, independent of detail loading',async()=>{
 const requests=[],changes=[];
 const c=createHistoryController({onChange:change=>changes.push(change),request:async(op,{id})=>{
  if(op==='page')return {handle:'h',games:[game(1),game(2)]};
  if(op==='detail')return {game:game(id)};
  if(op==='replay'){const gate=Promise.withResolvers();requests.push(gate);return gate.promise;}
  return {};
 }});
 const tab=await c.open();await c.detail(1);await c.detail(2);
 const first=c.replay(1,'watch'),second=c.replay(2,'download');
 assert.equal(await c.replay(1,'watch'),false);assert.equal(requests.length,2);
 assert.equal(tab.details[1].loading,false);
 const card=()=>historyCardsView(c.state,assets).items[0].html;
 assert.equal((card().match(/data-replay="[^"]+" disabled/g)||[]).length,3);
 c.showReview(c.beginReview(),game(1),'h');
 assert.equal(tab.details[1].replayPending,true);
 assert.equal(await c.replay(1,'download'),false);
 for(const gate of requests)gate.resolve({state:'watch'});
 await Promise.all([first,second]);assert.doesNotMatch(card(),/data-replay="[^"]+" disabled/);
 assert.equal(tab.details[1].replayPending,false);
 c.clearReview();assert.equal(tab.details[1].replayPending,false);
 assert.equal(changes.filter(e=>e?.type==='replay'&&e.tabId===tab.id).length,4);
});

test('a late replay status cannot clear the pending watch or unlock a second launch',async()=>{
 const status=Promise.withResolvers(),watch=Promise.withResolvers(),actions=[];
 const c=createHistoryController({request:async(op,{action})=>{
  if(op==='page')return {handle:'h',games:[game(1)]};
  if(op==='detail')return {game:game(1)};
  if(op==='replay'){actions.push(action);return action==='status'?status.promise:watch.promise;}
  return {};
 }});
 const tab=await c.open();await c.detail(1);
 const checking=c.replay(1,'status'),card=()=>historyCardsView(c.state,assets).items[0].html;
 assert.match(card(),/data-replay="status" disabled/);
 assert.doesNotMatch(card(),/data-replay="(?:download|watch)" disabled/);
 const launching=c.replay(1,'watch');
 status.resolve({state:'download'});await checking;
 assert.equal(tab.details[1].replayPending,true);
 assert.equal(await c.replay(1,'watch'),false);
 assert.deepEqual(actions,['status','watch']);
 watch.resolve({state:'watch'});await launching;
 assert.equal(tab.details[1].replay.state,'watch');
 assert.equal(tab.details[1].replayPending,false);
});

test('500 cards only rebuild for changed visual inputs',()=>{
 let builds=0;
 const games=Array.from({length:500},(_,i)=>({...game(i+1),get duration(){builds++;return 1000;}}));
 const map=Object.fromEntries(games.map(g=>[g.id,{akariScore:{total:7}}]));
 const page={games,fullAnalysis:{map}},details={},state={tabs:[{id:1,page,details,visibleGames:games}],current:1,assetGeneration:1};
 const paint=()=>historyCardsView(state,{...assets});
 paint();assert.equal(builds,500);
 page.fullAnalysis=structuredClone(page.fullAnalysis);
 details[1]={open:true,game:games[0],section:'summary'};paint();assert.equal(builds,501);
 details[1].flight=Promise.resolve();paint();assert.equal(builds,501);
 page.fullAnalysis.map[2].akariScore.total=9;paint();assert.equal(builds,502);
 state.streamer=true;paint();assert.equal(builds,1002);
 state.assetGeneration++;paint();assert.equal(builds,1502);
});

test('forced roster refresh protects samples and player notifications patch cards without rebuilding the shell',async()=>{
 const sample=Promise.withResolvers(),started=Promise.withResolvers(),changes=[];
 let reads=0,poll;
 const member={key:'p',puuid:'own',team:'LOBBY',self:true};
 const c=createOngoingGameController({settings:{details:1},onChange:e=>changes.push(e),setTimer:fn=>{poll=fn;return 1;},clearTimer(){},
  analyze:()=>null,request:async op=>{
   if(op==='roster'){reads++;return {key:'one',players:[member],teams:{LOBBY:['p']},phase:'lobby'};}
   if(op==='page')return {handle:'p',games:[game(1)]};
   if(op==='profile')return {};
   started.resolve();return sample.promise;
  }});
 const pending=c.refresh({force:true});await started.promise;c.start();await tick();await poll();
 assert.equal(reads,1);sample.resolve({timeline:{}});await pending;
 await poll();assert.equal(reads,2);c.stop();
 const players=changes.filter(e=>e?.type==='player');assert.ok(players.some(e=>e.stage==='samples'&&e.key==='p'));
 const patches=[];
 const state={route:'ongoing',windowLayout:{docked:false},app:{},data:{},historyRequest(){},performance:{now:()=>300},
  createOngoingGameController:({onChange})=>({state:{},onChange}),analyzeAkariHistory(){},analyzeAkariTeam(){},inferHistoricalGroups(){},compactAkariTimeline(){},
  patchOngoingPlayers:(_root,_state,_data,keys)=>{patches.push([...keys]);return true;},render:assert.fail};
 const notify=vm.runInNewContext(part('let ongoingPainted=', 'const ongoingTooltips=')+'ongoing.onChange',state);
 notify(players[0]);assert.deepEqual(patches,[['p']]);
});

test('late ally pages update opponent group badges, counts and premade order, including group removal',async()=>{
 const members=Array.from({length:10},(_,i)=>{
  const teamId=i<5?100:200;
  return {id:i+1,key:'p'+i,puuid:'fixture-public-player-'+i,teamId,team:'TEAM-'+teamId};
 });
 const ally=members[0],[a,b,solo]=members.slice(5),players=[solo,a,b,ally];
 const roster={key:'game',phase:'in-game',queue:420,players,teams:{'TEAM-100':[ally.key],'TEAM-200':[solo.key,a.key,b.key]}};
 const match=id=>({...game(id),completeTeams:true,participants:members.map(p=>p===solo?{...p,puuid:'fixture-other-player'}:p)});
 const first=Promise.withResolvers(),deeper=Promise.withResolvers();
 let now=0,opponents='',reload=false;
 const paint=()=>{
  const html=ongoingGameView(ongoing.state,assets);
  opponents=html.split('data-ongoing-team="TEAM-200"')[1]||'';
 };
 const state={route:'ongoing',windowLayout:{docked:false},app:{},data:assets,performance:{now:()=>now+=200},
  createOngoingGameController:options=>createOngoingGameController({...options,settings:{details:0,threshold:2,sort:'premade-team',count:21}}),
  analyzeAkariHistory:()=>null,analyzeAkariTeam:()=>null,inferHistoricalGroups,compactAkariTimeline:v=>v,
  historyRequest:async(op,{puuid,start})=>{
   if(op==='roster')return roster;
   if(op!=='page')return {};
   if(puuid!==ally.puuid||reload)return {handle:puuid,games:[]};
   return start?deeper.promise:first.promise;
  },
  render:paint,patchOngoingPlayers:(_app,_state,_data,keys)=>{
   if([a,b,solo].some(p=>keys.has(p.key)))paint();
   return true;
  }};
 const ongoing=vm.runInNewContext(part('let ongoingPainted=', 'const ongoingTooltips=')+'ongoing',state);
 const pending=ongoing.refresh();await tick();
 const order=()=>[...opponents.matchAll(/data-ongoing-player="(\w+)"/g)].map(m=>m[1]);
 assert.deepEqual(order(),[solo.key,a.key,b.key]);
 first.resolve({handle:ally.puuid,games:[match(1),match(2)],hasMore:true});await tick();
 assert.equal(ongoing.state.groups[0].count,2);
 assert.ok(opponents.includes('2 人 / 2+ 次'));assert.deepEqual(order(),[a.key,b.key,solo.key]);
 deeper.resolve({games:[match(3)]});await pending;
 assert.ok(opponents.includes('2 人 / 3+ 次'));
 assert.equal(opponents.match(/data-ongoing-tag-id="premade"/g)?.length,2);
 reload=true;await ongoing.reloadPlayer(ally.key);
 assert.deepEqual(order(),[solo.key,a.key,b.key]);assert.ok(!opponents.includes('data-ongoing-tag-id="premade"'));
});

test('automatic refresh registers before the build drawer reads pending and never synchronously re-enters it',async()=>{
 const gate=Promise.withResolvers(),paints=[];
 const state={refreshingBuilds:new Map(),refreshAttempts:new Map(),buildErrors:new Map(),buildView:{id:'Hero',role:'top',mode:'rift'},
  boot:{desktop:true},saved:{preferences:{autoCheck:true}},clientPreparing:false,riftHeroPending:0,
  data:{builds:{},patch:'16.20'},api:{refreshBuild:()=>gate.promise},buildKey:()=> 'one',
  dataState:{baseGeneration:()=>1},selectionRequestContext:()=>'',normalizeBuildSource:()=>({}),dataOperation:v=>v,
  isFreshBuildReference:()=>false,windowLayout:{docked:false},route:'draft',renderBuild:()=>paints.push('nested'),
  b:{champion:'Hero',role:'top',mode:'rift'},overlay:{},preserveOverlay:()=>{}};
 const render=vm.runInNewContext(part('function maybeRefreshBuild(', 'const savedBuild=')+
  '(()=>{'+part(' maybeRefreshBuild(b.champion,b.role,b.mode);',' // Ignore initial paint')+'return refreshing;})',state);
 assert.equal(render(),true);assert.deepEqual(paints,[]);
 gate.reject(Error('offline'));await tick();assert.deepEqual(paints,['nested']);
});

test('streamer mode masks non-self names in titles and visible postgame rows',async()=>{
 const code=(await source('postgame.mjs')).replace(/^import .*;$/m,'').replace('export function render','function render');
 const render=vm.runInNewContext(code+'\nrenderPlayerRow',{document:{getElementById:()=>({addEventListener(){}})},window:{addEventListener(){}}});
 const player={summonerName:'NeverShow#123',championName:'艾希'};
 const html=render(player,true,true,2);
 assert.doesNotMatch(html,/NeverShow/);assert.match(html,/title="艾希">艾希/);
 assert.match(render(player,false,true,2),/NeverShow/);
});

test('guide controls cannot roll back a newer live push',async()=>{
 const code=await source('guide.mjs'),gate=Promise.withResolvers();
 const state={snapshot:{model:'old'},updateEpoch:0,root:{contains:()=>true},document:{addEventListener:(_,fn)=>{state.click=fn;}},
  api:{control:()=>gate.promise,onUpdate:fn=>{state.push=fn;}},guideRenderContext:()=>1,render(){},toast:assert.fail};
 vm.runInNewContext(part("document.addEventListener('click',async event=>","document.addEventListener('click',event=>",code)+
  part('api.onUpdate?.(', 'try{const initial=',code),state);
 const work=state.click({target:{closest:()=>({dataset:{action:'purchase-target'}})}});
 state.push({model:'new'});gate.resolve({model:'old'});await work;assert.equal(state.snapshot.model,'new');
});

test('Hex drafts retain selection only for the same hero, surface and round',()=>{
 const create=(round,hero='A',surface='companion')=>({dataset:{hexHero:hero,hexSurface:surface},
  closest:()=>({dataset:{hexContext:round}}),value:'',focus(){this.focused=true;},setSelectionRange(...args){this.range=args;}});
 const old=Object.assign(create('r'),{value:'未输完',selectionStart:1,selectionEnd:2,selectionDirection:'forward'});
 for(const next of [create('r'),create('other'),create('r','B'),create('r','A','build')]){
  let input=old;
  const restore=preserveHexInput({querySelector:()=>input,ownerDocument:{activeElement:old}});
  input=next;restore();
  if(next.closest().dataset.hexContext==='r'&&next.dataset.hexSurface==='companion'&&next.dataset.hexHero==='A'){
   assert.equal(next.value,old.value);assert.deepEqual(next.range,[1,2,'forward']);assert.ok(next.focused);
  }else assert.equal(next.value,'');
 }
 assert.equal(hexOptionLimit({options:[1,2,3]}),4);
 assert.equal(hexOptionLimit({options:[1,2,3,4]}),4);
 assert.equal(hexOptionLimit({expectedCount:3,options:[1]}),3);
});

test('Hex Micro eagerly loads only three routes and sparse economy rows retain source indices',()=>{
 const rows=Array.from({length:30},(_,i)=>({id:'r'+i,title:'route'+i,augments:[{id:i,name:'aug'}],items:[{id:i,name:'gear'}]}));
 let eager=0;const image=(_kind,_id,_name,lazy)=>{if(!lazy)eager++;return '<img>';};
 const short=hexMicroRoutesView(rows,image);
 assert.equal(eager,6);assert.match(short,/data-action="expand"/);
 assert.equal(short.match(/data-micro-route=/g).length,30);
 assert.equal(short.match(/ hidden>/g).length,27);
 assert.equal(hexMicroRoutesView(rows,image,{expanded:true}).match(/data-micro-route=/g).length,30);
 const equipment={available:true,ally:{players:[null,{id:'A',name:'one'},{id:'B',name:'two'}]},enemy:{players:[]}};
 assert.equal(hexEconomyCells(equipment,'ally')[1].index,2);
 assert.match(hexEconomyView(equipment,image),/data-economy-index="2" data-economy-id="B"/);
});

test('scan coalesces duplicate geometries and replaces controls for new offer ownership',async()=>{
 const code=(await source('hex-scan.mjs')).replace(/^import .*;$/gm,'');
 const frames=[],sent=[];let updates=0;
 const root={set innerHTML(html){updates++;},addEventListener(){},querySelectorAll:()=>[],getBoundingClientRect:()=>({width:100,height:80})};
 const state={window:{addEventListener(){},hexScan:{bootstrap:async()=>null,onUpdate:fn=>{state.update=fn;},regions:async(...args)=>sent.push(args)}},
  document:{getElementById:()=>root},e:String,normalizePresentation:()=>({textScale:100}),requestAnimationFrame:fn=>frames.push(fn)};
 vm.runInNewContext(code,state);
 const value={layoutVersion:1,offerRevision:2,slots:[],verdict:{cards:[]}};
 state.update(value);state.update({...value});assert.equal(frames.length,1);frames.shift()();
 state.update(value);frames.shift()();assert.equal(sent.length,1);assert.equal(updates,1);
 state.update({...value,offerRevision:3});frames.shift()();assert.equal(sent.length,2);assert.equal(updates,2);
});

test('national reference notifications identify distinct keys and coalesce repeated requests',async()=>{
 const changes=[],calls=[];
 const controller=createNationalReferenceController({getData:()=>({patch:'16.20'}),getGeneration:()=>1,
  request:async input=>{calls.push(input);return {};},onChange:e=>changes.push(e)});
 const a={kind:'rankings',tier:'gold_plus'},b={kind:'rankings',tier:'diamond_plus'};
 await Promise.all([controller.refresh(a),controller.refresh(a),controller.refresh(b)]);
 assert.equal(calls.length,2);
 for(const input of [a,b])assert.deepEqual(changes.filter(e=>e.key===controller.keyFor(input)).map(e=>e.transition),['pending','settled']);
});

test('dismissed feedback cannot retain a pending image picker result',async()=>{
 const gate=Promise.withResolvers();let html='';
 const overlay={addEventListener(){},querySelector:s=>s==='.feedback-dialog'?{}:null,set innerHTML(value){html=value;}};
 const ui=createFeedbackUI({overlay,api:{feedbackImages:()=>gate.promise,feedbackClear:async()=>{}}});
 await ui.action('feedback-open');const picking=ui.action('feedback-images');ui.reset();
 html='replacement';gate.resolve([{id:'test',preview:'private'}]);await picking;assert.equal(html,'replacement');
});

test('preparation replay commits once and skips an already installed snapshot',async()=>{
 let revision=0,renders=0;
 const c=createSharedPreparationController({getRevision:()=>revision,setRevision:r=>{revision=r;},getPositionClaim:()=>null,setPositionClaim(){},
  getSaved:()=>({}),getClient:()=>({connected:false}),getData:()=>assets,getBuildView:()=>null,
  clientPreparationStatuses:new Map(),itemSetStatuses:new Map(),runeAppliedKeys:{clear(){}},render:()=>renders++});
 const snapshot={revision:3,events:[1,2,3].map(revision=>({kind:'invalidate',revision,reset:true}))};
 await c.restorePreparationSnapshot(snapshot);await c.restorePreparationSnapshot(snapshot);
 assert.equal(renders,1);assert.equal(revision,3);
});

test('KeepAlive preserves open history tabs and discards closed tab instances',async()=>{
 const {createRenderer,h,shallowRef,nextTick}=await import('../src/generated/vue.runtime.mjs');
 const {default:HistoryCards}=await import('../src/generated/HistoryCards.mjs');
 const node=kind=>({kind,children:[],parent:null});
 function remove(child){
  if(!child.parent)return;
  child.parent.children.splice(child.parent.children.indexOf(child),1);child.parent=null;
 }
 const renderer=createRenderer({
  createElement:node,createText:node,createComment:node,remove,
  insert(child,parent,anchor){
   remove(child);child.parent=parent;
   parent.children.splice(anchor?parent.children.indexOf(anchor):parent.children.length,0,child);
  },
  parentNode:child=>child.parent,nextSibling:child=>child.parent?.children[child.parent.children.indexOf(child)+1],
  patchProp:(child,key,old,value)=>{child[key]=value;},setElementText(){},setText(){},
 });
 const root=node('root'),state=shallowRef({tab:0,openTabs:[]});
 const instance=renderer.createApp({render:()=>h(HistoryCards,state.value)});
 instance.mount(root);
 const draw=async(tab,openTabs)=>{
  state.value={tab,openTabs,items:[{id:9,html:'same'}]};await nextTick();
  return root.children.find(child=>child['data-history-tab']===tab);
 };
 const first=await draw(1,[1]),second=await draw(2,[1,2]);
 assert.ok(first&&second);assert.equal(await draw(1,[1,2]),first);
 await draw(1,[1]);assert.notEqual(await draw(2,[1,2]),second);
 instance.unmount();assert.equal(root.children.length,0);
});

test('Hex search only paints the latest connected result set in a frame',()=>{
 const frames=new Map(),input={id:'hex-rank-search',isConnected:true},results={};let counter=0;
 const state={data:assets,hexRankSort:'winRate',hexRankQuery:'',app:{contains:()=>true,querySelector:()=>results},
  requestAnimationFrame:fn=>{frames.set(++counter,fn);return counter;},cancelAnimationFrame:id=>frames.delete(id),
  renderHexChampionsRanking:({query,resultsOnly})=>{assert.equal(resultsOnly,true);return query;}};
 const inputChanged=vm.runInNewContext(part('let searchFrame=',"document.addEventListener('compositionstart'")+'updateHexRankSearch',state);
 input.value='a';inputChanged({target:input,isComposing:true});assert.equal(frames.size,0);
 for(const value of ['aa','ab']){input.value=value;inputChanged({target:input});}
 assert.equal(frames.size,1);[...frames.values()][0]();assert.equal(results.innerHTML,'ab');
 input.isConnected=false;input.value='other';inputChanged({target:input});frames.get(counter)();
 assert.equal(results.innerHTML,'ab');
});

test('a comparison cannot take over a new overlay or finish an unsuccessful change',async()=>{
 for(const reason of ['replaced','dismissed','unsuccessful']){
  const gate=Promise.withResolvers(),overlay={firstElementChild:{}};
  const state={overlay,route:'hex',hexTab:'handbook',windowLayout:{docked:false},companionTab:'plan',selectionRequestContext:()=>1,
   changeHexRound:()=>gate.promise,closeOverlay:assert.fail,changeRoute:assert.fail,render:assert.fail,buildView:null};
  const code=part('let hexHeroSelectionRevision=','async function chooseHexHero(')+
   part('function finishHexWorkbenchChange(', 'function renderBuild(')+
   "(async()=>{const action='compare-augment',el={dataset:{id:1}};if(false){}"+
   part("else if(action==='compare-augment'", "else if(action==='clear-compare')")+"})";
  const click=vm.runInNewContext(code,state),work=click();
  if(reason==='replaced')overlay.firstElementChild={feedback:true};
  if(reason==='dismissed')overlay.firstElementChild=null;
  gate.resolve(reason!=='unsuccessful');await work;
 }
});
