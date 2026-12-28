import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createRecommendationRunner} from '../src/recommendation-runner.mjs';
import {orderRecommendationPage} from '../src/core/recommendation-policy.mjs';

function fixture(){
 const workers=[],timers=new Map();let timerId=0,constructionError=false;
 const runner=createRecommendationRunner(()=>{
  if(constructionError)throw Error('worker construction failed');
  const worker={sent:[],terminated:0,postMessage(value){if(this.sendError)throw Error('cannot clone');this.sent.push(structuredClone(value));},terminate(){this.terminated++;}};workers.push(worker);return worker;
 },{setTimer:callback=>{const id=++timerId;timers.set(id,callback);return id;},clearTimer:id=>timers.delete(id)});
 const input={catalog:{version:'same',duos:[{name:'original'}]},slots:[{role:'mid',champion:'Ahri'}],offset:0};
 const reply=(worker,index=worker.sent.length-1,results=[{id:'candidate'}])=>{
  const request=worker.sent[index];
  assert.ok(Number.isSafeInteger(request?.requestId),'reply requires a pending calculation');
  const search=request.input?.replace?undefined:{handle:'draft',step:request.requestId,complete:true,exhausted:false};
  worker.onmessage({data:{requestId:request.requestId,results,search}});
 };
 return {runner,workers,timers,input,reply,failConstruction:()=>constructionError=true,allowConstruction:()=>constructionError=false};
}
test('successful calculations reuse one worker and initialize an unchanged catalog once',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());
 const first=f.runner.run(f.input);f.reply(f.workers[0]);await first.promise;
 const second=f.runner.run({...f.input,offset:6,slots:[{role:'mid',champion:'Lux'}],catalog:structuredClone(f.input.catalog)});
 assert.equal(f.workers.length,1);const message=f.workers[0].sent.at(-1);assert.equal(message.initialize,false);assert.equal(Object.hasOwn(message,'factory'),false);assert.equal(message.input.offset,6);assert.equal(message.input.slots[0].champion,'Lux');
 f.reply(f.workers[0]);await second.promise;assert.equal(f.workers[0].sent[0].initialize,true);assert.equal(f.workers[0].terminated,0);assert.equal(f.timers.size,1);
});
test('same-version in-place catalog edits initialize again, and every request carries fresh builds',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const first=f.runner.run({...f.input,builds:{revision:1}});f.reply(f.workers[0]);await first.promise;
 f.input.catalog.duos[0].name='edited without version bump';const second=f.runner.run({...f.input,builds:{revision:2}}),message=f.workers[0].sent.at(-1);
 assert.equal(message.initialize,true);assert.equal(message.factory.catalog.duos[0].name,'edited without version bump');assert.equal(message.factory.builds.revision,2);f.reply(f.workers[0]);await second.promise;
});
test('active cancellation terminates CPU work and late results/errors cannot settle its replacement',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const first=f.runner.run(f.input),old=f.workers[0],lateMessage=old.onmessage,lateError=old.onerror,oldId=old.sent[0].requestId;
 const rejected=assert.rejects(first.promise,error=>error.cancelled===true);first.cancel();await rejected;assert.equal(old.terminated,1);
 const second=f.runner.run(f.input),current=f.workers[1];let settled=false;second.promise.then(()=>settled=true);
 lateMessage({data:{requestId:oldId,results:[{id:'old'}]}});lateError({message:'late crash'});current.onmessage({data:{requestId:oldId,results:[{id:'wrong request'}]}});await Promise.resolve();assert.equal(settled,false);assert.equal(current.terminated,0);
 f.reply(current,0,[{id:'latest'}]);assert.deepEqual(await second.promise,[{id:'latest'}]);first.cancel();assert.equal(current.terminated,0);
});
test('a replacement run cancels unfinished work and duplicate successful messages are ignored',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const first=f.runner.run(f.input),rejected=assert.rejects(first.promise,error=>error.cancelled===true);
 const second=f.runner.run({...f.input,replace:{role:'mid',result:{id:'previous'}}});await rejected;assert.equal(f.workers[0].terminated,1);assert.equal(f.workers[1].sent[0].input.replace.role,'mid');
 const done=f.workers[1].onmessage,oldId=f.workers[1].sent[0].requestId;f.reply(f.workers[1]);await second.promise;
 const third=f.runner.run({...f.input,offset:12});let settled=false;third.promise.then(()=>settled=true);done({data:{requestId:oldId,results:[{id:'duplicate'}]}});await Promise.resolve();assert.equal(settled,false);
 assert.equal(f.workers[1].terminated,1);f.reply(f.workers[2]);await third.promise;
});
test('construction, postMessage, worker and decode errors reject once and permit a clean retry',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());f.failConstruction();await assert.rejects(f.runner.run(f.input).promise,/construction/);f.allowConstruction();
 const first=f.runner.run(f.input),old=f.workers[0];old.onerror({message:'worker failed'});await assert.rejects(first.promise,/未完成/);assert.equal(old.terminated,1);
 const second=f.runner.run(f.input),current=f.workers[1];current.onmessageerror({});await assert.rejects(second.promise,/未完成/);assert.equal(current.terminated,1);
 const third=f.runner.run(f.input);f.reply(f.workers[2]);await third.promise;f.workers[2].sendError=true;await assert.rejects(f.runner.run(f.input).promise,/cannot clone/);assert.equal(f.workers[2].terminated,1);
 const fourth=f.runner.run(f.input);f.workers[3].onmessage({data:{requestId:f.workers[3].sent[0].requestId,error:'invalid catalog'}});await assert.rejects(fourth.promise,/invalid catalog/);assert.equal(f.workers[3].terminated,1);
 const fifth=f.runner.run(f.input);assert.equal(f.workers[4].sent[0].initialize,true);f.reply(f.workers[4]);await fifth.promise;
});
test('idle expiry and disposal release the only worker; disposal settles active work',async()=>{
 const f=fixture();const first=f.runner.run(f.input);f.reply(f.workers[0]);await first.promise;assert.equal(f.timers.size,1);[...f.timers.values()][0]();assert.equal(f.workers[0].terminated,1);
 const second=f.runner.run(f.input),rejected=assert.rejects(second.promise,error=>error.cancelled===true);f.runner.dispose();await rejected;assert.equal(f.workers[1].terminated,1);assert.equal(f.timers.size,0);
});
test('a worker that crashes while idle is discarded before the next calculation',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const first=f.runner.run(f.input);f.reply(f.workers[0]);await first.promise;f.workers[0].onerror({message:'idle worker crashed'});assert.equal(f.workers[0].terminated,1);assert.equal(f.timers.size,0);
 const next=f.runner.run(f.input);assert.equal(f.workers.length,2);assert.equal(f.workers[1].sent[0].initialize,true);f.reply(f.workers[1]);await next.promise;
});
test('an unserializable catalog rejects without leaving a pending task or reusable old worker',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const first=f.runner.run(f.input);f.reply(f.workers[0]);await first.promise;
 const cycle={};cycle.self=cycle;await assert.rejects(f.runner.run({...f.input,catalog:cycle}).promise,/circular/i);assert.equal(f.workers[0].terminated,1);
 const next=f.runner.run(f.input);assert.equal(f.workers[1].sent[0].initialize,true);f.reply(f.workers[1]);await next.promise;
});
test('actual worker entry configures a changed catalog and preserves request identity on errors',async()=>{
 const source=await fs.readFile(new URL('../src/recommend-worker.mjs',import.meta.url),'utf8'),messages=[],calls=[];
 const context=vm.createContext({
  orderRecommendationPage,self:{postMessage:message=>messages.push(message)},crypto:{randomUUID:()=> 'draft'},BUNDLED_CATALOG:{version:'bundled'},
  configureCatalog:catalog=>{calls.push(catalog);if(catalog.invalid)throw Error('invalid catalog');},
  recommendationConditionsKey:()=> 'test',createRecommendationResources:()=>({matches:()=>true}),
  createRecommendationSearch:input=>{
   assert.equal(input.minimumFitScore,60);assert.equal(input.stylePolicy,true);
   return {advance:()=>({rows:[{id:input.offset}],complete:true,exhausted:false})};
  },
  replaceMember:(result,role,input)=>[{id:result.id,role,offset:input.offset}],
 });
 vm.runInContext(source.replace(/^import .*;\r?\n/gm,''),context);
 context.self.onmessage({data:{requestId:1,initialize:true,factoryToken:1,factory:{catalog:{version:'one'}},input:{offset:0}}});
 assert.equal(messages[0].search.step,1);
 context.self.onmessage({data:{commit:{handle:messages[0].search.handle,step:1}}});
 context.self.onmessage({data:{requestId:2,initialize:false,factoryToken:1,input:{offset:6}}});
 assert.equal(calls.length,1);assert.equal(messages[1].requestId,2);assert.equal(messages[1].results[0].id,6);
 context.self.onmessage({data:{requestId:3,initialize:true,factoryToken:2,factory:{catalog:{invalid:true}},input:{}}});assert.equal(messages[2].requestId,3);assert.equal(messages[2].error,'invalid catalog');
 context.self.onmessage({data:{requestId:4,initialize:true,factoryToken:3,factory:{catalog:{version:'two'}},input:{replace:{result:{id:'chosen'},role:'support'},offset:12}}});assert.equal(calls.length,3);assert.equal(messages[3].results[0].id,'chosen');assert.equal(messages[3].results[0].role,'support');
});
test('application calculation and cancellation keep the latest task through old promise cleanup',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const calculate=source.slice(source.indexOf('function calculateRecommendation('),source.indexOf('async function generate('));
 const cancel=source.match(/^function cancelRecommendation\([^\n]+$/m)[0];
 const context=vm.createContext({recommendationRunner:f.runner,activeRecommendation:null,recommendationRun:0,autoRecommendationKey:'old',recommendationSearchActive:true,communityAfter:'old',generating:true,cancelRecommendationReveal:()=>{}});vm.runInContext(calculate+cancel,context);
 const first=context.calculateRecommendation(f.input),rejected=assert.rejects(first,error=>error.cancelled===true);context.cancelRecommendation();
 const second=context.calculateRecommendation({...f.input,replace:{role:'support',result:{id:'proposal'}}}),active=context.activeRecommendation;await rejected;assert.equal(context.activeRecommendation,active);assert.equal(context.generating,false);
 f.reply(f.workers[1],0,[{id:'replacement'}]);assert.deepEqual((await second).rows,[{id:'replacement'}]);assert.equal(context.activeRecommendation,null);
 const third=context.calculateRecommendation(f.input);assert.equal(f.workers.length,3);f.reply(f.workers[2]);await third;assert.equal(context.activeRecommendation,null);
});

