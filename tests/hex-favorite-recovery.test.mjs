import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import game from '../data/game.json' with {type:'json'};
import FavoriteList from '../src/generated/FavoriteList.mjs';
import {hexFavoriteIsCurrent,hexCurrentAugmentIds} from '../src/core/hex-acquisition.mjs';
import {isCurrentHexData} from '../src/core/hex-data-current.mjs';
import {createHexRoundStore,hexRoundForHero} from '../src/core/hex-round.mjs';
import {defaultState,saveState,readState} from '../services/storage.mjs';

const personal={id:'hex:'+game.patch+':Sona:1141',title:'娑娜',version:game.version,champion:'Sona',type:'hex',augments:[1141]};
test('a personal shortlist requires readable current IDs, not an authored effect review',()=>{
 assert.equal(isCurrentHexData(game),false);
 for(const changes of [{},{version:game.patch+'.9'},{champion:null,augments:[1336]},{ownedAugmentIds:[1004]}]){
  assert.equal(hexFavoriteIsCurrent(game,{...personal,...changes}),true);
 }
 const disabled=game.augments.find(a=>a.catalogEnabled===false);
 for(const changes of [{version:'16.21.1'},{version:game.patch},{version:123},{champion:'Missing'},{augments:[]},
  {augments:[1141,1141]},{augments:[1141,99999]},{augments:[disabled.id]},{augments:[3176]},{augments:[3170]},
  {augments:['1141']},{comboId:'legacy'},{creativePlan:{}},{loadoutId:'old-route'}]){
  assert.equal(hexFavoriteIsCurrent(game,{...personal,...changes}),false,JSON.stringify(changes));
 }
 for(const change of [{sources:{}},{augmentVersion:'16.21.1'},{augmentError:'offline'},{augments:[]},
  {augments:game.augments.map(a=>a.id===1141?{...a,name:' '}:a)}]){
  assert.equal(hexFavoriteIsCurrent({...game,...change},personal),false);
 }
});

test('favorite rows require same-patch shortlist IDs and all current data sources',()=>{
 const data={
  patch:'16.21',version:'16.21.1',champions:[{id:'Ahri'}],augments:[{id:1002,key:'fixture-current',name:'当前强化'}],
  sources:{
   augmentDescriptions:'https://raw.communitydragon.org/16.21/game/maps/modespecificdata/kiwi.bin.json',
   augments:'https://raw.communitydragon.org/16.21/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',
   items:'https://ddragon.leagueoflegends.com/cdn/16.21.1/data/zh_CN/item.json',
  },
 };
 const current={id:'current',type:'hex',version:data.version,champion:'Ahri',augments:[1002]};
 const favorites=[{...current,id:'obsolete',version:'16.20.1'},current,{...current,id:'invalid',augments:[99999]}];
 const rows=data=>FavoriteList.computed.rows.call({data,favorites});
 assert.deepEqual(rows(data).map(({id,index})=>({id,index})),[{id:'current',index:1}]);
 for(const key of Object.keys(data.sources)){
  assert.deepEqual(rows({...data,sources:{...data.sources,[key]:undefined}}),[],key);
 }
});

const source=await fs.readFile('src/app.mjs','utf8');
function part(from,to){
 const start=source.indexOf(from),end=source.indexOf(to,start);
 assert.ok(start!==-1&&end>start,from);
 return source.slice(start,end);
}
test('Sona 1141 survives a real settings reload and opens from the Vue row without changing active or manual notes',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rb-shortlist-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=createHexRoundStore();
 store.observe({connected:true,phase:'InProgress',mode:'hex',gameId:271,hero:'Sona'},game);
 store.change({...store.snapshot().live,operation:'own',id:1336},game);
 store.select('Ahri',game);
 store.change({...store.snapshot().manual,operation:'own',id:1004},game);
 const before=store.snapshot(),calls=[],messages=[];
 const hidden={...personal,version:'16.20.1',ownedAugmentIds:[1004]};
 const ctx=vm.createContext({saved:{...defaultState(),favorites:[hidden]},data:game,hexFavoriteIsCurrent,hexCurrentAugmentIds,hexRoundForHero,
  hexHero:'Sona',hexSelected:[1141],hexOwned:[1336],hexOptions:[1048],hexRoundSnapshot:before,hexCategory:'other',hexRarity:'other',
  windowLayout:{docked:false},companionTab:'',route:'hex',selectionRequestContext:()=>271,overlay:{firstElementChild:null},buildView:null,
  favoriteSaving:false,dataReady:true,render(){},toast:message=>messages.push(message),champ:id=>game.champions.find(c=>c.id===id),
  api:{hexRound:async({operation})=>{calls.push(operation);return store.snapshot();}},
  persist:()=>saveState(dir,ctx.saved)});
 vm.runInContext(part('function currentHexRound()','async function changeHexRound(')+
  part('function changeRoute(', 'let ongoingObservedPhase=')+
  part('const hexFavoriteIndex=', 'async function openBuildHexWorkbench(')+
  part('async function changeFavorites(', 'function finishDrag(')+
  "async function click(action,index){const el={dataset:{index}};if(false){}"+
  part("else if(action==='save-hex')","else if(action==='review-obsolete-hex')")+
  part("else if(action==='open-favorite')","else if(action==='auto-sync')")+"}",ctx);
 await ctx.click('save-hex');
 assert.match(messages[0],/已收藏/u);
 ctx.saved=await readState(dir);
 assert.equal(ctx.saved.favorites.length,2);
 assert.equal(ctx.saved.favorites[1].version,hidden.version);
 const saved=ctx.saved.favorites[0];
 assert.notEqual(saved.id,hidden.id);
 assert.deepEqual(saved.augments,[1141]);
 assert.deepEqual(saved.ownedAugmentIds,[]);
 assert.deepEqual(saved.compareIds,[]);
 // Reopen a legacy record which captured a different game's options/owned.
 await saveState(dir,{...ctx.saved,favorites:[hidden,{...saved,ownedAugmentIds:[1004],compareIds:[1048]}]});
 ctx.saved=await readState(dir);
 const rows=FavoriteList.computed.rows.call({data:game,favorites:ctx.saved.favorites});
 assert.equal(rows.length,1);
 assert.equal(rows[0].index,1);
 assert.equal(FavoriteList.methods.augmentText.call({data:game},rows[0]),'全心为你');
 Object.assign(ctx,{route:'favorites',hexSelected:[],hexHero:'Ahri',hexOwned:[1004],hexOptions:[1048]});
 await ctx.click('open-favorite',rows[0].index);
 assert.equal(ctx.route,'hex');assert.equal(ctx.hexHero,'Sona');
 assert.equal(ctx.hexCategory,'all');assert.equal(ctx.hexSelectedOnly,true);
 assert.deepEqual([...ctx.hexSelected],[1141]);
 assert.deepEqual([...ctx.hexOwned],[1336]);
 assert.deepEqual([...ctx.hexOptions],[]);
 assert.deepEqual(calls,['snapshot']);assert.deepEqual(store.snapshot(),before);
 await ctx.click('save-hex');
 assert.deepEqual((await readState(dir)).favorites.map(f=>f.version),[hidden.version]);
 ctx.saved.favorites=Array.from({length:500},(_,i)=>({...hidden,id:String(i)}));
 await assert.rejects(ctx.click('save-hex'),/500/u);
 assert.equal(ctx.saved.favorites.length,500);
});
