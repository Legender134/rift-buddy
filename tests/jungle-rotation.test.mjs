import test from 'node:test';
import assert from 'node:assert/strict';
import data from '../data/game.json' with {type:'json'};
import builds from '../data/builds.json' with {type:'json'};
import {jungleGuidance} from '../src/core/jungle-guidance.mjs';
import {applyJungleCommand} from '../src/core/jungle-notes.mjs';
import {jungleRouteMap} from '../src/jungle-route-view.mjs';
import {objectiveRhythm} from '../src/core/live-rhythm.mjs';
import {selectGuide,createGuideModel} from '../src/core/guide.mjs';
import {sanitizePublicEvents} from '../services/live-events.mjs';

const own={riotId:'private-own#1',team:'ORDER'},foe={riotId:'private-foe#2',team:'CHAOS'};
const live={mapId:11,queueId:420,gameTime:445,matched:true,champion:'Vi',teamSide:'blue',
 level:7,skills:{Q:3,W:1,E:2,R:1},stats:{hp:700,maxHp:1000,resource:{type:'MANA',value:470,max:520}}};
const withHistory=(gameTime,events=[])=>sanitizePublicEvents({Events:[
 {EventID:0,EventTime:0,EventName:'GameStart'},...events.map(([time,kind='DragonKill',dragon='Fire',who=own.riotId],i)=>
  ({EventID:i+1,EventTime:time,EventName:kind,DragonType:dragon,KillerName:who,hidden:'private'}))
]},[own,foe],own,gameTime);
function make(notes={},changes={},extra={}){
 const status={...live,...changes};
 const objectives=objectiveRhythm({live:status,role:'jungle',patch:data.patch});
 return jungleGuidance({data,patch:data.patch,role:'jungle',mode:'rift',champion:status.champion,matchId:'1337',
  live:status,notes,objectives,...extra});
}
const change=(j,text)=>applyJungleCommand(j.notes,text,445,j.route);
const names=j=>j.route.steps.map(s=>s.name);

test('a rotation path, its diagram and its adopted interruption use the same camps for both halves and both sides',()=>{
 for(const teamSide of ['blue','red'])for(const half of ['blue','red'])for(const rotationGoal of ['mid','edge','small','standard']){
  const j=make({half,rotationGoal},{teamSide});
  const center=half==='red'?'raptors':'wolves',edge=half==='red'?'krugs':'gromp';
  const sequence={standard:[center,edge,half],small:[center,edge],mid:[edge,half,center],edge:[center,half,edge]};
  assert.deepEqual(j.route.steps.map(s=>s.id),sequence[rotationGoal]);
  assert(j.rotationRoute[0].startsWith(names(j).join(' → ')));
  const map=jungleRouteMap(j.route,{hud:true});
  const [,top]=map.match(/viewBox="0 (\d+) 512 160"/);
  for(const step of j.route.steps){
   const y=step.point[1]*5.12;
   assert(y>=Number(top)+25&&y<=Number(top)+135,'keep the full marker inside the HUD');
   assert(map.includes(step.name));
  }
  const manual=make(change(j,'step:'+j.route.actionKey+'.1'),{teamSide});
  assert.equal(manual.route.index,1);
  const changed=make(change(manual,'rotationGoal:'+(rotationGoal==='mid'?'edge':'mid')),{teamSide});
  assert(!changed.route.manual);
  assert.throws(()=>change(changed,'step:'+manual.route.actionKey+'.2'),/路线已变化/);
  const recovery=make(change(manual,'situation:invaded'),{teamSide});
  assert.notEqual(recovery.route.half,half);assert.equal(recovery.route.rotationGoal,rotationGoal);
  assert(recovery.recoveryRoute[0].includes(names(recovery).join(' → ')));
  const adopted=make(change(recovery,'adopt:'+recovery.route.actionKey),{teamSide});
  assert.equal(adopted.route.key,recovery.route.key);assert.deepEqual(names(adopted),names(recovery));
  assert(adopted.route.manual&&!adopted.ready);assert.equal(adopted.route.index,0);
 }
 const ivern=make({rotationGoal:'small'},{champion:'Ivern'});
 assert.equal(ivern.route.steps.length,6);assert.equal(ivern.route.steps[3].action,'release');
});

test('rotation exit and target lane are independent of manual observation and do not assume live player positions',()=>{
 const notes={lane:'top',at:440,pushed:true,safe:true,control:true,follow:true,half:'red',rotationGoal:'edge'};
 const unpinned=make(notes);
 assert(unpinned.ready);assert.doesNotMatch(unpinned.lead.text,/手动路线/);
 const pinned=make(change(unpinned,'step:'+unpinned.route.actionKey+'.1'));
 assert(pinned.ready);assert.match(pinned.lead.text,/手动路线在红区.*实际距离/);
 assert.doesNotMatch(make(pinned.notes,{teamSide:'red'}).lead.text,/手动路线/);
 assert.doesNotMatch(make(pinned.notes,{teamSide:null}).lead.text,/手动路线/);
 const opening=make({...pinned.notes,stage:'opening',start:'blue',routeProgress:undefined});
 assert.equal(opening.route.half,'blue','an old rotation preference does not move the new opening to the other half');
});

