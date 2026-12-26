import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import {renderPickerView,renderDraftFiltersModal} from '../src/controllers/picker-view.mjs';

test('global picker states the effective pool scope including an inactive or empty pool',()=>{
 for(const [poolMode,pool,label] of [['off',['Ahri'],'未启用'],['prefer',['Ahri'],'优先推荐'],['only',['Ahri'],'仅从池内'],['only',[],'英雄池为空']]){
  const overlay={querySelector(){return this.innerHTML?{}:null;}};
  renderPickerView({overlay,data:game,picker:{kind:'pool',query:'',filter:'mid'},saved:{preferences:{poolMode,pool}}});
  assert.match(overlay.innerHTML,/id="pool-mode"/);
  assert.match(overlay.innerHTML,new RegExp('value="'+poolMode+'" selected'));
  assert.ok(overlay.innerHTML.includes(label));
  assert.doesNotMatch(overlay.innerHTML,/今天不想玩|不推荐类型/);
 }
});

test('recommendation preferences default to personal choice and expose all three weight profiles',()=>{
 for(const [recommendationMode,selected,weights] of [[undefined,'preference','意愿 60% · 契合 30% · 公开参考 10%'],
  ['balanced','balanced','意愿 45% · 契合 45%'],['composition','composition','意愿 25% · 契合 65%']]){
  const html=renderDraftFiltersModal({data:game,saved:{preferences:{recommendationMode}},style:'fun',
   restrictionSummary:()=>'',currentPairTargets:()=>[],pairRefreshStatus:()=>({})});
  assert.match(html,/id="recommendation-mode"/);
  assert.ok(html.includes('value="'+selected+'" selected'));
  assert.ok(html.includes(weights));
  for(const label of ['想玩优先','平衡','阵容优先'])assert.ok(html.includes(label));
 }
});
