import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/hex-builds.json' with {type:'json'};

import {getBuild} from '../src/core/builds.mjs';
import {preparationEquipment} from '../src/core/complete-gear.mjs';
import {configurationChoices} from '../src/core/configuration-choices.mjs';
import {validatePreparation} from '../src/core/preparation.mjs';
import {hexPartyCells,hexPartyDraft} from '../src/core/hex-party-draft.mjs';
import {createRecommendationFamiliarityState} from '../src/core/recommendation-familiarity-state.mjs';
import {hexDraftProfile} from '../src/core/hex-draft-profiles.mjs';
import {characterSourceURL,dataDragonMechanicURL} from '../src/core/mechanic-source.mjs';
import {hexChampionStatistics,normalizeHexChampionStatistics} from '../src/core/hex-champion-statistics.mjs';
import {pickEligibilityContext} from '../src/core/pick-eligibility.mjs';
import {hexDraftView} from '../src/hex-draft-view.mjs';
import {hexConfigurationView} from '../src/hex-configuration-view.mjs';
import {companionView} from '../src/companion-view.mjs';
import {hexMicroHint} from '../src/core/hex-micro-hint.mjs';
const data={...game,hexBuilds:builds.entries},key=id=>data.champions.find(h=>h.id===id).key;
const client=()=>({connected:true,phase:'ChampSelect',mode:{id:'hex'},party:{members:[{cellId:0},{cellId:2},{cellId:99}]},session:{gameId:1,localPlayerCellId:0,myTeam:['Lux','Ashe','Veigar','Sona','Jinx'].map((id,cellId)=>({cellId,championId:key(id)})),bench:{championIds:['Malphite','Xerath','Lux','Ashe','Sona'].map(key)}}});
test('party scope uses current public cells, keeps ordinary teammates fixed and never revives saved lane membership',()=>{
 const c=client(),before=structuredClone(c),model=hexPartyDraft({data,client:c});
 assert.deepEqual(hexPartyCells(c),[0,2]);assert(model.lineups.length>0);
 for(const row of model.lineups){assert.deepEqual(row.members.map(p=>p.cellId),[0,2]);assert.equal(new Set(row.members.map(p=>p.hero.id)).size,2);assert(!row.members.some(p=>['Ashe','Sona','Jinx'].includes(p.hero.id)));assert.equal(row.pending,row.members.some(({hero})=>{
  const profile=hexDraftProfile(hero,data.patch);
  return !profile||Object.values(profile.traits).includes(null);
 }));}
 assert.equal(model.board.find(r=>r.hero.id==='Lux').selected,'self');assert.equal(model.board.find(r=>r.hero.id==='Ashe').selected,'teammate');
 assert.deepEqual(hexPartyCells(c,[{clientCellId:2,partyManual:true,party:false},{clientCellId:0,partyManual:true,party:false}]),[0]);assert.deepEqual(c,before);
});
function wideBench(){
 const c=client(),favorites=['Gangplank','Graves','JarvanIV'],excluded=new Set([...c.session.myTeam.map(p=>p.championId),...favorites.map(key)]);
 c.party.members=c.session.myTeam.map(({cellId})=>({cellId}));
 c.session.bench.championIds=[...data.champions.filter(h=>!excluded.has(h.key)).slice(0,47).map(h=>h.key),...favorites.map(key)];
 return {data,client:c,history:{usage:{sampled:84,counts:{Gangplank:55,Graves:18,JarvanIV:11}},mass:.85}};
}
test('shared bench finds legal mains beyond hero 32 while preserving the public board and coverage',()=>{
 const input=wideBench(),neutral=hexPartyDraft({...input,history:null}),model=hexPartyDraft(input);
 const self=row=>row.members.find(p=>p.self).hero.id;
 assert.equal(self(model.lineups[0]),'Gangplank');
 assert.notEqual(self(neutral.lineups[0]),self(model.lineups[0]));
 assert.deepEqual(new Set(model.lineups.map(self)),new Set(Object.keys(input.history.usage.counts)));
 assert.deepEqual(model.board,neutral.board);
 assert.deepEqual(model.lineups.map(r=>r.fit),neutral.lineups.map(r=>r.fit));
 assert.equal(new Set(model.lineups.map(r=>r.members.map(p=>p.hero.id).sort().join())).size,6);
 for(const row of model.lineups)assert.equal(new Set(row.members.map(p=>p.hero.key)).size,5);
 for(const history of [{...input.history,mass:0},{usage:{sampled:2,counts:{Graves:2}}},{usage:{sampled:1,counts:{Graves:20}}}]){
  assert.deepEqual(hexPartyDraft({...input,history}),neutral);
 }
});
test('Hex main and companion show the same preferred pick and never apply it in read-only recovery',()=>{
 const input=wideBench(),{history,...props}=input;
 const first=html=>html.split('class="hex-party-lineup"')[1].match(/data-id="([^"]+)"/)[1];
 assert.equal(first(hexDraftView(input)),'Gangplank');
 assert.equal(first(companionView({...props,tab:'recommend',hexHistory:history})),'Gangplank');
 assert.equal(hexDraftView({...input,readOnly:true}),hexDraftView({...props,readOnly:true}));
 assert.doesNotMatch(hexDraftView(input),/sampled|familiarityMass|"counts"/);
});
test('a stale shared bench cannot assign a held hero to another cell or promote a disabled favorite',()=>{
 const c=client();
 c.session.bench.championIds.push(key('Veigar'),key('Xerath'));
 const history={usage:{sampled:90,counts:{Veigar:45,Malphite:45}},mass:1};
 c.eligibility={context:pickEligibilityContext(c.session),localPlayerCellId:0,receivedAt:new Date().toISOString(),pickable:[key('Lux'),key('Xerath')],disabled:[key('Malphite')]};
 const model=hexPartyDraft({data,client:c,history});
 assert.ok(model.lineups.length);
 assert.equal(model.board.filter(p=>p.hero.id==='Xerath').length,1);
 for(const row of model.lineups)for(const p of row.members){
  assert.ok(p.hero.id==='Xerath'||p.hero.key===c.session.myTeam[p.cellId].championId);
 }
});
test('Hex preferences follow a single live cell and account, freeze partial scans and drop on revocation',()=>{
 const {client:c,history}=wideBench(),state=createRecommendationFamiliarityState();
 const a={...history,status:'loading',session:'a'.repeat(32)},next={...a,status:'ready',usage:{sampled:20,counts:{Xerath:20}}};
 const read=(summary,client=c,mass=.85)=>state.hexBench(client,summary,mass);
 const first=read(a);
 assert.deepEqual(first,history);
 assert.equal(read(next),first);
 assert.deepEqual(read(next,c,.5),{usage:a.usage,mass:.5});
 const imported={...next,cached:true,basis:'current-season-screenshot'};
 assert.deepEqual(read(imported),{usage:next.usage,mass:.85});
 assert.equal(read(imported),read(imported));
 assert.deepEqual(read({...a,session:'b'.repeat(32)}),history);
 assert.deepEqual(read(next,{...c,session:{...c.session,gameId:2}}).usage,next.usage);
 for(const invalid of [{...c,connected:false},{...c,phase:'Lobby'},{...c,mode:{id:'rift'}},
  {...c,session:{...c.session,myTeam:[...c.session.myTeam,c.session.myTeam[0]]}}]){
  assert.equal(read(a,invalid),null);
  assert.deepEqual(read(a),history);
 }
 assert.equal(read({...a,session:''}),null);
 assert.equal(read({...a,status:'offline',cached:true}),null);
 assert.equal(read({...a,usage:{sampled:1,counts:{Lux:3}}}),null);
 assert.equal(read(a,c,0),null);
});
test('the renderer adopts Hex history once, clears it on revocation and does not launch a Rift search',()=>{
 const source=fs.readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
 const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
 let renders=0;
 const context=vm.createContext({client:client(),saved:{preferences:{familiarityMass:.85}},data,
  championUsage:null,history:{observeClient(){}},ongoing:{observeClient(){}},windowLayout:{docked:false},
  route:'draft',results:[],offset:0,createRecommendationFamiliarityState,
  markResultStale(){},cancelRecommendation(){},render(){renders++;},queueCompanionRecommendation(){},
  recommendationInput:()=>assert.fail('Unexpected Rift request'),recommendationKey:()=>assert.fail('Unexpected Rift comparison')});
 vm.runInContext(part('const recommendationFamiliarity=createRecommendationFamiliarityState();','function currentRoleEvidence(')+
  part('function acceptChampionUsage(','const historyTooltips='),context);
 const session='c'.repeat(32),usage={sampled:12,counts:{Xerath:12}};
 context.acceptChampionUsage({session,revision:1,status:'loading',usage});
 assert.equal(renders,1);
 context.acceptChampionUsage({session,revision:2,status:'ready',usage:{sampled:40,counts:{Xerath:38,Lux:2}}});
 assert.equal(renders,1);
 assert.deepEqual(context.hexBenchHistory().usage,usage);
 context.acceptChampionUsage({session:'',revision:3,status:'offline'});
 assert.equal(context.hexBenchHistory(),null);
 assert.equal(renders,2);
 context.acceptChampionUsage({session,revision:2,status:'ready',usage});
 assert.equal(context.hexBenchHistory(),null);
});
test('fresh local eligibility does not borrow ownership for friends, and stale restrictions are not reused',()=>{
 const c=client();c.eligibility={context:pickEligibilityContext(c.session),localPlayerCellId:0,receivedAt:new Date().toISOString(),pickable:[key('Lux')],disabled:[key('Malphite')]};
 let model=hexPartyDraft({data,client:c});assert(model.lineups.every(r=>r.members.find(p=>p.self).hero.id==='Lux'));assert(model.lineups.some(r=>r.members.some(p=>!p.self&&p.hero.id==='Xerath')));assert(!model.lineups.some(r=>r.members.some(p=>p.hero.id==='Malphite')));
 c.eligibility.receivedAt=new Date(Date.now()-60000).toISOString();model=hexPartyDraft({data,client:c});assert(model.lineups.some(r=>r.members.some(p=>p.hero.id==='Malphite')));
 for(const next of [{...c,connected:false},{...c,phase:'InProgress'},{...c,mode:{id:'rift'}}])assert.equal(hexPartyDraft({data,client:next}).lineups.length,0);
});
test('unavailable current statistics never turn archived percentages into current hero or team rates',()=>{
 const unavailable={...data,augmentError:'offline'};assert.equal(hexChampionStatistics(unavailable),null);const html=hexDraftView({data:unavailable,client:client()});
 assert.doesNotMatch(html,/data-win-rate="[0-9]|阵容胜率\s*[0-9]|样本\s*[1-9]/);assert.match(html,/待核/);
});
// These synthetic transport records test parser validation, not live evidence.
test('hero statistics parser keeps unknown samples and rejects changed source, patch, future time and percentage units',()=>{
 const row={championId:String(key('Lux')),version:data.patch,date:'2026-11-08',winRate:.51,numGames:null,numWinGames:null,source:'tencent',region:'CN'},options={champions:data.champions,patch:data.patch,fetchedAt:'2026-11-09T00:00:00Z'};
 assert.equal(normalizeHexChampionStatistics([row],options).rows[0].samples,null);
 for(const changed of [{...row,version:'16.20'},{...row,numGames:1000},{...row,source:'opgg'},{...row,date:'2026-11-10'},{...row,winRate:51}])assert.throws(()=>normalizeHexChampionStatistics([changed],options));
});
test('unknown owned records retain scoped removal and compact hints distinguish owned, offered and suggested',()=>{
 const hero=data.champions.find(h=>h.id==='Lux'),round={hero:hero.id,context:'stale-owned',revision:8,owned:[999999],options:[]};
 for(const value of [data,{...data,augmentError:'offline'}]){
  const html=hexConfigurationView({data:value,hero,round});assert.match(html,/data-hex-context="stale-owned"/);assert.match(html,/data-action="remove-owned"[^>]*data-id="999999"/);
 }
 const entry={id:1,core:true,name:'Protocol icon',brief:'Requires an actual purchase'};
 assert.match(hexMicroHint({},entry,'augment').brief,/^需选到。/);assert.match(hexMicroHint({},{...entry,offered:true},'augment').brief,/^本轮若选。/);assert.match(hexMicroHint({},{...entry,owned:true},'augment').brief,/^已选。/);
});

// Keep current real equipment while omitting augments to exercise the source-only branch.
const sourceData={...game,augments:[],hexBuilds:{Camille:builds.entries.Camille}};
const sourceHero=sourceData.champions.find(h=>h.id==='Camille');
const sourceSelection={id:sourceHero.id,role:'top',mode:'hex'};
const sourceBuild=getBuild(sourceHero,sourceSelection.role,sourceData,sourceSelection);
const sourceRound={hero:sourceHero.id,context:'source-reference',revision:1,owned:[],options:[]};
const sourceClient=()=>{const c=client();c.session.myTeam[0].championId=sourceHero.key;return c;};
const sourceRows=html=>[...html.matchAll(/<section class="configuration-choice hex-source-choice ([^"]*)" data-source-config="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)];

