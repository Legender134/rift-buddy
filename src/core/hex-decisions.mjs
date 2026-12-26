import {HEX_OWNED_LIMIT} from './hex-note-limits.mjs';
import {createHexRecommendations} from './hex-recommendations.mjs';
import {createAugmentComparison} from './hex-compare.mjs';

const unique=(values,limit)=>[...new Set(Array.isArray(values)?values:[])].slice(0,limit);
const championOf=({data,hero})=>data.champions.find(c=>c.id===hero);
const hexContext=args=>(args.mode===undefined||args.mode==='hex')&&!!championOf(args);
function createAdvice(args){
 const {data,hero,mode='hex'}=args;
 if(mode==='hex')return createHexRecommendations({data,hero});
 const compare=createAugmentComparison({champion:championOf(args),augments:data.augments,patch:data.patch,mode});
 return value=>({bestChoice:null,rows:compare(value).map(row=>({...row,level:'reference',label:'资料参考',mechanicReviewed:false}))});
}
function rankedOptions(args,advice){
 if(!unique(args.liveOfferIds??args.options,4).length)return [];
 const verdict=advice.verdict;
 if(!verdict)return advice.rows.map(row=>({...row,rank:null,top:false,priority:'待核对'}));
 const ranked=verdict.incompleteOffers?[]:advice.rows.filter(row=>row.supported&&!row.owned&&!row.conflicts.length);
 return advice.rows.map(row=>({
  ...row,rank:ranked.includes(row)?1+ranked.filter(other=>other.score>row.score).length:null,
  top:row.recommended,priority:row.recommended?verdict.decisionLabel:row.label,
 }));
}
export function rankAugmentOptions(args){return rankedOptions(args,createAdvice(args)(args));}
function rerollAdvice(args,verdict){
 if(!championOf(args))return {recommended:false,status:'hero',text:'选择英雄后再比较。'};
 if(!verdict||verdict.incompleteOffers)return {recommended:false,status:'incomplete',text:verdict?.summary||'先录入3～4个不同的实际选项，再判断是否重随。'};
 return {recommended:verdict.rerollSuggested,status:verdict.rerollSuggested?'conflict':verdict.bestId?'choice':'review',text:verdict.summary};
}
export function recommendAugmentReroll(args){return rerollAdvice(args,createAdvice(args)(args).verdict);}

function analyzeSet(args,advise){
 const {data,mode='hex'}=args,owned=unique(args.owned,HEX_OWNED_LIMIT),known=new Set(data.augments.map(a=>a.id)),present=owned.filter(id=>known.has(id)),synergies=[],conflicts=[];
 let pending=0;
 for(const id of present){
  const row=advise({options:[id],owned:present.filter(other=>other!==id)}).rows[0];
  if(!hexContext(args)||!row){pending++;continue;}
  if(!row.mechanicReviewed&&!row.interactions.length&&!row.conflicts?.length)pending++;
  synergies.push(...row.interactions);
  if(row.level==='conflict'&&row.cautions[0])conflicts.push(row.cautions[0]);
 }
 // General hero affinity is not a synergy with the marked set. The shared
 // recommendation pass separately records only the marks' reviewed contribution.
 const next=present.length&&mode==='hex'&&hexContext(args)?advise({...args,liveOfferIds:undefined,options:[],owned:present,linksOnly:true,limit:2}).rows.map(row=>({id:row.id,name:row.name,reason:row.markedReasons[0]})):[];
 return {count:present.length,missing:owned.length-present.length,pending,synergies:[...new Set(synergies)].slice(0,4),conflicts:[...new Set(conflicts)].slice(0,4),next,note:'按当版说明推演联动，未列出不代表无效。'};
}
export function analyzeAugmentSet(args){return analyzeSet(args,createAdvice(args));}
export function hexDecision(args){
 const advise=createAdvice(args),advice=advise(args),rows=rankedOptions(args,advice);
 return {rows,bestId:advice.bestChoice,summary:advice.verdict?.summary,decisionLabel:advice.verdict?.decisionLabel,
  reroll:rerollAdvice(args,advice.verdict),set:analyzeSet(args,advise),equipment:advice.equipment||[]};
}
