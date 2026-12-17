<template>
 <p v-if="!selected" class="callout">本机暂缺已核对的版本改动资料。</p>
 <section v-else class="patch-workspace" aria-label="版本改动">
  <div class="patch-toolbar">
   <select class="select" id="patch-version" aria-label="版本" :value="selected.patch">
    <option v-for="p in patches" :key="p.patch" :value="p.patch">{{ p.officialPatch }} · 资料 {{ p.patch }}</option>
   </select>
   <input type="search" id="patch-search" :value="query" placeholder="搜索英雄、装备或系统…" aria-label="搜索版本改动" autocomplete="off" />
   <button type="button" class="btn quiet small" data-action="link" :data-url="selected.sourceURL">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>官方完整说明
   </button>
  </div>
  <p class="ranking-meta">{{ selected.officialPatch }} · {{ formatDate(selected.publishedAt) }} · 召唤师峡谷 · {{ heroes.length }} 位英雄{{ items.length ? ' · ' + items.length + ' 件装备' : '' }}</p>
  <p v-if="data?.patchNotes?.unavailable" class="callout warning">本轮官方改动检查未完成，保留上次已收录的真实记录。</p>
  <p v-for="(note, idx) in (selected.regionalNotes || [])" :key="'rn-' + selected.patch + '-' + idx" class="callout">
   国服官方补充：{{ note.text }}
   <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
   </button>
  </p>
  <p v-if="patches[0] && patches[0].patch !== data?.patch" class="callout warning">当前游戏资料为{{ data?.patch }}，改动记录最近收录至{{ patches[0].patch }}；尚未收录后续版本。</p>

  <template v-if="heroes.length">
   <h2 class="patch-section-heading">英雄 · {{ heroes.length }}</h2>
   <details v-for="(entry, idx) in heroes" :key="entry.key" class="patch-entry" :open="idx < 2 || !!needle">
    <summary>
     <img v-if="entry.portrait" class="portrait" :src="entry.portrait.src" :data-fallback="entry.portrait.fallback || undefined" :alt="entry.portrait.alt" decoding="async" loading="lazy" />
     <h3>
      <button v-if="entry.heroId" type="button" class="patch-hero-link" data-action="reference-hero" :data-id="entry.heroId" data-tab="changes">{{ entry.name }}</button>
      <template v-else>{{ entry.name }}</template>
     </h3>
     <span :class="['patch-direction', entry.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(entry.direction) }}</span>{{ directionLabel(entry.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <p v-for="(note, nidx) in (entry.row.regionalNotes || [])" :key="'hrn-' + nidx" class="callout">
      国服官方补充：{{ note.text }}
      <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
       <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
      </button>
     </p>
     <div class="patch-official-text">
      <p v-for="(c, cidx) in entry.zhChanges" :key="cidx" class="patch-change-line"><span :class="['patch-line-arrow', c.direction]" :title="directionLabel(c.direction)" :aria-label="directionLabel(c.direction)">{{ directionArrow(c.direction) }}</span><span class="patch-line-body"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text }}</span></p>
     </div>
     <p v-if="entry.zhNote" class="patch-row-note">{{ entry.zhNote }}</p>
     <details class="patch-raw-source">
      <summary>查看英文原文</summary>
      <div class="patch-official-text is-raw">
       <p v-for="(c, cidx) in entry.row.changes" :key="cidx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
      </div>
     </details>
    </template>
    <template v-else>
     <div class="patch-table-scroll">
      <table class="patch-change-table">
       <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
       <tbody>
        <tr v-for="(c, cidx) in entry.row.changes" :key="cidx">
         <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(c.direction) }}</span>{{ directionLabel(c.direction) }}</small></th>
         <td>{{ c.before }}</td>
         <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
        </tr>
       </tbody>
      </table>
     </div>
     <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
    </template>
   </details>
  </template>

  <template v-if="items.length">
   <h2 class="patch-section-heading">装备 · {{ items.length }}</h2>
   <details v-for="entry in items" :key="entry.key" class="patch-entry">
    <summary>
     <h3>{{ entry.name }}</h3>
     <span :class="['patch-direction', entry.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(entry.direction) }}</span>{{ directionLabel(entry.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <p v-for="(note, nidx) in (entry.row.regionalNotes || [])" :key="'irn-' + nidx" class="callout">
      国服官方补充：{{ note.text }}
      <button type="button" class="btn small" data-action="link" :data-url="note.sourceURL">
       <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/></svg>国服公告
      </button>
     </p>
     <div class="patch-official-text">
      <p v-for="(c, cidx) in entry.zhChanges" :key="cidx" class="patch-change-line"><span :class="['patch-line-arrow', c.direction]" :title="directionLabel(c.direction)" :aria-label="directionLabel(c.direction)">{{ directionArrow(c.direction) }}</span><span class="patch-line-body"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text }}</span></p>
     </div>
     <p v-if="entry.zhNote" class="patch-row-note">{{ entry.zhNote }}</p>
     <details class="patch-raw-source">
      <summary>查看英文原文</summary>
      <div class="patch-official-text is-raw">
       <p v-for="(c, cidx) in entry.row.changes" :key="cidx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
      </div>
     </details>
    </template>
    <template v-else>
     <div class="patch-table-scroll">
      <table class="patch-change-table">
       <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
       <tbody>
        <tr v-for="(c, cidx) in entry.row.changes" :key="cidx">
         <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(c.direction) }}</span>{{ directionLabel(c.direction) }}</small></th>
         <td>{{ c.before }}</td>
         <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
        </tr>
       </tbody>
      </table>
     </div>
     <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
    </template>
   </details>
  </template>

  <template v-if="systems.length">
   <h2 class="patch-section-heading">系统</h2>
   <details v-for="entry in systems" :key="entry.key" class="patch-entry">
    <summary>
     <h3>{{ entry.name }}</h3>
     <span :class="['patch-direction', entry.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(entry.direction) }}</span>{{ directionLabel(entry.direction) }}</span>
     <span class="patch-count">{{ (entry.row.changes || []).length }} 项</span>
    </summary>
    <template v-if="entry.isOfficialText">
     <div class="patch-official-text">
      <p v-for="(c, cidx) in entry.zhChanges" :key="cidx" class="patch-change-line"><span :class="['patch-line-arrow', c.direction]" :title="directionLabel(c.direction)" :aria-label="directionLabel(c.direction)">{{ directionArrow(c.direction) }}</span><span class="patch-line-body"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text }}</span></p>
     </div>
     <p v-if="entry.zhNote" class="patch-row-note">{{ entry.zhNote }}</p>
     <details class="patch-raw-source">
      <summary>查看英文原文</summary>
      <div class="patch-official-text is-raw">
       <p v-for="(c, cidx) in entry.row.changes" :key="cidx"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template><template v-if="c.note"><b>{{ c.note }}</b> · </template>{{ c.text || (c.field + ': ' + c.before + ' ⇒ ' + c.after) }}</p>
      </div>
     </details>
    </template>
    <template v-else>
     <div class="patch-table-scroll">
      <table class="patch-change-table">
       <thead><tr><th scope="col">属性</th><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
       <tbody>
        <tr v-for="(c, cidx) in entry.row.changes" :key="cidx">
         <th scope="row"><template v-if="c.skill"><b>{{ c.skill }}</b> · </template>{{ c.field }}<small :class="['patch-direction', c.direction]"><span class="patch-dir-arrow" aria-hidden="true">{{ directionArrow(c.direction) }}</span>{{ directionLabel(c.direction) }}</small></th>
         <td>{{ c.before }}</td>
         <td>{{ c.after }}<small v-if="c.note">{{ c.note }}</small></td>
        </tr>
       </tbody>
      </table>
     </div>
     <p v-if="entry.row.note" class="patch-row-note">{{ entry.row.note }}</p>
    </template>
   </details>
  </template>

  <p v-if="!heroes.length && !items.length && !systems.length" class="ranking-empty">本版已收录条目中没有匹配结果，可切换版本或清空搜索。</p>
 </section>
