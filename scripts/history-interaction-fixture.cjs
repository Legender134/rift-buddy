// Synthetic public postgame data only: no account records or client writes.
const assert=require('node:assert/strict');
// Real backend kill events carry per-source damage rows; the events tab renders them as tables.
const damage=(seed,count)=>Array.from({length:count},(_,index)=>({participantId:index%3===0?0:(seed+index)%10+1,type:index%3===0?'TOWER':'OTHER',name:index%3===0?'Turret':'',basic:index%4===0,spellSlot:index%4,physicalDamage:120+index*37,magicDamage:80+index*23,trueDamage:index*7}));
exports.timeline=()=>({frames:Array.from({length:36},(_,minute)=>({
 timestamp:minute*60000,
 participantFrames:Object.fromEntries(Array.from({length:10},(_,index)=>{const id=index+1;return [id,{participantId:id,totalGold:500+minute*310,currentGold:minute*50,minionsKilled:minute*5,jungleMinionsKilled:0,level:Math.min(18,1+Math.floor(minute/2)),xp:minute*400,position:{x:3000+index*500,y:4000+index*300},championStats:{health:1800,healthMax:2000,attackDamage:180,abilityPower:120,armor:80,magicResist:60},damageStats:{totalDamageDoneToChampions:minute*600,totalDamageTaken:minute*500}}];})),
 events:Array.from({length:18},(_,index)=>{const id=index%10+1,timestamp=minute*60000+index*2000;
  return index<8?{type:'ITEM_PURCHASED',timestamp,participantId:id,itemId:1001}:index<12?{type:'SKILL_LEVEL_UP',timestamp,participantId:id,skillSlot:minute%3+1,levelUpType:'NORMAL'}:index<15?{type:'WARD_PLACED',timestamp,creatorId:id,wardType:'YELLOW_TRINKET',position:{x:6000,y:7000}}:{type:'CHAMPION_KILL',timestamp,killerId:id,victimId:(id+4)%10+1,assistingParticipantIds:[(id+1)%10+1],position:{x:6000,y:7000},victimDamageReceived:damage(minute+index,12),victimDamageDealt:damage(minute+index+5,9)};
 }),
}))});

let heldTimeline=null,heldDetail=null;
const hold=()=>{const held={};held.ready=new Promise(resolve=>held.started=resolve);return held;};
exports.readDetail=game=>{if(heldDetail?.id!==game.gameId)return game;const held=heldDetail;heldDetail=null;held.started();return new Promise(resolve=>held.release=()=>resolve(game));};
exports.readTimeline=()=>{const value=exports.timeline();if(!heldTimeline)return value;const held=heldTimeline;heldTimeline=null;held.started();return new Promise(resolve=>held.release=()=>resolve(value));};

