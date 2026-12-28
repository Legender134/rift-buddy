import {profile} from './rules.mjs';
import {COOPERATION_SKILLS} from './cooperation-skills.mjs';

export const TEMPOS={early:'抓人节奏',teamfight:'团战连招',protect:'保护核心',poke:'控制消耗',growth:'发育与会合'};
export const saturation=count=>1-Math.exp(-1.1*count);
export function strategyTraits(analysis,combo){
 const t=analysis.traits,control=Array.isArray(analysis.members)?analysis.members.some(m=>COOPERATION_SKILLS[m.champion]?.[3]):t.engage>0;
 // Sustain describes output, not ally protection. An area spell or a dash
 // alone cannot establish a reviewed control opener either.
 const setup=control?saturation(t.engage):0,roam=saturation(Math.min(t.mobility||0,t.burst||0));
 const values={
  early:Math.max(4*setup,4*roam)+saturation(t.cleanup||0),
  teamfight:3*saturation(t.aoe)+Math.max(setup,2*saturation(t.zone||0)),
  protect:t.peel?4*saturation(t.peel)+2*saturation(t.sustain):0,
  poke:5*saturation(t.poke),
  growth:control?1:2+2*saturation(t.sustain),
 };
 if(Object.hasOwn(values,combo?.tempo))values[combo.tempo]+=6;
 return values;
}
// The individual responses are alternative ways to handle one threat.
// A mobile champion and a separate burst champion cannot impersonate a
// single diver. The bit set is computed per kit before combining the team.
const PEEL=1,DPS=2,POKE=4,ENGAGE=8,ZONE=16,MOVE=32,DIVE=64,KITE=128;
function responses(p){
 return (p.peel?PEEL:0)|(p.sustain?DPS:0)|(p.poke?POKE:0)|(p.engage?ENGAGE:0)|
  (p.zone?ZONE:0)|(p.mobility?MOVE:0)|(p.mobility&&p.burst?DIVE:0)|
  (p.mobility&&(p.poke||p.sustain)?KITE:0);
}
// Place the strongest applicable answer first. Ties affect only the text.
// Each line has an observable threat, a kit requirement and a decision point.
const responsesByThreat=[
 ['damage-frontline','前排','frontline',DPS,5,'能接持续输出，先处理安全距离内的前排，技能打完也要有撤退空间。'],
 ['guard-engage','先手','engage',PEEL,4,'能保护被开的人，留好关键保护技能再接反打。'],
 ['guard-dive','机动爆发','dive',PEEL,4,'能接应被切的队友，保留保护技能，别为了追人离开后排。'],
 ['zone-engage','先手','engage',ZONE,3,'能限制跟进路线，守住入口，别把封路当成一定能打断先手。'],
 ['kite-engage','先手','engage',KITE,3,'能边撤边打，等第一轮先手交出，再用位移调整输出位置。'],
 ['zone-dive','机动爆发','dive',ZONE,3,'能封锁进场路线，先站在能照应队友的位置，留技能看侧翼。'],
 ['trade-poke','消耗','poke',POKE,3,'能在团前互换消耗，利用兵线与掩护试探，状态差就先退。'],
 ['flank-poke','消耗','poke',DIVE,3,'有侧翼接近后短打的手段，先确认视野、跟进距离与撤退路线。'],
 ['reach-poke','消耗','poke',ENGAGE,3,'能找先手机会，确认距离和队友跟进，再尝试打断消耗。'],
 ['space-output','持续输出','sustain',ZONE,2,'能限制输出位置，守住要道，先让对手绕行再接团。'],
 ['burst-output','持续输出','sustain',DIVE,2,'能接近目标打短轮次，等保护技能交出，确认能撤再进场。'],
 ['disrupt-output','持续输出','sustain',ENGAGE,2,'能尝试限制输出，控制实际命中才跟进，别无视其他人一路追击。'],
 ['space-aoe','范围伤害','aoe',POKE,2,'能先用消耗试探，分散站位，避免多人一起进入范围技能。'],
 ['move-aoe','范围伤害','aoe',MOVE,2,'能用位移调整位置，留好撤出空间，别同时落在同一片范围伤害里。'],
 ['draw-peel','后排保护','peel',POKE,2,'能在接触前消耗，先观察对面保护技能是否交出，再决定是否跟进。'],
].map(([id,label,threat,mask,weight,action])=>({id,label,threat,mask,weight,action}))
 .sort((a,b)=>b.weight-a.weight);
