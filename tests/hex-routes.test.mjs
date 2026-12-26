import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};

import {hexPlayerRoutes} from '../src/core/hex-routes.mjs';
import {createGuideModel,selectGuide} from '../src/core/guide.mjs';
import {hexManualAugments} from '../src/core/hex-acquisition.mjs';
const data={...game,hexBuilds:builds.entries};
test('owned and offered records never manufacture current paired routes',()=>{
 const id=hexManualAugments(data)[0].id,before=JSON.stringify(data);
 for(const extra of [{},{owned:[id]},{options:[id]},{owned:[id],options:[1004]}]){
  assert.deepEqual(hexPlayerRoutes({data,hero:'Sona',...extra}),[]);
  const model=createGuideModel(data,selectGuide(null,{id:'Sona',role:'support',mode:'hex',ownedAugmentIds:extra.owned||[],compareIds:extra.options||[]}));
  const references=model.hexMicroRoutes.filter(route=>route.kind==='reference');
  assert.deepEqual(model.hexRoutes,[]);assert.equal(references.length,3);
  assert(references.every(route=>route.augments.every(a=>a.core===false)));
  assert(references.slice(1).every(route=>route.augments.length===0));
  if(extra.options)assert(model.hexMicroRoutes.filter(route=>route.kind==='build-pairing').every(route=>route.augments.filter(a=>a.core).every(a=>extra.options.includes(a.id)||(extra.owned||[]).includes(a.id))));
 }
 assert.equal(JSON.stringify(data),before);assert.deepEqual(hexPlayerRoutes({data,hero:'Unknown',owned:[id]}),[]);
});

test('semantic carry-forward binds the original manual date and withdraws on kit, effect, item or purchase changes',async()=>{
 const {fingerprint}=await import('../src/core/content-fingerprint.mjs');
 const {communityHexItemFingerprint,communityHexItemIdentity,communityItemCompatibility}=await import('../src/core/community-item-review.mjs');
 const {communityHexAugmentFingerprint}=await import('../src/core/community-augment-review.mjs');
 const {captureMechanicSourceAnchor,characterSourceURL,dataDragonMechanicURL}=await import('../src/core/mechanic-source.mjs');
 const {itemTooltipBasis}=await import('../src/core/item-mode-tooltip.mjs');
 const {communityRouteCoverage}=await import('../src/core/hex-routes.mjs');
 const {default:library}=await import('../src/core/hex-community-routes.json',{with:{type:'json'}});
 const hero='Sona',patch='16.21',reviewedAt='2026-10-29',champion=structuredClone(game.champions.find(c=>c.id===hero));
 const old=structuredClone(champion),source=old.mechanicSource;
 source.patch=patch;source.version=patch+'.1';source.character.url=characterSourceURL(patch,hero);source.dataDragonURL=dataDragonMechanicURL(source.version);
 const legacy=fingerprint({stats:old.stats,mechanics:old.mechanics});
 const championReview={schema:2,patch,champions:{[hero]:legacy},sourceAnchors:{[hero]:captureMechanicSourceAnchor(old,patch,legacy)}};
 const item=structuredClone(game.items[3078]),before=structuredClone(item);
 before.tooltip.patch=patch;before.modeTooltips.hex.patch=patch;
 before.modeTooltips.hex.source=before.tooltip.source='https://raw.communitydragon.org/'+patch+'/game/items.cdtb.bin.json';
 before.modeTooltips.hex.basisHash=itemTooltipBasis(before);
 const identity=communityHexItemIdentity(before,patch),next=communityHexItemIdentity(item,game.patch);
 assert.notEqual(identity.source,next.source);assert.equal(identity.semantic,next.semantic);
 const itemReview={schema:1,algorithm:'hex-item-semantic-v2',patch,reviewedAt,items:{3078:communityHexItemFingerprint(before,patch)}};
 assert.equal(communityItemCompatibility(item,hero,game.patch,itemReview).state,'semantic-match');
 const augment=structuredClone(game.augments.find(a=>a.id===1022));
 const augmentReview={schema:1,algorithm:'hex-effect-detail-v1',patch,reviewedAt,effects:{1022:{fingerprint:communityHexAugmentFingerprint(augment,game),requiresUltimate:false}}};
 const route={hero,patch,augment:1022,requiresUltimate:false,optional:[],title:'测试',play:['测试'],summary:'测试',caution:'测试',gear:[['核心',[3078],'测试']],requiredItems:[3078],
  itemReview,augmentReview,communitySource:library.routes.find(r=>r.augmentReview).communitySource};
 const local={...game,items:{3078:item},augments:[augment],champions:[champion],communityHexRoutes:{patch,reviewedAt,championReview,routes:[route]}};
 const get=data=>hexPlayerRoutes({data,hero});
 assert.equal(communityRouteCoverage(local).active,1);
 assert.equal(get(local)[0].communityReview.reviewedAt,reviewedAt);
 assert.match(get(local)[0].caution,/16\.21.*16\.24.*未重新人工复核/);
 for(const change of [
  d=>d.champions[0].mechanicSource.character.sha256='0'.repeat(64),
  d=>d.augments[0].effectSourceHash='f'.repeat(64),d=>d.augments[0].catalogEnabled=false,
  d=>d.items[3078].stats.FlatHPPoolMod++,d=>d.items[3078].description+='伤害变更',
  d=>d.items[3078].modeTooltips.hex.status='partial',d=>d.items[3078].tooltip.source='https://example.org',
  d=>d.items[3078].inStore=false,d=>d.items[3078].requiredChampion='Garen',
  d=>d.items[3078].maps[12]=false,d=>d.items[3078].gold.purchasable=false,
 ]){const changed=structuredClone(local);change(changed);assert.deepEqual(get(changed),[],String(change));}
 const mode=before.modeTooltips.hex;
 const original=fingerprint({base:fingerprint({name:before.name,description:before.description,stats:before.stats}),tooltip:before.tooltip,
  mode:{revision:mode.revision,patch,mode:mode.mode,coverage:mode.coverage,source:mode.source,status:mode.status,description:mode.description,appliedKeys:mode.appliedKeys,basisHash:mode.basisHash}});
 route.itemReview={...itemReview,algorithm:'hex-item-semantic-v1',items:{3078:original}};
 assert.equal(get(local).length,1,'old audit hashes still bind all effect bodies');
 item.tooltip.description+='改变';item.modeTooltips.hex.basisHash=itemTooltipBasis(item);
 assert.deepEqual(get(local),[]);
});