test('managed factory initialization and changes use revision and references without a factory string',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());
 const input={...f.input,builds:{},champions:[],pairStatistics:{}},stringify=JSON.stringify;
 let full=0;
 try{
  JSON.stringify=(value,...args)=>{if(value?.catalog&&value?.champions&&value?.pairStatistics&&value?.builds)full++;return stringify(value,...args);};
  async function run(revision,initialize){
   const task=f.runner.run(input,{snapshotRevision:revision}),worker=f.workers[0];
   assert.equal(worker.sent.at(-1).initialize,initialize);f.reply(worker);await task.promise;
  }
  await run(0,true);await run(0,false);await run(1,true);
  for(const name of ['catalog','champions','builds','pairStatistics']){
   input[name]=structuredClone(input[name]);await run(1,true);
  }
  assert.equal(full,0);
 }finally{JSON.stringify=stringify;}
});

test('a managed replacement retains only its factory, never a prior page or an unaccepted response',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());
 const opts={manualAcceptance:true,snapshotRevision:5},input={...f.input,champions:[],builds:{}};
 const first=f.runner.run(input,opts),worker=f.workers[0];
 f.reply(worker);await first.promise;assert.ok(first.accept());
 const result={id:'chosen',scope:'party',slots:input.slots,editableTargets:['mid'],targets:['mid'],adoptionTargets:['mid','top'],
  trio:{id:'original',name:'原分工',extra:'unused'},analysis:{members:[{c:{large:'unused'}}]}};
 const swap={...input,continueSearch:true,replace:{result,role:'mid'}};
 for(let i=0;i<2;i++){
  const change=f.runner.run(swap,opts),sent=worker.sent.at(-1);
  assert.equal(sent.initialize,false);assert.equal(sent.resume,undefined);
  assert.deepEqual(sent.input.replace.result,{id:'chosen',scope:'party',slots:input.slots,editableTargets:['mid'],targets:['mid'],adoptionTargets:['mid','top'],creative:{name:'原分工',id:'original'}});
  f.reply(worker);await change.promise;assert.ok(change.accept());
  const count=worker.sent.length;
  f.runner.prepareNext();assert.equal(worker.sent.length,count);
  assert.equal(worker.terminated,0);assert.equal(f.timers.size,1);
 }
 const next=f.runner.run({...input,continueSearch:true},opts);
 assert.equal(worker.sent.at(-1).resume,undefined);assert.equal(worker.sent.at(-1).input.searchHandle,undefined);
 f.reply(worker);await next.promise;next.accept();
 const stale=f.runner.run(swap,{...opts,snapshotRevision:6});
 assert.equal(worker.sent.at(-1).initialize,true);f.reply(worker);await stale.promise;
 f.runner.invalidate();assert.equal(stale.accept(),false);assert.equal(worker.terminated,1);
 assert.equal(f.timers.size,0);
 const fresh=f.runner.run(swap,opts),newWorker=f.workers.at(-1);
 assert.equal(newWorker.sent[0].initialize,true);f.reply(newWorker);await fresh.promise;fresh.accept();
 const [expire]=f.timers.values();expire();assert.equal(newWorker.terminated,1);
});

