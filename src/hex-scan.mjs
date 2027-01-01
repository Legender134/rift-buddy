import {escape as e} from './ui.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {normalizePresentation} from './core/presentation.mjs';
import {formatHexPoints} from './core/hex-format.mjs';

const api=window.hexScan,root=document.getElementById('hex-scan-root');
const sampleNumber=new Intl.NumberFormat('zh-CN');
const tierLabels=Object.freeze({S:'优先',A:'稳健',B:'可用',C:'慎选',D:'偏弱','—':'待核对'});
let state=null;

const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||'../data/images/'+kind+'/'+id+'.png';

let frame=null,lastRegions='',lastMarkup='',lastOffer='';
function reportRegions(){
 if(frame!==null)return;
 if(typeof requestAnimationFrame!=='function')return measureRegions();
 frame=requestAnimationFrame(()=>measureRegions());
}
// Fit the measured row above the cards or within a short bottom-aligned
// game window. Never shrink the click target to make room.
const densities=['tight','summary','short','score','minimal'];
function fitCardRow(){
 if(!Number.isFinite(state?.availableHeight))return;
 const wrap=root.querySelector?.('.scan-wrap');
 if(!wrap?.querySelector('.scan-grid'))return;
 let index=densities.indexOf(wrap.dataset.fit)+1;
 while(index<densities.length&&root.getBoundingClientRect().height>state.availableHeight){
  wrap.dataset.fit=densities[index++];
 }
 if(index<=1)return;
 const notice=wrap.querySelector('.scan-empty');
 for(const card of wrap.querySelectorAll('.scan-card')){
  const button=card.querySelector('.scan-pick');
  if(!button||button.title)continue;
  const detail=[...card.querySelectorAll('.scan-name,.scan-stat-line,.scan-partner,.scan-note,.scan-next,.scan-source')];
  if(notice)detail.unshift(notice);
  button.title=detail.map(node=>node.textContent.trim().replace(/\s+/gu,' ')).join('\n');
 }
}
function measureRegions(crossing=false){
 if(!crossing)frame=null;
 if(!Number.isSafeInteger(state?.layoutVersion))return;
 if(!crossing)fitCardRow();
 const rows=[...root.querySelectorAll('[data-pick-id]')].map(button=>{
  const {x,y,width,height}=button.getBoundingClientRect();
  return {x,y,width,height};
 });
 const {width,height}=root.getBoundingClientRect?.()||{};
 const scale=normalizePresentation(state?.presentation).textScale;
 const meta={width,height,scale,offerRevision:state.offerRevision,layoutVersion:state.layoutVersion};
 const signature=JSON.stringify([rows,meta]);
 if(!crossing&&signature===lastRegions)return;
 lastRegions=signature;
 api.regions(rows,meta).then(accepted=>{
  if(accepted===false&&lastRegions===signature)lastRegions='';
 }).catch(()=>{if(lastRegions===signature)lastRegions='';});
}

function statRow(label,rate,delta,missing='—',baseline=''){
 const value=Number.isFinite(rate)?`<b class="scan-wr">${rate.toFixed(1)}%</b>`:`<span class="scan-muted">${e(missing)}</span>`;
 const change=Number.isFinite(delta)?`<b class="scan-delta ${delta>=0?'pos':'neg'}" title="${e(baseline+formatHexPoints(delta))}">(${formatHexPoints(delta,'点')})</b>`:'';
 return `<div class="scan-stat-line">
  <span>${label}</span><span class="scan-stat-value">${value}${change}</span>
 </div>`;
}

function stats(card,ownedCount,regional){
 const combo=card.comboStat;
 const missing=ownedCount?(card.evidenceStatus?.combo||'暂无双卡联合记录'):'暂无已选记录';
 const context=combo?.partnerName?
  (combo.scope==='global'?`${combo.heroCount} 英雄估算 · 配 ${combo.partnerName}`:`配 ${combo.partnerName}`):'';
 const hideRate=card.withheld||card.limitedSample;
 return `<div class="scan-stats">
  ${statRow(regional?'持有胜率':'单选胜率',hideRate?null:card.winRate,hideRate?null:card.delta,card.withheld?'来源隐藏':card.limitedSample?'样本过少':'暂无数据','较英雄基准 ')}
  ${ownedCount||combo||!regional?statRow(combo?.scope==='global'?'组合估算':'组合协同',combo?.winRate,combo?.delta,missing):''}
  ${context?`<p class="scan-partner">${e(context+' · 联合局数未知')}</p>`:''}
 </div>`;
}

