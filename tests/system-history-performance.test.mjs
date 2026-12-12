import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import * as akari from '../src/core/akari/bridge.mjs';
import * as privacy from '../src/match-history-tools-view.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {historyCardsView,matchHistoryView} from '../src/match-history-view.mjs';
import {createOngoingGameController} from '../src/ongoing-game-controller.mjs';
import {ongoingGameView} from '../src/ongoing-game-view.mjs';
import {queueName} from '../src/core/match-history/model.mjs';

const playerId=index=>'public-history-player-'+String(index).padStart(4,'0');
function arena(id,players,{size=2,server='CN',completeTeams=true}={}){
 return {id,server,arena:true,queue:size===3?1750:1700,completeTeams,participants:players.map((puuid,i)=>{
  const group=Math.floor(i/size)+1;
  return {id:i+1,puuid,team:'CHERRY-'+group,placement:group};
 })};
}
function rift(id,players){
 return {id,arena:false,completeTeams:true,participants:players.map((puuid,i)=>{
  const teamId=i<5?100:200;
  return {id:i+1,puuid,teamId,team:'TEAM-'+teamId};
 })};
}
for(const [players,length] of [[16,800],[16,2000],[18,800],[30,800]])test(`large public roster of ${players} scans ${length} games once with pairwise-equivalent output`,()=>{
 const visible=Array.from({length:players},(_,index)=>playerId(index));
 const games=Array.from({length},(_,index)=>{
  const rotated=[...visible.slice(index%players),...visible.slice(0,index%players)],id=Math.floor(index/2)+1;
  if(index%13===0)return arena(id,rotated.slice(0,16),{completeTeams:false});
  if(index%7===0)return rift(id,rotated.slice(0,9).concat(''));
  if(index%3===0)return arena(id,[...rotated,playerId(31),playerId(32)].slice(0,18),{size:3,server:index%2?'NA':'CN'});
  return arena(id,rotated.slice(0,16),{server:index%2?'NA':'CN'});
 });
 // A pair can count twice in an anomalous complete roster, while its match ID
 // remains unique. A malformed earlier duplicate must not reserve that ID.
 games[length-2]=arena(9001,[visible[0],visible[1],visible[0],visible[1]],{completeTeams:false});
 games[length-1]=arena(9001,[visible[0],visible[1],visible[0],visible[1]]);
 let visits=0;
 const counted=new Proxy(games,{get(target,key,receiver){
  if(typeof key==='string'&&/^\d+$/.test(key))visits++;
  return Reflect.get(target,key,receiver);
 }});
 const legacy=visible.flatMap((id,i)=>visible.slice(i+1).flatMap(other=>akari.inferHistoricalGroups(counted,[id,other],2)));
 assert.equal(visits,games.length*players*(players-1)/2);
 visits=0;
 assert.deepEqual(akari.inferHistoricalPairs(counted,visible,2),legacy);
 assert.equal(visits,games.length);
});

test('private history does zero replacements on empty strings and reuses each unchanged game',()=>{
 const names=Array.from({length:181},(_,i)=>({puuid:playerId(i),name:'测试玩家 '+i+'#标签'}));
 const games=Array.from({length:20},(_,i)=>({id:i+1,self:names[0],participants:names.slice(i*9+1,i*9+10)}));
 const events=Array.from({length:1000},()=>({description:'',message:'',itemName:'',ability:'',monster:'',objective:'',eventName:''}));
 const tab={id:1,page:{player:names[0],games},details:{1:{game:games[0],timeline:{events}}}};
 const state={streamer:true,current:1,session:'history-one',tabs:[tab]};
 const replaceAll=String.prototype.replaceAll;
 let empty=0;
 String.prototype.replaceAll=function(...args){if(String(this)==='')empty++;return replaceAll.apply(this,args);};
 try{
  const shown=privacy.privateHistoryState(state);
  assert.equal(empty,0);
  assert.equal(shown.tabs[0].page.games[0],shown.tabs[0].details[1].game);
  assert.equal(privacy.privateHistoryState(state).tabs[0].page.games[0],shown.tabs[0].page.games[0]);
  assert.equal(privacy.historyGameProjection(shown.tabs[0],1),shown.tabs[0].details[1].game);
  assert.equal(privacy.historyGameProjection(shown.tabs[0],909),undefined);
 }finally{String.prototype.replaceAll=replaceAll;}
});

