import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {candidateSummary,renderResultCard} from '../src/draft-result-view.mjs';
import {companionView} from '../src/companion-view.mjs';
import {createSlots,recommend} from '../src/core/recommend.mjs';
import {pickEligibilityContext} from '../src/core/pick-eligibility.mjs';
import {resultMemberJobs} from '../src/cooperation-view.mjs';

const data=JSON.parse(await fs.readFile('data/game.json'));
const slots=createSlots(),results=recommend({slots,champions:data.champions,scope:'party',limit:6});

test('sidebar uses only the current game’s local room bindings and filters invalid local hovers',()=>{
 const key=id=>data.champions.find(c=>c.id===id).key;
 const session={gameId:'522',localPlayerCellId:0,myTeam:[
  {cellId:0,championId:0,championPickIntent:key('Yuumi'),assignedPosition:'UTILITY'},
  {cellId:1,championId:0,championPickIntent:key('Ahri')},
 ],theirTeam:[],bans:[],actions:[]};
 const client={connected:true,phase:'ChampSelect',mode:{id:'rift'},session,
  party:{status:'known',lobbyCount:2,members:[{cellId:0,local:true},{cellId:1}]},
  eligibility:{context:pickEligibilityContext(session),receivedAt:new Date().toISOString(),localPlayerCellId:0,pickable:[key('Lulu')],disabled:[]}};
 const memberId='a'.repeat(16),room={mode:'client',memberBindingGameId:'522',memberBindings:[{memberId,cellId:1}],
  members:[{memberId,nick:'匿名队友',online:true,share:{intent:{role:'top',champion:'Ahri'}}}]};
 const render=()=>companionView({data,client,slots:createSlots(),unassigned:[],scope:'party',style:'fun',tab:'recommend',results:[],room});
 const bound=render();
 assert.match(bound,/上路 · 阿狸 · 队友 · 预选/);
 assert.match(bound,/辅助 · 尚未选定 · 你/);
 room.memberBindingGameId='521';
 assert.doesNotMatch(render(),/上路 · 阿狸/);
});

test('a compact candidate prioritizes invalid configuration and unusual-lane risks over routine tradeoffs',()=>{
 const candidate={...results[0],catalogState:{reasons:['已移除的配置须重新选择']},contributions:[{name:'测试英雄',role:'bottom',unusual:true}],strategy:{tradeoff:'常规退出条件'}};
 assert.equal(candidateSummary(candidate).warning,'已移除的配置须重新选择');
 delete candidate.catalogState;
 assert.match(candidateSummary(candidate).warning,/测试英雄为非常规位置.*补刀与经济/);
 candidate.contributions=[];
 assert.equal(candidateSummary(candidate).warning,candidate.trio?.risk||candidate.duo?.risk||candidate.adaptive?.failures[0]||'常规退出条件');
});

test('compact choices retain each actual member job and source caveats inside their optional detail',()=>{
 for(const [index,result] of results.entries()){
  const main=renderResultCard(result,index,data,{favorites:[]});
  const side=companionView({data,client:{connected:false},slots,unassigned:[],scope:'party',style:'fun',tab:'recommend',results:[result]});
  for(const html of [main,side]){
   const start=html.indexOf('<details class="candidate-details"');
   assert.ok(start>0);assert.doesNotMatch(html.slice(start,html.indexOf('>',start)),/\bopen\b/);
   const details=html.slice(start);
   for(const member of resultMemberJobs(result,data))assert.ok(details.includes(member.job),member.champion+' keeps the complete conditional job');
   assert.match(details,/不预测胜率|未经.*对局验证/);assert.match(details,/data-action="result-detail"/);
   assert.match(details,/未提供三人组合或全队胜率/);
  }
 }
});

test('eligibility stays in one closed status disclosure before candidate actions for unknown and checked ranges',()=>{
 const client={connected:true,phase:'ChampSelect',mode:{id:'rift'},session:{localPlayerCellId:0,myTeam:[{cellId:0,championId:0,assignedPosition:'MIDDLE'}],theirTeam:[],bans:[],actions:[],allowDuplicatePicks:false}};
 const props={data,client,slots,unassigned:[],scope:'party',style:'fun',tab:'recommend',results};
 const unknown=companionView(props);
 client.eligibility={receivedAt:new Date().toISOString(),context:pickEligibilityContext(client.session),localPlayerCellId:0,pickable:data.champions.map(c=>c.key),disabled:[]};
 const checked=companionView(props);
 for(const html of [unknown,checked]){
  const start=html.indexOf('<details class="companion-eligibility-status"'),end=html.indexOf('</details>',start);
  assert.ok(start>0&&start<html.indexOf('data-action="use-result"'));
  assert.equal((html.match(/data-companion-disclosure="eligibility"/g)||[]).length,1);
  assert.doesNotMatch(html.slice(start,html.indexOf('>',start)),/\bopen\b/);
  assert.match(html.slice(start,end),/data-eligibility=/,'The full eligibility message remains available without another status block');
 }
 assert.match(checked,/朋友的可选范围未知/);assert.match(checked,/data-action="companion-tab" data-tab="team"/);
});

test('candidate labels escape source text without changing their action identity',()=>{
 const result={...results[0],title:'<测试> "组合"',catalogState:{reasons:['<待复核> & 配置']}};
 const html=renderResultCard(result,5,data,{favorites:[]});
 assert.doesNotMatch(html,/<测试>|<待复核>/);assert.match(html,/&lt;测试&gt; &quot;组合&quot;/);
 assert.match(html,/data-action="use-result" data-index="5"/);
 assert.equal(candidateSummary(result).warning,'<待复核> & 配置');
});