function cardNote(card){
 const conflict=card.conflicts[0],synergy=card.synergies[0]||card.why?.find(note=>note.includes('第 2 轮'))||
  card.why?.find(note=>!/ · 单卡 | · 结算持有 |联合统计|，仅供机制参考/.test(note))||card.cautions?.[0];
 if(conflict){
  const ultimate=conflict.includes('终极技能');
  const warning=ultimate?(card.id===1004?'禁用大招 R':'大招 R 已禁用'):'机制冲突';
  return `<p class="scan-note warn"><b>${warning}</b>${e(conflict)}</p>`;
 }
 if((card.limitedSample||card.winRate===null)&&card.cautions?.length&&!card.synergies.length)return `<p class="scan-note warn">${e(card.cautions[0])}</p>`;
 return synergy?`<p class="scan-note syn">${e(synergy)}</p>`:'';
}

function cardFooter(card,verdict,{picked,diagnostic,conflict,layoutVersion}){
 const next=!conflict&&verdict?.inventoryKnown?card.nextItemHint:null;
 const items=(card.keyItems||[]).map(item=>`<img class="${item.signature?'is-sig':''}" src="${e(imgSrc('item',item.id))}" alt="${e(item.name)}" title="${e(item.name)}">`).join('');
 const samples=Number.isSafeInteger(card.games)&&card.games>0
  ?`${Number.isFinite(card.winRate)?'':'选取 '}${sampleNumber.format(card.games)} 局`
  :card.opggFeatured?'OP.GG 推荐':'仅机制参考';
 const regional=verdict?.source?.includes('AramHex');
 const source=[...new Set([samples,card.confidence,regional?'国服 '+verdict.patch:verdict?.source,!regional&&verdict?.patch].filter(Boolean))].join(' · ');
 return `<footer class="scan-foot">
  <div class="scan-foot-left">
   ${conflict?'<b class="scan-skip">建议跳过</b>':''}
   ${next?`<span class="scan-next" title="${e(next.reason||next.name)}">下件 · ${e(next.name)}</span>`:''}
   ${items?`<div class="scan-items" aria-label="配套装备">${items}</div>`:''}
  </div>
  ${diagnostic?'<span class="rb-honest-pill">截图诊断</span>':`<button type="button" class="scan-pick" data-pick-id="${e(card.id)}" data-layout-version="${e(layoutVersion)}" aria-pressed="${picked}" aria-label="${picked?'取消同步 ':'同步已选 '}${e(card.name)}">${picked?'已选 ✓':'+ 已选'}</button>`}
  <p class="scan-source">${e(source)}</p>
 </footer>`;
}

function comparisonView(verdict,complete){
 if(!complete)return '';
 const countLabel=verdict.cards?.length===4?'四张':'三张';
 if(verdict.rerollSuggested&&verdict.cards.every(card=>card.conflicts.length>0))return `<div class="scan-alert hud-surface">${countLabel}均与已选强化冲突，可考虑刷新</div>`;
 const comparison=verdict.comparison;
 if(comparison?.kind!=='historical-comparison')return '';
 const reference=verdict.cards.find(card=>card.id===comparison.referenceId);
 if(!reference)return '';
 return `<div class="scan-alert scan-reroll hud-surface">
  <span>同稀有度的 ${e(comparison.comparedCount)} 项有效历史统计中，${e(comparison.higherCount)} 项较基准的胜率差高于【${e(reference.name)}】。</span>
  <small>实际刷新结果未知。</small>
 </div>`;
}

