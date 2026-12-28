import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import {createSlots,createRecommendationSearch,createRecommendationResources,replaceMember} from '../src/core/recommend.mjs';
import {orderRecommendationPage} from '../src/core/recommendation-policy.mjs';
import {createRecommendationFamiliarityState} from '../src/core/recommendation-familiarity-state.mjs';
import {familiarityLineups,roomPreferences} from '../src/core/recommendation-familiarity.mjs';
import {lanePreferences} from '../src/core/recommendation-utility.mjs';
import {seededFraction,seededHeroDraw,diversifyRecommendations} from '../src/core/recommendation-diversity.mjs';
import {profile} from '../src/core/rules.mjs';
import {offRoleConfidence} from '../src/core/ranked-statistics.mjs';
import {recommendationKey} from '../src/core/preparation.mjs';
import {utilityNotice} from '../src/draft-result-view.mjs';

const member=(name,counts,mass=.85)=>({member:name,mass,usage:{counts,sampled:Object.values(counts).reduce((a,b)=>a+b,0)}});
const slotsFor=(...roles)=>createSlots().map(s=>({...s,party:roles.includes(s.role)}));
const pick=(row,role)=>row.slots.find(s=>s.role===role).champion;
const hero=id=>game.champions.find(c=>c.id===id);
const base={champions:game.champions,patch:game.patch,scope:'party',style:'fun',minimumFitScore:60,randomSeed:'first'};
const page=input=>orderRecommendationPage(createRecommendationSearch({...base,...input}).advance({limit:6}).rows);

test('manual preferences keep their place across the page even when history points to different mains',()=>{
 const slots=slotsFor('jungle','mid');
 const jungle=member('one',{LeeSin:102,Graves:53,XinZhao:29});
 const mid=member('two',{Zed:102,Akali:53,Yasuo:29});
 const prefer=heroes=>({mode:'prefer',heroes});
 const rolePools={jungle:prefer(['Amumu','Vi']),mid:prefer(['Ahri','Lux'])};
 const wanted=(row,role)=>rolePools[role].heroes.includes(pick(row,role));
 const both=page({slots,familiarityByRole:{mid,jungle},rolePools});
 assert.equal(both.length,6);
 assert.equal(both.filter(row=>wanted(row,'jungle')&&wanted(row,'mid')).length,4);
 assert.ok(both.every(row=>wanted(row,'jungle')||wanted(row,'mid')));
 const mixed=page({slots,familiarityByRole:{mid,jungle},rolePools:{mid:rolePools.mid}});
 assert.equal(mixed.length,6);
 assert.ok(mixed.every(row=>wanted(row,'mid')&&jungle.usage.counts[pick(row,'jungle')]));
 const banned=page({slots,publicBans:['Ahri','Lux'],familiarityByRole:{mid,jungle},rolePools});
 assert.ok(banned.length&&banned.every(row=>!wanted(row,'mid')));
});

test('a specialist can keep a main across distinct partner choices without changing visible fit',()=>{
 const slots=slotsFor('jungle','mid'),mid=member('private-label',{Zed:91});
 const forced=page({slots,rolePools:{mid:{mode:'only',heroes:['Zed']}}});
 for(const randomSeed of ['first','second','轮换']){
  const rows=page({slots,randomSeed,familiarityByRole:{mid}});
  assert.equal(rows.length,6);
  assert.ok(rows.filter(r=>pick(r,'mid')==='Zed').length>=5);
  assert.ok(new Set(rows.map(r=>pick(r,'jungle'))).size>=4);
  assert.ok(new Set(rows.map(r=>r.compositionFit.tactic.id)).size>=2);
  for(const row of rows){
   const same=forced.find(other=>other.id===row.id);
   if(same)assert.deepEqual(row.recommendationFit,same.recommendationFit);
   assert.ok(!JSON.stringify(row).includes('private-label'));
   if(pick(row,'mid')==='Zed')assert.match(utilityNotice(row),/常玩英雄/);
  }
 }
});

