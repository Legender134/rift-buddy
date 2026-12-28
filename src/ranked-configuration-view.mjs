import {escape as e,button} from './ui.mjs';
import {runeComparisonView} from './rune-comparison-view.mjs';

function preview(suggestion,data){
 if(suggestion.kind==='rune'){
  const changes=runeComparisonView(suggestion.page,{selectedPerkIds:suggestion.previous},data);
  return changes?'<p>'+changes+'</p>':'';
 }
 const items=ids=>ids.map(id=>data.items[id]?.name||'装备 '+id).join('、');
 const removed=suggestion.previous.filter(id=>!suggestion.items.includes(id));
 return '<p>核心改为 '+e(items(suggestion.items))+(removed.length?'。换下 '+e(items(removed)):'')+'</p>';
}
export function rankedConfigurationAdviceView(advice,data,selection,{pending=false}={}){
 if(!advice?.suggestions.length||selection.readOnly)return '';
 const rows=advice.suggestions.map(suggestion=>{
  const main=suggestion.hits[0];
  const opponents=suggestion.hits.filter(hit=>hit.title===main.title)
   .map(hit=>data.champions.find(hero=>hero.id===hit.enemy)?.name||hit.enemy).join('、');
  const attrs=`data-token="${e(advice.token)}" data-kind="${suggestion.kind}" data-id="${e(suggestion.id)}" data-plan="${e([selection.id,selection.role,selection.mode].join(':'))}" ${pending?'disabled':''}`;
  const scale=suggestion.samples<20?'，样本很少':'';
  return `<div class="ranked-advice-row"><b>${e(suggestion.name)}</b>${button('ranked-advice-adopt','采用建议','','quiet small',attrs)}
   <small>${e(opponents)} · 同位置来源 ${suggestion.samples.toLocaleString()} 场${scale}。样本量不代表对位胜率。</small>
   <p>${e(main.why)}</p><p>${e(main.cost)}</p>${preview(suggestion,data)}</div>`;
 });
 return `<details class="ranked-configuration-advice" data-companion-disclosure="ranked-advice"><summary>选人应对 · ${rows.length} 项建议</summary><p>按公开英雄机制比较，采用后点击应用才写入客户端。</p>${rows.join('')}</details>`;
}
