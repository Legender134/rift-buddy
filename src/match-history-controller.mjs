import {filterMatches,looksLikePuuid} from './core/match-history/model.mjs';
import {compileHistoryFilter} from './core/match-history/filters.mjs';
export function createHistoryController({request,onChange=()=>{},analyze=null,setTimer=setInterval,clearTimer=clearInterval}){
 const state={tabs:[],current:null,query:'',source:'auto',server:'',servers:[],error:'',searchResults:[],searching:false};let next=0,searchTicket=0,observedName='',observedSession='',observedConnected=false,autoSession='',reviewRequest=null;
 const current=()=>state.tabs.find(t=>t.id===state.current);
 // The IPC operation outlives a polling timer or a temporary review card.
 const dispatches=new WeakMap();
 const replayKey=(tab,id,handle)=>JSON.stringify([tab.ticket,String(id),handle]);
 function setReplayPending(detail,run){
  detail.replayPending=!!run;
  detail.replayChecking=run?.action==='status';
 }
 const replayTimers=new Map(),priorReviewDetails=new WeakMap(),pageLoads=new WeakMap(),collections=new WeakMap();
 function cancelReplay(tab,key){
  const games=replayTimers.get(tab);if(!games)return;
  for(const [id,run] of games){
   if(key!==undefined&&id!==key)continue;
   if(run.timer===null)setReplayPending(run.detail,null);
   else clearTimer(run.timer);
   games.delete(id);
  }
  if(!games.size)replayTimers.delete(tab);
 }
 const alive=(tab,ticket)=>state.tabs.includes(tab)&&tab.ticket===ticket;
 const recalculate=tab=>{if(analyze&&tab.page)tab.analysis=analyze(filterMatches(tab.page.games,tab.filter),{timelines:tab.timelines||{}});};
 function discardCollection(tab){
  if(!collections.delete(tab))return;
  tab.collecting=false;tab.loading=false;delete tab.collectionProgress;
 }
 function selectTab(id){
  if(state.current!==id){
   const tab=current(),run=collections.get(tab);
   if(run){discardCollection(tab);tab.collectionResult=run.previousSummary;}
   state.current=id;
  }
 }
 const timelineSizes=new WeakMap(),entrySizes=new WeakMap(),timelineLimit=24_000_000;
 const timelineSize=value=>{
  if(value===null||typeof value!=='object')return JSON.stringify(value).length*2;
  let bytes=timelineSizes.get(value);
  if(bytes===undefined){bytes=JSON.stringify(value).length*2;timelineSizes.set(value,bytes);}
  return bytes;
 };
 const keepTimeline=(tab,id,timeline)=>{
  tab.timelines||={};
  const bytes=timelineSize(timeline);
  if(bytes>timelineLimit)throw Error('单局时间线超出内存上限');
  const entries={...tab.timelines,[id]:timeline},inserted=String(id),previousSizes=entrySizes.get(tab.timelines),sizes=new Map();
  let total=0;
  for(const [key,value] of Object.entries(entries)){
   const size=key===inserted?bytes:previousSizes?.get(key)??timelineSize(value);
   sizes.set(key,size);total+=size;
  }
  for(const [key,size] of sizes){
   if(total<=timelineLimit)break;
   if(key===inserted)continue;
   total-=size;sizes.delete(key);delete entries[key];if(tab.details[key])delete tab.details[key].timeline;
  }
  entrySizes.set(entries,sizes);
  tab.timelines=entries;
 };
 const message=error=>String(error?.message||'查询未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
 async function load(tab,change={},append=false){
   if(!state.tabs.includes(tab))return;discardCollection(tab);cancelReplay(tab);if(tab===current())clearReview();const ticket=++tab.ticket;delete tab.options.fresh;tab.options={...tab.options,...change};tab.loading=true;tab.error='';tab.collecting=false;tab.analysisLoading=false;tab.analysisError='';tab.challengesLoading=false;tab.collectionResult=null;
   const pendingPage=Promise.withResolvers();
   pageLoads.set(tab,pendingPage.promise);
   let page;
   const changed=()=>onChange({type:'loading',tabId:tab.id});
   try{changed();try{page=await request('page',tab.options);}catch(error){if(!alive(tab,ticket))return;if(tab.options.handle&&/账号|会话/.test(message(error))){cancelReplay(tab);tab.options={...tab.options,handle:undefined,start:0};tab.page=null;tab.profile=null;tab.details={};changed();page=await request('page',tab.options);}else throw error;}if(!alive(tab,ticket))return;
   const accountChanged=page.session&&state.session&&page.session!==state.session;
   if(accountChanged){
    clearReview();resetAccountSearch();
    for(const previous of state.tabs)if(previous!==tab){discardCollection(previous);previous.ticket++;cancelReplay(previous);}
    state.tabs=[tab];state.current=tab.id;tab.profile=null;tab.challenges=undefined;
    tab.filter={excludePve:true};tab.masteryQuery='';tab.filterPresets=[];
   }
   if(page.session)state.session=page.session;
   const games=append&&!accountChanged?[...new Map([...(tab.page?.games||[]),...page.games].map(g=>[g.id,g])).values()]:page.games;
    cancelReplay(tab);tab.page={...page,games};tab.options={...tab.options,handle:page.handle};tab.details={};tab.timelines={};recalculate(tab);state.servers=page.servers||state.servers;tab.loading=false;if(accountChanged)onChange({type:'account-reset'});else changed();
  }catch(error){if(alive(tab,ticket)){tab.error=message(error);tab.loading=false;changed();}return;}
  finally{
   if(pageLoads.get(tab)===pendingPage.promise)pageLoads.delete(tab);
   pendingPage.resolve();
  }
  try{const profile=await request('profile',{handle:page.handle});if(alive(tab,ticket)){tab.profile=profile;onChange({type:'profile',tabId:tab.id});}}catch{}
 }
 async function open(options={}){if(!options.background){clearReview();searchTicket++;state.searching=false;state.searchResults=[];state.error='';}const {background=false,reviewId,...query}={source:state.source,...options},server=query.server??state.server,previous=state.tabs.find(tab=>(server?(tab.page?.server??tab.options.server??'')===server:!tab.options.server&&!tab.page?.cross)&&(query.puuid?tab.page?.player?.puuid===query.puuid||tab.options.puuid===query.puuid:query.query?tab.options.query?.toLowerCase()===query.query.toLowerCase():!tab.options.query&&!tab.options.puuid));
  if(previous){
   if(!background)selectTab(previous.id);
   const pendingPage=pageLoads.get(previous);
   if(reviewId&&(previous.page||pendingPage)){
    onChange();
    // Let the current page settle before the caller opens the temporary review.
    if(pendingPage)await pendingPage;
    return previous;
   }
   if(query.source&&query.source!==previous.options.source){previous.profile=null;previous.challenges=undefined;await load(previous,{...query,handle:undefined,start:0});}
   else if(query.handle&&query.start!==undefined)await load(previous,query);
   else if(!previous.loading&&(previous.error||!previous.page))await load(previous,{...query,fresh:true});
   else onChange();
   return previous;
  }
  const tab={id:++next,ticket:0,options:{source:state.source,server,...query},page:null,filter:{excludePve:true},details:{},profile:null,loading:false,error:''};state.tabs.push(tab);if(!background||state.current===null)selectTab(tab.id);if(state.tabs.length>10)close(state.tabs[0].id);await load(tab);return tab;}
 async function search(){clearReview();const query=state.query.trim();if(query.includes('#'))return open({query});if(looksLikePuuid(query))return open({puuid:query});const ticket=++searchTicket;state.searching=true;state.error='';state.searchResults=[];onChange();try{const result=await request('search',{query,server:state.server,source:state.source});if(ticket!==searchTicket)return;state.servers=result.servers||state.servers;state.searchResults=result.players;if(!result.players.length)state.error='没有找到匹配玩家，请输入完整游戏 ID';}catch(error){if(ticket===searchTicket)state.error=message(error);}finally{if(ticket===searchTicket){state.searching=false;onChange();}}}
 function close(id){const tab=state.tabs.find(t=>t.id===id);if(tab){if(tab===current())clearReview();discardCollection(tab);tab.ticket++;cancelReplay(tab);}state.tabs=state.tabs.filter(t=>t.id!==id);if(state.current===id)state.current=state.tabs.at(-1)?.id??null;onChange({type:'tabs',closed:id});}
 function clearReview(closed=false){
  reviewRequest=null;
  const tab=current(),review=tab?.review;
  if(!review)return;
  delete tab.review;
  const key=String(review.id),previous=priorReviewDetails.get(review);
  if(replayTimers.get(tab)?.get(key)?.detail===tab.details[key])cancelReplay(tab,key);
  if(previous){
   if(closed)previous.open=false;
   setReplayPending(previous,dispatches.get(tab)?.get(replayKey(tab,key,tab.page?.handle)));
   tab.details[key]=previous;
  }
  else delete tab.details[key];
 }
 function beginReview(){const tab=current();return reviewRequest={tab,ticket:tab?.ticket};}
 function ownsReview(request){return !!request?.tab&&request===reviewRequest&&request.tab===current()&&alive(request.tab,request.ticket);}
 const initialDetail=game=>({open:true,section:'summary',game,loading:false,error:''});
 const reviewFor=(tab,id)=>tab.review?.id===id?tab.review:undefined;
 function showReview(request,game,handle){
  if(!ownsReview(request))return null;
  const {tab,ticket}=request,id=game.id;
  if(!tab.page||tab.loading&&!tab.collecting)return null;
  const listed=tab.page.games.find(row=>row.id===id),previous=tab.details[id];
  if(!listed&&!handle)return null;
  // The ongoing game's handle has already registered the target, even when
  // the history tab is showing a different page or query source.
  const review={id,ticket,needsScroll:true,outsidePage:!listed,handle:listed?tab.page.handle:handle};
  // Keep the temporary read out of the tab's existing detail and analysis caches.
  priorReviewDetails.set(review,previous);
  const {flight,...cached}=previous||initialDetail(listed||game);
  tab.details[id]={...cached,loading:false};
  setReplayPending(tab.details[id],dispatches.get(tab)?.get(replayKey(tab,id,review.handle)));
  return tab.review=review;
 }
 const ownsDetail=(tab,ticket,id,d,review)=>alive(tab,ticket)&&tab.details[id]===d&&(!review||reviewFor(tab,id)===review);
  // An opened card's events, builds and timeline tabs all wait on one backend
  // timeline (about 1-2 s). Fetch it while the overview is read. Only one prefetch
  // runs at a time, so it holds at most one request slot and a page or player
  // the user opens never queues behind prefetches. A failure stays silent; the
  // tab click then loads and reports it as before.
  let prefetching=false;
  function prefetchTimeline(tab,id,d){
   if(prefetching||!alive(tab,tab.ticket)||!tab.page||tab.details[id]!==d||!d.complete||d.timeline||d.flight||d.error)return;
   const ticket=tab.ticket,review=reviewFor(tab,id),handle=review?.handle??tab.page.handle;let finish;prefetching=true;d.flight=new Promise(resolve=>finish=resolve);
   request('timeline',{handle,id}).then(result=>{
    if(!ownsDetail(tab,ticket,id,d,review)||!review&&tab.page.handle!==handle||d.timeline)return;
    if(review&&timelineSize(result.timeline)>timelineLimit)return;
    if(!review)keepTimeline(tab,id,result.timeline);
    d.timeline=result.timeline;d.notice=result.notice||d.notice;
    if(!review)recalculate(tab);
    onChange({type:'detail',tabId:tab.id,id,...(!review?{analysisChanged:true}:{})});
   }).catch(()=>{}).finally(()=>{prefetching=false;delete d.flight;finish();});
  }
  async function detail(id,section='summary'){
   const tab=current();if(!tab?.page)return;reviewRequest=null;let analysisChanged=false;const changed=()=>onChange({type:'detail',tabId:tab.id,id,...(analysisChanged?{analysisChanged:true}:{})});let d=tab.details[id];if(d&&section==='toggle'){d.open=!d.open;if(!d.open&&tab.review?.id===id)clearReview(true);changed();return;}
   if(!d){d=initialDetail(tab.page.games.find(g=>g.id===id));tab.details[id]=d;}d.open=true;d.section=section==='toggle'?'summary':section;
   const needsTimeline=['timeline','events','builds','analysis'].includes(d.section);
   if(d.complete&&(!needsTimeline||d.timeline)&&!d.flight){d.loading=false;d.error='';changed();prefetchTimeline(tab,id,d);return;}
   const ticket=tab.ticket,review=reviewFor(tab,id),handle=review?.handle??tab.page.handle;
   const active=()=>ownsDetail(tab,ticket,id,d,review)&&(!!review||tab.page.handle===handle);
   if(d.flight){
    // A background prefetch does not mark the card loading; a timeline tab waiting on it does.
    const waiting=needsTimeline&&!d.timeline&&!d.loading;if(waiting)d.loading=true;changed();await d.flight;if(waiting)d.loading=false;
    if(active()&&current()===tab&&!d.error&&(!d.complete||['timeline','events','builds','analysis'].includes(d.section)&&!d.timeline))return detail(id,d.section);if(waiting&&active())changed();return;
   }
   d.loading=true;d.error='';changed();let finish;d.flight=new Promise(resolve=>finish=resolve);
   try{
    if(!d.complete){
     const result=await request('detail',{handle,id});if(!active())return;d.game=result.game;d.notice=result.notice||'';d.complete=true;
     if(!review){tab.page.games=tab.page.games.map(g=>g.id===id?result.game:g);recalculate(tab);analysisChanged=true;}
    }
    if(['timeline','events','builds','analysis'].includes(d.section)&&!d.timeline){
     const result=await request('timeline',{handle,id});if(!active())return;
     if(review&&timelineSize(result.timeline)>timelineLimit)throw Error('单局时间线超出内存上限');
     if(!review)keepTimeline(tab,id,result.timeline);
     d.timeline=result.timeline;d.notice=result.notice||d.notice;
     if(!review){recalculate(tab);analysisChanged=true;}
    }
   }catch(error){if(active())d.error=message(error);}finally{delete d.flight;d.loading=false;finish();if(active()){changed();prefetchTimeline(tab,id,d);}}
 }
 function finishCollection(tab,run,accept){
  if(!alive(tab,run.ticket)||collections.get(tab)!==run)return;
  discardCollection(tab);
  if(!accept){tab.collectionResult=run.previousSummary;onChange({type:'loading',tabId:tab.id});return;}
  if(run.page!==tab.page){
   if(run.fromStart){clearReview();cancelReplay(tab);}
   // Detail requests can update the visible page while a later page is
   // pending. For an active review, only the saved detail belongs to the list.
   const games=run.page.games.map(game=>{
    const review=reviewFor(tab,game.id),detail=review?priorReviewDetails.get(review):tab.details[game.id];
    return detail?.complete?detail.game:game;
   });
   if(run.fromStart){
    tab.ticket++;
    const details={},timelines={};
    for(const game of games){
     const detail=tab.details[game.id],timeline=tab.timelines?.[game.id];
     if(detail){
      const {flight,...settled}=detail;
      details[game.id]={...settled,game,loading:false};
     }
     if(timeline)timelines[game.id]=timeline;
    }
    tab.details=details;tab.timelines=timelines;
    tab.options={...tab.options,handle:run.page.handle};
    tab.analysisLoading=false;tab.analysisError='';tab.challengesLoading=false;
   }
   tab.page={...run.page,games};
   recalculate(tab);
  }
  if(run.filtered)tab.collectionResult={scanned:run.scanned,matched:run.page.games.length,limit:500};
  onChange({type:'loading',tabId:tab.id});
 }
 async function collect({champion,position,expectedCount=500,useFilters=false,scanFromStart=false}={}){
   const tab=current();if(!tab?.page||tab.loading||tab.page.games.length>=500&&!scanFromStart)return;
   reviewRequest=null;
   const explicit={champion:Number(champion)||null,position:String(position??'').trim().toUpperCase()};
   for(const [key,value] of Object.entries({champion,position})){
    if(value===undefined)continue;
    if(explicit[key])tab.filter[key]=explicit[key];
    else delete tab.filter[key];
   }
   const expected=Math.min(500,Math.max(1,Number(expectedCount)||500));
   if(champion!==undefined||position!==undefined)recalculate(tab);
   const selectedFilter=useFilters?{...tab.filter}:explicit;
   selectedFilter.advanced=compileHistoryFilter(selectedFilter.advanced);
   const run={ticket:tab.ticket,page:scanFromStart?{...tab.page,games:[],hasMore:true,start:0}:tab.page,scanned:0,
    filtered:useFilters,fromStart:scanFromStart,previousSummary:tab.collectionResult};
   const options={...tab.options};
   // Scanning with the visible page's handle would evict its authorized game
   // IDs at the service's per-handle limit, even if the scan were cancelled.
   if(scanFromStart)delete options.handle;
   const enough=()=>filterMatches(run.page.games,selectedFilter).length>=expected;
   const owns=()=>alive(tab,run.ticket)&&collections.get(tab)===run;
   collections.set(tab,run);tab.collecting=true;tab.loading=true;tab.error='';tab.collectionResult=useFilters?{scanned:0,matched:0,limit:500}:null;onChange({type:'loading',tabId:tab.id});
   let start=scanFromStart?0:run.page.start+run.page.count,completed=false;
   try{
    for(let n=0;n<50&&owns()&&run.page.hasMore&&!enough()&&run.scanned<500;n++){
     const count=Math.min(20,500-run.page.games.length,500-run.scanned);
     if(!count)break;
     const result=await request('page',{...options,start,count});if(!owns())return;
     if(result.session&&state.session&&result.session!==state.session){clear();return;}
     if(scanFromStart)options.handle=result.handle;
     run.scanned+=result.games.length;
     const incoming=useFilters?filterMatches(result.games,selectedFilter):result.games;
     const games=[...new Map([...run.page.games,...incoming].map(game=>[game.id,game])).values()].slice(0,useFilters?expected:500);
     run.page={...result,games};start+=count;
     tab.collectionProgress=games.length;
     if(useFilters)tab.collectionResult={scanned:run.scanned,matched:games.length,limit:500};
     onChange({type:'collection-progress',tabId:tab.id,loaded:games.length,scanned:run.scanned,filtered:useFilters});
    }
    completed=true;
   }catch(error){if(owns())tab.error=message(error);}
   finally{finishCollection(tab,run,!scanFromStart||completed);}
 }
 async function replay(id,action){
  const tab=current(),d=tab?.details[id];if(!tab?.page||!d)return;
  const key=String(id),ticket=tab.ticket,handle=reviewFor(tab,id)?.handle??tab.page.handle,run={timer:null,detail:d,action};
  const dispatch=replayKey(tab,id,handle);
  if(!dispatches.has(tab))dispatches.set(tab,new Map());
  const pendingActions=dispatches.get(tab),prior=pendingActions.get(dispatch);
  // A read-only status check can yield to an explicit action. Never dispatch
  // a second download or launch while the first IPC is still pending.
  if(prior&&(prior.action!=='status'||action==='status'))return false;
  pendingActions.set(dispatch,run);
  const changed=()=>onChange({type:'replay',tabId:tab.id,id});
  cancelReplay(tab,key);
  if(!replayTimers.has(tab))replayTimers.set(tab,new Map());
  replayTimers.get(tab).set(key,run);
  const active=()=>alive(tab,ticket)&&replayTimers.get(tab)?.get(key)===run;
  const polling=state=>['checking','download','downloading'].includes(state);
  setReplayPending(d,run);d.replayError='';changed();
  try{
   const value=await request('replay',{handle,id,action});if(!active())return;
   d.replay=value;
   if(polling(value.state)){
    let reads=0,pending=false;
    run.timer=setTimer(async()=>{
     if(pending||!active())return;
     pending=true;
     try{
      const next=await request('replay-status',{handle,id});if(!active())return;
      reads++;
      const paused=reads>=120&&polling(next.state);
      d.replay=paused?{...next,pollingPaused:true}:next;
      if(paused||!polling(next.state))cancelReplay(tab,key);
      changed();
     }catch(error){
      if(active()){d.replayError=message(error);cancelReplay(tab,key);changed();}
     }finally{pending=false;}
    },2000);
    run.timer?.unref?.();
   }
  }catch(error){if(active())d.replayError=message(error);}
  finally{
   if(pendingActions.get(dispatch)===run){
    pendingActions.delete(dispatch);
    // A review may have mounted a separate card for the same replay during dispatch.
    const visible=alive(tab,ticket)&&tab.details[id]?.replayPending&&(reviewFor(tab,id)?.handle??tab.page?.handle)===handle;
    if(visible)setReplayPending(tab.details[id],null);
    if(active()){
     setReplayPending(d,null);
     if(run.timer===null)cancelReplay(tab,key);
     changed();
    }else if(visible)changed();
   }
  }
 }
 async function loadAnalysisDetails(limit=20){
  const tab=current();if(!tab?.page||tab.loading||tab.analysisLoading)return;
  const ticket=tab.ticket,handle=tab.page.handle;
  tab.analysisLoading=true;tab.analysisError='';tab.timelines||={};onChange({type:'analysis',tabId:tab.id});
  let unpainted=0,dirty=false,paintedFirstSample=false;
  try{
   for(const game of filterMatches(tab.page.games,tab.filter).slice(0,Math.min(50,limit))){
    if(!alive(tab,ticket))return;
    if(tab.timelines[game.id])continue;
    try{
     const {timeline}=await request('timeline',{handle,id:game.id});
     if(!alive(tab,ticket))return;
     keepTimeline(tab,game.id,timeline);
     dirty=true;
    }catch(error){
     if(!alive(tab,ticket))return;
     tab.analysisError=message(error);
    }
    if(!alive(tab,ticket))return;
    if(++unpainted===4||dirty&&!paintedFirstSample){
     unpainted=0;
     if(dirty){recalculate(tab);dirty=false;paintedFirstSample=true;}
     onChange({type:'analysis',tabId:tab.id});
    }
   }
  }finally{
   if(alive(tab,ticket)){
    if(dirty)recalculate(tab);
    tab.analysisLoading=false;onChange({type:'analysis',tabId:tab.id});
   }
  }
 }
 async function challenges(){const tab=current();if(!tab?.page||tab.challengesLoading)return;const ticket=tab.ticket;tab.challengesLoading=true;onChange({type:'challenges',tabId:tab.id});try{const value=await request('challenges',{handle:tab.page.handle});if(alive(tab,ticket)){tab.challenges=value;tab.challengesError='';}}catch(error){if(alive(tab,ticket))tab.challengesError=message(error);}finally{if(alive(tab,ticket)){tab.challengesLoading=false;onChange({type:'challenges',tabId:tab.id});}}}
 function resetAccountSearch(){autoSession='';searchTicket++;state.query='';state.error='';state.searchResults=[];state.searching=false;}
 function clear(){clearReview();for(const tab of state.tabs){discardCollection(tab);tab.ticket++;cancelReplay(tab);}state.tabs=[];state.current=null;state.session='';resetAccountSearch();onChange({type:'account-reset'});}
 function observeClient(client){
  if(!client?.connected){
   if(observedConnected||state.tabs.length||state.searching||state.searchResults.length)clear();
   observedConnected=false;observedName='';observedSession='';return;
  }
  const name=client.playerName||'',session=typeof client.historySession==='string'?client.historySession:observedSession;
  if(name&&observedName&&name!==observedName||observedSession&&session!==observedSession)clear();
  observedConnected=true;if(name)observedName=name;observedSession=session;
 }
 async function openOwnGame(id){
  if(!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('对局编号不正确');
  clearReview();
  const existing=state.tabs.find(tab=>!tab.options.query&&!tab.options.puuid&&!tab.options.server);
  // Both operations select the tab and register its page synchronously.
  // The optional profile may still be loading when the review is ready.
  if(existing){selectTab(existing.id);void load(existing,{source:'auto',server:'',handle:undefined,start:0});}
  else void open({source:'auto',server:''});
  const review=beginReview(),tab=review.tab;
  await pageLoads.get(tab);
  if(!ownsReview(review)||!tab.page||tab.error)return;
  tab.filter={excludePve:true};recalculate(tab);
  if(!tab.page.games.some(game=>game.id===Number(id))){tab.error='本局战绩尚未同步，请稍后刷新';onChange({type:'loading',tabId:tab.id});return;}
  await detail(Number(id),'summary');
 }
 function autoLoadOwn(client,summary){
  observeClient({...client,historySession:summary?.session||''});
  // The summary session is published only after the client confirmed the
  // account, so it is a safe point to read a page. The list must not wait for
  // the bounded usage scan to finish: that scan reads hundreds of games in the
  // background while the visible list needs a single page.
  if(!client?.connected||!summary?.session||!['loading','ready','partial'].includes(summary.status)||autoSession===summary.session)return Promise.resolve();
  autoSession=summary.session;
  if(state.tabs.some(tab=>!tab.options.query&&!tab.options.puuid&&!tab.options.server))return Promise.resolve();
  // A loading/cached summary can still carry yesterday's source. It is not
  // an explicit user policy and must not disable a working fallback today.
  const source=state.source==='auto'&&summary.status!=='loading'&&!summary.cached?summary.source||'auto':state.source;
  return open({source,server:'',background:true});
 }
  return {state,current,open,openOwnGame,search,load,close,detail,beginReview,ownsReview,showReview,clearReview,collect,replay,loadAnalysisDetails,challenges,clear,observeClient,autoLoadOwn,cancelSearch:()=>{searchTicket++;state.searching=false;state.searchResults=[];onChange();},select:id=>{if(state.current!==id)clearReview();selectTab(id);onChange();},stop:()=>{const tab=current(),run=collections.get(tab);if(run)finishCollection(tab,run,!run.fromStart);},filter:(key,value)=>{reviewRequest=null;const tab=current();if(tab){tab.filter={...tab.filter,[key]:value};recalculate(tab);onChange();}},visible:()=>{const tab=current();return filterMatches(tab?.page?.games||[],tab?.filter);}};
}
