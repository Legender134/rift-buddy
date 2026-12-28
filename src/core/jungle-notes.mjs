import {rotationGoals} from './jungle-camps.mjs';
import {validateRouteProgress} from './jungle-route.mjs';
import {jungleIntents,junglePaces,laneNames} from './jungle-opening.mjs';

const lanes=Object.keys(laneNames),fields=['pushed','follow','control','safe'];
const situations=['invaded','recalled','no-window'];
const directions=['red','blue'];
const options={situation:situations,start:['auto',...directions],side:directions,half:directions,
 stage:['auto','opening','rotation'],intent:jungleIntents,pace:junglePaces,rotationGoal:rotationGoals};
const keyed=['step','observe','adopt'];

// Both windows share a strict command envelope. Only the older full guide
// owns the legacy unscoped lane controls. New observations require a token.
export function applyJungleCommand(current,command,gameTime,route,{legacy=false}={}){
 if(typeof command!=='string'||!command||command.length>100)throw Error('野区标记不正确');
 const parts=command.split(':'),[field,value]=parts;
 const simple=parts.length===1&&(field==='resume'||legacy&&(field==='clear'||fields.includes(field)));
 const choice=parts.length===2&&!!value&&(Object.hasOwn(options,field)&&options[field].includes(value)||
  keyed.includes(field)||legacy&&field==='lane'&&lanes.includes(value));
 if(!simple&&!choice)throw Error('野区标记不正确');
 return changeJungleNotes(current,field,value,gameTime,route);
}

export const freshAt=(at,time)=>Number.isFinite(at)&&at>=0&&Number.isFinite(time)&&time>=at&&time-at<=90;
export function validateJungleNotes(value){
 if(!value||typeof value!=='object')return undefined;
 const notes={...(value.start==='red'||value.start==='blue'?{start:value.start}:{}),...(['red','blue'].includes(value.side)?{side:value.side}:{}),...(['red','blue'].includes(value.half)?{half:value.half}:{}),...(['opening','rotation'].includes(value.stage)?{stage:value.stage}:{})};
 if(jungleIntents.includes(value.intent)&&value.intent!=='auto')notes.intent=value.intent;
 if(junglePaces.includes(value.pace)&&value.pace!=='auto')notes.pace=value.pace;
 if(rotationGoals.includes(value.rotationGoal)&&value.rotationGoal!=='standard')notes.rotationGoal=value.rotationGoal;
 const progress=validateRouteProgress(value.routeProgress);if(progress)notes.routeProgress=progress;
 if(situations.includes(value.situation)&&Number.isFinite(value.situationAt)&&value.situationAt>=0&&value.situationAt<1e6){notes.situation=value.situation;notes.situationAt=value.situationAt;}
 if(!notes.situation&&lanes.includes(value.lane)&&Number.isFinite(value.at)&&value.at>=0&&value.at<1e6){notes.lane=value.lane;notes.at=value.at;for(const key of fields)if(value[key]===true)notes[key]=true;}
 return Object.keys(notes).length?notes:undefined;
}
function planFields(notes){
 const plan={};
 for(const k of ['start','side','half','stage','intent','pace','rotationGoal','routeProgress'])if(notes[k])plan[k]=notes[k];
 return plan;
}

// Bind absolute lane confirmations to the same game, champion, lane and
// observation. A repeat click cannot toggle a fresh state back off.
export function laneActionKey(champion,game,notes,time){
 const open=notes.lane&&freshAt(notes.at,time);
 return champion+'-g'+game+'-'+(open?notes.lane+'-'+Math.round(notes.at*1000):'none');
}
function observe(notes,value,gameTime,route){
 const match=typeof value==='string'&&value.match(/^([A-Za-z0-9-]{1,66})\.(top|mid|bottom|clear|pushed|follow|control|safe)\.([01])$/);
 if(!route?.laneAction||!route.writable||!match||match[1]!==route.laneAction||!Number.isFinite(gameTime)||gameTime<0)
  throw Error('本局或兵线条件已变化，请重新确认');
 const [,token,field,flag]=match;
 const plan=planFields(notes);
 if(field==='clear'&&flag==='0')return Object.keys(plan).length?plan:undefined;
 if(lanes.includes(field)&&flag==='1')return {...plan,lane:field,at:gameTime};
 if(!fields.includes(field))throw Error('兵线标记不正确');
 if(!notes.lane||!freshAt(notes.at,gameTime)||!token.endsWith('-'+notes.lane+'-'+Math.round(notes.at*1000)))
  throw Error('兵线条件已变化，请重新选择分路');
 return {...notes,[field]:flag==='1'};
}