</template>
<script>
import {patchDirectionLabel} from '../core/patch-notes.mjs';
import {inferPatchChangeDirection, inferPatchRowDirection, localizePatchItemName, localizePatchNote, localizePatchSkill, localizePatchText, patchDirectionArrow} from '../core/patch-notes-zh.mjs';
import {dateLabel} from '../ui.mjs';
import {championIcon} from '../core/client-dictionary.mjs';

export default {
 props: {
  data: Object,
  patch: {type: String, default: ''},
  query: {type: String, default: ''},
 },
 computed: {
  patches() {
   return this.data?.patchNotes?.patches || [];
  },
  selected() {
   return this.patches.find(p => p.patch === this.patch) || this.patches[0] || null;
  },
  championById() {
   const map = new Map();
   for (const c of this.data?.champions || []) map.set(c.id, c);
   return map;
  },
  needle() {
   return (this.query || '').trim().toLowerCase();
  },
  heroes() {
   if (!this.selected) return [];
   const overrides = this.data?.imageOverrides || {};
   const rows = [];
   for (let i = 0; i < (this.selected.champions || []).length; i++) {
    const row = this.selected.champions[i];
    const hero = this.championById.get(row.champion);
    if (!this.matchesRow(row, hero)) continue;
    let portrait = null;
    if (hero) {
     const cid = hero.id || (hero.key ? String(hero.key) : '');
     const fallback = hero.icon || championIcon(hero.key || hero.id);
     portrait = {
      src: overrides[`champion/${cid}`] || (hero.clientOnly && fallback ? fallback : `../data/images/champion/${cid}.png`),
      fallback: fallback || '',
      alt: hero.name || cid,
     };
    }
    rows.push(this.buildEntry(`${this.selected.patch}:hero:${row.champion}:${i}`, hero?.name || row.champion, row, {heroId: hero?.id || '', portrait}));
   }
   return rows;
  },
  items() {
   if (!this.selected) return [];
   const rows = [];
   for (let i = 0; i < (this.selected.items || []).length; i++) {
    const row = this.selected.items[i];
    if (!this.matchesRow(row, null)) continue;
    rows.push(this.buildEntry(`${this.selected.patch}:item:${row.item}:${i}`, localizePatchItemName(row.item, this.data), row));
   }
   return rows;
  },
  systems() {
   if (!this.selected) return [];
   const rows = [];
   for (let i = 0; i < (this.selected.systems || []).length; i++) {
    const row = this.selected.systems[i];
    if (!this.matchesRow(row, null)) continue;
    rows.push(this.buildEntry(`${this.selected.patch}:system:${row.system}:${i}`, localizePatchItemName(row.system, this.data), row));
   }
   return rows;
  },
 },
 methods: {
  buildEntry(key, name, row, extra = {}) {
   const isOfficialText = (row.changes || []).some(c => c.text !== undefined);
   const direction = inferPatchRowDirection(row);
   const zhChanges = isOfficialText
    ? (row.changes || []).map(c => ({
       skill: c.skill ? localizePatchSkill(c.skill, row.champion, this.data) : '',
       note: c.note ? localizePatchNote(c.note) : '',
       text: localizePatchText(c.text || `${c.field}: ${c.before} ⇒ ${c.after}`),
       direction: inferPatchChangeDirection(c),
      }))
    : [];
   return {key, name, row, direction, isOfficialText, zhChanges, zhNote: row.note ? localizePatchNote(row.note) : '', ...extra};
  },
  matchesRow(row, hero) {
   if (!this.needle) return true;
   return [hero?.id, hero?.name, hero?.title, hero?.keywords, row.item, localizePatchItemName(row.item, this.data), row.sourceName, row.system, localizePatchItemName(row.system, this.data)]
    .join(' ')
    .toLowerCase()
    .includes(this.needle);
  },
  directionLabel(direction) {
   return patchDirectionLabel(direction);
  },
  directionArrow(direction) {
   return patchDirectionArrow(direction);
  },
  formatDate(value) {
   return dateLabel(value);
  },
 },
};
</script>
