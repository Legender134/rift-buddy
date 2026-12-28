import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/builds.json' with {type:'json'};
import abilities from '../data/abilities.json' with {type:'json'};
import {profile} from '../src/core/rules.mjs';
import {selectGuide,createGuideModel,validateGuideState} from '../src/core/guide.mjs';
import {jungleGuidance,validateJungleNotes,changeJungleNotes,JUNGLE_SOURCES,JUNGLE_GUIDANCE_PATCH} from '../src/core/jungle-guidance.mjs';

const data={...game,abilityReference:abilities,builds:builds.entries};
const live={matched:true,mapId:11,queueId:420,teamSide:'blue',level:7,gameTime:120,skills:{Q:3,W:1,E:2,R:1},
 stats:{hp:800,maxHp:1000,resource:{type:'MANA',value:350,max:500}}};
const confirmed={lane:'top',at:110,pushed:true,follow:true,safe:true,control:true};
const make=(champion='JarvanIV',notes={},status=live,extra={})=>
 jungleGuidance({data,patch:game.patch,champion,role:'jungle',mode:'rift',matchId:'120123',live:status,notes,...extra});
const update=(j,action,time=live.gameTime)=>changeJungleNotes(j.notes,...action.split(':'),time,j.route);
const mark=(j,field,value=1,time=live.gameTime)=>update(j,'observe:'+j.route.laneAction+'.'+field+'.'+value,time);
const step=(j,index)=>update(j,'step:'+j.route.actionKey+'.'+index);
const ids=j=>j.route.steps.map(s=>s.id);

test('the current reviewed kits cover each bundled jungle build and local jungle role, including transform and stance champions',()=>{
 assert.equal(game.patch,JUNGLE_GUIDANCE_PATCH);
 const jungle=new Set(Object.values(data.builds).filter(b=>b.role==='jungle').map(b=>b.champion));
 for(const c of game.champions)if(profile(c).roles.includes('jungle'))jungle.add(c.id);
 for(const id of jungle)assert(Object.hasOwn(JUNGLE_SOURCES,id),id);
 let withCost=0;
 for(const id of Object.keys(JUNGLE_SOURCES)){
  const record=abilities.champions.find(c=>c.id===id);
  const type=record.resource==='法力'?'MANA':record.resource==='能量'?'ENERGY':null;
  const resource=type?{type,value:185,max:200}:null;
  const skills={...live.skills,R:['Elise','Nidalee'].includes(id)?2:1};
  const j=make(id,confirmed,{...live,skills,stats:{...live.stats,resource}});
  assert(!j.stale&&j.ready&&j.route.writable,id);
  assert.equal(j.sources[0],record.source.url,id);
  assert.doesNotMatch(j.mechanics,/尚未补/);
  assert.deepEqual(j.choices.map(c=>c.id),['farm','gank','resource']);
  if(type==='MANA'&&!['Elise','Jayce','Nidalee'].includes(id)){assert.match(j.costNote,/基础法力/,id);withCost++;}
  else if(type==='ENERGY')assert.match(j.costNote,/基础能量/,id);
  else assert.equal(j.costNote,'',id);
 }
 assert(withCost>45);
});