export function changeJungleNotes(current,field,value,gameTime,route){
 let notes=validateJungleNotes(current)||{};
 if(field==='observe')return observe(notes,value,gameTime,route);
 if(route?.recovery&&['intent','pace','start','side','half','stage','rotationGoal'].includes(field))throw Error('先确认或取消续刷候选');
 if(field==='stage'&&value==='auto'){
  const {stage,routeProgress,...rest}=notes;
  return Object.keys(rest).length?rest:undefined;
 }
 if(field==='rotationGoal'){
  if(!rotationGoals.includes(value))throw Error('轮转方式不正确');
  if((notes.rotationGoal||'standard')===value&&(route?.stage||notes.stage)==='rotation')return notes;
  const {routeProgress,rotationGoal,...rest}=notes;
  return {...rest,stage:'rotation',...(value==='standard'?{}:{rotationGoal:value})};
 }
 if(field==='intent'||field==='pace'||field==='start'&&value==='auto'){
  if(!(field==='pace'?junglePaces:jungleIntents).includes(value))throw Error('首轮目标不正确');
  if((notes[field]||'auto')===value&&(route?.stage||notes.stage||'opening')==='opening')return notes;
  const plan=planFields(notes);
  delete plan.routeProgress;
  if(value==='auto')delete plan[field];else plan[field]=value;
  return {...plan,stage:'opening'};
 }
 if(['start','side','half','stage'].includes(field)){
  const values=field==='stage'?options.stage:directions;
  if(!values.includes(value))throw Error(({start:'起手营地',side:'出生方',half:'刷野半区',stage:'路线阶段'})[field]+'不正确');
  const opening=field==='start'&&route?.stage==='rotation';
  if(notes[field]===value&&!opening)return notes;
  const {routeProgress,...rest}=notes;
  return {...rest,[field]:value,...(opening?{stage:'opening'}:{})};
 }
 const plan=planFields(notes);
 if(field==='step'){
  const match=typeof value==='string'&&value.match(/^([A-Za-z][A-Za-z0-9-]{1,79})\.(\d{1,2}|reset)$/);
  if(!route?.writable||!match||match[1]!==route.actionKey)throw Error('路线已变化或本局尚未确认，请查看最新路线');
  if(match[2]==='reset'){const {routeProgress,...rest}=notes;return rest;}
  const index=Number(match[2]);if(index>route.steps.length)throw Error('路线步骤不正确');
  return {...notes,stage:route.stage,...(route.stage==='rotation'?{half:route.half}:{start:route.start}),routeProgress:{key:route.key,index}};
 }
 if(field==='adopt'){
  if(!route?.canAdopt||value!==route.actionKey)throw Error('续刷候选已变化，请重新确认安全半区');
  return {...plan,stage:'rotation',half:route.half,routeProgress:{key:route.key,index:0}};
 }
 if(field==='clear')return Object.keys(plan).length?plan:undefined;
 if(field==='resume')return {...plan};
 if(!Number.isFinite(gameTime)||gameTime<0)throw Error('进入本局后再确认兵线；助手不自动读取兵线位置');
 if(field==='situation'){if(!situations.includes(value))throw Error('中断原因不正确');return {...plan,situation:value,situationAt:gameTime};}
 if(notes.lane&&!freshAt(notes.at,gameTime))notes={...plan,lane:notes.lane};
 if(field==='lane'){if(!lanes.includes(value))throw Error('路线不正确');return {...plan,lane:value,at:gameTime};}
 if(!fields.includes(field)||!notes.lane)throw Error('先选一条要自己观察的路线');
 return {...notes,at:notes.at??gameTime,[field]:!notes[field]};
}
