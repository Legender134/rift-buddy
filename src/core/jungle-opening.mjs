import {campNames,laneNear,openingCamps} from './jungle-camps.mjs';

export const laneNames={top:'上路',mid:'中路',bottom:'下路'};
export const junglePaces=['auto','farm','early'];
export const jungleIntents=['auto',...Object.keys(laneNames)];

// These are six-camp examples with an optional earlier decision point.
// We compare the side reached at that point, not a player's actual location.
// Only the shape and the selected checkpoint are stored with manual progress.
const candidates=[];
for(const start of ['red','blue']){
 for(const [shape,checkpoint] of [['sweep',6],['sweep',3],['middle',6],['edge',3],['duel',3]]){
  const camps=openingCamps(start,shape);
  candidates.push({start,shape,camps,checkpoint,suffix:start+'-'+shape+checkpoint});
 }
}

function choose({side,target,early,pace,profile,start,preferredStart}){
 const useLane=target==='mid'||target&&side;
 // Keep manual pace and starting buff. Prefer a single quadrant for an
 // explicit early lane check. The default for a single-target kit can
 // instead trade a crossing for an opening with both buffs and Gromp.
 const duel=early&&profile?.style==='duel'&&pace==='auto'&&!target;
 let best,minimum=Infinity;
 for(const candidate of candidates){
  if(start&&candidate.start!==start)continue;
  const {shape,checkpoint,camps}=candidate;
  const reached=laneNear(camps[checkpoint-1],side);
  // Each choice outranks the sum of all subsequent tie-breakers.
  const cost=(pace!=='auto'&&(checkpoint===3)!==early?32:0)+
   (useLane&&target!==reached?16:0)+((checkpoint===3)!==early?8:0)+
   ((shape==='duel')!==duel?4:0)+(shape==='sweep'?0:2)+(candidate.start===preferredStart?0:1);
  if(cost<minimum){minimum=cost;best=candidate;}
 }
 return best;
}

const nameOf=lane=>laneNames[lane]||'邻线';
const at=count=>count===3?'三营后':'六营后';
function summarize(c,side){
 const lane=laneNear(c.camps[c.checkpoint-1],side);
 return {start:c.start,shape:c.shape,checkpoint:c.checkpoint,lane,
  text:(c.start==='red'?'红开':'蓝开')+' · '+at(c.checkpoint)+'看'+nameOf(lane)};
}

export function planOpening({champion,profile,side,notes={}}){
 const intent=notes.intent||'auto',pace=notes.pace||'auto';
 const target=Object.hasOwn(laneNames,intent)?intent:null;
 const start=['red','blue'].includes(notes.start)?notes.start:null;
 const preferredStart=start||(side==='blue'?'red':'blue');
 const prefix=champion+'-opening-',oldKey=prefix+preferredStart;
 // Ivern's release order follows the player's marks and actual maturity.
 if(champion==='Ivern')return {start:preferredStart,key:oldKey,shape:'mark',camps:openingCamps(preferredStart,'mark'),
  intent:'auto',pace:'auto',reason:'按血蓝安排画圈，回收方向由实际成熟情况决定。'};
 const early=pace==='early'||pace==='auto'&&!!profile?.early;
 const request={preferredStart,start,early,pace,profile,target,side};
 // Manual progress keeps its actual camp order, including pre-upgrade
 // routes. An invalid index or a key from another route cannot pin one.
 const fixed=notes.routeProgress?.index<=6?notes.routeProgress.key:null;
 const oldSuffix=preferredStart+(profile?.routes?'-duel3':'-sweep6');
 const pinned=fixed&&candidates.find(c=>(!start||start===c.start)&&
  (fixed===oldKey?oldSuffix===c.suffix:fixed===prefix+c.suffix));
 const best=pinned||choose(request);
 const summary=summarize(best,side),where=nameOf(summary.lane),isDuel=best.shape==='duel';
 const mismatch=target&&(side||target==='mid')&&summary.lane!==target;
 const nextPace=best.checkpoint===3?'farm':'early';
 const changeStart=!!start&&mismatch;
 const alternate=choose(changeStart?{...request,start:null}:{...request,pace:nextPace,early:nextPace==='early'});
 const alternative={...summarize(alternate,side),action:changeStart?'start:auto':'pace:'+nextPace};
 let reason;
 if(target&&!side&&target!=='mid')reason='出生方未知，暂不推断通往'+nameOf(target)+'的半区。';
 else if(mismatch)reason='保留已选起手和节奏。检查点靠近'+where+'，不能兼顾'+nameOf(target)+'。';
 else if(target)reason='按你计划照顾的'+where+'安排检查点。兵线和进退条件另行确认。';
 else if(isDuel)reason='优先单体营地，跨半区前先确认入口。入口不安全就留在同侧。';
 else if(best.checkpoint===3)reason='先清同半区三营，检查实际等级和附近机会，没窗口就继续刷。';
 else if(profile?.farmUntilR)reason='优先积累经验。先看大招是否已经学会，顺路的机会再考虑。';
 else if(profile?.style==='area')reason='同侧群怪连续处理，保留范围技能和下一组所需资源。';
 else reason='先连刷同一半区，再过渡到另一侧，减少反复折返。';
 return {...summary,camps:[...best.camps],intent,pace,reason,alternative,
  key:pinned?fixed:prefix+best.suffix,
  tradeoff:isDuel?'提前跨区会多走一段路，先看入口。':best.checkpoint===3?'提前离开会推迟下一组经验。':'刷满可能错过近处机会，情况变化时可提前停刷。'};
}

// Derive both HUD lines and detail text from the exact same ordered IDs.
export function summarizeOpening(plan,side){
 if(plan.shape==='mark')return {};
 const opening=campNames(plan.camps),last=laneNear(plan.camps.at(-1),side);
 const finish=last?'完整示例结束靠近'+nameOf(last):'出生方未知，暂不指定结束靠近哪条边路';
 const routeTitle=plan.checkpoint===3?(plan.shape==='duel'?'单体三营后看线':'三营后看线'):'六营发育参考';
 return {opening,compactRoute:[opening.slice(0,3).join(' → '),opening.slice(3).join(' → ')],
  routeTitle,finish,checkpoint:plan.text+'。'+plan.reason+' '+plan.tradeoff};
}