test('only confirmed, current, upcoming windows are shown, with no changes per tick or to the selected path',()=>{
 const j=(gameTime,events=[],other={},notes={half:'red'})=>make(notes,{gameTime,objectives:withHistory(gameTime,events),...other});
 for(const [id,spawn,half] of [['dragon',300,'red'],['grubs',480,'blue'],['herald',900,'blue'],['baron',1200,'blue']]){
  const before=j(spawn-60.01),prepare=j(spawn-60);
  assert.deepEqual(before.preparations,[]);
  assert.deepEqual(prepare.preparations.map(x=>[x.id,x.half]),[[id,half]]);
  assert.equal(prepare.route.half,'red');
  assert.deepEqual(j(spawn-.01).preparations,prepare.preparations);
  assert.deepEqual(j(spawn).preparations,[]);
  assert.notEqual(j(spawn-40,[],{teamSide:'red'}).preparations[0].half,half);
  assert.equal(j(spawn-40,[],{teamSide:null}).preparations[0].half,null);
 }
 const overlap=j(1150,[[890]]);
 assert.deepEqual(overlap.preparations.map(o=>o.id),['dragon','baron']);
 assert.match(overlap.choices[2].text,/19:50.*20:00/);
 assert.doesNotMatch(JSON.stringify(overlap),/private|KillerName|已刷新|已出现/);
 const manual=j(1150,[[890]],{},change(overlap,'step:'+overlap.route.actionKey+'.1'));
 assert(manual.route.manual);assert.deepEqual(manual.route.steps,overlap.route.steps);
 assert.deepEqual(j(1190,[[890]]).preparations.map(o=>o.id),['baron']);
 assert.deepEqual(j(1150,[[890,'DragonKill','Air','unresolved']]).preparations.map(o=>o.id),['baron']);
 const elder=j(1585,[[320],[630],[940],[1250]]);
 assert.deepEqual(elder.preparations.map(o=>o.id),['elder']);
 assert.match(elder.preparations[0].text,/26:50/);
 for(const changes of [{objectives:null},{objectives:{available:false,historyComplete:true,events:[]}},
  {objectives:{available:true,historyComplete:false,events:[]}},{queueId:480},{queueId:490},{mapId:12},
  {stats:{hp:300,maxHp:1000}},{skills:{}},{matched:false}]){
  assert.deepEqual(j(440,[],changes).preparations,[]);
 }
 assert.deepEqual(j(440,[],{},{situation:'invaded',situationAt:430}).preparations,[]);
 assert.deepEqual(make({}, {objectives:withHistory(445)}, {patch:'16.25'}).preparations,[]);
});

test('the main model reuses the reviewed objective rhythm and drops a stale Herald window before Baron',()=>{
 const selection={id:'Vi',mode:'rift',role:'jungle',conditions:[]};
 const makeModel=time=>createGuideModel({...data,builds:builds.entries},selectGuide(null,selection),{
  ...live,available:true,at:Date.now(),mode:'rift',gameTime:time,objectives:withHistory(time),inventory:[],gold:150});
 const m=makeModel(1150);
 assert(!m.objectives.stale&&m.objectives.historyComplete);
 assert.equal(m.jungle.preparations[0].id,'baron');
 assert(m.objectives.rows.some(r=>r.id==='herald'));
 assert(!makeModel(1185).objectives.rows.some(r=>r.id==='herald'));
});

test('widget command envelope rejects stale or malformed actions; the old guide retains its observed-lane controls',()=>{
 const j=make();
 for(const value of ['step:bad.3','observe:Vi-g1337-none.bottom.0','adopt:bad','rotationGoal:edge:bad',
  'pushed','clear','lane:top','step:'+j.route.actionKey+'.1:2','__proto__:x','situation:lost','a'.repeat(101),undefined])
  assert.throws(()=>change(j,value));
 const old=(current,command)=>applyJungleCommand(current,command,445,j.route,{legacy:true});
 const mid=old({},'lane:mid');
 assert.deepEqual(mid,{lane:'mid',at:445});
 assert(old(mid,'pushed').pushed);assert.equal(old(mid,'clear'),undefined);
});

test('manual reset keeps the reference, automatic stage follows the clock without reviving progress',()=>{
 const initial=make({stage:'opening',pace:'farm',intent:'top'});
 const manual=make(change(initial,'step:'+initial.route.actionKey+'.5'));
 assert(manual.route.manual);assert.equal(manual.route.stage,'opening');
 const reset=make(change(manual,'step:'+manual.route.actionKey+'.reset'));
 assert.equal(reset.route.stage,'opening');assert(!reset.route.manual);
 assert.equal(reset.route.key,initial.route.key);
 const auto=make(change(manual,'stage:auto'));
 assert(!auto.route.manual);assert.equal(auto.route.stage,'rotation');assert.equal(auto.notes.pace,'farm');
 assert.equal(make(auto.notes,{gameTime:209.99}).route.stage,'opening');
 const interrupted=make(change(manual,'situation:invaded'));
 assert.throws(()=>change(interrupted,'stage:auto'),/取消续刷/);
});
