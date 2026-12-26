// Current drawer ownership and asynchronous context contracts.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';
import {createHexRoundStore,hexRoundForHero} from '../src/core/hex-round.mjs';
import {readOnlyConfigurationMarkup,readOnlyConfigurationAction} from '../src/companion-view.mjs';
import {renderHexComparison} from '../src/hex-view.mjs';
import {hexConfigurationView} from '../src/hex-configuration-view.mjs';
import builds from '../data/hex-builds.json' with {type:'json'};
import {getBuild} from '../src/core/builds.mjs';
import {validatePreparation} from '../src/core/preparation.mjs';
import {preparationEquipment} from '../src/core/complete-gear.mjs';
import {createItemSet} from '../src/core/item-sets.mjs';
import {itemSetControls} from '../src/item-sets-view.mjs';
import {escape as e} from '../src/ui.mjs';
const data=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url))),source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const plan=(hero,items)=>({selection:{id:hero,mode:'hex'},build:{champion:hero,mode:'hex',items:items.map(id=>data.items[id])}});
const input={data,hero:'Ahri',options:[],owned:[1318]};

function extract(name,next){return source.slice(source.indexOf(name),source.indexOf(next,source.indexOf(name)));}
test('Ahri ownership and undo update the editable drawer and both shop actions without changing saved choices',async()=>{
 const store=createHexRoundStore(),game={...data,hexBuilds:builds.entries},champ=id=>game.champions.find(c=>c.id===id);
 store.observe({connected:true,phase:'InProgress',mode:'hex',gameId:19,hero:'Ahri'},game);
 const selection={id:'Ahri',role:'mid',mode:'hex',conditions:[],coreIndex:0,ownedAugmentIds:[]};
 const buildView=structuredClone(selection),saved=validatePreparation(selection),writes=[],overlay={};
 const ctx=vm.createContext({
  data:game,champ,getBuild,buildView,overlay,client:{},slots:[],route:'draft',windowLayout:{docked:false},dataReady:true,
  hexHero:'Jinx',hexRoundForHero,guideSelection:null,companionPreparation:()=>null,configurationReadOnly:s=>!!s.readOnly,
  buildSelection:()=>selection,rememberPreparation:s=>assert.deepEqual(validatePreparation(s),saved),
  buildRenderInteraction:{defer:()=>false},buildReturn:null,activeOverlaySelect:null,pendingBuildRender:false,
  refreshingBuilds:new Set(),buildErrors:new Map(),runeAppliedKeys:new Set(),boot:{},saved:{},ROLES:[],
  preserveOverlay:()=>()=>{},preparationEquipment,itemSetControls,createItemSet,e,itemSetStatuses:new Map(),
  itemSetPending:'',clientPreparing:false,readOnlyPreparation:()=>false,itemSetSuccessStatus:()=>({text:'ok'}),
  api:{exportItemSet:set=>{writes.push(set);return {exported:true};},importItemSet:set=>{writes.push(set);return {};}},
  ...Object.fromEntries(('taskOwnRole maybeRefreshBuild syncPreparedGuide buildKey buildSelectionContext savedBuild gameDescription '+
   'button portrait rankedCurveLink sourceOpponentNotice loadoutSelector clientControls preparationSummary currentPlayerSelection '+
   'runeApplicationKey gearSelector coreRouteChoices bottomQuestPlanControl laterItemSelector asset skillSelector summonerSelector '+
   'comboSourceLinks dateLabel foldConfigurationSections reflectRunePending render preparationGameId toast').split(' ').map(k=>[k,()=>''])),
 });
 vm.runInContext(extract('let hexPoolRound=', 'let hexHeroSelectionRevision=')+
  extract('function hexPreparedPlan(', 'function renderHexTools')+extract('function renderBuild(){','function showResult(')+
  extract('async function useItemSet(', 'async function applyPreparedRunes('),ctx);
 ctx.acceptHexRound(store.snapshot());ctx.renderBuild();
 const update=operation=>ctx.acceptHexRound(store.change({...store.snapshot().live,operation,id:1004},game));
 assert.match(overlay.innerHTML,/残疫/);
 update('own');
 assert.doesNotMatch(overlay.innerHTML,/残疫/);
 assert.ok(!ctx.hexPreparedPlan('Ahri').build.items.some(i=>i.id===3118));
 const set=createItemSet(champ('Ahri'),buildView.build,game),fingerprint=JSON.stringify(set);
 assert.ok(overlay.innerHTML.includes(e(fingerprint)));
 assert.ok(!set.blocks.some(b=>b.items.some(i=>i.id==='3118')));
 for(const action of ['export-item-set','import-item-set'])await ctx.useItemSet(action,{
  dataset:{itemsetView:'drawer',plan:'Ahri:mid:hex'},closest:()=>({dataset:{itemsetFingerprint:fingerprint}})});
 assert.deepEqual(writes,[set,set]);
 assert.deepEqual(buildView.ownedAugmentIds,[]);
 for(const view of [{...selection,readOnly:true},{...selection,snapshotPreview:true}])assert.equal(ctx.hexBuildSelection(view),view);
 update('remove');
 assert.match(overlay.innerHTML,/残疫/);
 assert.ok(createItemSet(champ('Ahri'),buildView.build,game).blocks.some(b=>b.items.some(i=>i.id==='3118')));
});