test('the choices respect pace and target independently, and switching to a preview yields precisely the shown plan',()=>{
 const expected=['blue','gromp','krugs','raptors','red','wolves'];
 for(const hero of ['JarvanIV','Nocturne','Lillia','Kindred'])for(const teamSide of ['blue','red']){
  const status={...live,teamSide};
  for(const pace of ['auto','early','farm'])for(const intent of ['top','mid','bottom'])for(const start of [undefined,'blue','red']){
   const j=make(hero,{intent,pace,start},status),p=j.openingPlan;
   assert.deepEqual(ids(j).sort(),expected);assert.equal(j.opening.join(' → '),j.compactRoute.join(' → '));
   assert.deepEqual(j.opening,j.route.steps.map(step=>step.name));assert(!j.ready);
   if(start)assert.equal(ids(j)[0],start);
   if(pace!=='auto')assert.equal(p.checkpoint,pace==='early'?3:6);
   const camp=j.route.steps[p.checkpoint-1];
   const lane=['raptors','wolves'].includes(camp.id)?'mid':camp.half===teamSide?'top':'bottom';
   assert.equal(p.lane,lane);
   if(lane!==intent){
    assert(start&&pace==='farm');assert.match(p.reason,/不能兼顾/);
    assert.equal(p.alternative.action,'start:auto');assert.equal(p.alternative.lane,intent);
   }
   const alt=p.alternative,applied=make(hero,update(j,alt.action),status).openingPlan;
   for(const key of ['start','shape','checkpoint','lane','text'])assert.equal(applied[key],alt[key]);
   assert.notEqual(applied.text,p.text);
  }
 }
});

test('only learned same-form costs enter a comparison, and energy checks do not assume regeneration or refunds',()=>{
 const status=(type,value)=>({...live,stats:{...live.stats,resource:{type,max:type==='ENERGY'?250:500,value}}});
 for(const [hero,type,cost] of [['JarvanIV','MANA',110],['Shen','ENERGY',150],['LeeSin','ENERGY',50],['Ambessa','ENERGY',70]]){
  const low=make(hero,confirmed,status(type,cost-1));
  assert(!low.ready);assert.match(low.gankGaps[0],new RegExp(String(cost)));
  assert(make(hero,confirmed,status(type,cost)).ready);
 }
 const form=make('Nidalee',confirmed,{...live,level:3,skills:{Q:1,W:1,E:1,R:1}});
 assert(form.ready);assert.match(form.skillNote,/变形/);assert(!form.costNote);
 const stance=make('Udyr',confirmed,{...live,level:3,skills:{Q:0,W:1,E:1,R:1}});
 assert(stance.ready);assert.match(stance.skillNote,/姿态/);
 assert(!make('Udyr',confirmed,{...live,level:3,skills:{Q:1,W:1,E:0,R:1}}).ready);
 assert(!make('JarvanIV',confirmed,{...live,level:3}).ready);
 assert(!make('Elise',confirmed,{...live,skills:{Q:3,W:1,E:2,R:0}}).ready);
 assert.match(make('Nocturne',confirmed,{...live,stats:{hp:95,maxHp:100}}).skillNote,/需核对/);
});

test('missing levels, invalid ultimates and unverified resources cannot promote a lane over the current route',()=>{
 const status=resource=>({...live,stats:{...live.stats,resource}});
 for(const [info,gap] of [
  [{...live,level:null},/英雄等级/],
  [{...live,level:null,skills:{Q:1,W:1,E:1,R:5}},/R等级/],
  [{...live,skills:{Q:1,W:1,E:1,R:null}},/R等级/],
  [status(null),/法力/],
  [status({type:'ENERGY',value:180,max:200}),/法力/],
  [status({type:'MANA',value:550,max:540}),/法力/],
 ]){
  const j=make('JarvanIV',confirmed,info);
  assert(!j.ready&&j.fresh&&j.route.writable);
  assert.match(j.gankGaps[0],gap);
  assert.doesNotMatch(j.lead.title,/可比较抓人/);
  assert(!j.costNote);
  assert.equal(j.choices.length,3);
  assert.deepEqual(j.route.steps,make().route.steps);
 }
 const energy=make('LeeSin',confirmed,status(null));
 assert(!energy.ready);assert.match(energy.gankGaps[0],/能量/);
 assert(make('Zac',confirmed,status(null)).ready);
 assert(make('JarvanIV',confirmed,live).ready);
});