test('familiarity is lane-relative, sparse samples are weaker and substitutes remain unplayed',()=>{
 const prefs=(counts,unavailable=[],mass=.85)=>lanePreferences(['Zed','Talon','Galio','Katarina'].map(hero).filter(c=>!unavailable.includes(c)),
  member('local',counts,mass),'off',new Set(),undefined,{role:'mid',profileOf:profile,unavailable});
 const own=prefs({Zed:35}),cross=prefs({Zed:35,Ashe:340});
 assert.deepEqual(cross,own);
 const light=prefs({Zed:1});
 assert.ok(light.get('Zed').value<own.get('Zed').value);
 assert.equal(light.get('Zed').retain,false);
 assert.equal(light.get('Zed').regular,false);
 assert.equal(prefs({Zed:35},[],.1).get('Zed').repeatable,false);
 const blocked=prefs({Zed:91},[hero('Zed')]),alternative=blocked.get('Talon');
 assert.equal(blocked.has('Zed'),false);
 assert.ok(alternative.value>blocked.get('Galio').value);
 assert.equal(alternative.similar,true);
 assert.equal(alternative.familiar,false);
 assert.equal(alternative.retain,false);
 assert.equal(prefs({Zed:91},[hero('Zed')],0).get('Talon').value,null);
 const rows=page({slots:slotsFor('mid'),publicBans:['Zed'],familiarityByRole:{mid:member('example',{Zed:91})}});
 assert.ok(rows.every(r=>pick(r,'mid')!=='Zed'&&!r.utility.familiar));
 assert.ok(rows.some(r=>utilityNotice(r).includes('相近打法备选')));
});

test('a cross-lane favourite cannot drown out regular picks, a declared pool or current role evidence',()=>{
 const slots=slotsFor('jungle'),counts={Zed:205,Vi:17,Nocturne:11,Amumu:9};
 const input={...base,slots,familiarityByRole:{jungle:member('mine',counts)},play:{unusual:true}};
 const first=options=>pick(page({...input,...options})[0],'jungle');
 assert.equal(first({}),'Vi');
 assert.equal(first({rolePools:{jungle:{mode:'prefer',heroes:['Zed']}}}),'Zed');
 assert.equal(first({publicBans:['Vi','Nocturne','Amumu']}),'Zed');
 const position=(samples=810,mid=900)=>({
  champion:'Zed',role:'jungle',patch:game.patch,region:'global',tier:'emerald_plus',roleSamples:samples,
  rankedStatistics:{basis:'opgg-position-reference',role:null,duration:[],positions:[{role:'mid',samples:mid},{role:'jungle',samples}]},
 });
 const builds={'Zed:jungle':position()};
 assert.equal(first({builds}),'Zed');
 assert.notEqual(first({builds,play:{unusual:false}}),'Zed');
 const support=ref=>offRoleConfidence({'Zed:jungle':ref},'Zed','jungle',game.patch);
 const neutral=support(null);
 assert.ok(support(position())>support(position(1,1)));
 assert.ok(Math.abs(support(position(1,1))-neutral)<.01);
 for(const change of [{patch:'1.1'},{region:'kr'},{scope:'other'},{opponent:'Vi'},{role:'mid'},{roleSamples:3}]){
  const ref={...position(),...change};
  assert.equal(support(ref),neutral);
  assert.equal(first({builds:{'Zed:jungle':ref}}),'Vi');
 }
 for(const staticRevision of [undefined,3]){
  const request={...input,builds,staticRevision};
  const key=recommendationKey(request);
  const rare={'Zed:jungle':position(5)};
  assert.notEqual(key,recommendationKey({...request,builds:rare}));
  assert.equal(first({builds:rare}),'Vi');
 }
});

test('a duo can rotate real favourites and still opt out, with no zero-weight filler',()=>{
 const slots=slotsFor('bottom','support');
 const options=mass=>({slots,familiarityByRole:{bottom:member('one',{Ashe:135,Varus:57},mass),support:member('two',{Leona:85,Nautilus:132},mass)}});
 const exact=page(options(1));
 assert.equal(exact.length,4);
 assert.ok(exact.every(row=>row.utility.regular===2&&row.utility.history===2));
 const rows=page(options(.85));
 assert.ok(rows.filter(r=>r.utility.regular===2).length>=3);
 assert.ok(rows.every(r=>r.utility.regular>=1));
 assert.ok(rows.some(row=>utilityNotice(row).includes('常玩命中 2/2')));
 assert.ok(page(options(0)).every(row=>!row.utility.familiar&&!row.utility.regular));
});

