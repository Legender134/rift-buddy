import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import rift from '../data/builds.json' with {type:'json'};
import {selectBuildSource} from '../src/core/build-source.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {contextualPreparationChoices,matchupPreparation} from '../src/core/matchup-preparation.mjs';
import {publicPressures} from '../src/core/matchup-pressures.mjs';
import {rankedConfigurationAdvice,adoptRankedConfigurationAdvice} from '../src/core/ranked-configuration.mjs';
import {rankedConfigurationAdviceView} from '../src/ranked-configuration-view.mjs';

const data={...game,builds:rift.entries};
selectBuildSource(data);
const champ=id=>data.champions.find(c=>c.id===id);
const choose=(id,role,extra={})=>({id,role,mode:'rift',coreAuto:true,...extra});
const build=selection=>getBuild(champ(selection.id),selection.role,data,selection);
const suggestions=(selection,enemies,b=build(selection),source=data)=>
 contextualPreparationChoices({data:source,selection,build:b,enemies});
const roleRow=(champion,role)=>({champion,role});
const zed=[roleRow('Zed','mid')];
const lux=choose('Lux','mid');
const personal=choose('Lux','mid',{laterIds:[3089],bootsId:'boots-3158',summonerIds:['SummonerTeleport','SummonerFlash']});

test('magic poke and burst do not justify an armor swap, including in the focused comparison',()=>{
 for(const s of [choose('Alistar','support'),choose('Anivia','top'),choose('Yasuo','mid')]){
  for(const id of ['Xerath','Annie','Syndra','Lux']){
   const options=suggestions(s,[roleRow(id,s.role)]);
   assert.ok(!options.some(option=>option.name.includes('带护甲')),s.id+' '+id);
   const model=matchupPreparation({data,selection:s,enemyIds:[id],targetId:id});
   assert.ok(model.cores.every(row=>!row.title.includes('带护甲')));
  }
 }
 assert.ok(suggestions(choose('Yasuo','mid'),[roleRow('Xerath','mid')]).some(o=>o.name.includes('魔抗')));
});

test('the same players in different row order retain one explanation, lane probabilities still matter',()=>{
 const s=choose('Riven','top');
 const evaluate=weight=>{
  const enemies=[{champion:'Teemo',roleWeights:{top:weight,jungle:1-weight}},
   {champion:'Zed',roleWeights:{top:1-weight,jungle:weight}}];
  const a=suggestions(s,enemies);
  assert.deepEqual(suggestions(s,[...enemies].reverse()),a);
  assert.deepEqual(suggestions(s,[...enemies,enemies[0],{champion:null},{champion:'Unknown'}]),a);
  return a.find(row=>row.kind==='rune');
 };
 assert.ok(evaluate(0).page.selectedPerkIds.includes(8473));
 assert.ok(evaluate(1).page.selectedPerkIds.includes(8444));
 assert.equal(evaluate(.9).hits[0].enemy,'Teemo');
});

test('only a separate removable control can count for Mikael and only with current spell data',()=>{
 const pressures=(ids,source=data)=>publicPressures(source,ids.map(id=>roleRow(id,'bottom')),'support');
 const rows=pressures(['Morgana','Lux','Tristana','Vi','Malphite','KSante']);
 for(const row of rows){
  assert.equal(row.tags.has('removable'),['Morgana','Lux'].includes(row.champion),row.champion);
  assert.ok(row.weight>1.5);
 }
 assert.equal(pressures(['Morgana'],{...data,version:'0.0.0'})[0].tags.has('removable'),false);
 assert.equal(pressures(['Morgana'])[0].tags.has('removable'),true);
});

test('an unavailable effect or an expired reference cannot support a current preview',()=>{
 const b=build(lux),stale={...b,reference:{...b.reference,patch:'0.0'}};
 assert.deepEqual(suggestions(lux,zed,stale),[]);
 assert.deepEqual(suggestions({...lux,readOnly:true},zed,b),[]);
 assert.deepEqual(suggestions(lux,[],b),[]);
 assert.deepEqual(suggestions(lux,zed,{...b,sourceOpponent:'Talon'}),[]);
 const items={...data.items,3157:{...data.items[3157],description:'效果待核对'}};
 assert.ok(!suggestions(lux,zed,b,{...data,items}).some(o=>o.items?.includes(3157)));
 const runes=structuredClone(data.runes);
 runes.flatMap(t=>t.slots.flatMap(s=>s.runes)).find(r=>r.id===8473).longDesc='效果待核对';
 assert.ok(!suggestions(lux,zed,b,{...data,runes}).some(o=>o.page?.selectedPerkIds.includes(8473)));
});

test('a competing later item, a committed core or automatic conditions cannot vanish on adoption',()=>{
 for(const s of [choose('Ashe','bottom',{laterIds:[3036]}),choose('MissFortune','bottom',{laterIds:[3036]}),
  choose('Yasuo','mid',{laterIds:[3036]}),choose('Aatrox','jungle',{conditions:['heal','ap','burst']}),
  choose('Aatrox','jungle',{conditions:['ap']}),choose('Lux','mid',{laterIds:[3157]})]){
  const b=build(s);
  for(const group of [['Ornn','Rammus','Shen'],['Zed','Rengar'],['Sona','Vladimir','Soraka']]){
   const advice=suggestions(s,group.map(id=>roleRow(id,s.role)),b).find(o=>o.kind==='core');
   if(!advice)continue;
   const accepted=build({...s,...advice.fields});
   assert.equal(accepted.selectedCoreId,advice.id);
   assert.ok(advice.items.every(id=>accepted.items.some(i=>i.id===id)));
   assert.ok(b.selectedLaterIds.every(id=>accepted.selectedLaterIds.includes(id)));
  }
 }
 assert.ok(!suggestions(choose('Lux','mid',{laterIds:[3157]}),zed).some(o=>o.items?.includes(3157)));
});

test('a ranked preview shows the actual changes and adopting one preserves unrelated personal fields',()=>{
 const client={connected:true,phase:'ChampSelect',game:{queueId:420,mapId:11,gameMode:'CLASSIC'},
  session:{gameId:'2397',localPlayerCellId:0,myTeam:[{cellId:0,championId:champ('Lux').key}],
   theirTeam:[{cellId:5,championId:champ('Zed').key,pickState:'locked',assignedPosition:'MIDDLE'}],actions:[]}};
 const original=structuredClone(personal);
 const advice=rankedConfigurationAdvice(client,data,personal);
 assert.deepEqual(advice.suggestions.map(row=>row.kind),['rune','core']);
 const html=rankedConfigurationAdviceView(advice,data,personal);
 assert.match(html,/中娅沙漏/);
 assert.match(html,/换下 影焰/);
 assert.match(html,/骸骨镀层/);
 assert.match(html,/样本很少/);
 for(const {kind,id} of advice.suggestions){
  const input={client,data,selection:personal,token:advice.token,kind,id};
  const next=adoptRankedConfigurationAdvice(input),b=build(next);
  assert.deepEqual(next.summonerIds,personal.summonerIds);
  assert.equal(next.bootsId,personal.bootsId);
  assert.deepEqual(b.selectedLaterIds,[3089]);
  assert.equal(kind==='core'?b.selectedCoreId:b.selectedRuneId,id);
  assert.throws(()=>adoptRankedConfigurationAdvice({...input,selection:{...personal,laterIds:[]}}),/变化/);
  assert.throws(()=>adoptRankedConfigurationAdvice({...input,client:{...client,phase:'InProgress'}}),/变化/);
 }
 assert.deepEqual(personal,original);
});
