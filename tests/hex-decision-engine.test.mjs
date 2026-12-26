import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import abilities from '../data/abilities.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};
import {evaluateHexOffers,hexHeroAugmentTiers} from '../src/core/hex-augment-tiers.mjs';
import {hexDecision} from '../src/core/hex-decisions.mjs';
import {hexStatIndex} from '../src/core/hex-stat-index.mjs';
import {hexOverlayState} from '../src/hex-overlay.mjs';
import {renderHexComparison} from '../src/hex-view.mjs';
import {hexConfigurationView} from '../src/hex-configuration-view.mjs';
import {compareAugments} from '../src/core/hex-compare.mjs';
import {requiresHexUltimate} from '../src/core/hex-mechanics.mjs';

const data={...game,abilityReference:abilities,hexBuilds:builds.entries};
const cases=[
 ['Jinx',[1077,3078,1328],[]],
 ['Jinx',[1077,3078,1328,3081],[]],
 ['Brand',[2132,1390,1133],[1045],2],
 ['Hecarim',[1058,1388,1004],[1029]],
 ['Zed',[2083,3081,1068],[3123]],
 ['Sona',[1141,1420,1068],[1118]],
 ['Blitzcrank',[1375,1401,1103],[1068],2],
 ['Malphite',[1088,1413,2134],[1004]],
 ['Zed',[3118,1084,1211,3055],[1004]],
 ['Evelynn',[1048,1030,1019],[]],
].map(([hero,offers,owned,round])=>({data,hero,offers,owned,round}));
const run=(i,extra)=>evaluateHexOffers({...cases[i],...extra});
const card=(i,id,extra)=>run(i,extra).cards.find(c=>c.id===id);

test('eight heroes share manual and OCR scores, order, evidence and final choice',()=>{
 for(const input of cases){
  const {hero,offers}=input;
  const manual=hexDecision({...input,options:offers});
  const {verdict}=hexOverlayState({verdict:evaluateHexOffers(input),slots:offers.map(id=>({id}))});
  const project=({id,tier,score,why,whenToPick,evidenceStatus,recommended})=>({id,tier,score,why,whenToPick,evidenceStatus,recommended});
  assert.deepEqual(manual.rows.map(project),verdict.cards.map(project),hero);
  assert.equal(manual.rows.find(r=>r.top)?.id,verdict.bestId,hero);
  assert.equal(manual.summary,verdict.summary,hero);
  assert.equal(manual.reroll.recommended,verdict.rerollSuggested);
  const best=verdict.cards.find(c=>c.recommended);
  assert.ok(best,hero);
  for(const row of verdict.cards){
   assert.equal(row.score,row.rankingScore);
   assert.ok(row.score>=0&&row.score<=best.score&&best.score<=100);
   assert.ok('SABCD—'.indexOf(best.tier)<='SABCD—'.indexOf(row.tier));
   assert.ok(row.why.length&&row.whenToPick&&row.evidenceStatus.single);
  }
 }
});

test('Jinx chooses a consistent top tier, including the last slot and incomplete 3/4 recognition',()=>{
 assert.equal(run(0).bestId,1077);
 assert.equal(run(0).decisionLabel,'差距接近按玩法任选');
 assert.equal(run(1).bestId,3081);
 const {hero,offers:options,owned}=cases[1],champion=data.champions.find(h=>h.id===hero);
 assert.equal(compareAugments({champion,augments:data.augments,options}).length,4);
 const html=renderHexComparison({data,hero,options,owned});
 assert.match(html,/四选一/);
 assert.match(html,/data-augment="3081"[^]*?优先看这项/);
 const sidebar=options=>hexConfigurationView({data,hero:champion,round:{context:'four',revision:1,options,owned}});
 assert.match(sidebar(options.slice(0,3)),/data-hex-option-input/);
 assert.doesNotMatch(sidebar(options),/data-hex-option-input/);
 assert.ok(sidebar(options).includes(run(1).summary));
 const partial=hexDecision({...cases[0],options:cases[0].offers,expectedCount:4});
 assert.equal(partial.bestId,null);
 assert.match(partial.summary,/3\/4/);
});

test('round two bonuses require a confirmed round and the current reward text',()=>{
 for(const [i,id,bonus] of [[2,1390,/\+40 AP/],[6,1375,/\+300生命值/]]){
  const early=card(i,id),late=card(i,id,{round:4});
  assert.equal(run(i).bestId,id);
  assert.match(early.why.join(' '),bonus);
  assert.ok(early.score>late.score);
  for(const round of [1,3,4,null])assert.doesNotMatch(card(i,id,{round}).why.join(' '),bonus);
 }
});