test('unbound room coverage cannot count a hero or member twice or take over a reserved position',()=>{
 const targets=['mid','support'],candidates={mid:[hero('Lux'),hero('Ahri')],support:[hero('Lux'),hero('Lulu')]};
 const a=member('a',{Lux:40,Ahri:40}),b=member('b',{Lux:40});
 const {coverage}=roomPreferences(targets,candidates,[a,b],new Map(),'');
 const one=coverage(['Lux','Lulu']),two=coverage(['Ahri','Lux']);
 assert.ok(0<one&&one<two&&two<=1);
 assert.equal(two,2*one);
 assert.equal(roomPreferences(targets,candidates,[b,a],new Map(),'').coverage(['Ahri','Lux']),two);
 assert.equal(roomPreferences(targets,candidates,[a,b],new Map([['mid',a]]),'').coverage(['Ahri','Lulu']),0);
 assert.equal(roomPreferences(targets,candidates,[a,b],new Map(),'mid').coverage(['Ahri','Lulu']),0);
 assert.equal(roomPreferences(targets,candidates,[a],new Map([['mid',a]]),''),null);
 const rows=page({slots:slotsFor(...targets),roomFamiliarity:[a,b]});
 assert.ok(rows.length&&rows.every(row=>row.utility.personal===null&&!row.utility.familiar));
});

test('an unbound room member at 100% cannot filter the local lane while its own scan is empty',()=>{
 const roomFamiliarity=[member('peer',{Lux:91},1)],slots=slotsFor('mid','support');
 const rolePools={mid:{mode:'only',heroes:['Lux','Ahri']},support:{mode:'only',heroes:['Lux','Lulu']}};
 const request={slots,roomFamiliarity,ownRole:'mid',rolePools,minimumFitScore:0};
 const rows=page(request);
 assert.equal(rows.length,1);
 assert.equal(pick(rows[0],'mid'),'Ahri');
 assert.equal(pick(rows[0],'support'),'Lux');
 assert.equal(rows[0].utility.familiar,false);
 const solo=page({...request,scope:'solo',soloRole:'mid'});
 assert.deepEqual(solo.map(r=>pick(r,'mid')).sort(),['Ahri','Lux']);
 assert.deepEqual(page({...request,ownRole:''}),[],'unbound shared pool still honors zero weights');
});

test('sharing an already bound player does not apply the same strict history to a second position',()=>{
 const mine=member('me',{Lux:45},1),other=member('ally',{Lulu:90},1);
 const slots=slotsFor('mid','support');
 const rolePools={mid:{mode:'only',heroes:['Lux','Ahri']},support:{mode:'only',heroes:['Lux','Lulu','Braum']}};
 const input={slots,rolePools,ownRole:'mid',minimumFitScore:0,familiarityByRole:{mid:mine}};
 const picks=opts=>page({...input,...opts}).map(row=>[pick(row,'mid'),pick(row,'support')]).sort();
 const expected=[['Lux','Braum'],['Lux','Lulu']];
 assert.deepEqual(picks({}),expected);
 assert.deepEqual(picks({roomFamiliarity:[mine]}),expected);
 assert.deepEqual(picks({roomFamiliarity:[mine,other]}),[['Lux','Lulu']]);
 const locked=slots.map(s=>s.role==='mid'?{...s,champion:'Lux',locked:true}:s);
 assert.deepEqual(picks({slots:locked,roomFamiliarity:[mine]}),expected);
 const flexible=member('me',{Lux:45},.85);
 const combined={familiarityByRole:{mid:flexible},roomFamiliarity:[flexible,other]};
 assert.ok(picks(combined).every(([,support])=>support==='Lulu'),'an unbound peer still gets their own limits');
});