test('worker build payload retains exact matchup evidence and rejection flags without guide paths',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());
 const ref={champion:'Ahri',role:'mid',region:'global',tier:'emerald_plus',patch:'16.24',scope:'opponent',opponent:'Zed',
  runeSamples:90,roleSamples:4200,fetchedAt:'2026-12-09T00:00:00Z',rankedStatistics:{positions:[{role:'mid',samples:4200}]},
  matchups:[{champion:'Zed',samples:130,wins:66}]};
 const builds={'Ahri:mid':{...structuredClone(ref),runeOptions:[{}],skillOptions:[{}],later:[{}]}};
 const req=f.runner.run({...f.input,builds},{snapshotRevision:0}),worker=f.workers[0];
 assert.deepEqual(worker.sent[0].factory.builds,{'Ahri:mid':ref});
 assert.deepEqual(builds['Ahri:mid'].runeOptions,[{}]);
 f.reply(worker);await req.promise;
});

test('loading the worker during debounce never sends a speculative draft or disturbs active work',async t=>{
 const f=fixture();t.after(()=>f.runner.dispose());
 f.failConstruction();f.runner.prepareWorker();assert.equal(f.workers.length,0);
 f.allowConstruction();f.runner.prepareWorker();f.runner.prepareWorker();
 assert.equal(f.workers.length,1);const [first]=f.workers;assert.deepEqual(first.sent,[]);
 first.onerror();assert.equal(first.terminated,1);assert.equal(f.timers.size,0);
 f.runner.prepareWorker();const second=f.workers[1],expire=[...f.timers.values()][0];
 const task=f.runner.run(f.input);f.runner.prepareWorker();expire();
 assert.equal(second.terminated,0);assert.equal(second.sent.length,1);
 assert.equal(second.sent[0].initialize,true);f.reply(second);await task.promise;
 f.runner.dispose();f.runner.prepareWorker();[...f.timers.values()][0]();
 assert.equal(f.workers[2].terminated,1);
});
