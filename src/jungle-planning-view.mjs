import {escape as e} from './ui.mjs';

const paceOptions=[['auto','按英雄'],['farm','六营发育'],['early','三营看线']];
const intentOptions=[['auto','顺路'],['top','靠上路'],['mid','靠中路'],['bottom','靠下路']];
const rotationOptions=[['standard','常规'],['mid','往中路'],['edge','往边路'],['small','只看小营']];
const laneOptions=[['top','上路'],['mid','中路'],['bottom','下路']];
const observations=[['pushed','敌方压出'],['follow','队友能跟'],['control','控制可靠'],['safe','进退安全']];
const button=(value,label,pressed,disabled=false)=>
 `<button type="button" data-action="note" data-value="${e(value)}"${pressed==null?'':' aria-pressed="'+!!pressed+'"'}${disabled?' disabled':''}>${e(label)}</button>`;

const autoStage=j=>j.notes.stage?
 `<div class="jungle-basis"><span>重置进度，按 3:30 切换</span>${button('stage:auto','自动阶段')}</div>`:'';

function rotationView(j,origin,manualSide){
 const {route,rotationRoute,special}=j;
 const half=route.half==='blue'?'蓝区':'红区';
 const target=j.side?route.half===j.side?'上路侧':'下路侧':'方向待确认';
 const choices=special||!j.openingPlan?'':`<div class="jungle-options checks" role="group" aria-label="轮转方式">
  ${rotationOptions.map(([id,label])=>button('rotationGoal:'+id,label,route.rotationGoal===id)).join('')}</div>`;
 return `<section class="jungle-inspector" aria-label="后续轮转规划">
  <p class="jungle-summary">${e(half)} · ${e(target)}${special?' · 画圈回收':''}</p>
  ${choices}
  <p>${e(rotationRoute[0])}</p>
  <div class="jungle-basis"><span>${e(origin)}</span>${button('stage:opening','首轮参考')}</div>
  ${manualSide}
  ${autoStage(j)}
  ${route.manual?'<p class="action-tip">改选会重置手动进度。</p>':''}
  ${j.preparations?.map(o=>`<p class="action-tip">参考 · ${e(o.text)}</p>`).join('')||''}
  <p>${e(rotationRoute[1])}</p>
  <p class="jungle-detail">${e(j.mechanics)}</p>
  <p class="action-tip">${e(j.caution)}</p>
 </section>`;
}

function planView(j){
 const plan=j.openingPlan,notes=j.notes;
 const side=j.side==='red'?'红色方':j.side==='blue'?'蓝色方':'出生方未知';
 const start=j.start==='red'?'红开':'蓝开';
 const origin=j.autoSide?'本局'+side:side;
 const heading=plan?.text||j.routeTitle;
 const choose=plan&&!j.special?`<div class="jungle-options" role="group" aria-label="刷野节奏">${paceOptions.map(([id,label])=>
  button('pace:'+id,label,plan.pace===id)).join('')}</div>
  <div class="jungle-options lanes" role="group" aria-label="计划照顾的分路">${intentOptions.map(([id,label])=>
  button('intent:'+id,label,plan.intent===id)).join('')}</div>`:'';
 const manualSide=j.autoSide?'':`<div class="jungle-options sides" role="group" aria-label="手动确认出生方">${button('side:blue','蓝色方 · 左下',j.side==='blue')}${button('side:red','红色方 · 右上',j.side==='red')}</div>`;
 if(!j.openingPhase)return rotationView(j,origin,manualSide);
 const alternate=plan?.alternative;
 const pinned=j.route?.manual&&j.route.stage==='opening';
 return `<section class="jungle-inspector" aria-label="刷野规划">
  <p class="jungle-summary">${e(heading)}</p>
  ${choose}
  <div class="jungle-basis"><span>${e(origin)} · ${pinned?'已锁定':notes.start?'手选':'建议'}${start}</span>
   ${notes.start?button('start:auto','自动起手'):''}</div>
  ${manualSide}
  ${autoStage(j)}
  <p>${e(plan?.reason||j.checkpoint)}</p>
  ${plan?.tradeoff?`<p class="action-tip">${e(plan.tradeoff)}</p>`:''}
  ${pinned?'<p class="action-tip">改选会重置手动进度。</p>':''}
  ${alternate&&alternate.text!==plan.text?`<div class="jungle-basis">${button(alternate.action,'切换到'+alternate.text)}</div>`:''}
  <p class="jungle-detail">${e(j.mechanics)}</p>
  ${j.combo?`<p>${e(j.combo)}</p>`:''}
  <p class="action-tip">${e(j.caution)}</p>
 </section>`;
}

function laneView(j){
 const {notes,route,ready,fresh}=j;
 const key=route.laneAction;
 const mark=(id,on)=>'observe:'+key+'.'+id+'.'+Number(on);
 const title=!key?'等待本局信息':ready?j.lead.title:fresh?'只勾选你已确认的情况':notes.lane?'已过期，请重选分路':'选择你正在观察的分路';
 const controls=key?`<div class="jungle-options lanes" role="group" aria-label="手动观察分路">
   ${laneOptions.map(([id,label])=>button(mark(id,true),label,fresh&&notes.lane===id)).join('')}
   ${button(mark('clear',false),'清除',null,!notes.lane)}
  </div>
  <div class="jungle-options checks" role="group" aria-label="手动确认兵线条件">
   ${observations.map(([id,label])=>{
    const on=fresh&&!!notes[id];
    return button(mark(id,!on),(on?'✓ ':'')+label,on,!fresh);
   }).join('')}
  </div>`:'';
 return `<section class="jungle-inspector" aria-label="兵线观察">
  <p class="jungle-summary">${e(title)}</p>
  ${controls}
  <p>${e(ready?j.lead.text:j.gankGaps.join('、'))}</p>
  ${j.costNote?`<p class="action-tip">${e(j.costNote)}</p>`:''}
  <p class="action-tip">${e(j.skillNote)}</p>
  <p class="action-tip">选路后 90 秒失效，勾选不会延时。局势变化请清除。</p>
  <p class="jungle-detail">${e(j.choices.find(c=>c.id==='resource')?.text||'')}</p>
 </section>`;
}

export function junglePlanningView(j,pane){
 return pane==='plan'?planView(j):laneView(j);
}
