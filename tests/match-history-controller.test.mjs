import test from 'node:test';
import assert from 'node:assert/strict';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {matchHistoryView} from '../src/match-history-view.mjs';
const page=(name,id=1)=>({handle:name,player:{name,puuid:'mock-public-player-'+name},games:[{id,self:{result:'win',champion:22},participants:[],teams:[],queue:420}],source:'lcu',start:0,count:20,hasMore:false,servers:[]});
test('a slow previous page cannot replace a newer query in the same tab',async()=>{
 let release;const c=createHistoryController({request:async(op,p)=>op==='profile'?{ranked:[],mastery:[]}:p.query==='slow'?new Promise(resolve=>release=resolve):page(p.query)});
 const first=c.open({query:'slow'}),tab=c.state.tabs[0];const second=c.load(tab,{query:'new',handle:undefined});await second;release(page('old'));await first;
 assert.equal(tab.page.player.name,'new');assert.equal(tab.loading,false);
});
test('switching players keeps pages isolated and closing a tab invalidates its pending result',async()=>{
 let release;const c=createHistoryController({request:async(op,p)=>op==='profile'?{ranked:[],mastery:[]}:p.query==='slow'?new Promise(resolve=>release=resolve):page(p.query)});
 await c.open({query:'one'});const pending=c.open({query:'slow'}),tab=c.state.tabs.at(-1);c.close(tab.id);release(page('old'));await pending;
 assert.equal(c.state.tabs.length,1);assert.equal(c.current().page.player.name,'one');
});
for(const previousPage of [true,false])test(`ongoing review waits for the same tab's ${previousPage?'next':'first'} page`,async()=>{
 const row=page('one',7).games[0],nextPage={...page('one',21),handle:'new-page'},pageFlight=Promise.withResolvers(),profileFlight=Promise.withResolvers();
 const calls=[];
 const c=createHistoryController({request:async(op,p)=>{
  calls.push({op,...p});
  if(op==='page')return previousPage&&!p.start?page('one'):pageFlight.promise;
  if(op==='profile')return p.handle==='new-page'?profileFlight.promise:{};
  if(op==='detail')return {game:row};
  if(op==='timeline')return {timeline:{frames:[]}};
  assert.fail(op);
 }});
 const query={puuid:page('one').player.puuid,source:'lcu'};
 const existing=previousPage?await c.open(query):null;
 const load=existing?c.load(existing,{start:20}):c.open(query),tab=c.current(),ticket=tab.ticket;
 const opening=c.open({...query,source:'sgp',handle:'ongoing-handle',reviewId:row.id}),request=c.beginReview();
 const preview=(async()=>{
  await opening;
  if(!c.ownsReview(request))return;
  const review=c.showReview(request,row,'ongoing-handle');
  if(review)await c.detail(row.id,'summary');
 })();
 await new Promise(resolve=>setImmediate(resolve));
 const beforePage=calls.filter(call=>call.op==='detail').length;
 pageFlight.resolve(nextPage);
 await new Promise(resolve=>setImmediate(resolve));
 const detailBeforeProfile=tab.details[7]?.complete;
 profileFlight.resolve({});
 await Promise.all([load,preview]);
 assert.equal(beforePage,0);
 assert.equal(tab.ticket,ticket);
 assert.equal(tab.page.handle,'new-page');
 assert.deepEqual(tab.page.games.map(game=>game.id),[21]);
 assert.equal(tab.review?.outsidePage,true);
 assert.equal(detailBeforeProfile,true);
 assert.deepEqual(calls.filter(call=>call.op==='detail'),[{op:'detail',handle:'ongoing-handle',id:7}]);
 assert.equal(calls.filter(call=>call.op==='page').length,previousPage?2:1);
});
for(const cancel of ['switch','reload','session'])test(`a ${cancel} cancels an ongoing review waiting for pagination`,async()=>{
 const pageFlight=Promise.withResolvers();
 const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:p.start===20?pageFlight.promise:{...page(p.query||'one'),session:'first'}});
 const tab=await c.open(),other=await c.open({query:'two',background:true});
 const load=c.load(tab,{start:20});
 const opening=c.open({reviewId:7,handle:'ongoing-handle'}),request=c.beginReview();
 if(cancel==='switch')c.select(other.id);
 if(cancel==='reload')await c.load(tab,{start:40});
 pageFlight.resolve({...page('one',21),session:cancel==='session'?'second':'first'});
 await Promise.all([load,opening]);
 assert.equal(c.current(),cancel==='switch'?other:tab);
 assert.equal(c.showReview(request,page('one',7).games[0],'ongoing-handle'),null);
 assert.equal(tab.review,undefined);
});
test('history view keeps failure, empty and unloaded states distinct and escapes player input',()=>{
 const c=createHistoryController({request:async()=>{throw Error('网络暂不可用');}});
 const data={champions:[],items:{},runes:[],spells:{},augments:[]};
 assert.match(matchHistoryView(c.state,data),/查询战绩/);
 const tab={id:1,options:{},filter:{},page:page('<script>'),details:{},error:'网络暂不可用'};c.state.tabs=[tab];c.state.current=1;
 const html=matchHistoryView(c.state,data);assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('网络暂不可用'));assert.ok(!html.includes('<script>'));
});
test('account observation clears cached players and pending queries on a confirmed identity change',async()=>{
 const c=createHistoryController({request:async(op)=>op==='profile'?{ranked:[],mastery:[]}:page('one')});
 c.observeClient({connected:true,playerName:'one#TEST'});await c.open();assert.equal(c.state.tabs.length,1);
 c.observeClient({connected:true,playerName:'two#TEST'});assert.equal(c.state.tabs.length,0);
});
test('batch collection never exceeds 500 games and a second click sends no further page',async()=>{
 let calls=0;const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:(calls++,{...page('one'),start:p.start||0,count:p.count||20,hasMore:true,games:Array.from({length:p.count||20},(_,i)=>({id:(p.start||0)+i+1}))})});
 await c.open();await c.collect();assert.equal(c.current().page.games.length,500);const before=calls;await c.collect();assert.equal(calls,before);
});
test('refreshing an expired session creates a fresh handle and does not preserve stale account data',async()=>{
 let old=true;const c=createHistoryController({request:async(op,p)=>{if(op==='profile')return {};if(p.handle&&old)throw Error('战绩会话已失效，请重新查询');return page(old?'old':'new');}});
 await c.open();await c.load(c.current());assert.equal(c.current().error,'');assert.equal(c.current().page.player.name,'old');
 old=false;await c.load(c.current());assert.equal(c.current().page.player.name,'new');
});
test('a complete Riot ID query invalidates an earlier fuzzy name search',async()=>{
 let release;const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:op==='search'?new Promise(resolve=>release=resolve):page(p.query)});
 c.state.query='old';const old=c.search();c.state.query='new#TEST';await c.search();release({players:[{name:'old'}]});await old;
 assert.equal(c.state.searchResults.length,0);assert.equal(c.current().page.player.name,'new#TEST');
});
for(const session of ['', 'another-account', null])test(`history identity loss cancels searching and the unbound first page (session: ${session})`,async()=>{
 const search=Promise.withResolvers(),firstPage=Promise.withResolvers();
 let profiles=0;
 const c=createHistoryController({request:async op=>{
  if(op==='search')return search.promise;
  if(op==='page')return firstPage.promise;
  profiles++;return {};
 }});
 const name='same display';
 c.observeClient({connected:true,playerName:name,historySession:'old-account'});
 c.state.query='old search';
 const searching=c.search(),opening=c.open({background:true});
 assert.equal(c.state.searching,true);
 assert.equal(c.current().page,null);
 c.observeClient({connected:session!==null,playerName:name,historySession:session});
 assert.deepEqual(c.state.tabs,[]);
 assert.equal(c.state.query,'');
 assert.equal(c.state.searching,false);
 search.resolve({players:[{name:'late result'}]});firstPage.resolve(page('old'));
 await Promise.all([searching,opening]);
 assert.deepEqual(c.state.searchResults,[]);
 assert.deepEqual(c.state.tabs,[]);
 assert.equal(profiles,0);
});
test('disconnect invalidates a pending standalone search before any first page or account is bound',async()=>{
 const search=Promise.withResolvers();
 const c=createHistoryController({request:()=>search.promise});
 c.state.query='unbound search';
 const pending=c.search();
 c.observeClient({connected:false,historySession:''});
 search.resolve({players:[{name:'late result'}]});await pending;
 assert.deepEqual(c.state.searchResults,[]);
 assert.equal(c.state.query,'');
 assert.equal(c.state.searching,false);
});
test('resubmitting a failed complete ID retries once while pending and healthy tabs remain reused',async()=>{
 let reads=0,release;const c=createHistoryController({request:async(op,p)=>{
  if(op==='profile')return {};
  reads++;if(reads===1)throw Error('临时后台错误');
  return new Promise(resolve=>release=()=>resolve(page(p.query)));
 }});
 c.state.query='演示玩家#TEST';await c.search();const tab=c.current();assert.match(tab.error,/临时后台错误/);assert.equal(tab.page,null);
 const retry=c.search();assert.equal(reads,2,'The same explicit query must retry the failed page');assert.equal(tab.loading,true);
 const repeated=c.search();assert.equal(reads,2,'A still-pending retry must not start another read');assert.equal(c.current(),tab);
 release();await Promise.all([retry,repeated]);assert.equal(tab.error,'');assert.equal(tab.page.player.name,c.state.query);
 await c.search();assert.equal(reads,2,'An already healthy tab remains cached');assert.equal(c.state.tabs.length,1);
});
test('repeated detail clicks share a single in-flight summary request',async()=>{
 let release,calls=0;const c=createHistoryController({request:async(op)=>op==='profile'?{}:op==='page'?page('one'):op==='detail'?(calls++,new Promise(resolve=>release=resolve)):{timeline:{frames:[],events:[]}}});
 await c.open();const a=c.detail(1,'summary'),b=c.detail(1,'stats');assert.equal(calls,1);release({game:c.current().page.games[0]});await Promise.all([a,b]);assert.equal(c.current().details[1].section,'stats');
});
test('cached detail tabs notify once without entering a fake loading cycle or reanalyzing',async()=>{
 const changes=[],calls=[];let analyses=0;
 const c=createHistoryController({request:async op=>{calls.push(op);return op==='page'?page('one'):op==='profile'?{}:op==='detail'?{game:page('one').games[0]}:{timeline:{frames:[],events:[]}};},analyze:()=>++analyses,onChange:change=>changes.push({change,loading:c.current()?.details[1]?.loading})});
 const tab=await c.open();await c.detail(1,'events');changes.length=0;const reads=calls.length,before=analyses;
 await c.detail(1,'builds');
 assert.equal(calls.length,reads);assert.equal(analyses,before);assert.equal(changes.length,1);assert.equal(changes[0].loading,false);assert.deepEqual(changes[0].change,{type:'detail',tabId:tab.id,id:1});
});
test('new detail measurements notify the sidebar once and background detail completion remains tagged to its owner',async()=>{
 const changes=[];let release;
 const c=createHistoryController({request:async(op,p)=>op==='page'?page(p.query||'one'):op==='profile'?{}:op==='detail'?new Promise(resolve=>release=resolve):{timeline:{frames:[],events:[]}},onChange:change=>changes.push(change)});
 const owner=await c.open({query:'one'}),pending=c.detail(1,'summary');await c.open({query:'two'});release({game:page('one').games[0]});await pending;
 assert.deepEqual(changes.at(-1),{type:'detail',tabId:owner.id,id:1,analysisChanged:true});assert.equal(c.current().page.player.name,'two');
});
test('a failed timeline flight settles waiting clicks without an automatic retry loop',{timeout:1000},async()=>{
 let release,calls=0;const c=createHistoryController({request:async(op)=>op==='profile'?{}:op==='page'?page('one'):op==='detail'?{game:page('one').games[0]}:(calls++,new Promise((_,reject)=>release=reject))});
 await c.open();const a=c.detail(1,'timeline');await new Promise(resolve=>setImmediate(resolve));const b=c.detail(1,'events');release(Error('offline'));await Promise.all([a,b]);assert.equal(calls,1);assert.match(c.current().details[1].error,/offline/);
});
test('collecting more games preserves an in-flight detail for a game still on the page',async()=>{
 let release;const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:op==='page'?{...page('one'),hasMore:!p.start}:op==='detail'?{game:page('one').games[0]}:new Promise(resolve=>release=resolve)});
 await c.open();const pending=c.detail(1,'timeline');while(!release)await new Promise(resolve=>setImmediate(resolve));await c.collect();release({timeline:{frames:[],events:[]}});await pending;
 const detail=c.current().details[1];assert.equal(detail.loading,false);assert.ok(detail.timeline);
});
for(const scanFromStart of [false,true])test(`collection preserves a newer detail accepted while a page is pending (from start: ${scanFromStart})`,async()=>{
 const initial=page('one'),row={...initial.games[0],self:{...initial.games[0].self,kills:1}};
 const updated={...row,self:{...row.self,kills:99}},second={...row,id:2};
 const batch=Promise.withResolvers(),detail=Promise.withResolvers();
 let reads=0;
 const c=createHistoryController({request:async op=>{
  if(op==='profile')return {};
  if(op==='timeline')return {timeline:{frames:[],events:[]}};
  if(op==='detail')return detail.promise;
  return ++reads===1?{...initial,hasMore:true,games:[row]}:batch.promise;
 },analyze:games=>games.map(game=>game.self.kills)});
 const tab=await c.open();
 const loading=c.collect({scanFromStart}),opening=c.detail(row.id);
 detail.resolve({game:updated});await opening;
 assert.deepEqual(tab.analysis,[99]);
 batch.resolve({...initial,games:[row,second]});
 await loading;
 assert.deepEqual(tab.page.games,[updated,second]);
 assert.deepEqual(tab.analysis,[99,1]);
 assert.equal(tab.details[row.id].game,updated);
});
test('collecting for one champion scans bounded pages until the requested sample or end',async()=>{
 const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:{...page('one'),start:p.start||0,count:p.count||20,hasMore:(p.start||0)<40,games:Array.from({length:20},(_,i)=>({id:(p.start||0)+i+1,self:{champion:(p.start||0)>0?99:22}}))}});
 await c.open();await c.collect({champion:99,expectedCount:25});assert.equal(c.current().page.games.length,60);assert.equal(c.current().filter.champion,99);
});
test('long ASCII names still use name search while structured PUUID input opens the player',async()=>{
 const calls=[],c=createHistoryController({request:async(op,p)=>{calls.push([op,p]);return op==='search'?{players:[]}:op==='profile'?{}:page('one');}});
 c.state.query='SixteenLetterName';await c.search();assert.equal(calls[0][0],'search');c.state.query='12345678-1234-1234-1234-123456789abc';await c.search();assert.equal(calls.find(([op])=>op==='page')[1].puuid,c.state.query);
});
test('page changes release deep-analysis and challenge loading flags and ignore their old results',async()=>{
 const releases=[],c=createHistoryController({request:async op=>op==='page'?page('one'):op==='profile'?{}:new Promise(resolve=>releases.push(resolve))});
 const tab=await c.open();const a=c.loadAnalysisDetails(),b=c.challenges();await c.load(tab);assert.equal(tab.analysisLoading,false);assert.equal(tab.challengesLoading,false);for(const release of releases)release({timeline:{frames:[],events:[]}});await Promise.all([a,b]);assert.equal(tab.challenges,undefined);
});
test('refresh and details keep complete analysis on the active filtered subset',async()=>{
 const games=[{...page('one').games[0],id:1,self:{champion:22}},{...page('one').games[0],id:2,self:{champion:99}}],c=createHistoryController({request:async op=>op==='page'?{...page('one'),games}:op==='profile'?{}:{game:games[0]},analyze:rows=>rows.map(g=>g.id)});
 const tab=await c.open();c.filter('champion',22);await c.load(tab);assert.deepEqual(tab.analysis,[1]);await c.detail(1);assert.deepEqual(tab.analysis,[1]);
});
test('filtered collection rescans from the first page and counts full nested-filter matches',async()=>{
 const reads=[],c=createHistoryController({request:async(op,p)=>op==='profile'?{}:(reads.push([p.start||0,p.handle]),{...page(p.start===40?'old':'scan'),start:p.start||0,count:p.count||20,hasMore:(p.start||0)<40,games:Array.from({length:20},(_,i)=>({id:(p.start||0)+i+1,self:{kills:i%2,champion:22}}))})});
 const tab=await c.open({start:40});c.filter('advanced',{rules:[{field:'kills',operator:'=',value:1}]});await c.collect({useFilters:true,scanFromStart:true,expectedCount:15});assert.deepEqual(reads,[[40,undefined],[0,undefined],[20,'scan']]);assert.equal(tab.page.games.length,15);assert.equal(tab.options.handle,'scan');assert.equal(tab.collectionResult.scanned,40);assert.equal(tab.collectionResult.matched,15);
});
for(const outcome of ['stop','failure','switch','success'])test(`restarting collection preserves the visible page until successful settlement (${outcome})`,async()=>{
 const initial=page('one'),first=initial.games[0],second={...first,id:2,self:{...first.self,result:'loss'}};
 let resolvePage,rejectPage,capture=false;const paints=[];
 const c=createHistoryController({request:async op=>{
  if(op==='profile')return {};
  if(op==='detail')return {game:first};
  if(op==='timeline')return {timeline:{frames:[],events:[]}};
  if(!capture)return {...initial,games:[first,second]};
  return new Promise((resolve,reject)=>{resolvePage=resolve;rejectPage=reject;});
 },analyze:games=>games.length?{sample:games.map(game=>game.id),kda:2,kp:.5,akari:80}:null,onChange:()=>{
  if(capture&&c.current()===tab)paints.push({games:tab.page.games.map(game=>game.id),filtered:c.visible().map(game=>game.id),analysis:tab.analysis});
 }});
 const tab=await c.open(),other=await c.open({puuid:'other'});
 c.select(tab.id);await c.detail(1,'events');
 const original=tab.page,details=tab.details;
 const previous={games:[1,2],filtered:[1,2],analysis:{sample:[1,2],kda:2,kp:.5,akari:80}};
 assert.deepEqual(tab.analysis.sample,[1,2]);capture=true;
 const pending=c.collect({useFilters:true,scanFromStart:true,expectedCount:1});
 assert.deepEqual(paints[0],previous);
 if(outcome==='stop'){c.stop();resolvePage({...initial,games:[second]});}
 else if(outcome==='failure')rejectPage(Error('暂不可用'));
 else if(outcome==='switch'){c.select(other.id);resolvePage({...initial,handle:'scan',games:[second]});}
 else resolvePage({...initial,handle:'scan',games:[second]});
 await pending;
 c.select(tab.id);
 assert.deepEqual(paints.at(-1),outcome==='success'?{games:[2],filtered:[2],analysis:{sample:[2],kda:2,kp:.5,akari:80}}:previous);
 if(outcome==='success'){assert.deepEqual(tab.details,{});assert.equal(tab.options.handle,'scan');}
 else{assert.equal(tab.page,original);assert.equal(tab.options.handle,original.handle);assert.equal(tab.details,details);assert.ok(tab.details[1].timeline);}
 assert.equal(tab.loading,false);
});
test('collection immediately recalculates an explicit filter before a new result arrives',async()=>{
 const initial=page('one'),second={...initial.games[0],id:2,self:{champion:99}};
 let release;const paints=[];
 const c=createHistoryController({request:async(op,p)=>op==='profile'?{}:p.start?new Promise(resolve=>release=resolve):{...initial,games:[...initial.games,second],hasMore:true},analyze:games=>games.map(game=>game.id),onChange:()=>{if(c.current()?.collecting)paints.push(c.current().analysis);}});
 await c.open();const pending=c.collect({champion:99,expectedCount:2});assert.deepEqual(paints[0],[2]);release({...initial,games:[]});await pending;
});
test('opening the same public player and region reuses a tab and supports background opening',async()=>{
 let reads=0;const c=createHistoryController({request:async op=>op==='profile'?{}:(reads++,page('one'))});
 const a=await c.open({puuid:'mock-public-player-one',server:'TENCENT_HN10'});const b=await c.open({puuid:'mock-public-player-two',server:'TENCENT_HN10',background:true});assert.equal(c.state.current,a.id);const same=await c.open({puuid:'mock-public-player-one',server:'TENCENT_HN10'});assert.equal(same,a);assert.equal(c.state.tabs.length,2);assert.equal(reads,2);assert.notEqual(b.id,a.id);
});
test('replay download progress polls a read-only operation after the click and stops when ready',async()=>{
 let tick,cleared=false;const calls=[],c=createHistoryController({request:async(op)=>{calls.push(op);return op==='page'?page('one'):op==='profile'?{}:op==='detail'?{game:page('one').games[0]}:op==='replay'?{state:'downloading',progress:20}:{state:'watch',progress:100};},setTimer:fn=>{tick=fn;return 1;},clearTimer:()=>cleared=true});
 await c.open();await c.detail(1);assert.equal(tick,undefined);await c.replay(1,'download');assert.equal(typeof tick,'function');await tick();assert.equal(c.current().details[1].replay.state,'watch');assert.ok(cleared);assert.equal(calls.filter(op=>op==='replay').length,1);assert.equal(calls.at(-1),'replay-status');
});
test('reusing a player after a data-source switch creates a fresh query target',async()=>{
 const calls=[],c=createHistoryController({request:async(op,p)=>op==='profile'?{}:(calls.push(p),{...page('one'),server:'NA1'})});const a=await c.open({puuid:'mock-public-player-one',server:'NA1',source:'lcu'});const b=await c.open({puuid:'mock-public-player-one',server:'NA1',source:'sgp'});assert.equal(b,a);assert.equal(calls.length,2);assert.equal(calls[1].source,'sgp');assert.equal(calls[1].handle,undefined);
});
test('the actual search flow applies the currently selected data source to reused tabs',async()=>{
 const calls=[],c=createHistoryController({request:async(op,p)=>op==='profile'?{}:(calls.push(p),{...page('one'),server:'NA1'})});c.state.server='NA1';c.state.query='12345678-1234-1234-1234-123456789abc';c.state.source='lcu';await c.search();c.state.source='sgp';await c.search();assert.equal(calls.length,2);assert.equal(calls[1].source,'sgp');
});

