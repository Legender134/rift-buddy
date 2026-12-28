import assert from 'node:assert/strict';
import test from 'node:test';
import game from '../data/game.json' with {type:'json'};
import abilities from '../data/abilities.json' with {type:'json'};
import {evaluateHexMechanism,hexMechanismProfile} from '../src/core/hex-mechanism-profile.mjs';
import {augmentMechanism,equipmentContext} from '../src/core/augment-equipment-impact.mjs';
import {evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {hexItemSynergies} from '../src/core/hex-item-synergies.mjs';
import {buildUnifiedHexEquipmentPlan} from '../src/core/equipment-plan.mjs';
import {hexEffectText,requiresHexUltimate} from '../src/core/hex-mechanics.mjs';

const champion=id=>game.champions.find(c=>c.id===id);
const augment=id=>game.augments.find(a=>a.id===id);
const data={...game,abilityReference:abilities};
const skills=(id,snapshot=data)=>hexMechanismProfile(snapshot,champion(id)).skills;
const spell=(id,slot)=>skills(id).find(s=>s.key===slot);
const bag=(...ids)=>ids.map(id=>({id,count:1}));
const offer=(hero,id,extra={})=>evaluateHexOffers({hero,data,offers:[id],...extra}).cards[0];
const reason=card=>card.why.join(' ');

test('a mention of an ally trigger, self immunity or slow is not a self-supplied immobilize',()=>{
 for(const [hero,key] of [['Kaisa','P'],['Lucian','P'],['DrMundo','P'],['Nasus','W'],['Zilean','E'],['Lulu','W'],['AurelionSol','E']])
  assert.equal(spell(hero,key).control,false,hero);
 for(const [hero,key] of [['Taliyah','E'],['Taliyah','W'],['Blitzcrank','Q'],['Seraphine','E'],['Renata','R'],['Zoe','E'],['Diana','R']])
  assert.equal(spell(hero,key).control,true,hero);
 assert.equal(spell('Cassiopeia','W').ground,true);
 assert.equal(spell('Cassiopeia','W').control,false);
 const noR={owned:[1004]};
 assert.match(reason(offer('Cassiopeia',1018,noR)),/剧毒迷雾.*缚地/);
 assert.doesNotMatch(reason(offer('Cassiopeia',1375,noR)),/剧毒迷雾/);
 assert.match(offer('Cassiopeia',1375,noR).cautions.join(''),/未确认/);
});

test('the caster must move, and an ability-specific upgrade must use only the named slot',()=>{
 for(const [hero,key] of [['Jax','Q'],['Ezreal','E'],['Vayne','Q'],['Talon','E']])
  assert.equal(spell(hero,key).dash,true,hero);
 for(const [hero,key] of [['Thresh','W'],['Azir','R'],['Taliyah','E'],['Xayah','R']])
  assert.equal(spell(hero,key).dash,false,hero);
 for(const [hero,key] of [['Lux','W'],['Orianna','E'],['Janna','E']]){
  assert.equal(spell(hero,key).protect,true,hero);
  assert.equal(equipmentContext(data,hero).protects,true,hero);
 }
 assert.match(reason(offer('Lux',3171)),/曲光屏障.*保护友军/);
 const q=reason(offer('Lux',3170));
 assert.match(q,/光之束缚/);
 assert.doesNotMatch(q,/曲光屏障|保护友军/);
 for(const id of [3170,3171,3172,3173,1019,1214,1329,1421])assert.equal(augmentMechanism(augment(id)),null,id);
});

test('never supplement another champion, changed spell name or stale copy with this tooltip',()=>{
 const lux=champion('Lux'),source=lux.mechanicSource;
 for(const stale of [{champion:'Sona'},{version:'0.0.0'},{patch:'0.0'}]){
  const hero={...lux,mechanicSource:{...source,...stale}};
  assert.equal(hexMechanismProfile(game,hero).skills.length,0);
  assert.equal(equipmentContext({...game,champions:[hero]},hero.id).protects,false);
 }
 const altered={...abilities,champions:[{id:lux.id,abilities:[{key:'W',name:'完全不同的技能',description:'获得移动速度。'}]}]};
 const w=skills('Lux',{...data,abilityReference:altered}).find(s=>s.key==='W');
 assert.equal(w.protect,false);
 assert.equal(w.cooldown,undefined);
});

test('R upgrades conflict in both directions; granted spells and optional effects remain available',()=>{
 assert.ok(offer('Lux',3173,{owned:[1004]}).conflicts.length);
 assert.ok(offer('Lux',1004,{owned:[3173]}).conflicts.length);
 for(const id of [3170,3171,3172,2134,1421,1214])
  assert.deepEqual(offer('Lux',id,{owned:[1004]}).conflicts,[]);
 assert.match(offer('Soraka',1194).cautions.join(''),/直接造成伤害/);
 assert.doesNotMatch(offer('Lux',1194).cautions.join(''),/直接造成伤害/);
});

test('quest progress requires verified holdings, material availability and unoccupied slots',()=>{
 const quest=(...ids)=>offer('Aatrox',2141,{liveInventory:bag(...ids)});
 assert.match(reason(quest(3074)),/已有贪欲九头蛇，还需亵渎九头蛇、巨型九头蛇/);
 assert.ok(quest(3074,3748).score>quest().score);
 assert.match(quest(6631).cautions.join(''),/互斥/);
 assert.match(quest(3075,3065,3084,3031).cautions.join(''),/装备位不足/);
 assert.match(quest(226668).cautions.join(''),/已有终极九头蛇/);
 assert.doesNotMatch(reason(offer('Aatrox',2141,{liveInventory:bag(3074),inventoryKnown:false})),/已有/);
 assert.match(reason(offer('Sion',1152,{liveInventory:bag(3084)})),/已有心之钢.*300层.*核对/);
 const witch=offer('Lux',1156,{liveInventory:bag(3089)});
 assert.match(reason(witch),/还需中娅沙漏/);
 const ctx={...hexMechanismProfile(data,champion('Lux')),shop:data.items,items:[data.items[3089]],
  owned:[],allies:[],enemies:[]};
 const result=evaluateHexMechanism(augment(1156),ctx,witch.equipmentFit);
 assert.ok(witch.equipmentFit.synergy>0);
 assert.equal(result.contextScore,0,'one purchased item contributes its equipment bonus only once');
});

test('resistance offers use deduplicated known damage profiles and matching equipment only',()=>{
 const armor=extra=>offer('Ornn',3265,extra),mr=extra=>offer('Ornn',3264,extra);
 const neutral=armor({});
 assert.equal(armor({enemies:['Jinx','Jinx','Ornn','Kaisa','missing',null]}).score,neutral.score);
 const ad={enemies:[{champion:'Jinx'},{championId:champion('Caitlyn').key},{id:'Draven'}]};
 assert.match(reason(armor(ad)),/偏物理伤害/);
 assert.equal(mr(ad).score,mr({}).score);
 const ap={enemies:['Lux','Syndra','Brand']};
 assert.match(reason(mr(ap)),/偏魔法伤害/);
 assert.doesNotMatch(reason(armor(ap)),/偏物理伤害/);
 assert.match(reason(mr({...ap,liveInventory:bag(3065)})),/振奋盔甲/);
 assert.doesNotMatch(reason(armor({liveInventory:bag(3024)})),/冰川圆盾/);
 assert.equal(armor({}).score,neutral.score);
});

test('a charge, an interrupted enemy channel and a summoned attacker are distinct',()=>{
 for(const [hero,key] of [['Vi','Q'],['Fiddlesticks','W'],['Sion','Q'],['AurelionSol','Q']])
  assert.equal(spell(hero,key).channel,true,hero);
 for(const [hero,key] of [['Kassadin','Q'],['Camille','R'],['Nidalee','E'],['Viktor','R'],['AurelionSol','W']])
  assert.equal(spell(hero,key).channel,false,hero);
 assert.match(reason(offer('Fiddlesticks',2131)),/五骨丰登.*引导/);
 assert.doesNotMatch(reason(offer('Caitlyn',2131,{owned:[1004]})),/引导/);
 for(const hero of ['Zyra','Ivern','Yorick','Malzahar','Heimerdinger','Shaco'])
  assert.match(reason(offer(hero,1104)),/召唤单位/,hero);
 assert.doesNotMatch(reason(offer('Annie',1104,{owned:[1004]})),/召唤单位/);
 assert.match(reason(offer('Ashe',1044)),/减速/);
 assert.match(reason(offer('Fiddlesticks',1149)),/定身.*余震/);
 assert.match(offer('Cassiopeia',1149,{owned:[1004]}).cautions.join(''),/需要定身/);
});

test('a shield received, provided, broken or supplied by a partner has a distinct trigger',()=>{
 assert.match(reason(offer('Lulu',3025)),/给队友护盾/);
 assert.match(reason(offer('Riven',1314)),/勇往直前/);
 assert.equal(spell('TahmKench','R').shieldSelf,false);
 assert.equal(spell('Rell','Q').shieldSelf,false);
 assert.equal(spell('Blitzcrank','R').shieldSelf,false);
 assert.equal(spell('Lucian','P').shieldAlly,false);
 assert.match(offer('Soraka',3025).cautions.join(''),/仅治疗/);
 assert.ok(offer('Riven',1314,{owned:[1315]}).synergies.length);
 assert.equal(offer('Garen',1314,{owned:[1315]}).synergies.length,0);
 assert.match(offer('Lux',3079).cautions.join(''),/直接阵亡/);
 assert.match(offer('Lux',1325).cautions.join(''),/最大生命值会降低/);
});

test('an item stat converted away cannot supply a second item bonus or a purchase explanation',()=>{
 for(const [hero,bought,converter,uses] of [
  ['Lux',6655,3059,[1311,1056]],['Lux',6655,1206,[1180,1030]],['Sion',3084,3063,[2102]],
 ]){
  const inventory=bag(bought);
  for(const id of uses){
   const before=offer(hero,id,{liveInventory:inventory});
   assert.ok(before.equipmentScore>0,id);
   const after=offer(hero,id,{liveInventory:inventory,owned:[converter]});
   assert.equal(after.equipmentScore,0,id);
   assert.match(after.cautions.join(''),/转为|转出/);
   const pair={data,hero,owned:[converter,id],inventoryKnown:true};
   const plan=buildUnifiedHexEquipmentPlan({...pair,liveInventory:inventory});
   assert.ok(!plan.items.some(row=>row.impact?.ids.includes(id)),id);
   const projection=hexItemSynergies({...pair,inventory,preparedItems:plan.items});
   assert.ok(!projection.some(r=>r.augment.id===id));
  }
 }
});

test('normalized text follows a revised tooltip and a revised effect, even with a reused object',()=>{
 const record={id:3173,description:'一般增益。',tooltip:{description:'施放你的终极技能时获得移速。'}};
 const first=hexEffectText(record);
 assert.equal(requiresHexUltimate(record),true);
 record.tooltip.description='获得移动速度。';
 assert.equal(requiresHexUltimate(record),false);
 assert.notEqual(hexEffectText(record),first);
 record.description=augment(3173).description;
 assert.equal(requiresHexUltimate(record),true);
});

test('mana expenditure, maximum mana and converting purchased mana require different evidence',()=>{
 const equipped={liveInventory:bag(6655)};
 const barrier=offer('Mordekaiser',3051,{...equipped,owned:[1311]});
 assert.match(barrier.cautions.join(''),/不消耗法力/);
 assert.equal(barrier.synergies.length,0);
 assert.match(reason(offer('Mordekaiser',3059,equipped)),/装备法力值/);
 assert.match(reason(offer('Lux',1311,equipped)),/卢登的回声/);
 assert.match(offer('Lux',3051,{owned:[1311]}).synergies.join(''),/实际消耗法力/);
 const updated={...data,augments:game.augments.map(a=>a.id===1311?{...a,description:'提升基础移动速度。'}:a)};
 assert.equal(offer('Lux',3051,{data:updated,owned:[1311]}).synergies.length,0);
});