test('Hex shows the first three distinct source equipment choices and uses the actual configuration IDs',()=>{
 const selection=validatePreparation({...sourceSelection,summonerIds:[...sourceBuild.summoners].reverse()});
 const build=getBuild(sourceHero,selection.role,sourceData,selection),choices=configurationChoices(sourceData,selection,build);
 const gear=choice=>preparationEquipment(sourceData,choice.build,choice.selection).map(item=>String(item.id));
 assert.deepEqual(choices.slice(0,2).map(choice=>choice.id),['current','default']);
 assert.deepEqual(gear(choices[0]),gear(choices[1]));
 const html=companionView({data:sourceData,client:sourceClient(),tab:'plan',hexRound:sourceRound,plan:{selection,build}});
 const rows=sourceRows(html);
 assert.equal(rows.length,3);
 assert.equal(rows[0][1],'is-current');
 assert.equal(rows[0][2],'current');
 assert.doesNotMatch(rows[0][3],/data-action="configuration-switch"/);
 assert.equal((html.match(/class="hex-source-meta"/g)||[]).length,1);
 assert.doesNotMatch(html,/class="hex-source-more"/);
 assert(html.indexOf('class="hex-source-reference"')<html.indexOf('class="hex-config-pools"'));
 const displayedGear=rows.map(([,current,id,body],index)=>{
  const choice=choices.find(choice=>choice.id===id);
  assert(choice);
  const ids=[...body.matchAll(/data-item-id="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(ids,gear(choice));
  if(index){
   assert.equal(current,'');
   const button=body.match(/<button[^>]*data-action="configuration-switch"[^>]*>/)?.[0];
   assert(button?.includes(`data-config="${id}" data-plan="Camille:top:hex"`));
   assert.doesNotMatch(button,/\bdisabled\b/);
  }
  return ids.join(',');
 });
 assert.equal(new Set(displayedGear).size,3);
});

test('Hex source equipment requires current matching references and keeps peer choices read only',()=>{
 const view=(build,selection=sourceSelection,c=sourceClient())=>companionView({data:sourceData,client:c,tab:'plan',hexRound:sourceRound,plan:{selection,build}});
 for(const reference of [null,{...sourceBuild.reference,patch:'16.20'},{...sourceBuild.reference,mode:'rift'},{...sourceBuild.reference,region:'kr'}]){
  const html=view({...sourceBuild,reference});
  assert.doesNotMatch(html,/class="hex-source-reference"/);
  assert.match(html,/暂无配套方案/);
 }
 for(const html of [view(sourceBuild,{...sourceSelection,readOnly:true}),view(sourceBuild,sourceSelection,client())]){
  const buttons=sourceRows(html).flatMap(row=>[...row[3].matchAll(/<button[^>]*data-action="configuration-switch"[^>]*>/g)]);
  assert.equal(buttons.length,2);
  assert(buttons.every(match=>/\bdisabled\b/.test(match[0])));
 }
});

test('Hex lineup and room tabs do not build the configuration workbench',()=>{
 const round={...sourceRound,get owned(){assert.fail('Workbench read on a different tab');}};
 const plan={selection:sourceSelection,build:{...sourceBuild,get reference(){assert.fail('Source choices read on a different tab');}}};
 for(const tab of ['recommend','room']){
  const html=companionView({data:sourceData,client:sourceClient(),tab,hexRound:round,plan});
  assert.doesNotMatch(html,/class="hex-configuration-workspace"|class="hex-source-reference"/);
 }
});