test('opening the actual drawer workbench keeps the view and rejects ownership changes during the await',async()=>{
 const original={id:'Ahri',role:'mid',mode:'hex',coreId:'chosen-core',laterIds:[3157]},ctx=vm.createContext({buildView:original,client:{},taskOwnRole:()=>'',configurationReadOnly:v=>!!v.readOnly,chooseHexHero:async id=>{assert.equal(id,'Ahri');return true;},renderBuild:()=>{}});
 vm.runInContext(extract('async function openBuildHexWorkbench(){','function finishHexWorkbenchChange'),ctx);await ctx.openBuildHexWorkbench();assert.equal(ctx.buildView,original);assert.equal(original.hexWorkbench,true);assert.deepEqual(original.laterIds,[3157]);
 delete original.hexWorkbench;ctx.chooseHexHero=async()=>{ctx.buildView={id:'Ashe',mode:'hex'};return true;};await assert.rejects(ctx.openBuildHexWorkbench(),/配置窗口已变化/);assert.equal(original.hexWorkbench,undefined);
 ctx.buildView=original;ctx.chooseHexHero=async()=>false;await ctx.openBuildHexWorkbench();assert.equal(ctx.buildView,original);assert.equal(original.hexWorkbench,undefined);
 ctx.buildView={...original,readOnly:true};let called=false;ctx.chooseHexHero=async()=>{called=true;};await assert.rejects(ctx.openBuildHexWorkbench(),/本人海克斯配置/);assert.equal(called,false);
 for(const action of ['build-hex-open','build-hex-back','own-augment','compare-augment'])assert.equal(readOnlyConfigurationAction(action),false);assert.match(readOnlyConfigurationMarkup('<button data-action="build-hex-open">比较</button>'),/disabled aria-disabled/);
});
test('drawer changes bind to the displayed round rather than a different handbook hero, and reject expired contexts',async()=>{
 let token=0;const store=createHexRoundStore({newToken:()=>String(++token)});store.observe({connected:true,phase:'ChampSelect',mode:'hex',gameId:19,hero:'Ahri'},data);store.select('Ashe',data);let snapshot=store.snapshot();const live=snapshot.live,manual=snapshot.manual,element={closest:()=>({dataset:{hexContext:live.context,hexRevision:live.revision}})};
 const ctx=vm.createContext({hexRoundSnapshot:snapshot,hexHero:'Ashe',currentHexRound:()=>manual,chooseHexHero:()=>{throw Error('Must not select another hero');},api:{hexRound:async value=>store.change(value,data)},acceptHexRound:value=>{ctx.hexRoundSnapshot=value;},refreshHexNotes:()=>{}});
 vm.runInContext(extract('async function changeHexRound(', 'let toastTimer'),ctx);await ctx.changeHexRound('own',1318,element);assert.deepEqual(store.snapshot().live.owned,[1318]);assert.deepEqual(store.snapshot().manual.owned,[]);
 await assert.rejects(ctx.changeHexRound('remove',1318,element),/记录已变化/);ctx.hexRoundSnapshot={...store.snapshot(),live:null};await assert.rejects(ctx.changeHexRound('own',1002,element),/记录已变化/);assert.deepEqual(store.snapshot().manual.owned,[]);
 assert.equal(hexRoundForHero(store.snapshot(),'Ashe').owned.length,0);
});

