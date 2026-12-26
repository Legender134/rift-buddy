import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createLcuEventSubscriber} from '../services/lcu-events.mjs';
import {createClientSync} from '../src/core/async-tasks.mjs';
import {createFeedObservation} from '../services/data-feed.mjs';

const lobby={connected:true,phase:'Lobby'};
test('validated phase events revoke both permissions before debounce and demand a post-event read',async t=>{
 const socket=new EventEmitter(),old=Promise.withResolvers(),fresh=Promise.withResolvers(),started=Promise.withResolvers();
 socket.send=socket.close=()=>{};
 const gate=createFeedObservation();
 gate.observe(lobby,gate.epoch());
 let reads=0;
 const status=createClientSync(async()=>{
  const epoch=gate.epoch();
  if(++reads===2)started.resolve();
  gate.observe(await (reads===1?old:fresh).promise,epoch);
 });
 const subscriber=createLcuEventSubscriber({webSocketFactory:()=>socket,onPhaseEvent:gate.revoke,onEvent:()=>status(true,{fresh:true})});
 t.after(()=>subscriber.disconnect());
 subscriber.sync({port:3456,password:'fixture'});socket.emit('open');
 const push=(topic,uri)=>socket.emit('message',JSON.stringify([8,'OnJsonApiEvent_'+topic,{eventType:'Update',uri}]));
 const first=status(true);await Promise.resolve();
 push('lol-gameflow_v1_gameflow-phase','/unrelated');assert.ok(gate.manual()&&gate.signed());
 const before=gate.epoch();
 push('lol-gameflow_v1_gameflow-phase','/lol-gameflow/v1/gameflow-phase');
 push('lol-champ-select_v1_session','/lol-champ-select/v1/session');
 assert.equal(gate.epoch(),before+2);assert.equal(gate.signed(),false);assert.equal(gate.manual(),false);
 await new Promise(resolve=>setTimeout(resolve,65));
 old.resolve(lobby);await first;await started.promise;
 assert.equal(gate.signed(),false);assert.equal(gate.manual(),false);
 fresh.resolve(lobby);await status();assert.equal(reads,2);assert.ok(gate.signed()&&gate.manual());
});
test('native evidence survives loss, Live veto and unknown LCU phases cannot revive an old permit',async()=>{
 let live=false,now=1;
 const gate=createFeedObservation({hasLive:()=>live,clock:()=>now});
 assert.ok(gate.manual());assert.ok(!gate.signed());
 gate.observe({connected:false},gate.epoch());assert.ok(gate.manual());
 gate.observe(lobby,gate.epoch());
 const oldPermit=gate.capture();
 gate.native({gameProcessPresent:true});gate.native(null);
 gate.observe(lobby,gate.epoch());assert.ok(!gate.signed()&&!gate.manual());
 gate.native({game:null});assert.ok(!gate.manual());
 gate.native({game:null,gameProcessPresent:false});gate.observe(lobby,gate.epoch());
 assert.ok(!oldPermit());assert.ok(gate.signed());
 const epoch=gate.epoch();gate.native({game:null,gameProcessPresent:false});assert.equal(gate.epoch(),epoch);
 live=true;assert.ok(!gate.signed()&&!gate.manual());live=false;
 gate.native({game:{minimized:true},gameProcessPresent:false});assert.ok(!gate.manual());
 gate.native({game:null,gameProcessPresent:false});
 for(const phase of ['Unknown','InProgress','ChampSelect','ReadyCheck']){
  gate.observe({...lobby,phase},gate.epoch());assert.ok(!gate.manual()&&!gate.signed());
 }
 gate.observe({...lobby,session:{}},gate.epoch());assert.equal(gate.manual(),false);
 gate.observe(lobby,gate.epoch());assert.ok(gate.signed());now+=15001;assert.equal(gate.signed(),false);
});
test('helper final read is bound to the permit and cannot re-authorize a stale epoch',async()=>{
 let response=Promise.withResolvers();
 const gate=createFeedObservation({helperActive:()=>true,readStatus:()=>response.promise});
 gate.observe(lobby,gate.epoch());
 const permit=gate.capture(),pending=permit.refresh();
 gate.revoke();response.resolve(lobby);assert.equal(await pending,false);assert.ok(!permit());
 gate.observe(lobby,gate.epoch());response=Promise.withResolvers();
 const next=gate.capture(),checking=next.refresh();
 response.resolve({...lobby,phase:'ChampSelect'});assert.equal(await checking,false);
 assert.ok(!gate.signed()&&!gate.manual());
});