test('trigger chains and both signs of uncounted pair observations influence the decision',()=>{
 const punch=card(3,1058);
 assert.equal(run(3).bestId,1058);
 assert.match(punch.why.join(' '),/Q.*攻击特效.*1\.25秒.*间隔1秒/);
 assert.equal(punch.comboStat.games,null);
 assert.ok(punch.comboStat.bonus>0&&punch.comboStat.bonus<=3);
 for(const row of run(4).cards){
  assert.ok(row.comboStat.bonus<0&&row.comboStat.bonus>=-3);
  assert.ok(row.score<card(4,row.id,{owned:[]}).score);
 }
 const protect=card(5,1141);
 assert.ok(protect.score>card(5,1141,{owned:[]}).score);
 assert.match(protect.why.join(' '),/会心治疗.*W.*30%/);
 assert.equal(protect.evidenceStatus.combo,'机制推演联动');
 assert.match(card(5,1068).why.join(' '),/W.*10 秒.*60 技能急速.*6\.25 秒/);
 const adjusted={...abilities,champions:abilities.champions.map(c=>c.id!=='Sona'?c:{...c,abilities:c.abilities.map(s=>s.key==='W'?{...s,metrics:[{label:'冷却',unit:'秒',values:[8]}]}:s)})};
 assert.match(card(5,1068,{data:{...data,abilityReference:adjusted}}).why.join(' '),/8 秒.*5 秒/);
});

test('ultimate conflicts use exclusive dependencies in either direction and follow text over ID',()=>{
 assert.equal(run(7).rerollSuggested,false);
 assert.equal(run(7).bestId,2134);
 assert.deepEqual(run(8).cards.filter(c=>c.conflicts.length).map(c=>c.id),[3118,1211,3055]);
 for(const id of [3118,3055,2134]){
  const reverse=evaluateHexOffers({data,hero:'Zed',offers:[1004],owned:[id]});
  assert.equal(!!reverse.cards[0].conflicts.length,id!==2134);
 }
 for(const id of [1113,1214,1421,2078,2129])assert.equal(requiresHexUltimate(game.augments.find(a=>a.id===id)),false);
 assert.equal(requiresHexUltimate({id:3118,description:'获得25攻击力。'}),false);
 assert.equal(requiresHexUltimate({id:2134,tooltip:{description:'施放你的终极技能后获得护盾。'}}),true);
 assert.equal(requiresHexUltimate({id:8888,description:'获得35终极技能急速。'}),true);
});

test('mechanical fallback never invents hero statistics or outranks two known weak alternatives',()=>{
 const empty=run(9);
 assert.equal(empty.bestId,1048);
 assert.match(empty.summary,/仅机制参考/);
 assert.match(empty.cards[0].why.join(' '),/Q.*技能.*暴击/);
 assert.ok(empty.cards.every(c=>c.confidence==='仅机制参考'&&c.winRate===null));
 const weak=evaluateHexOffers({data,hero:'Aatrox',offers:[2157,2138,1022]});
 assert.equal(weak.bestId,null);
 assert.match(weak.summary,/无本英雄统计，参考机制适配；其余两项历史偏弱/);
 assert.equal(weak.rerollSuggested,false);
});

test('purchases, public champions and inventory availability drive only relevant adjustments',()=>{
 const inventory=(...ids)=>({liveInventory:ids.map(id=>({id,count:1}))});
 const check=(i,id,...items)=>{
  const held=inventory(...items),base=card(i,id);
  assert.ok(card(i,id,held).score>base.score);
  assert.equal(card(i,id,{...held,inventoryKnown:false}).score,base.score);
 };
 check(0,1077,3031);
 check(5,1141,6617);
 const sheen=extra=>card(3,1996,{offers:[1996],...extra});
 assert.ok(sheen(inventory(3078)).score>sheen({}).score);
 const pivot=card(2,1390,inventory(3031,3078));
 assert.ok(pivot.score<card(2,1390).score);
 assert.match(pivot.cautions.join(' '),/转型成本/);
 assert.ok(card(5,1141,{allies:['Jinx']}).score>card(5,1141).score);
 assert.ok(card(0,1077,{enemies:['Zed','Talon']}).score>card(0,1077).score);
 assert.equal(card(0,1077,{enemies:['Zed','Zed',null,'Unknown']}).score,card(0,1077).score);
});

test('all eight classic links use current triggers and one score for overview and offers',()=>{
 for(const [id,partner] of [[1047,1048],[1029,1058],[1118,1141],[1311,1056],[1058,1996],[1047,1077],[1047,1080],[1047,1328]]){
  const args={data,hero:'Sona',owned:[partner]};
  const offer=evaluateHexOffers({...args,offers:[id]}).cards[0];
  assert.ok(offer.synergies.length,id);
  assert.equal(offer.score,hexHeroAugmentTiers(args).byId.get(id).score);
 }
});

test('indexed evaluation P95 stays under 5 ms after warmup including four cards with three partners',t=>{
 const input={...cases[5],offers:[1141,1420,1068,1375],owned:[1118,1047,1004]};
 const times=[];
 for(let i=-20;i<200;i++){
  const start=performance.now();
  evaluateHexOffers(i%2?input:cases[5]);
  if(i>=0)times.push(performance.now()-start);
 }
 const p95=times.sort((a,b)=>a-b)[189];
 t.diagnostic('evaluateHexOffers P95 '+p95.toFixed(3)+' ms');
 assert.ok(p95<5,'P95 '+p95+' ms');
 assert.equal(hexStatIndex(data),hexStatIndex({...data}));
});
