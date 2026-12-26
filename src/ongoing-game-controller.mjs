import {normalizeOngoingSettings} from './core/ongoing-game.mjs';
import {ongoingRoster} from './core/ongoing-game.mjs';
import {inferHistoricalPairs} from './core/akari/bridge.mjs';

export function createOngoingGameController({request,analyze,teamAnalyze,infer,compact=timeline=>timeline,onChange=()=>{},settings={},setTimer=setInterval,clearTimer=clearInterval}){
 const state={roster:null,players:{},settings:normalizeOngoingSettings(settings),loading:false,error:'',draft:false,notes:{},met:{},groups:[],teamAnalysis:{}};
 let generation=0,rosterTicket=0,timer=null,active=false,rosterPending=null,timelineBytes=0,loadingPlayers=0,ranksPending=0,backgroundRunning=0,pagesRunning=0,sampleRevision=0,observedSession='',observedAccount='',observedName='',paintedLoading=false;const visited=new Map(),flights=new Map(),playerQueue=[],backgroundQueue=[],sharedTimelines=new Map();
 let gamesRevision=0,lastInferredRevision=-1,lastInferredScope='',lastInferredThreshold;
 let forcedRefresh=null,clientDisconnected=false,accountRevoked=false;
 const message=error=>String(error?.message||'读取未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
 // Everything a card shows from the roster itself; used to skip no-op repaints.
 // group drives the Arena subteam sections, role the position cells and level
 // the avatar badge, so a later snapshot that fills them must still repaint.
 const rosterIdentity=roster=>roster?JSON.stringify([roster.key,roster.phase,roster.queue,roster.mode,(roster.players||[]).map(p=>[p.key,p.name,p.team,p.champion,p.locked,p.position,p.hidden,p.spells,p.group,p.role,p.level,p.self])]):'';
 const current=(epoch,key,entry)=>epoch===generation&&state.roster?.key===key&&(!entry||state.players[entry.memberKey]===entry);
 function drainPlayers(){while(playerQueue.length){const next=playerQueue[0];if(!next.valid()){playerQueue.shift().resolve(false);continue;}if(loadingPlayers>=state.settings.concurrency)break;loadingPlayers++;playerQueue.shift().resolve(true);}drainBackground();}
 const acquirePlayer=valid=>new Promise(resolve=>{playerQueue.push({resolve,valid});drainPlayers();});
 // Deeper history pages and detailed samples take about 1-2 s each (up to 20
 // samples per player), so a player slot covers only the first page; the rank
 // is read beside the next player's page instead of holding the slot.
 // The rest shares one background queue across players: deeper pages first,
 // then every player's first sample, then every second sample, and so on. While
 // a first page or rank is still loading, one background read runs so they keep
 // the request slots; afterwards three run (the measured fastest backend
 // concurrency). Deeper pages take 2-8 s and hold at most one of those slots,
 // so samples never stall behind them. The service runs these reads at low
 // priority, so a page the user opens starts next. A game in several histories
 // (premades, a simulated match) is read once.
 function drainBackground(){
  for(let i=backgroundQueue.length-1;i>=0;i--)if(!backgroundQueue[i].valid())backgroundQueue.splice(i,1)[0].resolve(false);
  while(backgroundRunning<(loadingPlayers||playerQueue.length||ranksPending?1:3)){
   let best=-1;for(let i=0;i<backgroundQueue.length;i++){const item=backgroundQueue[i];if(item.rank<0&&pagesRunning)continue;if(best<0||item.rank<backgroundQueue[best].rank)best=i;}
   if(best<0)break;const item=backgroundQueue.splice(best,1)[0];backgroundRunning++;if(item.rank<0)pagesRunning++;item.resolve(true);
  }
 }
 async function background(rank,valid,run){
  if(!await new Promise(resolve=>{backgroundQueue.push({rank,resolve,valid});drainBackground();}))return null;
  try{return valid()?await run():null;}finally{backgroundRunning--;if(rank<0)pagesRunning--;drainBackground();}
 }
 function resetSamples(){
  sampleRevision++;
  for(const shared of sharedTimelines.values())shared.waiters=null;
  sharedTimelines.clear();timelineBytes=0;
 }
 function sampleTimeline(game,handle,rank,valid){
  const id=game.historyKey||String(game.id),known=sharedTimelines.get(id);
  if(known?.result)return known.result;
  if(known?.waiters?.some(test=>test())){known.waiters.push(valid);return known.flight;}
  if(known)known.waiters=null;
  const revision=sampleRevision,shared={waiters:[valid]};
  sharedTimelines.set(id,shared);
  const owned=()=>sampleRevision===revision&&sharedTimelines.get(id)===shared&&shared.waiters?.some(test=>test());
  shared.flight=background(rank,owned,async()=>{
   const result=await request('timeline',{handle,id:game.id,compact:true,background:true});
   // A single-player reload replaces that entry, but another player's waiter
   // may still need this in-flight sample. Only current waiters consume it.
   if(!owned())return null;
   const timeline=compact(result.timeline),bytes=JSON.stringify(timeline).length*2;
   if(timelineBytes+bytes>48_000_000)return {exceeded:true};
   shared.bytes=bytes;
   timelineBytes+=bytes;return {timeline,notice:result.notice||''};
  });
  // A skipped or failed read is not kept, so another player can still read it.
  const settle=value=>{
   shared.waiters=null;
   shared.flight=null;
   if(sharedTimelines.get(id)!==shared)return;
   if(value?.timeline)shared.result=value;
   else sharedTimelines.delete(id);
  };
  shared.flight.then(settle,()=>settle());
  return shared.flight;
 }
 function clearPersonal(){state.notes={};state.met={};visited.clear();}
 function resetPlayers(){
  resetSamples();flights.clear();state.players={};state.groups=[];state.teamAnalysis={};gamesRevision++;lastInferredScope='';drainPlayers();
 }
 const groupIdentity=groups=>JSON.stringify(groups.map(({players,count})=>[players,count]));
 function recalculate(){
  const roster=state.roster,threshold=state.settings.threshold;if(!roster)return;
  const teams=Object.entries(roster.teams);
  let groupKeys;
  const rosterScope=JSON.stringify([teams,roster.players.map(p=>[p.key,p.puuid||'',!!p.hidden])]);
  if(gamesRevision!==lastInferredRevision||rosterScope!==lastInferredScope||threshold!==lastInferredThreshold){
   const games=[],previous=state.groups;
   for(const entry of Object.values(state.players))if(entry.page?.games)games.push(...entry.page.games);
   state.groups=infer?teams.flatMap(([,keys])=>{
    const visible=roster.players.filter(p=>keys.includes(p.key)&&p.puuid&&!p.hidden).map(p=>p.puuid);
    return visible.length<=10?infer(games,visible,threshold):inferHistoricalPairs(games,visible,threshold);
   }).map(group=>({...group,count:Number.isFinite(group.times)?group.times:group.count,inferred:true})):[];
   // Any history can change another team's badges and sort order, including removal of a group.
   if(groupIdentity(previous)!==groupIdentity(state.groups)){
    const affected=new Set([...previous,...state.groups].flatMap(group=>group.players));
    groupKeys=roster.players.filter(p=>affected.has(p.puuid)).map(p=>p.key);
   }
   lastInferredRevision=gamesRevision;lastInferredScope=rosterScope;lastInferredThreshold=threshold;
  }
  state.teamAnalysis=Object.fromEntries(teams.map(([team,keys])=>[team,teamAnalyze?teamAnalyze(keys.map(key=>state.players[key]?.analysis).filter(Boolean)):null]));
  return groupKeys;
 }
 function remember(roster){
  if(roster.phase!=='in-game'||!roster.gameId)return;
  const self=roster.players.find(p=>p.self);
  for(const p of roster.players){
   if(!p.puuid||p.self||p.hidden)continue;
   const round=roster.session+':'+roster.gameId+':'+p.puuid,previous=visited.get(round);
   if(previous==='ally'||previous==='enemy')continue;
   const arena=roster.mode==='CHERRY'||p.team==='TEAM-ALL';
   const known=!!self&&(!arena||Number.isSafeInteger(self.group)&&self.group>0&&Number.isSafeInteger(p.group)&&p.group>0);
   const relation=known?((arena?p.group===self.group:p.team===self.team)?'ally':'enemy'):'unknown';
   if(previous===relation)continue;
   visited.set(round,relation);
   let counts=state.met[p.puuid];
   if(previous==='unknown'){
    if(!counts?.unknown)continue;
    counts.unknown--;
   }else{
    counts??={count:0,ally:0,enemy:0,unknown:0};
    counts.count++;
   }
   counts[relation]++;
   state.met[p.puuid]=counts;
  }
  while(visited.size>1500)visited.delete(visited.keys().next().value);
  const ids=Object.keys(state.met);for(const id of ids.slice(0,Math.max(0,ids.length-300)))delete state.met[id];
 }
 async function loadPlayer(member,{force=false}={}){
  if(!member?.puuid||member.hidden)return;
  const roster=state.roster,epoch=generation,sampling=sampleRevision,key=roster?.key;if(!key)return;
  const old=state.players[member.key];if(!force&&(old?.loading||old?.page&&!old?.cancelled))return flights.get(member.key);
  const entry={memberKey:member.key,page:force?null:old?.page||null,profile:force?null:old?.profile||null,analysis:force?null:old?.analysis||null,loading:true,error:'',notice:'',loadedDetails:0};
  const changed=(stage,team=false)=>{
   const groupKeys=team?recalculate():undefined;
   onChange({type:'player',key:member.key,stage,team,groupKeys});
  };
  state.players[member.key]=entry;gamesRevision++;changed('loading');
   const task=(async()=>{const acquired=await acquirePlayer(()=>current(epoch,key,entry));if(!acquired)return;let holding=true;const release=()=>{if(!holding)return;holding=false;loadingPlayers--;drainPlayers();};try{
   const limit=Math.min(state.settings.count,Math.max(1,Math.floor(2000/Math.max(1,roster.players.length)))),count=Math.min(20,limit);
   const base={puuid:member.puuid,source:state.settings.source,server:roster.server||'',...(state.draft?{}:{rosterKey:key}),...(state.settings.tag==='current'&&Number.isInteger(roster.queue)&&roster.queue>0?{queue:roster.queue}:{})};
   const inScope=games=>base.queue?games.filter(game=>game.queue===base.queue):games;
   // batch: read the roster's first pages from the backend, which answers
   // several players at once; the client route serves them one at a time.
   let page=await request('page',{...base,count,start:0,batch:true});if(!current(epoch,key,entry))return;
   const scoped=(rows,server)=>inScope(rows).map(game=>({...game,server,historyKey:`${server}:${game.id}`}));
   let games=scoped(page.games,page.server||roster.server||'');entry.page={...page,games};gamesRevision++;entry.notice=page.notice||'';entry.analysis=analyze(games);changed('page',true);
   const handle=page.handle,valid=()=>current(epoch,key,entry),sampleValid=()=>sampling===sampleRevision&&valid(),note=text=>{if(text&&!entry.notice.includes(text))entry.notice+=(entry.notice?'；':'')+text;};
   ranksPending++;release();
   try{const profile=await request('profile',{handle});if(!valid())return;entry.profile=profile;}catch(error){if(!valid())return;note(message(error));}
   finally{ranksPending--;drainBackground();}
   entry.loading=false;
   const max=Math.min(state.settings.details,limit),timelines={},sampled=new Set();let unpainted=0,pending=0,exceeded=false;
   entry.detailsLoading=page.hasMore&&count<limit||games.length>0&&max>0;changed('profile');
   // Repaint every four samples; one arrives roughly every second.
   const sample=(game,rank)=>{sampled.add(game.id);pending++;return (async()=>{
    try{
     const result=await sampleTimeline(game,handle,rank,sampleValid);
     if(!result||!sampleValid())return;
     if(result.exceeded){if(!exceeded){exceeded=true;note('时间线已达到本次内存上限');}return;}
     note(result.notice);timelines[game.id]=result.timeline;entry.loadedDetails++;unpainted++;
    }catch(error){if(sampleValid())entry.detailsError=message(error);}
    finally{pending--;if(sampleValid()&&unpainted&&(unpainted>=4||!pending)){unpainted=0;entry.analysis=analyze(games,{timelines});changed('samples',true);}}
   })();};
   const wave=()=>sampleValid()?Promise.all(games.slice(0,max).map((game,rank)=>sampled.has(game.id)?null:sample(game,rank))):null;
   const deeper=(async()=>{
    for(let start=count;start<limit&&page.hasMore;){
     const size=Math.min(100,limit-start),next=await background(-1,sampleValid,()=>request('page',{...base,handle,count:size,start,background:true}));if(!next||!sampleValid())return;
     page=next;start+=size;games=[...new Map([...games,...scoped(page.games,page.server||roster.server||'')].map(g=>[g.id,g])).values()].slice(0,limit);entry.page={...page,games};gamesRevision++;entry.analysis=analyze(games,{timelines});changed('samples',true);
    }
   })().catch(error=>{if(valid())note(message(error));});
   // Samples from the first page start at once; a short first page (other
   // queues filtered out) continues with the deeper games once they arrive.
   await Promise.all([wave(),deeper.then(wave)]);
  }catch(error){if(current(epoch,key,entry)){entry.error=message(error);}}
   finally{release();if(current(epoch,key,entry)){entry.loading=false;entry.detailsLoading=false;changed('settled',true);}}})();
  flights.set(member.key,task);try{await task;}finally{if(flights.get(member.key)===task)flights.delete(member.key);}
 }
 async function loadMembers({force=false}={}){
   const roster=state.roster;if(!roster||!state.settings.enabled)return;const pending=roster.players.filter(p=>p.puuid&&!p.hidden&&(force||!state.players[p.key]||state.players[p.key].cancelled));
   await Promise.all(pending.map(member=>loadPlayer(member,{force})));
 }
 async function refresh({force=false,background=false}={}){
  if(!state.settings.enabled||(!force&&forcedRefresh))return;
  if(!state.draft&&(clientDisconnected||accountRevoked))return;
  const owner=force?forcedRefresh={}:null;
  try{
   if(force){rosterPending=null;resetSamples();}
   if(state.draft){await loadMembers({force});return;}
   // A forced refresh owns its replacement samples through the last timeline.
   await refreshRoster({force,background});
  }finally{if(owner&&forcedRefresh===owner)forcedRefresh=null;}
 }
 async function refreshRoster({force,background}){
  const ticket=++rosterTicket,epoch=generation;
  // A background tick must not repaint an unchanged page: that would drop the
  // open hover detail, the rail scroll position and keyboard focus every few
  // seconds while players and matches keep loading.
  const quiet=background&&!force,previous=state.roster;
  if(!quiet){state.loading=true;state.error='';paintedLoading=true;onChange({type:'roster'});}
  try{const roster=await request('roster',{});if(ticket!==rosterTicket||epoch!==generation)return;
    const accountChanged=observedSession&&roster.session&&observedSession!==roster.session;
    if(accountChanged)clearPersonal();if(roster.session)observedSession=roster.session;
    if(accountChanged||roster.key!==state.roster?.key){generation++;resetPlayers();}
  state.roster=roster;remember(roster);state.loading=false;
    // A quiet tick must still repaint when the page is currently painted in the
    // loading state (a foreground refresh can be superseded by a tick) and must
    // clear a stale failure message, otherwise the page would keep claiming an
    // error or a load that is already resolved.
    const recovered=!!state.error;if(recovered)state.error='';
    if(accountChanged||!quiet||recovered||paintedLoading||!previous||rosterIdentity(previous)!==rosterIdentity(roster)){paintedLoading=false;onChange({type:accountChanged?'account-reset':'roster'});}
    if(roster.phase==='lobby'&&!state.settings.lobby)return;const work=loadMembers({force});if(quiet)work.catch(()=>{});else await work;
   }catch(error){
    if(ticket!==rosterTicket||epoch!==generation)return;
    const errorMessage=message(error),accountChanged=/账号|会话|登录|连接客户端/.test(errorMessage);
    if(accountChanged){clearPersonal();observedSession='';state.roster=null;generation++;resetPlayers();}
    state.error=errorMessage;state.loading=false;paintedLoading=false;
    onChange({type:accountChanged?'account-reset':'roster'});
   }
 }
 function stop(){
  active=false;generation++;rosterTicket++;rosterPending=null;forcedRefresh=null;state.loading=false;resetSamples();flights.clear();
  for(const entry of Object.values(state.players)){entry.cancelled||=entry.loading||entry.detailsLoading;entry.loading=false;entry.detailsLoading=false;}
  drainPlayers();if(timer!==null){clearTimer(timer);timer=null;}paintedLoading=false;onChange();
 }
 function start(){
  if(active||!state.settings.enabled)return;
  active=true;
  if(state.draft){loadMembers().catch(()=>{});return;}
  const poll=async()=>{
   if(rosterPending||forcedRefresh||state.draft||!active)return;
   const owner=rosterPending={};
   try{await refresh({background:true});}finally{if(rosterPending===owner)rosterPending=null;}
  };
  poll().catch(()=>{});timer=setTimer(()=>poll().catch(()=>{}),5000);
 }
 function clear(change){
  const resumePolling=active&&state.draft;
  generation++;rosterTicket++;rosterPending=null;forcedRefresh=null;state.roster=null;state.draft=false;state.loading=false;state.error='';
  resetPlayers();paintedLoading=false;onChange(change);
  if(resumePolling&&active&&timer===null){active=false;start();}
 }
 function observeClient(client){
  if(client?.connected===false){
   const invalidate=!clientDisconnected||state.roster||Object.keys(state.notes).length;
   clientDisconnected=true;observedName='';observedSession='';
   accountRevoked||=!!observedAccount;observedAccount='';
   if(invalidate){clearPersonal();clear({type:'account-reset'});}
   return;
  }
  if(!client?.connected)return;
  clientDisconnected=false;
  const name=client.playerName||'',account=typeof client.historySession==='string'?client.historySession:observedAccount;
  if(account)accountRevoked=false;
  if(observedAccount&&account!==observedAccount||name&&observedName&&name!==observedName){
   accountRevoked=!account;
   clearPersonal();observedSession='';clear({type:'account-reset'});
  }
  if(name)observedName=name;
  observedAccount=account;
 }
 async function configure(change){const previous=state.settings;state.settings=normalizeOngoingSettings({...previous,...change});
  if(previous.threshold!==state.settings.threshold)gamesRevision++;
  const reload=['enabled','count','details','source','tag','lobby'].some(key=>previous[key]!==state.settings[key]);
  if(!reload){drainPlayers();recalculate();onChange();return;}
  if(!state.settings.enabled){stop();clear();state.draft=false;return;}if(state.draft&&state.roster){generation++;resetPlayers();onChange();await loadMembers();return;}clear();if(active)await refresh();
 }
 async function setDraft(game){stop();clear();state.draft=true;
  const own={puuid:game.self?.puuid||''},teamOne=game.participants.filter(p=>p.team==='TEAM-100'),teamTwo=game.participants.filter(p=>p.team!=='TEAM-100');
  const raw=p=>{
   const group=game.mode==='CHERRY'&&/^CHERRY-[1-9]\d*$/.test(p.team||'')?Number(p.team.slice(7)):null;
   return {puuid:p.puuid,gameName:p.name,championId:p.champion,selectedPosition:p.position,spell1Id:p.spells?.[0],spell2Id:p.spells?.[1],...(Number.isSafeInteger(group)?{teamParticipantId:group}:{})};
  };
  state.roster=ongoingRoster({phase:'InProgress',own,game:{map:{id:game.map,gameMode:game.mode},gameData:{gameId:game.id,queue:{id:game.queue,gameMode:game.mode},teamOne:teamOne.map(raw),teamTwo:teamTwo.map(raw)}}},'historical-draft');state.roster.phase='draft';state.roster.server=game.server||'';onChange();await loadMembers();
 }
 async function exitDraft(){stop();state.draft=false;clear();start();}
 function reloadPlayer(key){
  const entry=state.players[key],member=state.roster?.players.find(p=>p.key===key);
  if(!state.settings.enabled||!member?.puuid||member.hidden)return;
  const max=state.settings.details;
  for(const game of entry?.page?.games.slice(0,max)||[]){
   const id=game.historyKey||String(game.id),shared=sharedTimelines.get(id);
   if(shared?.result){sharedTimelines.delete(id);timelineBytes-=shared.bytes;}
  }
  return loadPlayer(member,{force:true});
 }
 return {state,refresh,start,stop,clear,observeClient,configure,setDraft,exitDraft,reloadPlayer,note:(key,value)=>{const member=state.roster?.players.find(p=>p.key===key);if(!member?.puuid)return;const clean=String(value||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200);if(clean)state.notes[member.puuid]=clean;else delete state.notes[member.puuid];const ids=Object.keys(state.notes);for(const id of ids.slice(0,Math.max(0,ids.length-300)))delete state.notes[id];onChange();}};
}