const threatKeys=['frontline','engage','peel','sustain','poke','aoe','dive'];

// Resolve once per public champion. No predicted lane, spell readiness,
// equipment or unseen teammate is needed for this comparison.
export function summarizeEnemyTraits(enemyIds,champions){
 const traits={count:0,frontline:0,engage:0,peel:0,sustain:0,poke:0,aoe:0,dive:0,ad:0,ap:0,members:[]};
 if(!Array.isArray(enemyIds)||!enemyIds.length)return traits;
 const byId=new Map(champions.map(c=>[c.id,c]));
 for(const id of new Set(enemyIds.filter(Boolean))){
  const c=byId.get(id);if(!c)continue;
  const p=profile(c);
  const flags=Object.fromEntries(threatKeys.map(k=>[k,k==='dive'?!!(p.mobility&&p.burst):!!p[k]]));
  traits.count++;
  for(const k of threatKeys)if(flags[k])traits[k]++;
  traits.ad+=p.damageWeights.ad;traits.ap+=p.damageWeights.ap;
  const answers=[];
  for(let i=0;i<responsesByThreat.length;i++)if(flags[responsesByThreat[i].threat])answers.push(i);
  traits.members.push({id:c.id,name:c.name,traits:flags,answers});
 }
 return traits;
}

// Each public opponent contributes at most one response. Average over the
// opponents with reviewed pressures, keeping the reference within 0–5.
export function opponentAdjustment(analysis,enemyTraits,matched){
 if(!enemyTraits?.members?.length)return 0;
 let options=0,total=0,count=0;
 for(const m of analysis?.members||[])options|=responses(m.p);
 for(const enemy of enemyTraits.members){
  if(!enemy.answers.length)continue;
  count++;
  for(const index of enemy.answers){
   const answer=responsesByThreat[index];
   if(!(answer.mask&options))continue;
   total+=answer.weight;
   if(matched)matched(index,enemy);
   break;
  }
 }
 return count?total/count:0;
}
export function opponentFit(analysis,enemyTraits){
 const enemies=enemyTraits?.members||[],factors=[],matched=new Map();
 const known=enemies.filter(enemy=>enemy.answers.length).length;
 const adjustment=opponentAdjustment(analysis,enemyTraits,(key,enemy)=>{
  if(!matched.has(key))matched.set(key,[]);
  matched.get(key).push(enemy);
 });
 for(const [key,opponents] of matched){
  const {id,label,mask,weight,action}=responsesByThreat[key];
  const helpers=analysis.members.filter(m=>responses(m.p)&mask);
  const text='对方'+opponents.map(e=>e.name).join('、')+'有'+label+'，'+helpers.map(m=>m.c.name).join('、');
  factors.push({id,label,adjustment:weight*opponents.length/known,enemies:opponents.map(e=>e.id),heroes:helpers.map(m=>m.champion),
   brief:text+action.split('，')[0]+'。',note:text+action});
 }
 factors.sort((a,b)=>b.adjustment-a.adjustment||a.id.localeCompare(b.id));
 return {count:enemies.length,enemies:enemies.map(({id,name})=>({id,name})),factors,adjustment,
  summary:enemies.length?'公开对手：'+enemies.map(e=>e.name).join('、')+'。':'',
  caveat:'每名公开对手最多计一次，只对能判断威胁的英雄取平均。敌方分路、出装和技能状态未确认，不代表对线胜率。'};
}
export function threatNotes(analysis,enemyTraits){
 if(!enemyTraits||!enemyTraits.count)return [];
 const t=analysis.traits,e=enemyTraits,notes=[];
 if(e.dive&&!t.peel)notes.push(t.zone?'对方有机动爆发，留封路技能看侧翼，撤退时互相接应':'对方有机动爆发，提前确认侧翼视野和撤退路线，别让后排落单');
 if(e.engage>=2&&!t.peel)notes.push('对方先手较多，我方保护偏少，注意站位分散、留好自保技能');
 if(e.engage>=2&&t.peel)notes.push('对方先手较多，我方有保护手段，把关键保护留给被开的人');
 if(e.poke>=2)notes.push(t.engage?'对方消耗较多，确认先手距离和队友跟进后，再找中断消耗的机会':'对方消耗较多，保留状态和撤退路线，避免长时间正面吃技能');
 if(e.sustain>=2)notes.push('对方持续输出较多，接团前先确认目标，不要拖成持久战');
 if(e.frontline>=2)notes.push('对方前排较多，优先处理能碰到的人，不要只盯着够不到的后排');
 if(e.ap>=2&&e.ad<1)notes.push('对方以法术伤害为主，可在局势选项里勾选“魔法伤害多”看防御调整');
 else if(e.ad>=2&&e.ap<1)notes.push('对方以物理伤害为主，可在局势选项里勾选“普攻压力大”看鞋子调整');
 return notes.slice(0,3);
}
export function preferredTempo(analysis,combo){const values=strategyTraits(analysis,combo);return Object.keys(TEMPOS).sort((a,b)=>(values[b]||0)-(values[a]||0))[0];}
// Phase checkpoints come from authored champion mechanics. Function counts
// cannot establish a power curve; unknown checkpoints stay unknown. Control
// chains include reviewed interactions and their conditions, never readiness.
export function describeCurve(_traits,members=[]){
 const windows=members.filter(m=>m.p?.window).map(m=>({champion:m.champion,name:m.c.name,...m.p.window}));
 const kinds=new Set(windows.map(w=>w.kind)),unknown=members.filter(m=>!m.p?.window).map(m=>m.c.name);
 const label=!windows.length?'阶段条件未整理':kinds.size>1?'成员窗口不同，分步配合':kinds.has('growth')||kinds.has('items')?'先保成长与装备':kinds.has('ultimate')?'等关键大招窗口':'基础技能可找机会';
 return {label,windows,unknown};
}
export function describeForgiveness(traits,balancedDamage){
 const score=Math.min(traits.peel,2)*2+Math.min(traits.frontline,2)*2+Math.min(traits.sustain,1)*1.5+(balancedDamage?1.5:0);
 return {score:Math.min(10,score),label:score>=6?'容错较高':score>=3.5?'容错中等':'容错偏低'};
}
export function controlChainLabel(traits,edges=[]){
 if(edges.some(e=>e.current&&(e.control||['frost','concussive','echo','ball','landing'].includes(e.family))))return '有条件控制接力';
 if(traits.engage>=2)return '多种先手，衔接条件待确认';
 if(traits.engage>=1)return '有先手，衔接条件待确认';
 return '缺少稳定先手';
}
export function strategySummary(analysis,combo,requested,enemyTraits=null){
 const values=strategyTraits(analysis,combo),tempo=preferredTempo(analysis,combo);
 return {tempo,label:TEMPOS[tempo],preference:requested&&requested!=='any'?TEMPOS[requested]:null,matched:requested==='any'||!requested||tempo===requested,
  benefit:combo?.why||({early:'围绕实际留人条件和支援距离一起抓机会。',teamfight:'各自确认技能覆盖与安全位置，等队友实际到位再接同一目标。',protect:'把能给友军的保护技能留给主要输出，让核心持续作战。',poke:'先用远程技能试探，再决定是否接近目标。',growth:'先保各自兵线与安全营地，报到位时间；成员确认技能与退路后再会合。'}[tempo]),
  tradeoff:combo?.risk||({early:'抓人失败时先退回兵线或野区，避免多人一起损失发育。',teamfight:'大招冷却或队友跟不上时，先分散发育。',protect:'保护技能交掉后容易被再次进场，别同时追不同目标。',poke:'被近身或技能落空后保留撤退路径，不假定消耗已经成功。',growth:'没有安全接触机会、有人赶不到或退路被封就取消会合，不为等人一起丢兵线和营地。'}[tempo]),
  threats:threatNotes(analysis,enemyTraits)};
}