async function checkStatsComposition({main,js,until,click}){
 const debug=main.webContents.debugger,query='[data-history-match="1"] [data-chart-field="rawStatsQuery"]';
 await click('[data-id="1"][data-section="stats"]');await until(()=>js(`!!document.querySelector('${query}')`),'Statistics search missing');
 const checks=[['shang hai','伤害','totalDamageDealtToChampions'],['jing ji','经济','goldEarned'],['cheng shou shang hai','承受伤害','totalDamageTaken'],['dui ying xiong zao cheng de shang hai','对英雄造成的伤害','totalDamageDealtToChampions']];
 for(const [index,[pinyin,text,field]] of checks.entries()){
  const id=5+index,detail=hold(),timeline=hold();detail.id=id;heldDetail=detail;heldTimeline=timeline;
  await click(`[data-id="${id}"][data-section="toggle"]`);await detail.ready;
  await js(`(()=>{const el=document.querySelector('${query}');window.__statsInput=el;window.__statsTable=el.closest('.history-public-stats').querySelector('table');window.__statsEvents=[];for(const type of ['compositionstart','compositionend','input'])el.addEventListener(type,e=>window.__statsEvents.push([e.type,e.isComposing,el.value]));el.focus();el.select();return true;})()`);
  await debug.sendCommand('Input.imeSetComposition',{text:pinyin,selectionStart:pinyin.length,selectionEnd:pinyin.length});
  await until(()=>js(`window.__statsEvents.some(([type])=>type==='compositionstart')&&window.__statsInput.value===${JSON.stringify(pinyin)}`),'Chromium did not start composing '+text);
  detail.release();await timeline.ready;timeline.release();
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await js(`document.activeElement===window.__statsInput&&document.querySelector('${query}')===window.__statsInput&&window.__statsTable.isConnected`),true,'Background detail or timeline replaced the composing statistics field');
  await debug.sendCommand('Input.insertText',{text});
  await until(()=>js(`(()=>{const el=document.querySelector('${query}');return el===document.activeElement&&el.value===${JSON.stringify(text)}&&el.closest('.history-public-stats').querySelector('[data-public-stat="${field}"]')&&!document.querySelector('[data-history-match="${id}"] [role="status"]');})()`),'Chinese statistics result did not settle for '+text);
  const events=await js('window.__statsEvents');
  assert.equal(events.filter(([type])=>type==='compositionend').length,1,'Composition ended more than once: '+text);
 }
 await js(`(()=>{const input=document.querySelector('${query}');input.value='伤害';input.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
 await until(()=>js("document.querySelectorAll('[data-history-match=\"1\"] [data-public-stat]').length>10"),'Damage filter did not expose a scrollable table');
 const table=await js(`(async()=>{const card=document.querySelector('[data-history-match="1"]'),table=card.querySelector('.history-table-scroll'),select=card.querySelector('select[data-chart-field="rawStatsMetric"]');table.scrollLeft=100;table.scrollTop=100;const before=[table.scrollLeft,table.scrollTop];select.selectedIndex=select.selectedIndex===0?1:0;select.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,0));const next=card.parentElement?.querySelector('.history-table-scroll')||document.querySelector('[data-history-match="1"] .history-table-scroll');return {before,after:[next.scrollLeft,next.scrollTop],repainted:table!==next};})()`);
 assert.ok(table.before.every(value=>value>0),JSON.stringify(table));
 assert.equal(table.repainted,true);assert.deepEqual(table.after,table.before);
 // Force the overview tables to overflow at every supported runner window size.
 // The real section buttons, card replacement and table nodes handle the state.
 const style=await main.webContents.insertCSS('[data-history-match="1"] .history-team-scroll{width:420px;max-height:115px}');
 const section=async value=>{
  await click(`[data-id="1"][data-section="${value}"]`);
  await until(()=>js(`!!document.querySelector('#history-tab-1-${value}[aria-selected="true"]')`),'History section did not switch: '+value);
 };
 const offsets=positions=>js(`[...document.querySelectorAll('[data-history-match="1"] .history-table-scroll')].map((node,index)=>{const value=${JSON.stringify(positions||[])}[index];if(value)[node.scrollLeft,node.scrollTop]=value;return [node.scrollLeft,node.scrollTop];})`);
 let overview;
 try{
  await section('summary');
  const initial=await offsets();
  assert.ok(initial.length>=2&&initial.every(([left,top])=>left===0&&top===0),'Overview tables inherited the stats position');
  overview=await offsets([[30,40],[70,80]]);
  assert.ok(overview.slice(0,2).every(([left,top],i)=>Math.abs(left-30-40*i)<1&&Math.abs(top-40-40*i)<1),JSON.stringify(overview));
  await section('stats');assert.deepEqual(await offsets(),[table.before]);
  await section('summary');assert.deepEqual(await offsets(),overview);
  await section('stats');assert.deepEqual(await offsets(),[table.before]);
 }finally{await main.webContents.removeInsertedCSS(style);}
 return {chineseStatsQueries:checks.map(([,text])=>text),historyTableSections:{summary:overview,stats:table.before}};
}

async function checkSearchScroll({main,js,until}){
 const debug=main.webContents.debugger,modal='.history-search-results-modal',body=modal+' > .panel-body';
 main.setSize(1050,720);
 const keyboard=async(key,windowsVirtualKeyCode)=>{
  const event={key,code:key,windowsVirtualKeyCode};
  // Chromium activates a focused button on the Enter keypress (CR).
  await debug.sendCommand('Input.dispatchKeyEvent',key==='Enter'?{...event,type:'keyDown',text:'\r'}:{...event,type:'rawKeyDown'});
  await debug.sendCommand('Input.dispatchKeyEvent',{...event,type:'keyUp'});
 };
 const reached=[];
 for(const method of ['mouse','keyboard'])for(const result of [1,50]){
  await js(`(()=>{const el=document.querySelector('#history-query');el.value='结果候选';el.form.requestSubmit();return true;})()`);
  await until(()=>js(`document.querySelectorAll('${body} > button').length===50`),'Fifty isolated results did not appear');
  const selector=`${body} [data-puuid="fixture-search-player-${result}"]`;
  const bounds=await js(`(()=>{const body=document.querySelector('${body}'),r=body.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,scrollable:body.scrollHeight>body.clientHeight,top:document.querySelector('${modal} header').getBoundingClientRect().top};})()`);
  assert.equal(bounds.scrollable,true,'The results must scroll inside the dialog');
  if(method==='keyboard'){
   await js(`document.querySelector('${modal} [data-action="close"]').focus();true`);
   for(let index=0;index<result;index++)await keyboard('Tab',9);
   assert.equal(await js(`document.activeElement===document.querySelector('${selector}')`),true,'Tab did not reach result '+result);
  }else if(result===50){
   await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',x:bounds.x,y:bounds.y,deltaY:5000,deltaX:0});
  }
  if(result===50)await until(()=>js(`(()=>{const el=document.querySelector('${body}'),box=el.getBoundingClientRect(),last=document.querySelector('${selector}').getBoundingClientRect();return el.scrollTop>0&&last.top>=box.top-1&&last.bottom<=box.bottom+1;})()`),'The last result never entered the scrolling viewport via '+method);
  const target=await js(`(()=>{const button=document.querySelector('${selector}'),r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:button.contains(document.elementFromPoint(x,y)),top:document.querySelector('${modal} header').getBoundingClientRect().top};})()`);
  assert.equal(target.hit,true,'Result is not visible: '+result);assert.equal(target.top,bounds.top,'Header moved with the result list');
  if(method==='keyboard')await keyboard('Enter',13);
  else for(const type of ['mousePressed','mouseReleased'])await debug.sendCommand('Input.dispatchMouseEvent',{type,x:target.x,y:target.y,button:'left',clickCount:1});
  await until(()=>js(`!document.querySelector('${modal}')&&document.querySelector('.history-profile-identity h2')?.textContent===${JSON.stringify('结果候选'+result+'#TEST')}`),'Unable to select result '+result+' via '+method);
  reached.push({method,result});
 }
 return reached;
}
exports.measure=async({main,js,until,click})=>{
 const elapsed=[];
 const measure=async(id,section)=>{
  const selector=`[data-action="history-detail"][data-id="${id}"][data-section="${section}"]`;
   const timing=await js(`(async()=>{const start=performance.now();document.querySelector(${JSON.stringify(selector)}).click();const handlerMs=performance.now()-start;await new Promise(resolve=>setTimeout(resolve,0));return {handlerMs,settledMs:performance.now()-start};})()`);
  await until(()=>js(`!!document.querySelector('#history-tab-${id}-${section}[aria-selected="true"]')&&!document.querySelector('[data-history-match="${id}"] [role="status"]')`),'Detail tab failed to settle: '+section);
   elapsed.push({id,section,handlerMs:Math.round(timing.handlerMs*10)/10,settledMs:Math.round(timing.settledMs*10)/10});
 };
 const held=hold();heldTimeline=held;
 await click('[data-action=history-detail][data-id="1"][data-section=toggle]');
 await until(()=>js('!!document.querySelector("#history-tab-1-summary")&&!document.querySelector(".history-details [role=status]")'),'Initial detail failed');
 await held.ready;
 await js(`(()=>{window.__historySummaryBefore=document.querySelector('.history-summary');const detail=[...document.querySelectorAll('.history-summary details')].find(d=>d.querySelector('summary').textContent==='近期共同对局');detail.open=true;detail.querySelector('summary').focus();const full=document.querySelector('.history-full-analysis');full.open=true;const nested=full.querySelector('details');if(nested)nested.open=true;return true;})()`);
 held.release();await until(()=>js('document.querySelector(".history-summary")!==window.__historySummaryBefore'),'Prefetched analysis did not patch the sidebar');
 const sidebar=await js(`(()=>{const detail=[...document.querySelectorAll('.history-summary details')].find(d=>d.querySelector('summary').textContent==='近期共同对局'),full=document.querySelector('.history-full-analysis');return {open:detail.open,focus:document.activeElement===detail.querySelector('summary'),full:full.open,nested:full.querySelector('details')?.open===true};})()`);
 assert.deepEqual(sidebar,{open:true,focus:true,full:true,nested:true},'Late timeline analysis must retain sidebar disclosures and focus');
 // Several expanded event-heavy cards: every later click must not re-render them.
 for(const id of [3,4]){await click(`[data-action=history-detail][data-id="${id}"][data-section=toggle]`);await until(()=>js(`!!document.querySelector('#history-tab-${id}-summary')`),'Extra game failed');await measure(id,'events');}
 await measure(1,'events');
 main.webContents.debugger.attach('1.3');
 await main.webContents.debugger.sendCommand('Profiler.enable');
 await main.webContents.debugger.sendCommand('Profiler.start');
 await js(`window.__historyUnchanged=document.querySelector('[data-history-match="2"]');window.__historyProfile=document.querySelector('.history-profile')`);
 for(const section of ['builds','timeline','stats','runes','summary','events','builds','summary'])await measure(1,section);
 const identity=await js(`({unrelatedCard:document.querySelector('[data-history-match="2"]')===window.__historyUnchanged,profile:document.querySelector('.history-profile')===window.__historyProfile})`);
 assert.deepEqual(identity,{unrelatedCard:true,profile:true},'Cached detail switches must retain unrelated page nodes');
 assert(elapsed.every(sample=>sample.handlerMs<120&&sample.settledMs<300),'Cached detail click exceeded interaction budget: '+JSON.stringify(elapsed));
 const radar=await js(`(async()=>{const card=document.querySelector('[data-history-match="1"]'),details=card.querySelector('.history-comparison');details.open=true;const select=details.querySelector('select');select.focus();select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,0));const after=document.querySelector('[data-history-match="1"] .history-comparison');return {open:after.open,focus:after.contains(document.activeElement)};})()`);
 assert.deepEqual(radar,{open:true,focus:true},'Radar controls must remain expanded and focused after a selection');
 await measure(1,'events');
 // Damage tables stay inert until opened. The kill filter below re-renders the
 // card; the opened table and its nested summary must be restored with it.
 const damageDetail=`[...document.querySelectorAll('[data-history-match="1"] .history-event')].map(event=>[...event.children].find(node=>node.matches('details[data-lazy-details]')&&node.querySelector(':scope>summary').textContent==='阵亡伤害明细')).filter(Boolean)[2]`;
 const lazy=await js(`(()=>{const card=document.querySelector('[data-history-match="1"]'),before=card.querySelectorAll('.history-event table').length,detail=${damageDetail};detail.querySelector(':scope>summary').click();const opened=detail.open&&detail.querySelectorAll('table').length>0;detail.querySelector('details').open=true;return {before,opened};})()`);
 assert.deepEqual(lazy,{before:0,opened:true},'Unopened damage tables must stay out of the page and fill on the opening click');
 const multi=await js(`(async()=>{const card=document.querySelector('[data-history-match="1"]'),select=card.querySelector('select[multiple]'),details=select.closest('details');details.open=true;select.focus();select.options[0].selected=true;select.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,0));const after=document.querySelector('[data-history-match="1"] select[multiple]');return {open:after.closest('details').open,focus:document.activeElement===after};})()`);
 assert.deepEqual(multi,{open:true,focus:true},'Event multiselect must remain expanded and focused');
 const restored=await js(`(()=>{const detail=${damageDetail};return {open:detail.open,tables:detail.querySelectorAll('table').length>0,nested:detail.querySelector('details')?.open===true};})()`);
 assert.deepEqual(restored,{open:true,tables:true,nested:true},'An opened damage table and its nested summary must survive a card update');
 await measure(1,'summary');
 const openStart=Date.now();await click('[data-action=history-detail][data-id="2"][data-section=toggle]');
 await until(()=>js(`!!document.querySelector('#history-tab-2-summary')&&!document.querySelector('[data-history-match="2"] [role=status]')`),'Second game failed');
 const openOtherMs=Date.now()-openStart;
 const {profile}=await main.webContents.debugger.sendCommand('Profiler.stop');main.webContents.debugger.detach();
 const nodes=new Map(profile.nodes.map(n=>[n.id,n])),counts=new Map();
 for(const id of profile.samples||[]){const frame=nodes.get(id)?.callFrame;if(!frame)continue;const name=(frame.url.split('/').at(-1)||'native')+':'+(frame.functionName||'(anonymous)');counts.set(name,(counts.get(name)||0)+1);}
 await measure(1,'events');await js(`window.__ownCard=document.querySelector('[data-history-match="1"]');(${damageDetail}).querySelector(':scope>summary').click();true`);
 const playerStart=Date.now();await click('[data-history-match="2"] [data-action="history-player"][data-puuid="fixture-friend-player-2"]');
 await until(()=>js('document.querySelectorAll(".history-tabs [role=tab]").length===2&&!document.querySelector(".history-loading")'),'Other player history failed');
 const openPlayerMs=Date.now()-playerStart;
 // An inactive player tab keeps its cards out of the document; returning re-attaches the same nodes.
 const hidden=await js(`({ownAttached:window.__ownCard.isConnected,duplicateIds:[...document.querySelectorAll('[id]')].map(n=>n.id).filter((id,i,all)=>all.indexOf(id)!==i).length})`);
 assert.deepEqual(hidden,{ownAttached:false,duplicateIds:0},'An inactive player tab must not stay in the document');
 const backStart=Date.now();await click('.history-tabs [data-action="history-tab"]');
 await until(()=>js(`document.querySelector('.history-tabs [role=tab]').getAttribute('aria-selected')==='true'&&!!document.querySelector('[data-history-match="1"]')`),'Own tab failed');
 const backMs=Date.now()-backStart;
 const kept=await js(`({same:document.querySelector('[data-history-match="1"]')===window.__ownCard,events:!!document.querySelector('#history-tab-1-events[aria-selected="true"]'),damageOpen:(${damageDetail})?.open===true})`);
 assert.deepEqual(kept,{same:true,events:true,damageOpen:true},'Returning to a player tab must keep its cards and their open state');
 main.webContents.debugger.attach('1.3');
 let statsInteraction,searchResultSelection;
 try{
  statsInteraction=await checkStatsComposition({main,js,until,click});
  searchResultSelection=await checkSearchScroll({main,js,until});
 }finally{main.webContents.debugger.detach();}
 return {elapsed,identity,sidebar,radar,multi,openOtherMs,openPlayerMs,backMs,...statsInteraction,searchResultSelection,topCpuSamples:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,18)};
};