test('five open positions match at most five different peers in a twelve-person room',()=>{
 const roles=createSlots().map(s=>s.role),picks=['Garen','Vi','Ahri','Ashe','Lulu'];
 const peers=Array.from({length:12},(_,i)=>member('peer-'+i,i<5?{[picks[i]]:40}:{Garen:40,Vi:40}));
 const sets=Object.fromEntries(roles.map((role,i)=>[role,[hero(picks[i])]]));
 const room=roomPreferences(roles,sets,peers,new Map(),'');
 const score=room.coverage(picks);
 assert.ok(Math.abs(score-.85*40/44)<1e-12);
 assert.equal(room.hints.size,5);
 assert.equal(room.coverage(['Garen','Vi','Zed','Corki','Blitzcrank']),score*2/5);
 assert.equal(room.coverage(picks),score);
 const one=roomPreferences(roles,sets,[member('one',Object.fromEntries(picks.map(id=>[id,40]))),member('two',{Garen:40})],new Map(),'');
 assert.equal(one.coverage(['Darius',...picks.slice(1)]),score/2,'one prolific member can only fill one slot');
});

test('first usable counts replace empty snapshots once, late peers leave adopted counts frozen and revocation wins',()=>{
 const state=createRecommendationFamiliarityState();
 const snapshot=(mine,peer,refresh=false)=>state.read({condition:'draft',ownershipKey:'session',validMembers:['own',...(peer?['peer']:[])],
  familiarityByRole:{...(mine?{mid:mine}:{}),...(peer?{support:peer}:{})},roomFamiliarity:[mine,peer].filter(Boolean)},refresh);
 const empty=snapshot(),a=member('own',{Zed:7}),newer=member('own',{Zed:30,Talon:15}),b=member('peer',{Lulu:42});
 const first=snapshot(a);
 assert.ok(first.familiarityRevision>empty.familiarityRevision);
 assert.deepEqual(snapshot(newer),first);
 const joined=snapshot(newer,b);
 assert.ok(joined.familiarityRevision>first.familiarityRevision);
 assert.deepEqual(joined.familiarityByRole.mid.usage,a.usage);
 assert.deepEqual(joined.roomFamiliarity.find(x=>x.member==='own').usage,a.usage);
 assert.deepEqual(joined.familiarityByRole.support.usage,b.usage);
 const refreshed=snapshot(newer,b,true);
 assert.deepEqual(refreshed.familiarityByRole.mid.usage,newer.usage);
 const withdrawn=snapshot(newer);
 assert.ok(withdrawn.familiarityRevision>refreshed.familiarityRevision);
 assert.equal(withdrawn.familiarityByRole.support,undefined);
 assert.deepEqual(withdrawn.roomFamiliarity.map(x=>x.member),['own']);
});

test('shared draw prefixes and narrow collision fallback preserve the seeded assignment',()=>{
 const candidates={mid:[hero('Lux'),hero('Ahri')],support:[hero('Lux'),hero('Seraphine')],bottom:[hero('Seraphine'),hero('Lux')]};
 const targets=Object.keys(candidates);
 const weights={mid:{Lux:1,Ahri:.00001},support:{Lux:1,Seraphine:1},bottom:{Lux:1,Seraphine:1}};
 for(const seed of ['seed','中野🎯']){
  const random=seededHeroDraw(seed,'familiar:0:mid');
  for(const id of ['Lux','Ahri'])assert.equal(random(id),seededFraction(seed,'familiar:0:mid:'+id));
  const options=[slotsFor(...targets),targets,candidates,weights,seed,8];
  const rows=familiarityLineups(...options);
  assert.deepEqual(rows,familiarityLineups(...options));
  assert.equal(rows.length,8);
  for(const slots of rows){
   assert.equal(pick({slots},'mid'),'Ahri');
   assert.equal(new Set(slots.filter(s=>s.champion).map(s=>s.champion)).size,3);
  }
 }
});