test('postgame review selects and refreshes own history before opening the exact match',async()=>{
 const calls=[];let latest=1;
 const c=createHistoryController({request:async(op,p)=>{calls.push({op,p});if(op==='profile')return {};if(op==='page')return page(p.query||'self',latest);if(op==='detail')return {game:{...page('self',99).games[0]}};throw Error('Unexpected operation');}});
 await c.open();await c.open({query:'other'});latest=99;await c.openOwnGame('99');
 assert.equal(c.current().page.player.name,'self');assert.equal(c.current().options.query,undefined);assert.equal(c.current().options.start,0);assert.equal(c.current().page.games[0].id,99);assert.ok(c.current().details[99].complete);assert.ok(c.current().page.games.some(g=>g.id===99));
 const detailCall=calls.find(v=>v.op==='detail');assert.equal(detailCall.p.handle,'self');
});

test('a not-yet-synchronized settlement shows a useful own-history status without bypassing the loaded-game boundary',async()=>{
 let detailReads=0;const c=createHistoryController({request:async(op)=>{if(op==='profile')return {};if(op==='detail'){detailReads++;throw Error('Must not read');}return page('self',1);}});await c.openOwnGame(99);assert.equal(c.current().page.player.name,'self');assert.match(c.current().error,/尚未同步/);assert.equal(detailReads,0);
});
test('opening a card prefetches its timeline once, one card at a time, so timeline tabs need no second read',async()=>{
 const calls=[],releases=[],two={...page('one'),games:[{...page('one').games[0]},{...page('one',2).games[0]}]};
 const c=createHistoryController({request:async(op,p)=>{calls.push(op+(p?.id?':'+p.id:''));if(op==='page')return two;if(op==='profile')return {};if(op==='detail')return {game:two.games.find(g=>g.id===p.id)};return new Promise(resolve=>releases.push(resolve));}});
 await c.open();await c.detail(1,'toggle');await c.detail(2,'toggle');
 assert.deepEqual(calls.filter(call=>call.startsWith('timeline')),['timeline:1'],'Only one prefetch holds a request slot');
 const events=c.detail(1,'events');releases[0]({timeline:{frames:[],events:[]}});await events;
 assert.ok(c.current().details[1].timeline);assert.equal(calls.filter(call=>call==='timeline:1').length,1);
});
test('a failed timeline prefetch stays silent and the timeline tab reads it again',async()=>{
 let fail=true;const calls=[];
 const c=createHistoryController({request:async(op,p)=>{calls.push(op);if(op==='page')return page('one');if(op==='profile')return {};if(op==='detail')return {game:page('one').games[0]};if(fail){fail=false;throw Error('offline');}return {timeline:{frames:[],events:[]}};}});
 await c.open();await c.detail(1,'toggle');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(c.current().details[1].error,'');
 await c.detail(1,'events');assert.ok(c.current().details[1].timeline);assert.equal(calls.filter(op=>op==='timeline').length,2);
});
test('a timeline tab opened during a prefetch shows loading until the prefetched timeline arrives',async()=>{
 let release;const views=[];
 const c=createHistoryController({request:async op=>op==='page'?page('one'):op==='profile'?{}:op==='detail'?{game:page('one').games[0]}:new Promise(resolve=>release=resolve),onChange:()=>{const d=c.current()?.details[1];if(d)views.push({section:d.section,loading:d.loading,timeline:!!d.timeline});}});
 await c.open();await c.detail(1,'toggle');const events=c.detail(1,'events');
 assert.deepEqual(views.at(-1),{section:'events',loading:true,timeline:false});
 release({timeline:{frames:[],events:[]}});await events;
 assert.deepEqual(views.at(-1),{section:'events',loading:false,timeline:true});
});

test('failed prefetch waiting in another player tab never retries with that player handle',async()=>{
 let rejectTimeline;const reads=[];
 const c=createHistoryController({request:async(op,p)=>{reads.push({op,...p});if(op==='page')return page(p.query||'one',p.query?2:1);if(op==='profile')return {};if(op==='detail')return {game:page('one').games[0]};return new Promise((_,reject)=>rejectTimeline=reject);}});
 const first=await c.open();await c.detail(1,'toggle');const waiting=c.detail(1,'events');
 const second=await c.open({query:'two'});rejectTimeline(Error('backend unavailable'));await waiting;
 assert.equal(c.current(),second);assert.deepEqual(second.details,{});assert.equal(first.details[1].loading,false);
 assert.equal(reads.some(r=>['detail','timeline'].includes(r.op)&&r.handle==='two'),false);
});
