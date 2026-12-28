import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/builds.json' with {type:'json'};
import {createGuideModel,selectGuide} from '../src/core/guide.mjs';
import {renderGuide} from '../src/guide-view.mjs';
import {guideRenderContext} from '../src/guide-render-context.mjs';
import {skillSummary} from '../src/core/skill-summary.mjs';
import {equipmentWindowData,skillWindowData,jungleWindowData} from '../src/guide-window-data.mjs';

const data={...game,builds:builds.entries};
const image=(kind,id,name)=>JSON.stringify([kind,id,name]);
function frame(id='Ashe',role='bottom',{setup={},state={},live={}}={}){
 const selection={id,role,mode:'rift',conditions:[],...setup};
 const guide={...selectGuide(null,selection),match:{gameId:'81234',phase:'InProgress'},...state};
 const status=live===null?null:{available:true,champion:id,position:role,at:Date.now(),mapId:11,mode:'rift',queueId:420,
  gameTime:530,level:7,gold:1210,inventoryKnown:true,inventory:[{id:'1001',slot:0,count:1}],teamSide:'red',
  skills:{Q:3,W:1,E:2,R:0},stats:{hp:650,maxHp:850},...live};
 return {model:createGuideModel(data,guide,status),mousePassThrough:true,presentation:{theme:'iris'},referenceRevision:19,
  current:{...selection,positionKnown:true}};
}
function compare(input){
 const compact=equipmentWindowData(input),skill=skillWindowData(input),jungle=jungleWindowData(input);
 assert.equal(renderGuide(compact,'overview',false,image),renderGuide(input,'overview',false,image));
 assert.equal(guideRenderContext(compact),guideRenderContext(input));
 assert.equal(guideRenderContext(skill),guideRenderContext(input));
 assert.equal(jungle.interactionContext,guideRenderContext(input));
 assert.deepEqual(jungle.jungle,input.model.jungle);
 for(const wrong of [false,true])assert.deepEqual(skillSummary(skill.model,{wrong}),skillSummary(input.model,{wrong}));
 for(const key of ['nextSkill','priority','skillStale','first','skillOrder'])assert.equal(skill.model[key],input.model[key]);
 assert.equal(skill.model.skillAdvice?.priority,input.model.skillAdvice?.priority);
 assert.equal(skill.model.live?.level,input.model.live?.level);
 assert.equal(compact.referenceRevision,input.referenceRevision);
 assert.equal(compact.mousePassThrough,input.mousePassThrough);
 for(const v of [compact,skill,jungle])assert.deepEqual(v.presentation,input.presentation);
}

test('equipment, skill and jungle projections retain the actual displayed content and full interaction identity',()=>{
 const quest={bottomQuestPlan:true};
 const manual=frame('Ashe','bottom',{setup:quest,live:null}),gear=manual.model.completeGear;
 assert.equal(gear.slotLimit,7);
 const plan={completedItems:gear.route.slice(0,3).map(i=>i.id),purchaseTarget:gear.route[4].id,bottomQuestConfirmed:true};
 const cases=[manual,frame('Ashe','bottom',{setup:quest,state:plan,live:null}),
  frame('Ashe','bottom',{setup:quest,live:{inventoryKnown:false}}),
  frame('Ahri','mid',{live:{champion:'Akali'}}),frame('Aphelios','bottom'),
  frame('JarvanIV','jungle'),frame('Leona','support'),frame('Jax','top')];
 for(const v of cases){
  const before=JSON.stringify(v);
  compare(v);compare({...v,current:null});compare({...v,current:{...v.current,positionKnown:false}});
  compare({...v,current:{...v.current,role:'different'}});
  assert.equal(JSON.stringify(v),before,'projections cannot edit the main-process selection or model');
 }
});

test('a clock, inventory detail or gold tick with unchanged displayed guidance leaves the three messages stable',()=>{
 const value=frame('JarvanIV','jungle'),m=value.model;
 const tick={...value,model:{...m,live:{...m.live,at:m.live.at+3000,gameTime:533,gold:1216,inventory:[{id:'1036'}]},
  objectives:{rows:[{id:'grubs'}]},purchase:{extra:'not displayed'},laterChoices:[{id:'1036'}]}};
 for(const project of [equipmentWindowData,skillWindowData,jungleWindowData]){
  const payload=project(value);
  assert.equal(JSON.stringify(payload),JSON.stringify(project(tick)));
  assert.notEqual(JSON.stringify(payload),JSON.stringify(project({...value,referenceRevision:20})));
  assert.notEqual(JSON.stringify(payload),JSON.stringify(project({...value,model:{...m,source:'different'}})));
  assert.notEqual(JSON.stringify(payload),JSON.stringify(project({...value,model:{...m,matchId:'another'}})));
  assert.notEqual(JSON.stringify(payload),JSON.stringify(project({...value,presentation:{theme:'dawn'}})));
  assert.equal(payload.model?.live?.inventory,undefined);
  assert.equal(payload.model?.laterChoices,undefined);
 }
 const level={...value,model:{...m,live:{...m.live,level:8}}};
 assert.notDeepEqual(equipmentWindowData(value),equipmentWindowData(level));
 assert.notDeepEqual(skillWindowData(value),skillWindowData(level));
 assert.deepEqual(jungleWindowData(value),jungleWindowData(level),'the jungle message follows actual guidance, not a level tick alone');
 const advice={...value,model:{...m,skillAdvice:{...m.skillAdvice,reason:'新提示'}}};
 assert.notDeepEqual(skillWindowData(value),skillWindowData(advice));
 assert.deepEqual(equipmentWindowData(value),equipmentWindowData(advice));
 const copy=structuredClone(value);copy.model.completeGear.route[0].reason='新装备说明';
 assert.notDeepEqual(equipmentWindowData(value),equipmentWindowData(copy));
 assert.deepEqual(skillWindowData(value),skillWindowData(copy));
 assert.deepEqual(jungleWindowData(value),jungleWindowData(copy));
});

test('the empty guide and a legacy jungle clock still render after a display is reset',()=>{
 const v={model:null,referenceRevision:0};
 assert.equal(equipmentWindowData(v).model,null);assert.equal(skillWindowData(v).model,null);
 assert.equal(jungleWindowData(v).jungle,null);
 assert.equal(jungleWindowData({model:{jungle:{},live:{gameTime:234}}}).time,234);
 assert.equal(renderGuide(equipmentWindowData(v),'overview',false,image),renderGuide(v,'overview',false,image));
});