test('RB-04 marks the main-window record pending immediately and lets the user retry after failure',async()=>{
 const gate=Promise.withResolvers(),record={context:'round',revision:0,hero:'Ahri'},requests=[];
 const element={closest:()=>({dataset:{hexContext:record.context,hexRevision:record.revision}})};
 const ctx=vm.createContext({hexRoundSnapshot:{live:record},currentHexRound:()=>record,
  api:{hexRound:async value=>{requests.push(value);if(requests.length===1)await gate.promise;return {revision:1};}},
  acceptHexRound(){},refreshHexNotes(){}});
 vm.runInContext(extract('async function changeHexRound(', 'let toastTimer'),ctx);
 const pending=ctx.changeHexRound('own',1318,element);
 assert.equal(element.disabled,true);
 assert.equal(await ctx.changeHexRound('own',1002,element),false);
 assert.equal(requests.length,1);
 const rejected=assert.rejects(pending,/mock failure/u);
 gate.reject(Error('mock failure'));
 await rejected;
 assert.equal(element.disabled,false);
 assert.equal(await ctx.changeHexRound('own',1318,element),true);
 assert.equal(requests.length,2);
});

test('RB-04 both comparison surfaces keep undo available and retire manual entry for a recorded round',()=>{
 const round={context:'round',revision:4,gameId:'100',hero:'Ahri',recordedId:1318,options:[],owned:[1318]};
 for(const output of [renderHexComparison({...input,round}),hexConfigurationView({data,hero:data.champions.find(hero=>hero.id==='Ahri'),round})]){
  assert.match(output,/本轮已记录/u);
  assert.match(output,/data-action="remove-owned" data-id="1318"/u);
  assert.doesNotMatch(output,/data-hex-option-input|data-action="own-augment"|hex-decision-reroll/u);
 }
});
test('the actual handbook resolves the complete current Hex selection before falling back to the default role',()=>{
 const support={id:'Ahri',role:'support',mode:'hex',laterIds:[3157],coreId:'chosen-support'},ctx=vm.createContext({data,champ:id=>data.champions.find(c=>c.id===id),profile:()=>({roles:['mid']}),buildView:null,buildSelection:()=>{throw Error('No drawer');},companionPreparation:()=>({selection:support}),guideSelection:{id:'Ashe',role:'bottom',mode:'hex',laterIds:[3031]},rememberedPreparation:s=>({...s,laterIds:[3089]}),getBuild:(hero,role,d,selection)=>({champion:hero.id,role,mode:selection.mode,items:(selection.laterIds||[]).map(id=>d.items[id])})});
 Object.assign(ctx,{hexRoundSnapshot:{},hexRoundForHero});
 vm.runInContext(extract('function hexPreparedPlan(', 'function renderHexTools'),ctx);const actual=ctx.hexPreparedPlan('Ahri');assert.equal(actual.selection,support);assert.equal(actual.build.role,'support');assert.deepEqual(actual.build.items.map(i=>i.id),[3157]);
 ctx.companionPreparation=()=>null;ctx.guideSelection=support;assert.equal(ctx.hexPreparedPlan('Ahri').selection,support);
 const drawer={...support,role:'top',laterIds:[3152]};ctx.buildView=drawer;ctx.buildSelection=()=>drawer;assert.equal(ctx.hexPreparedPlan('Ahri').selection,drawer);ctx.buildView={...drawer,readOnly:true};ctx.buildSelection=()=>ctx.buildView;assert.equal(ctx.hexPreparedPlan('Ahri').selection,support);
 ctx.guideSelection={...support,id:'Ashe'};const fallback=ctx.hexPreparedPlan('Ahri');assert.equal(fallback.selection.role,'mid');assert.deepEqual(fallback.selection.laterIds,[3089]);assert.equal(ctx.hexPreparedPlan('Unknown'),null);
});