test('a deeper pool rotates familiar lane picks without making another member compromise',()=>{
 function order({depth=4,familiar=true,value=.8,fit=84,natural=true}={}){
  const targets=['bottom','support'];
  const regular={repeatable:true,value:.9};
  const preferences={
   bottom:new Map(['Ashe','Varus','Jinx','Jhin'].map((id,i)=>[id,{repeatable:i<depth,value:i===1?value:.9}])),
   support:new Map([['Lulu',regular],['Nami',{...regular,repeatable:familiar}]]),
  };
  const rank=(name,heroes,rankScore,fit)=>{
   const members=targets.map((role,i)=>({role,champion:heroes[i],p:{poke:true,
    roles:natural||heroes[i]!=='Varus'?[role]:['mid']}}));
   const entry={name,analysis:{members},compositionFit:{tactic:{id:'poke'}},utility:{mode:'preference'}};
   return {heroes,priority:0,fit,rankScore,entry};
  };
  const list=[rank('first',['Ashe','Lulu'],90,84),rank('repeat',['Ashe','Nami'],86,84),rank('rotate',['Varus','Nami'],81,fit)];
  const before=structuredClone(list);
  const entries=diversifyRecommendations(list,targets,preferences,2);
  assert.deepEqual(list,before);
  return entries.map(e=>e.name);
 }
 assert.deepEqual(order(),['first','rotate']);
 for(const limit of [{depth:3},{familiar:false},{value:.5},{fit:59},{fit:null},{fit:66},{natural:false}]){
  assert.deepEqual(order(limit),['first','repeat'],JSON.stringify(limit));
 }
});

test('a small pool can rotate a strong main on the last choice without displacing a teammate',()=>{
 function page({depth,mode='preference',fit=86,value=.8,compromise=false,natural=true,room=false,limit=6}={}){
  const targets=['bottom','support'],mates=['Lulu','Nami','Karma','Janna','Yuumi','Sona','Soraka'];
  const regular={repeatable:true,value:.9};
  const preferences={
   bottom:new Map([['Ashe',regular],['Jinx',regular]]),
   support:new Map(mates.map(id=>[id,{repeatable:!compromise||id!=='Soraka',value:.9}])),
  };
  const fresh=depth===3?'Varus':'Jinx';
  preferences.bottom.set(fresh,{repeatable:true,value});
  function rank(attacker,mate,rankScore,score=86){
   const heroes=[attacker,mate];
   const members=targets.map((role,i)=>({role,champion:heroes[i],p:{poke:true,
    roles:natural||heroes[i]!==fresh?[role]:['mid']}}));
   const entry={heroes,analysis:{members},compositionFit:{tactic:{id:'poke'}},utility:{mode}};
   return {heroes,priority:0,fit:score,rankScore,entry};
  }
  const ranks=[...mates.slice(0,5).map((id,i)=>rank(depth===3&&i%2?'Jinx':'Ashe',id,100-i)),
   rank('Ashe','Sona',83),rank(fresh,'Soraka',depth===3?66:68,fit)];
  return diversifyRecommendations(ranks,targets,preferences,limit,room).map(e=>e.heroes);
 }
 for(const depth of [2,3]){
  const prefix=page({depth,limit:5});
  const rotated=page({depth});
  assert.deepEqual(rotated.slice(0,5),prefix);
  assert.deepEqual(rotated.at(-1),[depth===3?'Varus':'Jinx','Soraka']);
  for(const opt of [{room:true},{mode:'balanced'},{mode:'composition'},{fit:59},{fit:null},
   {fit:68},{value:.5},{natural:false},{compromise:true}]){
   assert.deepEqual(page({depth,...opt}).at(-1),['Ashe','Sona'],JSON.stringify({depth,...opt}));
  }
 }
});

test('deferred worker details, page boundaries and replacements match eager public searches',()=>{
 const resources=createRecommendationResources(base,{workerSnapshot:true});
 for(const [roles,play] of [[['mid','bottom','support'],{}],[['top','jungle','mid','bottom','support'],{recommendationMode:'balanced'}],[['jungle','mid'],{tempo:'early'}]]){
  const input={...base,slots:slotsFor(...roles),enemy:['Rengar','Nami'],play,familiarityByRole:{mid:member('fixture',{Zed:58,Ahri:22})}};
  const eager=createRecommendationSearch(input),lazy=createRecommendationSearch(input,resources);
  const ids=new Set();
  for(const limit of [6,3,5]){
   const actual=lazy.advance({limit}),expected=eager.advance({limit});
   assert.deepEqual(actual,expected);
   for(const row of actual.rows){
    assert.ok(!ids.has(row.id));ids.add(row.id);
    assert.ok(row.recommendationFit.breakdown.length);
   }
   if(limit===6)assert.deepEqual(replaceMember(actual.rows[0],'mid',input),replaceMember(expected.rows[0],'mid',input));
  }
 }
});