test('skill and patch mismatches suppress unsupported recommendations and bad secondary records never supply costs',()=>{
 const champ=structuredClone(game.champions.find(c=>c.id==='JarvanIV'));
 const record=structuredClone(abilities.champions.find(c=>c.id===champ.id));
 const local={...data,champions:[champ],abilityReference:{...abilities,champions:[record]}};
 const check=()=>make(champ.id,confirmed,live,{data:local});
 assert(check().ready);assert.match(check().costNote,/110/);
 record.abilities[1].metrics.find(m=>m.label==='法力消耗').values[2]++;
 assert(!check().costNote);
 record.abilities[1].metrics='invalid';assert(!check().costNote);
 record.abilities={};assert(!check().costNote);
 champ.mechanics.spells[1].description='新机制尚未复核';
 const bad=check();assert(!bad.ready&&!bad.route.laneAction);assert.match(bad.route.pause,/技能待核对/);
 assert(!make('Ashe',confirmed).ready);
 for(const extra of [{patch:'16.22'},{patch:'17.1'},{data:{...data,version:'16.24.2'}}]){
  const j=make('JarvanIV',confirmed,live,extra);
  assert(j.stale&&!j.ready&&!j.route.writable&&!j.costNote);
 }
});

test('supply warnings or a changed interruption revoke adoption, even with a previously valid key',()=>{
 const start=make('JarvanIV',{intent:'top',pace:'early',...confirmed});
 const interrupted=update(start,'situation:invaded'),safe=make('JarvanIV',interrupted);
 assert.equal(safe.notes.lane,undefined);assert(safe.route.canAdopt&&!safe.route.laneAction);
 const action='adopt:'+safe.route.actionKey;
 for(const stats of [undefined,{hp:0,maxHp:1000},{hp:280,maxHp:1000},
   {...live.stats,resource:{type:'MANA',value:108,max:500}}]){
  const blocked=make('JarvanIV',interrupted,{...live,stats});
  assert(blocked.route.pause&&!blocked.route.canAdopt);assert.throws(()=>update(blocked,action),/续刷候选/);
 }
 assert.throws(()=>update(safe,'pace:farm'),/取消续刷/);
 assert.throws(()=>update(make('JarvanIV',{...interrupted,situationAt:119}),action),/续刷候选/);
 const next=make('JarvanIV',update(safe,action));
 assert(!next.ready&&!next.recovery&&next.route.manual);
 assert.equal(next.route.half,safe.route.half);assert.equal(next.routeStage,'rotation');
 assert.equal(next.notes.intent,'top');assert.equal(next.notes.pace,'early');
});

test('route preferences never assert lane evidence and do not infer a side, a spawn or a clear',()=>{
 const unlocated={...live,teamSide:null};
 const opening=make('Nocturne',{intent:'top',pace:'farm'},unlocated);
 assert(!opening.route.manual&&!opening.ready);
 assert(opening.route.steps.every(s=>s.point===null));
 assert.match(opening.openingPlan.reason,/出生方未知/);
 assert.doesNotMatch(opening.openingPlan.text,/上路|下路/);
 const manual=make('Nocturne',update(opening,'side:red'),unlocated);
 assert.equal(manual.start,'blue');
 const automatic=make('Nocturne',manual.notes);
 assert.equal(automatic.start,'red');assert.equal(automatic.side,'blue');
 assert(!automatic.notes.lane&&!automatic.notes.at);
 assert.equal(validateJungleNotes({intent:'river',pace:'invade',foe:'hidden',enemyX:0}),undefined);
 const early=make('Kindred',{pace:'early'});
 assert.equal(new Set(early.route.steps.slice(0,3).map(s=>s.half)).size,1);
 assert.equal(make('Kindred').openingPlan.shape,'duel');
 const ivern=make('Ivern',{pace:'farm',intent:'mid'});
 assert.equal(ivern.openingPlan.shape,'mark');assert.equal(ivern.route.steps.length,10);
 assert(ivern.route.steps.slice(0,5).every(s=>s.action==='mark'));
 assert(ivern.route.steps.slice(5).every(s=>s.action==='release'));
});

