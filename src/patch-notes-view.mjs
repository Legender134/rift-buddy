import {escape as e,portrait,button,dateLabel} from './ui.mjs';
import {patchDirectionLabel} from './core/patch-notes.mjs';
import {inferPatchChangeDirection,inferPatchRowDirection,localizePatchItemName,localizePatchNote,localizePatchSkill,localizePatchText,patchDirectionArrow} from './core/patch-notes-zh.mjs';
const regionalNotesView=notes=>(notes||[]).map(note=>`<p class="callout">国服官方补充：${e(note.text)} ${button('link','国服公告','link','small',`data-url="${e(note.sourceURL)}"`)}</p>`).join('');
const directionBadge=dir=>`<span class="patch-direction ${dir}"><span class="patch-dir-arrow" aria-hidden="true">${patchDirectionArrow(dir)}</span>${patchDirectionLabel(dir)}</span>`;
export function patchChangeTable(row,data=null){
 if(row.changes.some(c=>c.text!==undefined)){
  const localized=row.changes.map(c=>{const dir=inferPatchChangeDirection(c),label=patchDirectionLabel(dir);return `<p class="patch-change-line"><span class="patch-line-arrow ${dir}" title="${label}" aria-label="${label}">${patchDirectionArrow(dir)}</span><span class="patch-line-body">${c.skill?`<b>${e(localizePatchSkill(c.skill,row.champion,data))}</b> · `:''}${c.note?`<b>${e(localizePatchNote(c.note))}</b> · `:''}${e(localizePatchText(c.text||`${c.field}: ${c.before} ⇒ ${c.after}`))}</span></p>`;}).join('');
  const raw=row.changes.map(c=>`<p>${c.skill?`<b>${e(c.skill)}</b> · `:''}${c.note?`<b>${e(c.note)}</b> · `:''}${e(c.text||`${c.field}: ${c.before} ⇒ ${c.after}`)}</p>`).join('');
  return `${regionalNotesView(row.regionalNotes)}<div class="patch-official-text">${localized}</div>${row.note?`<p class="patch-row-note">${e(localizePatchNote(row.note))}</p>`:''}<details class="patch-raw-source"><summary>查看英文原文</summary><div class="patch-official-text is-raw">${raw}</div></details>`;
 }
 return `<div class="patch-table-scroll"><table class="patch-change-table"><thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead><tbody>${row.changes.map(c=>`<tr><th scope="row">${c.skill?`<b>${e(c.skill)}</b> · `:''}${e(c.field)}<small class="patch-direction ${c.direction}"><span class="patch-dir-arrow" aria-hidden="true">${patchDirectionArrow(c.direction)}</span>${patchDirectionLabel(c.direction)}</small></th><td>${e(c.before)}</td><td>${e(c.after)}${c.note?`<small>${e(c.note)}</small>`:''}</td></tr>`).join('')}</tbody></table></div>${row.note?`<p class="patch-row-note">${e(row.note)}</p>`:''}`;
}
export function patchNotesView(data,{patch='',query=''}={}){
 const patches=data.patchNotes?.patches||[],selected=patches.find(p=>p.patch===patch)||patches[0];
 if(!selected)return '<p class="callout">本机暂缺已核对的版本改动资料。</p>';
 const needle=query.trim().toLowerCase(),matches=row=>{const hero=data.champions.find(c=>c.id===row.champion);return !needle||[hero?.id,hero?.name,hero?.title,hero?.keywords,row.item,localizePatchItemName(row.item,data),row.sourceName,row.system,localizePatchItemName(row.system,data)].join(' ').toLowerCase().includes(needle);};
 const heroes=selected.champions.filter(matches),items=selected.items.filter(matches),systems=selected.systems.filter(matches);
 const renderRow=(row,name,hero,open=false)=>`<details class="patch-entry"${open?' open':''}><summary>${hero?portrait(hero):''}<h3>${hero?`<button class="patch-hero-link" data-action="reference-hero" data-id="${hero.id}" data-tab="changes">${e(name)}</button>`:e(name)}</h3>${directionBadge(inferPatchRowDirection(row))}<span class="patch-count">${row.changes.length} 项</span></summary>${patchChangeTable(row,data)}</details>`;
 return `<section class="patch-workspace" aria-label="版本改动">
 <div class="patch-toolbar"><select class="select" id="patch-version" aria-label="版本">${patches.map(p=>`<option value="${p.patch}" ${selected.patch===p.patch?'selected':''}>${p.officialPatch} · 资料 ${p.patch}</option>`).join('')}</select><input type="search" id="patch-search" value="${e(query)}" placeholder="搜索英雄、装备或系统…" aria-label="搜索版本改动" autocomplete="off" />${button('link','官方完整说明','link','quiet small',`data-url="${e(selected.sourceURL)}"`)}</div>
 <p class="ranking-meta">${e(selected.officialPatch)} · ${dateLabel(selected.publishedAt)} · 召唤师峡谷 · ${heroes.length} 位英雄${items.length?` · ${items.length} 件装备`:''}</p>
 ${data.patchNotes?.unavailable?'<p class="callout warning">本轮官方改动检查未完成，保留上次已收录的真实记录。</p>':''}
 ${regionalNotesView(selected.regionalNotes)}
 ${patches[0].patch!==data.patch?`<p class="callout warning">当前游戏资料为${e(data.patch)}，改动记录最近收录至${e(patches[0].patch)}；尚未收录后续版本。</p>`:''}
 ${heroes.length?`<h2 class="patch-section-heading">英雄 · ${heroes.length}</h2>${heroes.map((row,idx)=>{const hero=data.champions.find(c=>c.id===row.champion);return renderRow(row,hero?.name||row.champion,hero,idx<2);}).join('')}`:''}
 ${items.length?`<h2 class="patch-section-heading">装备 · ${items.length}</h2>${items.map(row=>renderRow(row,localizePatchItemName(row.item,data))).join('')}`:''}
 ${systems.length?`<h2 class="patch-section-heading">系统</h2>${systems.map(row=>renderRow(row,localizePatchItemName(row.system,data))).join('')}`:''}
 ${!heroes.length&&!items.length&&!systems.length?'<p class="ranking-empty">本版已收录条目中没有匹配结果，可切换版本或清空搜索。</p>':''}
 </section>`;
}