function paint(markup){
 const offer=JSON.stringify([state?.offerRevision,state?.layoutVersion,state?.kind]);
 if(offer===lastOffer&&markup===lastMarkup)return;
 const grid=offer===lastOffer&&root.querySelector?.('.scan-grid');
 if(grid){
  const template=document.createElement('template');
  template.innerHTML=markup;
  const next=template.content.querySelector('.scan-grid');
  if(next&&grid.dataset.cols===next.dataset.cols){
   for(const [index,card] of [...next.children].entries()){
    const old=grid.children[index];
    if(!old.isEqualNode(card))old.replaceWith(card);
   }
   while(grid.previousElementSibling)grid.previousElementSibling.remove();
   grid.before(...[...next.parentElement.children].filter(node=>node!==next));
  }else root.innerHTML=markup;
 }else root.innerHTML=markup;
 lastOffer=offer;lastMarkup=markup;
}
function render(value){
 state=value;
 if(value?.presentation)applyPresentation(value.presentation);
 if(!value){lastRegions='';paint('');return;}
 if(value.kind==='recording'||value.kind==='recorded'||value.kind==='picked'){
  const recorded=value.kind==='recorded';
  const undo=recorded?`<button type="button" class="scan-pick" data-pick-id="${e(value.id)}" data-layout-version="${e(value.layoutVersion)}" aria-label="撤销本轮记录 ${e(value.name)}">撤销</button>`:'';
  paint(`<div class="scan-toast hud-surface"><img src="${e(imgSrc('augment',value.id))}" alt=""><span role="status">${value.kind==='recording'?'正在记录':recorded?'本轮已记录':'已同步'} <b>${e(value.name)}</b></span>${undo}</div>`);
  reportRegions();
  return;
 }

 const verdict=value.verdict,owned=new Set(value.owned||[]),refreshed=new Set(value.changedSlots||[]);
 const retry=value.canRescan&&!value.diagnosticOnly?'<span class="scan-retry">Alt+Q 重扫</span>':'';
 const slotCount=value.slots?.length===4||verdict?.expectedCount===4||verdict?.cards?.length===4?4:3;
 const cards=Array.from({length:slotCount},(_,index)=>{
  const id=value.slots?.[index]?.id;
  return id?verdict?.cards?.find(candidate=>candidate.id===id):null;
 });
 const complete=value.slots?.length===slotCount&&verdict?.cards?.length===slotCount&&!verdict.incompleteOffers&&cards.every(Boolean)&&new Set(cards.map(card=>card.id)).size===slotCount;
 const cardsHtml=cards.map((card,index)=>{
  const refreshedClass=refreshed.has(index)?' is-refreshed':'';
  if(!card)return `<article class="scan-card hud-surface${refreshedClass}"><p class="scan-note">${value.kind==='scanning'?'识别中…':'未识别'+retry}</p></article>`;

  const conflict=card.conflicts.length>0,tier=conflict?(card.tier==='D'?'D':'C'):card.tier;
  const recommended=complete&&!conflict&&!owned.has(card.id)&&card.recommended&&verdict.bestId===card.id;
  const pickLabel=verdict.decisionLabel==='差距接近按玩法任选'?'接近':verdict.decisionLabel==='优先参考'?'参考':'首选';
  const tierLabel=conflict?'冲突':recommended&&tier==='S'?pickLabel:tierLabels[tier];
  const badge=recommended&&tier!=='S'?`<span>${e(tierLabel)}</span><small>${e(pickLabel)}</small>`:e(tierLabel);
  const cardClass=conflict?' is-conflict':recommended?' is-best':'';
  return `<article class="scan-card hud-surface${cardClass}${refreshedClass}" title="${e([recommended&&verdict.decisionLabel,...(card.why||[]),card.whenToPick].filter(Boolean).join(' · '))}">
   <header class="scan-head">
    <img src="${e(imgSrc('augment',card.id))}" alt="">
    <b class="scan-name">${e(card.name||value.slots[index].name||'强化 #'+card.id)}</b>
    <span class="scan-tier" data-tier="${e(tier)}">${e(tier)} ${badge}</span>
   </header>
   ${stats(card,owned.size,verdict.source?.includes('AramHex'))}
   ${cardNote(card)}
   ${cardFooter(card,verdict,{picked:owned.has(card.id),diagnostic:value.diagnosticOnly,conflict,layoutVersion:value.layoutVersion})}
  </article>`;
 }).join('');
 const alert=value.error?'':comparisonView(verdict,complete);
 const notice=value.notice||(complete&&verdict?.bestId===null&&!verdict.rerollSuggested?verdict.summary:'');
 const body=value.error?`<div class="scan-empty hud-surface" role="status">${e(value.error)}${value.diagnosticOnly?' · 截图诊断':value.hero?retry:''}</div>`:`<div class="scan-grid" data-cols="${slotCount}">${cardsHtml}</div>`;
 paint(`<div class="scan-wrap">${notice?`<div class="scan-empty hud-surface" role="status">${e(notice)}</div>`:''}${alert}${body}</div>`);
 reportRegions();
}

// Windows forwards mouse moves through the transparent surface. Recheck the
// real OS cursor immediately on a button edge, never turn the card into a target.
for(const type of ['mouseover','mouseout'])root.addEventListener(type,event=>{
 if(!state?.diagnosticOnly&&event.target.closest?.('[data-pick-id]'))measureRegions(true);
});
let submitting=null;
root.addEventListener('click',async event=>{
 const button=event.target.closest('[data-pick-id]');
 if(!button||submitting?.layout===state?.layoutVersion||state?.diagnosticOnly)return;
 const layout=Number(button.dataset.layoutVersion);
 const current=()=>button.isConnected!==false&&layout===state?.layoutVersion;
 if(!current())return;
 const request={layout};
 submitting=request;
 const undo=state.kind==='recorded'||button.getAttribute?.('aria-pressed')==='true';
 delete button.dataset.retry;
 button.setAttribute?.('aria-busy','true');
 button.textContent='处理中';
 const accepted=await api.pick(Number(button.dataset.pickId),layout).catch(()=>false);
 if(submitting!==request)return;
 submitting=null;
 if(!current())return;
 button.removeAttribute?.('aria-busy');
 // Success normally replaces the whole view with the undo toast. An IPC
 // rejection during a reroll must not look like a successful selection.
 if(accepted===false){
  button.dataset.retry='true';
  button.textContent='请重试';
 }else button.textContent=undo?'已撤销':'已记录';
});
window.addEventListener('resize',reportRegions);
if(typeof ResizeObserver==='function')new ResizeObserver(reportRegions).observe(root);
let receivedUpdate=false;
api.onUpdate(value=>{receivedUpdate=true;render(value);});
api.bootstrap().then(value=>{if(!receivedUpdate)render(value);}).catch(()=>{});
