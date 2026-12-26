import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';
import {hexAugmentAcquisition} from './hex-acquisition.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './hex-data-current.mjs';
// Main-process owner of bounded, ephemeral notes. Wishlists and reusable builds
// are intentionally independent. Tokens distinguish same-hero successive games.
export function createHexRoundStore({newToken=()=>crypto.randomUUID()}={}){
 let revision=0,live=null,manual=null;
 const trackedOffers=new WeakMap();
 const snapshot=()=>structuredClone({revision,live,manual});
 const make=(hero,gameId=null)=>({context:newToken(),revision:0,hero,gameId,options:[],owned:[]});
 const touch=record=>{record.revision++;revision++;return snapshot();};
 const findHero=hero=>[live,manual].find(row=>row?.hero===hero);
 const validHero=(hero,data)=>data.champions.some(c=>c.id===hero);
 return {
  snapshot,
  setDecisionContext(hero,gameId,context){
   if(!live)return false;
   const next=live.hero===hero&&live.gameId===gameId?context:null;
   if(JSON.stringify(live.decisionContext??null)===JSON.stringify(next))return false;
   if(next)live.decisionContext=next;
   else delete live.decisionContext;
   // Inventory and team changes refresh views without invalidating a pending note edit.
   revision++;
   return true;
  },
  observe({connected,phase,mode,gameId,hero,continuesUnknownGame=false},data){
   if(!connected)return false; // A transient disconnect is not a new game.
   const active=['ChampSelect','GameStart','InProgress','Reconnect'].includes(phase);
   if(!active||mode&&mode!=='hex'){
    if(!live)return false;live=null;revision++;return true;
   }
   const id=/^[1-9]\d{0,19}$/.test(String(gameId||''))?String(gameId):null;
   if(id&&live?.gameId&&id!==live.gameId){live=null;revision++;}
   if(mode!=='hex'||!id||!validHero(hero,data))return false;
   if(live?.gameId===id&&live.hero===hero)return false;
   const unknownOffer=manual?.hero===hero&&trackedOffers.get(manual);
   if(continuesUnknownGame&&unknownOffer?.gameId===null){
    live=manual;manual=null;
    live.gameId=id;unknownOffer.gameId=id;
    touch(live);
    return true;
   }
   live=make(hero,id);revision++;return true;
  },
  select(hero,data){
   if(!validHero(hero,data))throw Error('当前资料没有这位英雄');
   if(live?.hero===hero)return structuredClone(live);
   if(manual?.hero!==hero){manual=make(hero);revision++;}
   return structuredClone(manual);
  },
  reset(value){
   const record=[live,manual].find(row=>row&&row.context===value?.context);
   if(!record||record.revision!==value?.revision)throw Error('本局强化记录已变化，请按当前页面重试');
   record.context=newToken();record.revision++;record.options=[];record.owned=[];revision++;
   delete record.expectedCount;
   delete record.recordedId;
   trackedOffers.delete(record);
   return structuredClone(record);
  },
  closeOffer(hero,gameId=undefined){
   const record=[live,manual].find(row=>{
    const offer=row&&trackedOffers.get(row);
    return row?.hero===hero&&offer&&(gameId===undefined||offer.gameId===gameId);
   });
   if(!record)return false;
   trackedOffers.delete(record);
   delete record.recordedId;
   delete record.expectedCount;
   record.options=[];
   touch(record);
   return true;
  },
  replaceOptions(hero,augmentIds,data,{trackOffer=false,gameId,expectedCount}={}){
   if(!validHero(hero,data))throw Error('当前资料没有这位英雄');
   if(!Array.isArray(augmentIds))throw Error('强化操作不正确');
   if(!isCurrentHexData(data)&&!isReadableHexData(data))throw Error(HEX_DATA_PENDING);
   const options=[...new Set(augmentIds)];
   if(options.length>4)throw Error('最多比较 4 个实际选项，请先移出一个');
   for(const id of options){
    const augment=data.augments.find(a=>a.id===id);
    if(!Number.isSafeInteger(id)||id<1||!augment)throw Error('当前资料没有这项强化');
    // Detected cards use the same acquisition constraint as manually compared offers.
    if(!hexAugmentAcquisition(data,augment).manualOption)throw Error('该特殊强化暂不能作为普通选项录入，请在图鉴查看来源。');
   }
   const current=findHero(hero);
   const record=current||make(hero);
   if(record.recordedId!==undefined)return snapshot();
   if(trackOffer)trackedOffers.set(record,{gameId:gameId===undefined?record.gameId:gameId});
   if(expectedCount===3||expectedCount===4)record.expectedCount=expectedCount;
   else delete record.expectedCount;
   record.options=options;
   if(!current)manual=record;
   return touch(record);
  },
  change(value,data,{trackOffer=false,gameId}={}){
   const record=[live,manual].find(row=>row&&row.context===value?.context);
   if(!record||record.revision!==value?.revision)throw Error('本局强化记录已变化，请按当前页面重试');
   const id=value?.id,op=value?.operation;
   if(!['compare','clear','own','remove'].includes(op))throw Error('强化操作不正确');
   if(record.recordedId!==undefined&&op!=='remove')throw Error('本轮已记录强化，请撤销后再比较或记录');
   if(['compare','own'].includes(op)&&!isCurrentHexData(data)&&!isReadableHexData(data))throw Error(HEX_DATA_PENDING);
   if(op!=='clear'&&(!Number.isSafeInteger(id)||id<1||!(op==='remove'&&record.owned.includes(id))&&!data.augments.some(a=>a.id===id)))throw Error('当前资料没有这项强化');
   if(['compare','own'].includes(op)&&!hexAugmentAcquisition(data,data.augments.find(a=>a.id===id)).manualOption)throw Error('该特殊强化暂不能作为普通选项录入，请在图鉴查看来源。');
   if(op==='compare'){
    if(record.options.includes(id))record.options=record.options.filter(x=>x!==id);
    else{if(record.options.length>=4)throw Error('最多比较 4 个实际选项，请先移出一个');record.options.push(id);}
   }else if(op==='clear'){record.options=[];delete record.expectedCount;}
   else if(op==='own'){
    if(record.owned.includes(id))return snapshot();
    if(record.owned.length>=HEX_OWNED_LIMIT)throw Error(`本局最多记录 ${HEX_OWNED_LIMIT} 个不同强化，请先移除误记项`);
    record.owned.push(id);
    if(trackOffer||trackedOffers.has(record)){
     const offer=trackedOffers.get(record)||{gameId:gameId===undefined?record.gameId:gameId};
     offer.previousOptions=record.options;
     trackedOffers.set(record,offer);
     record.recordedId=id;
    }
    record.options=[];
   }else{
    record.owned=record.owned.filter(x=>x!==id);
    if(record.recordedId===id){
     delete record.recordedId;
     const offer=trackedOffers.get(record);
     record.options=offer?.previousOptions||[];
     if(offer)delete offer.previousOptions;
    }
   }
   return touch(record);
  },
 };
}

export function hexRoundForHero(snapshot,hero){
 return [snapshot?.live,snapshot?.manual].find(row=>row?.hero===hero)||null;
}
// A manual route may inform previews, but must not change a live scanner verdict.
export function hexOfferContext(record,hero,manual){
 if(record?.gameId&&record.hero===hero&&record.decisionContext)return record.decisionContext;
 return {...manual,round:record?.round??(Number.isInteger(record)?record:null)};
}
export function hexRoundSelection(selection,record){
 if(selection?.mode!=='hex')return selection;
 const matching=record?.hero===selection.id,options=matching?record.options:[];
 const {liveOfferIds,...base}=selection;
 return {...base,compareIds:options.slice(0,3),...(options.length===4?{liveOfferIds:options.slice(0,4)}:{}),ownedAugmentIds:matching?[...record.owned]:[]};
}