test('manual steps survive a side refresh and a clock transition, while changing plan invalidates the old button',()=>{
 const j=make('JarvanIV',{intent:'top',pace:'early'}),progress=step(j,3);
 const later={...live,teamSide:'red',gameTime:405};
 const pinned=make('JarvanIV',progress,later);
 assert.deepEqual(ids(pinned),ids(j));assert.equal(pinned.route.index,3);assert.equal(pinned.routeStage,'opening');
 assert.deepEqual(update(pinned,'pace:early'),progress);
 assert.deepEqual(update(pinned,'intent:top'),progress);
 const revised=make('JarvanIV',update(pinned,'pace:farm'),later);
 assert(!revised.route.manual);assert.equal(revised.openingPlan.checkpoint,6);
 assert.throws(()=>changeJungleNotes(revised.notes,'step',j.route.actionKey+'.4',405,revised.route),/路线已变化/);
 const old=make('Kindred',{start:'red',routeProgress:{key:'Kindred-opening-red',index:2}});
 assert(old.route.manual);assert.equal(old.route.current.id,'gromp');
 const corrupt=make('Kindred',{start:'red',pace:'farm',routeProgress:{key:old.route.key,index:10}});
 assert(!corrupt.route.manual);assert.equal(corrupt.openingPlan.checkpoint,6);
 const rotation=make('JarvanIV',{stage:'rotation',start:'blue'},later);
 assert.equal(update(rotation,'start:blue').stage,'opening');
});

test('a bounded observation belongs to one game, hero, lane and start time and cannot be refreshed by a duplicate click',()=>{
 const origin=make(),top=make('JarvanIV',mark(origin,'top'));
 const flag=mark(top,'safe',1,170);
 assert.equal(flag.at,120);assert.equal(flag.safe,true);
 const again=make('JarvanIV',flag);
 assert.deepEqual(mark(again,'safe'),flag);assert.equal(mark(again,'safe',0).safe,false);
 const old=top.route.laneAction+'.pushed.1';
 for(const other of [make('JarvanIV',mark(top,'mid')),make('Vi',flag),make('JarvanIV',flag,live,{matchId:'44'}),
  make('JarvanIV',flag,{...live,gameTime:211}),make('JarvanIV',mark(top,'top',1,119))])
  assert.throws(()=>changeJungleNotes(other.notes,'observe',old,211,other.route),/兵线/);
 const full=make('JarvanIV',confirmed,{...live,gameTime:200});
 assert(full.ready);assert.equal(mark(full,'clear',0,200),undefined);
 const expired=make('JarvanIV',confirmed,{...live,gameTime:200.01});
 assert(!expired.ready&&!expired.fresh);assert.match(expired.gankGaps.join(''),/过期/);
 assert.deepEqual(mark(expired,'mid',1,201),{lane:'mid',at:201});
 assert.throws(()=>mark(top,'top',0),/标记/);assert.throws(()=>mark(top,'clear',1),/标记/);
});

test('the actual guide passes the current patch, private match scope and only fresh own stats into jungle planning',()=>{
 const selection={id:'JarvanIV',role:'jungle',mode:'rift',conditions:[]};
 const state=validateGuideState({...selectGuide(null,selection),jungleNotes:{...confirmed,intent:'top',pace:'farm'},
  match:{gameId:'666',phase:'InProgress'}});
 const sample={...live,matched:undefined,available:true,at:Date.now(),champion:'JarvanIV',mode:'rift',inventory:[],inventoryKnown:true,gold:515};
 const current=createGuideModel(data,state,sample).jungle;
 assert(current.ready);assert.equal(current.openingPlan.checkpoint,6);
 assert.match(current.route.laneAction,/-g666-/);assert.match(current.costNote,/110/);
 for(const changed of [{champion:'Diana'},{mode:'aram'},{available:false},{at:Date.now()-30000}]){
  const j=createGuideModel(data,state,{...sample,...changed}).jungle;
  assert(!j.ready&&!j.route.writable&&!j.route.laneAction);
 }
});