test('a transient Live observation retires old permits even when the UI clears it during a disconnect',()=>{
 let now=500;
 const gate=createFeedObservation({clock:()=>now});
 gate.observe(lobby,gate.epoch());const old=gate.capture();
 gate.live({available:true,at:now});
 const during=gate.epoch();gate.observe(lobby,during);assert.ok(!old()&&!gate.manual()&&!gate.signed());
 now+=3000;gate.live({available:true,at:now});assert.equal(gate.epoch(),during);
 now+=12001;gate.observe(lobby,during);assert.ok(gate.manual()&&gate.signed());assert.ok(!old());
 const expired=gate.capture();now+=16000;
 gate.observe({...lobby,phase:'ChampSelect'},gate.epoch());gate.observe(lobby,gate.epoch());
 assert.ok(!expired());
});

test('an expired Lobby can be probed before collection, a revoked Lobby cannot be replayed',async()=>{
 let now=0,reads=0;
 const gate=createFeedObservation({clock:()=>now,readStatus:async()=>{reads++;return lobby;}});
 gate.observe(lobby,gate.epoch());
 now+=15001;
 assert.equal(gate.captureManualSession(),null);
 await gate.recheckManual();
 const session=gate.captureManualSession();
 assert.ok((await session.confirmActivation())());
 gate.revoke();
 await gate.recheckManual();
 assert.equal(gate.captureManualSession(),null);
 assert.equal(reads,2);
});

test('manual sessions cannot start revoked or reuse initial absence after observing a client',async()=>{
 const absent={connected:false,clientAbsent:true,gameProcessPresent:false};
 const gate=createFeedObservation({readStatus:async()=>absent});
 const session=gate.captureManualSession();
 gate.observe(lobby,gate.epoch());
 assert.equal(await session.confirmActivation(),null);
 assert.equal(gate.captureManualSession(),null);
 gate.observe(lobby,gate.epoch());
 assert.ok(gate.captureManualSession().valid());
});

test('without an event stream the last check requires live client evidence or actual first-start absence',async()=>{
 const {clientSnapshot}=await import('../services/lcu.mjs');
 const absent=await clientSnapshot('',{phaseOnly:true,discover:async(_,options)=>{options.onAbsent({gameProcessPresent:false});return null;}});
 const denied=await clientSnapshot('',{discover:async()=>({unreadable:true})});
 let response=absent,reads=0;
 const gate=createFeedObservation({eventsConnected:()=>false,readStatus:async()=>{reads++;return response;}});
 const manual=gate.capture(gate.manual);
 assert.ok(await manual.refresh());assert.equal(reads,1);
 response=denied;assert.equal(await manual.refresh(),false);
 gate.observe(lobby,gate.epoch());const during=gate.capture();
 response={connected:true,phase:'ChampSelect'};assert.equal(await during.refresh(),false);
 assert.equal(gate.signed(),false);assert.equal(gate.manual(),false);
 gate.observe(lobby,gate.epoch());response=absent;
 assert.equal(await gate.capture(gate.manual).refresh(),false,'going offline cannot renew an observed Lobby');
});

test('an initial offline update requires both process absences from the final phase-only probe',async()=>{
 const {clientSnapshot}=await import('../services/lcu.mjs');
 for(const gameProcessPresent of [true,undefined,null,false]){
  let reads=0;
  const gate=createFeedObservation({eventsConnected:()=>false,readStatus:()=>clientSnapshot('',{
   phaseOnly:true,discover:async(_,options)=>{reads++;options.onAbsent({gameProcessPresent});return null;},
  })});
  const permit=gate.capture(gate.manual);
  assert.equal(await permit.refresh(),gameProcessPresent===false);assert.equal(reads,1);
 }
});
test('a newer Lobby cannot renew a captured signed or manual permit after its original deadline',async()=>{
 let now=0;
 const gate=createFeedObservation({clock:()=>now});
 gate.observe(lobby,gate.epoch());now=14000;
 const signed=gate.capture(),manual=gate.capture(gate.manual);
 now=15001;gate.observe(lobby,gate.epoch());
 assert.ok(!signed()&&!manual());assert.ok(gate.capture()()&&gate.capture(gate.manual)());
 now=15000;assert.ok(!signed()&&!manual(),'clock changes cannot revive an expired permit');
});
test('a Lobby after a clock reversal cannot reuse an unchecked permit from before the gap',()=>{
 let now=0;
 const gate=createFeedObservation({clock:()=>now});
 gate.observe(lobby,gate.epoch());
 const signed=gate.capture(),manual=gate.capture(gate.manual);
 now=15001;gate.observe(lobby,gate.epoch());
 now=14000;gate.observe(lobby,gate.epoch());
 assert.ok(!signed()&&!manual());
 assert.ok(gate.capture()()&&gate.capture(gate.manual)());
});

test('phase-only checks neither confuse missing credentials with absence nor read private profile details',async()=>{
 const {clientSnapshot}=await import('../services/lcu.mjs');
 const unknown=await clientSnapshot('',{discover:async()=>null,phaseOnly:true});
 assert.notEqual(unknown.clientAbsent,true);
 const calls=[];
 const idle=await clientSnapshot('',{phaseOnly:true,discover:async()=>({port:3000,password:'fixture'}),
  request:async(_,route)=>{calls.push(route);return 'Lobby';}});
 assert.deepEqual(calls,['/lol-gameflow/v1/gameflow-phase']);assert.deepEqual(idle,lobby);
 const gate=createFeedObservation({eventsConnected:()=>false,readStatus:async()=>({connected:false,clientAbsent:true})});
 gate.native({client:{},gameProcessPresent:false});
 assert.equal(await gate.capture(gate.manual).refresh(),false);
});

