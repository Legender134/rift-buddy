import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  localizePatchItemName,
  localizePatchNote,
  localizePatchSkill,
  localizePatchText,
  stripItemMarkup,
} from '../src/core/patch-notes-zh.mjs';
import {renderHexRadar} from '../src/hex-radar-view.mjs';

const game = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
const patchNotes = JSON.parse(await fs.readFile(new URL('../data/patch-notes.json', import.meta.url), 'utf8'));

test('all bundled official-text patch notes localize into Chinese with zero untranslated English leftovers', () => {
  const leftovers = [];
  for (const patch of patchNotes.patches) {
    if (patch.format !== 'official-text') continue;
    for (const row of [...(patch.champions || []), ...(patch.items || []), ...(patch.systems || [])]) {
      const label = row.item ? localizePatchItemName(row.item, game) : row.system ? localizePatchItemName(row.system, game) : '';
      if (/[A-Za-z]{4,}/.test(label)) leftovers.push(`name:${label}`);
      if (row.note && /[A-Za-z]{4,}/.test(localizePatchNote(row.note))) leftovers.push(`note:${localizePatchNote(row.note)}`);
      for (const change of row.changes || []) {
        const skill = change.skill ? localizePatchSkill(change.skill, row.champion, game) : '';
        const text = localizePatchText(change.text);
        const note = change.note ? localizePatchNote(change.note) : '';
        if (/[A-Za-z]{4,}/.test(skill)) leftovers.push(`skill:${skill}`);
        if (/[A-Za-z]{4,}/.test(text)) leftovers.push(`text:${text}`);
        if (/[A-Za-z]{4,}/.test(note)) leftovers.push(`cnote:${note}`);
      }
    }
  }
  assert.deepEqual(leftovers, []);
  assert.equal(localizePatchSkill('E - Heroic Swing', 'Akshan', game), 'E · 骄行荡寇');
  assert.equal(localizePatchSkill('Base Stats', 'Akshan', game), '基础属性');
  assert.equal(localizePatchItemName('Iceborn Gauntlet', game), '冰脉护手');
  assert.equal(stripItemMarkup('<rarityLegendary>随意开火</rarityLegendary><br><subtitleLeft><silver>500银蛇币</silver></subtitleLeft>'), '随意开火');
});

test('community radar replaces purely English video titles and summaries with clean Chinese display labels', () => {
  const data = {
    patch: '16.24',
    version: '16.24.1',
    champions: [{id: 'Hecarim', name: '赫卡里姆'}],
    augments: [{id: 1001, name: '虚幻武器'}, {id: 1002, name: '秘术冲拳'}],
    items: {3161: {name: '朔极之矛'}},
    hexBuilds: {},
    communityRadar: {
      schema: 1,
      patch: '16.24',
      sourceCounts: {youtube: 1},
      plays: [{
        hero: 'Hecarim',
        source: 'youtube',
        evidenceTier: 'community-trending',
        title: 'THIS BROKE ARAM MAYHEM! 373K Damage!',
        summary: 'Stack ability haste to spam Q forever.',
        author: 'Creator',
        publishedAt: '2026-12-10T00:00:00Z',
        url: 'https://www.youtube.com/watch?v=AbCdEf123_-',
        augmentIds: [1001, 1002],
        itemIds: [3161],
      }],
    },
  };
  const html = renderHexRadar({data});
  assert.match(html, /<h3 class="hex-radar-title">虚幻武器 \+ 秘术冲拳<\/h3>/);
  assert.doesNotMatch(html, /THIS BROKE ARAM MAYHEM/);
  assert.doesNotMatch(html, /Stack ability haste/);
});