test('new aliases, replacement details and privacy or account revisions invalidate the projection',()=>{
 const first={puuid:playerId(0),name:'Sample#AAA'},duplicate={puuid:playerId(1),name:'Sample#AAA'};
 const second={puuid:playerId(2),name:'SampleLong#BBB'};
 const game={id:1,self:first,participants:[first,duplicate],description:'SampleLong#BBB vs Sample#AAA'};
 const detail={game,timeline:{events:[{description:'Sample#AAA'}]},rawStatsQuery:'private typed query',notice:'notice Sample#AAA',error:'failure Sample#AAA'};
 const tab={id:1,page:{player:first,games:[game]},details:{1:detail}};
 const state={streamer:true,current:1,session:'one',tabs:[tab],searchResults:[]};
 const initial=privacy.privateHistoryState(state).tabs[0],aliased=initial.page.games[0];
 assert.equal(aliased.participants[0].name,aliased.participants[1].name);
 assert.equal(initial.details[1].rawStatsQuery,'');
 assert.doesNotMatch(JSON.stringify(initial),/Sample#AAA/);
 state.searchResults=[second];
 const edited=privacy.privateHistoryState(state).tabs[0];
 assert.notEqual(edited.page.games[0],aliased);
 assert.doesNotMatch(edited.page.games[0].description,/Sample|#BBB/);
 const timeline={events:[{description:'SampleLong#BBB'}]};
 detail.timeline=timeline;
 const replaced=privacy.privateHistoryState(state).tabs[0];
 assert.equal(replaced.page.games[0],edited.page.games[0]);
 assert.notEqual(replaced.details[1].timeline,edited.details[1].timeline);
 assert.doesNotMatch(JSON.stringify(replaced.details[1].timeline),/SampleLong/);
 state.session='two';
 const nextAccount=privacy.privateHistoryState(state).tabs[0];
 assert.notEqual(nextAccount.page.games[0],replaced.page.games[0]);
 privacy.invalidatePrivateHistoryState(state);
 assert.notEqual(privacy.privateHistoryState(state).tabs[0].page.games[0],nextAccount.page.games[0]);
});

test('streamer history cards and summary filter same-name players by their actual PUUID',async()=>{
 const first={puuid:playerId(0),name:'SharedName#CN',team:'TEAM-200'},second={...first,puuid:playerId(1)};
 const self={puuid:playerId(2),name:'SelfName#CN',team:'TEAM-100',champion:22,result:'win'};
 const games=[first,second].map((player,index)=>({id:index+1,self,participants:[self,player],queue:420}));
 const history=createHistoryController({request:async op=>op==='profile'?{}:
  {player:self,games,handle:'private',source:'lcu',start:0,count:20,hasMore:false}});
 await history.open();
 history.filter('advanced',{rules:[{scope:'any',field:'player',operator:'=',value:first.puuid}]});
 const data={champions:[]};
 const expected=historyCardsView(history.state,data).items.map(game=>game.id);
 assert.deepEqual(expected,[1]);
 history.state.streamer=true;
 const projected=privacy.privateHistoryState(history.state),shown=historyCardsView(projected,data);
 assert.deepEqual(shown.items.map(game=>game.id),expected);
 assert.match(matchHistoryView(projected,data),/已加载 2 局 · 筛选后 1 局/);
 assert.doesNotMatch(matchHistoryView(projected,data),/SharedName|SelfName|data-history-match="2"/);
 assert.equal(history.state.tabs[0].page.games[0].participants[1].name,first.name);
});

test('history hover reads only the published tab projection and denies a hidden or stale privacy surface',async()=>{
 const first={puuid:playerId(0),name:'HoverPrivateName#AAA'},game={id:42,self:first,participants:[first]};
 const tab={id:1,page:{player:first,games:[game]},details:{42:{game}}};
 const state={streamer:true,current:1,tabs:[tab]};
 const projected=privacy.privateHistoryState(state).tabs[0];
 const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const from=source.indexOf('const historyTooltips=bindHistoryTooltips'),to=source.indexOf('// Loading ten players',from);
 let callbacks;
 const currentState={current:1,streamer:true,get tabs(){assert.fail('hover inspected every history tab');}};
 const context=vm.createContext({document:{},data:{},route:'history',windowLayout:{docked:false},history:{state:currentState},historyHoverTab:projected,historyHoverPrivate:true,
  historyGameProjection:privacy.historyGameProjection,bindHistoryTooltips(options){callbacks=options;return {};}});
 vm.runInContext(source.slice(from,to),context);
 const visible={dataset:{tipGame:'42'},closest:()=>null},missing={dataset:{tipGame:'43'},closest:()=>null};
 assert.equal(callbacks.allow(visible),true);
 assert.equal(callbacks.getGame(visible),projected.details[42].game);
 assert.notEqual(callbacks.getGame(visible),game);
 assert.equal(callbacks.getGame(missing),undefined);
 assert.equal(callbacks.allow({...visible,closest:()=>({hidden:true})}),false);
 currentState.streamer=false;
 assert.equal(callbacks.allow(visible),false);
});

test('500 collected games analyze the first page and final accepted snapshot only',async()=>{
 const analyses=[],progress=[];
 const history=createHistoryController({
  request:async(op,{start=0,count=20})=>op==='profile'?{}:{
   player:{puuid:playerId(0)},games:Array.from({length:count},(_,i)=>({id:start+i+1})),
   handle:'fixture',start,count,hasMore:start+count<500,
  },
  analyze:games=>{analyses.push(games.length);return games.map(game=>game.id);},
  onChange:change=>{if(change?.type==='collection-progress')progress.push(change.loaded);},
 });
 const tab=await history.open({puuid:playerId(0)});
 await history.collect();
 assert.deepEqual(analyses,[20,500]);
 assert.deepEqual(progress,Array.from({length:24},(_,i)=>40+i*20));
 assert.deepEqual(tab.analysis,Array.from({length:500},(_,i)=>i+1));
});

for(const outcome of ['stop','failure','switch','reload','close','account'])test(`collections handle ${outcome} without publishing a stale batch`,async()=>{
 const analyses=[],started=Promise.withResolvers(),inFlight=Promise.withResolvers();
 const page=(id,start=0,hasMore=false)=>({player:{puuid:id},games:[{id:start+1}],handle:id,count:20,start,hasMore});
 const player=playerId(0),other=playerId(1);
 const history=createHistoryController({
  request:async(op,{puuid,start=0})=>{
   if(op==='profile')return {};
   if(start===40){started.resolve();return inFlight.promise;}
   return page(puuid,start,puuid===player);
  },
  analyze:games=>{const ids=games.map(game=>game.id);analyses.push(ids);return ids;},
 });
 history.observeClient({connected:true,playerName:'same',historySession:'one'});
 const tab=await history.open({puuid:player});
 const pending=history.collect();
 await started.promise;
 if(outcome==='stop')history.stop();
 if(outcome==='switch')await history.open({puuid:other});
 if(outcome==='reload')await history.load(tab,{puuid:other,handle:undefined});
 if(outcome==='close')history.close(tab.id);
 if(outcome==='account')history.observeClient({connected:true,playerName:'same',historySession:'two'});
 if(outcome==='failure')inFlight.reject(new Error('fixture failure'));
 else inFlight.resolve(page(player,40));
 await pending;
 const settles=['stop','failure'].includes(outcome);
 assert.deepEqual(tab.analysis,settles?[1,21]:[1]);
 assert.equal(analyses.filter(ids=>ids.length>1).length,settles?1:0);
 assert.equal(tab.loading,false);
});

test('a changed service session cannot append the old account games while changing pages',async()=>{
 let session='one',lastId=1;
 const changes=[],history=createHistoryController({request:async op=>op==='profile'?{}:{
  session,handle:session,player:{puuid:playerId(lastId)},games:[{id:lastId}],count:20,start:0,hasMore:false,
 },onChange:change=>changes.push(change?.type)});
 const tab=await history.open();
 history.state.query='previous query';
 history.state.searchResults=[{name:'Previous#NAME'}];
 tab.filterPresets=[{name:'Previous#NAME'}];
 session='two';lastId=2;
 await history.load(tab,{},true);
 assert.deepEqual(tab.page.games,[{id:2}]);
 assert.deepEqual(tab.filterPresets,[]);
 assert.deepEqual(history.state.searchResults,[]);
 assert.equal(history.state.query,'');
 assert.ok(changes.includes('account-reset'));
});

test('500 ongoing match rows retain the complete date markup and invalid-date placeholder',async()=>{
 const url=new URL('../src/ongoing-game-view.mjs',import.meta.url),source=await fs.readFile(url,'utf8');
 const legacy=source.replace('historyDateFormat.format(g.created)',"new Date(g.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})");
 assert.notEqual(legacy,source);
 const standalone=legacy.replace(/from '(\.\/[^']+)'/g,(_match,file)=>`from '${new URL(file,url).href}'`);
 const {ongoingGameView:previousView}=await import('data:text/javascript;base64,'+Buffer.from(standalone).toString('base64'));
 const members=Array.from({length:10},(_,index)=>({key:playerId(index),puuid:playerId(index),name:'模板玩家 '+index,team:'LOBBY'}));
 const state={roster:{phase:'lobby',players:members,teams:{LOBBY:members.map(player=>player.key)}},settings:{count:50},
  players:Object.fromEntries(members.map((member,index)=>[member.key,{page:{games:Array.from({length:50},(_,offset)=>({
    id:index*50+offset+1,queue:420,created:offset%16===0?Number.NaN:offset%17===0?9e15:1_700_000_000_000+offset*123_456_789,
    self:{champion:22,result:'win',kills:1,deaths:2,assists:3},
   }))}}]))};
 const previous=previousView(state),current=ongoingGameView(state);
 assert.equal(current,previous);
 assert.equal((current.match(/data-action="ongoing-preview"/g)||[]).length,500);
 assert.ok(current.includes(queueName(420)+' · 时间未读取'));
});

for(const reason of ['changed account','revoked session','disconnect'])test(`ongoing identity loss clears personal state and revokes pending samples (${reason})`,async()=>{
 const member={key:'one',puuid:playerId(0),name:'同名',self:true,team:'TEAM-100'};
 const other={key:'two',puuid:playerId(1),name:'队友',self:false,team:'TEAM-100'};
 const gate=Promise.withResolvers(),started=Promise.withResolvers();
 let compacted=0,rosterReads=0;
 const changes=[];
 const ongoing=createOngoingGameController({
  settings:{details:1},
  request:async op=>{
   if(op==='roster'){
    rosterReads++;
    return {key:'current',session:'roster-one',gameId:321,players:[member,other],teams:{'TEAM-100':[member.key,other.key]},phase:'in-game'};
   }
   if(op==='page')return {handle:'one',games:[{id:123,queue:430}],hasMore:false};
   if(op==='profile')return {};
   started.resolve();return gate.promise;
  },
  compact:value=>{compacted++;return value;},
  analyze:()=>null,onChange:change=>changes.push(change?.type),
 });
 ongoing.observeClient({connected:true,playerName:'同名',historySession:'account-one'});
 const pending=ongoing.refresh();
 await started.promise;
 ongoing.note(other.key,'旧账号备注');
 assert.equal(ongoing.state.met[other.puuid].count,1);
 ongoing.observeClient({connected:reason!=='disconnect',playerName:'同名',historySession:reason==='revoked session'?'':'account-two'});
 assert.deepEqual(ongoing.state.notes,{});
 assert.deepEqual(ongoing.state.met,{});
 assert.deepEqual(ongoing.state.players,{});
 assert.equal(ongoing.state.roster,null);
 assert.equal(changes.at(-1),'account-reset');
 gate.resolve({timeline:{frames:[]}});
 await pending;
 assert.equal(compacted,0);
 if(reason!=='changed account'){
  await ongoing.refresh({background:true});
  assert.equal(rosterReads,1,'polling waits for a confirmed account after revocation');
  ongoing.observeClient({connected:true,playerName:'同名',historySession:'account-three'});
  await ongoing.refresh();
  assert.equal(rosterReads,2);
 }
});

test('ordinary roster ticks cannot interrupt a forced roster refresh or its replacement samples',async()=>{
 const member={key:'one',puuid:playerId(0),name:'测试',team:'LOBBY'};
 const roster={key:'same',session:'roster-one',players:[member],teams:{LOBBY:[member.key]},phase:'lobby'};
 const rosterGate=Promise.withResolvers(),timelineGate=Promise.withResolvers(),started=Promise.withResolvers();
 const freshSample=Promise.withResolvers(),freshStarted=Promise.withResolvers();
 let rosterReads=0,pageReads=0,timelineReads=0,compacted=0,tick;
 const ongoing=createOngoingGameController({settings:{details:1},setTimer:fn=>{tick=fn;return 1;},clearTimer(){},request:async op=>{
  if(op==='roster')return ++rosterReads===2?rosterGate.promise:roster;
  if(op==='page'){pageReads++;return {handle:'one',games:[{id:123,queue:430}],hasMore:false};}
  if(op==='profile')return {};
  if(++timelineReads===1){started.resolve();return timelineGate.promise;}
  freshStarted.resolve();return freshSample.promise;
 },compact:value=>{compacted++;return value;},analyze:(_games,{timelines}={})=>timelines?.[123]?.serial??0});
 const initial=ongoing.refresh();
 await started.promise;
 const forced=ongoing.refresh({force:true});
 ongoing.start();
 await tick();
 assert.equal(rosterReads,2,'the regular timer cannot supersede the forced roster request');
 timelineGate.resolve({timeline:{serial:1}});await initial;
 assert.equal(compacted,0);
 rosterGate.resolve(roster);await freshStarted.promise;
 await tick();
 assert.equal(rosterReads,2,'the regular timer waits until forced sampling finishes');
 freshSample.resolve({timeline:{serial:2}});await forced;
 assert.equal(pageReads,2);
 assert.equal(timelineReads,2);
 assert.equal(compacted,1);
 assert.equal(ongoing.state.players.one.analysis,2);
 await tick();assert.equal(rosterReads,3);
 ongoing.stop();
});

test('stopping and starting the page preserves a legitimate history simulation until session revocation',async()=>{
 const self={puuid:playerId(0),name:'自己',team:'TEAM-100',champion:22};
 const ongoing=createOngoingGameController({settings:{details:0},setTimer:()=>1,clearTimer(){},
  request:async op=>op==='page'?{handle:'draft',games:[],hasMore:false}:{},analyze:()=>null});
 ongoing.observeClient({connected:true,playerName:'自己',historySession:'confirmed'});
 await ongoing.setDraft({id:123,queue:420,map:11,mode:'CLASSIC',self,participants:[self]});
 const roster=ongoing.state.roster;
 ongoing.start();ongoing.stop();ongoing.start();
 ongoing.observeClient({connected:true,playerName:'自己'});
 assert.equal(ongoing.state.roster,roster);
 assert.equal(ongoing.state.draft,true);
 ongoing.observeClient({connected:true,playerName:'自己',historySession:''});
 assert.equal(ongoing.state.roster,null);
 assert.equal(ongoing.state.draft,false);
 ongoing.stop();
});

test('shared samples release their waiters and stop, clear and disable empty the cache immediately',async()=>{
 const url=new URL('../src/ongoing-game-controller.mjs',import.meta.url),source=await fs.readFile(url,'utf8');
 const sampled=source.replace('return {state,refresh,start,stop,clear,observeClient',`return {inspectSamples:()=>({
  entries:sharedTimelines.size,bytes:timelineBytes,waiters:[...sharedTimelines.values()].reduce((sum,item)=>sum+(item.waiters?.length||0),0),
 }),state,refresh,start,stop,clear,observeClient`);
 assert.notEqual(sampled,source);
 const standalone=sampled.replace(/from '(\.\/[^']+)'/g,(_match,file)=>`from '${new URL(file,url).href}'`);
 const {createOngoingGameController:createMeasuredController}=await import('data:text/javascript;base64,'+Buffer.from(standalone).toString('base64'));
 for(const action of ['stop','clear','disable']){
  const player={key:'one',puuid:playerId(0),name:'测试',team:'LOBBY'};
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  let reads=0,compacted=0;
  const controller=createMeasuredController({settings:{details:1},request:async op=>{
   if(op==='roster')return {key:'same',players:[player],teams:{LOBBY:[player.key]},phase:'lobby'};
   if(op==='page')return {handle:'one',games:[{id:42,queue:430}],hasMore:false};
   if(op==='profile')return {};
   if(++reads===1)return {timeline:{frames:[]}};
   started.resolve();return gate.promise;
  },compact:value=>{compacted++;return value;},analyze:()=>null});
  await controller.refresh();
  assert.equal(controller.inspectSamples().entries,1);
  assert.ok(controller.inspectSamples().bytes>0);
  assert.equal(controller.inspectSamples().waiters,0);
  const pending=controller.reloadPlayer(player.key);await started.promise;
  assert.equal(controller.inspectSamples().waiters,1);
  assert.equal(controller.inspectSamples().bytes,0);
  if(action==='disable')await controller.configure({enabled:false});else controller[action]();
  assert.deepEqual(controller.inspectSamples(),{entries:0,bytes:0,waiters:0});
  if(action==='stop')assert.ok(controller.state.roster);
  else assert.equal(controller.state.roster,null);
  gate.resolve({timeline:{frames:[]}});await pending;
  assert.equal(compacted,1);
  assert.deepEqual(controller.inspectSamples(),{entries:0,bytes:0,waiters:0});
 }
});