test('confirmed client and game absence authorizes offline signed activation with a final phase-only recheck',async()=>{
 const {clientSnapshot}=await import('../services/lcu.mjs');
 const absent=await clientSnapshot('',{discover:async(_,options)=>{options.onAbsent({gameProcessPresent:false});return null;}});
 assert.equal(absent.connected,false);
 assert.equal(absent.clientAbsent,true);
 assert.equal(absent.gameProcessPresent,false);

 let probe=absent,reads=0;
 const gate=createFeedObservation({readStatus:async()=>{reads++;return probe;}});
 assert.equal(gate.signed(),false);
 gate.observe({connected:false},gate.epoch());
 assert.equal(gate.signed(),false,'bare disconnect without absence proof stays blocked');
 assert.equal(gate.observe(absent,gate.epoch()),true);
 assert.equal(gate.signed(),true);
 const permit=gate.capture();
 assert.equal(typeof permit.refresh,'function');
 assert.equal(await permit.refresh(),true);
 assert.equal(reads,1);

 // A running game on final recheck rejects promotion and revokes permission.
 probe={connected:false,clientAbsent:true,gameProcessPresent:true};
 assert.equal(await permit.refresh(),false);
 assert.equal(gate.signed(),false);

 // Native client window appearing revokes an offline-absent permit immediately.
 assert.equal(gate.observe(absent,gate.epoch()),true);
 const beforeNative=gate.capture();
 gate.native({client:{x:0,y:0,width:1280,height:720},gameProcessPresent:false});
 assert.equal(beforeNative(),false);
 assert.equal(gate.signed(),false);
});

test('recheckSigned probes phase-only status when auto-sync is off and respects active game vetoes',async()=>{
 const absent={connected:false,phase:'Offline',clientAbsent:true,gameProcessPresent:false};
 let probe=absent,reads=0;
 const gate=createFeedObservation({readStatus:async()=>{reads++;return probe;}});
 assert.equal(gate.signed(),false);
 assert.equal(await gate.recheckSigned(),true);
 assert.equal(reads,1);
 assert.equal(gate.signed(),true);

 // Revoked observation with native game present refuses to probe or authorize.
 gate.revoke();
 gate.native({game:{x:0,y:0,width:1920,height:1080},gameProcessPresent:true});
 assert.equal(await gate.recheckSigned(),false);
 assert.equal(reads,1);

 // Clearing native game allows recheckSigned to confirm Lobby.
 gate.native({game:null,gameProcessPresent:false});
 probe={connected:true,phase:'Lobby'};
 assert.equal(await gate.recheckSigned(),true);
 assert.equal(reads,2);
});

test('autoSync off rechecks idle for any optional-only verified candidate, including a revoked refresh',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {runInNewContext}=await import('node:vm');
 const {OPTIONAL_FEED_SPECS,createOptionalFeedCoordinator}=await import('../electron/kernel/optional-feeds.cjs');
 const code=(await readFile('electron/main.cjs','utf8')).match(/^ const checkStatistics=.*$/m)[0];
 for(const chosen of OPTIONAL_FEED_SPECS){
  let idle=false,rechecks=0,commits=0;
  const data={},canActivate=()=>idle;
  canActivate.capture=()=>Object.assign(()=>true,{refresh:async()=>idle});
  const factories=Object.fromEntries(OPTIONAL_FEED_SPECS.map(spec=>[spec.factory,({canActivate,onUpdate})=>{
   let candidate=false;
   return {async check(){if(spec===chosen)candidate=!await canActivate.capture().refresh();},
    async flushPending(){if(candidate&&canActivate()){candidate=false;commits++;onUpdate();}}};
  }]));
  const core={check:async()=>({phase:'ready'}),summary:()=>({phase:'ready'}),hasAccepted:()=>true,activate:async()=>{}};
  const optionalFeeds=createOptionalFeedCoordinator({factories,canActivate,getData:()=>data,publishData(){},communityFeed:core,generation:core});
  const {dataFeed}=optionalFeeds;
  const feedObservation={signed:()=>idle,recheckSigned:async()=>{rechecks++;idle=true;return true;}};
  const automatic=runInNewContext(code+'\ncheckStatistics',{dataFeed,communityFeed:core,feedObservation,optionalFeeds,state:{preferences:{autoSync:false}},quitting:false});
  automatic();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(rechecks,1,chosen.key);assert.equal(commits,1,chosen.key);assert.equal(optionalFeeds.hasPending(),false);
 }
});
