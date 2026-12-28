import {hexAugmentReference} from './hex-augment-reference.mjs';
import {hexPlayerRoutes} from './hex-routes.mjs';
import {hexItemSynergies} from './hex-item-synergies.mjs';
import {hexPairedMicroRoutes,hexMicroFallback} from './hex-micro-routes.mjs';
import {hexRouteCard} from './hex-route-card.mjs';
import {hexDecision} from './hex-decisions.mjs';
import {isReadableHexData,HEX_DATA_PENDING} from './hex-data-current.mjs';

// The scanner ranks current offers separately. The legacy 4.0 explanation
// rules must not be enabled by freshness of a newer statistical catalogue.
export function projectHexGuide({data,selection:s,hexReady,build,preparedRoute,inventory,inventoryKnown,live}){
 const defaults={
  augmentKind:s.augmentIds.length?'我的强化备选':'英雄强化参考',
  hexMicroPending:hexReady?'该英雄的配套路线尚待核对；可在主界面查看单项强化与装备来源。':HEX_DATA_PENDING,
 };
 // No catalogue projection or paired augment search during Rift inventory updates.
 if(s.mode!=='hex')return {...defaults,augments:[],ownedAugments:[],hexMicroRoutes:[],
  hexRoutes:[],hexItemSynergies:[],hexDecision:null,comparison:[]};
 const hexReadable=isReadableHexData(data);
 const referenceIds=build.reference?.augmentIds||[];
 const augmentIds=s.augmentIds.length?s.augmentIds:!hexReady?[]:referenceIds.slice(0,5);
 const augmentRecord=id=>{
  if(!hexReady&&!hexReadable)return null;
  const a=hexAugmentReference(data.augments.find(a=>a.id===id),{patch:data.patch,mode:s.mode});
  return a?{id:a.id,name:a.name,rarity:a.rarity,description:a.description,status:a.descriptionStatus||'complete',...(a.review?{review:a.review}:{})}:null;
 };
 const augments=augmentIds.map(augmentRecord).filter(Boolean);
 const ownedAugments=(s.ownedAugmentIds||[]).map(id=>augmentRecord(id)||{id,name:'未收录强化 #'+id,description:'当前资料未收录，请核对局内强化。',status:'missing'});
 const options=s.liveOfferIds??s.compareIds??[];
 const hexChoices=hexReady?hexDecision({data,hero:s.id,options,owned:s.ownedAugmentIds,
  routeProfile:build.routeProfile,liveInventory:inventoryKnown?inventory:null,inventoryKnown,
  ...(live?{round:live.round,allies:live.allies,enemies:live.enemies}:{})}):null;
 const authored=hexReady||hexReadable?hexPlayerRoutes({data,hero:s.id,owned:s.ownedAugmentIds,options}):[];
 const synergies=hexItemSynergies({data,hero:s.id,mode:s.mode,owned:s.ownedAugmentIds,options,routeProfile:build.routeProfile,preparedItems:preparedRoute,inventory,inventoryKnown}).filter(route=>!authored.some(other=>other.augment.id===route.augment.id));
 const hexRoutes=[...authored,...synergies].sort((a,b)=>Number(b.state==='owned')-Number(a.state==='owned')||Number(b.state==='offered')-Number(a.state==='offered'));
 const paired=hexPairedMicroRoutes({data,hero:s.id,owned:s.ownedAugmentIds,options,routes:hexRoutes,limit:30});
 const remaining=!hexReadable&&paired.some(r=>r.kind==='item-synergy')&&paired.length<3?hexMicroFallback({data,hero:s.id,items:preparedRoute.filter(i=>!paired.some(r=>r.items.some(p=>String(p.id)===String(i.id)))),augments:ownedAugments.filter(a=>!paired.some(r=>r.augments.some(p=>p.id===a.id))).map(a=>({...a,owned:true}))}):[];
 const actualAugments=!hexReady&&hexReadable?[...ownedAugments.map(a=>({...a,owned:true})),...options.map(augmentRecord).filter(Boolean).map(a=>({...a,offered:true}))]:[];
 const fallback=paired.length&&!hexReadable?[]:hexReady?hexMicroFallback({data,hero:s.id,items:preparedRoute,augments:[...ownedAugments.map(a=>({...a,owned:true})),...augments]}):hexReadable?hexMicroFallback({data,hero:s.id,items:preparedRoute,augments:actualAugments,reference:build.reference,build}):[];
 const microRoutes=(paired.length?[...paired,...(hexReadable?fallback:remaining)].slice(0,30):fallback).map(route=>({
  ...route,
  card:hexRouteCard(route,build),
  augments:route.augments.map(augment=>({...augment,rarity:data.augments.find(entry=>entry.id===augment.id)?.rarity}))
 }));
 return {...defaults,augments,ownedAugments,hexMicroRoutes:microRoutes,hexRoutes:hexReady?hexRoutes:authored,
  hexItemSynergies:synergies,hexDecision:hexChoices?{reroll:hexChoices.reroll,set:hexChoices.set}:null,
  comparison:hexChoices?.rows||[]};
}
