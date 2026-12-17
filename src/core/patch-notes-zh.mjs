// Deterministic Chinese localization for Riot official-text patch notes & item labels.

export function stripItemMarkup(name) {
  if (typeof name !== 'string') return '';
  return name
    .replace(/<subtitleLeft>[\s\S]*?<\/subtitleLeft>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:rarity[A-Za-z]+|silver|ornnBonus|mainText|stats|attention|passive|active|flavorText|keyword[A-Za-z]*|scale[A-Za-z]*|font)(?:\s[^>]*)?>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ITEM_NAME_ZH = Object.freeze({
  'Iceborn Gauntlet': '冰脉护手',
  'Voltaic Cyclosword': '感电三轮刃',
  "Doran's Bow": '多兰之弓',
  "Overlord's Bloodmail": '霸王血铠',
  'Bastion Breaker': '破垒者',
  Dawncore: '黎明核心',
  'Gluttonous Greaves': '暴食胫甲',
  Hubris: '狂妄',
});

const SYSTEM_NAME_ZH = Object.freeze({
  'Mid-Patch Updates': '版本热修',
  'Firmament Unique': '唯一被动',
  Bounties: '赏金机制',
  Turrets: '防御塔',
  Jungle: '野区改动',
  Items: '装备',
  Runes: '符文',
  'Summoner Spells': '召唤师技能',
  'Gameplay Changes': '玩法机制',
});

const EXACT_SENTENCES_ZH = Object.freeze({
  'Bug Fix: Hurricane no longer ignores this damage reduction': '缺陷修复：卢安娜的飓风不再无视此伤害衰减',
  'NEW Bullets: Apply On-Hit and On-Attack effects at 30% Damage (5 / 6 / 7 bullets)': '新增 · 子弹：以 30% 伤害触发攻击特效与命中特效（5 / 6 / 7 发）',
  '/ Boulder Toss': '（含巨石投掷）',
  'New - Now Refunds CD it hits an enemy champion at least once: 0.5s - 1.0s Refund (scaling with Champion Level)': '新增：至少命中一次敌方英雄时返还 0.5 - 1.0 秒冷却（随英雄等级成长）',
  'Unleashes a nova that expands to 400u Radius over 0.75 seconds. The nova destroys enemy projectiles and shields and grants move speed to Mel and Allies within. Destroyed missiles are retaliated against at the end of the nova.': '机制重做：在 0.75 秒内展开半径 400 的星环，摧毁敌方飞行物，并为梅尔与范围内友军提供护盾和移速；星环结束时对被摧毁的飞行物发起反击。',
  'Retaliation Damage: 35 / 40 / 45 / 50 / 55 (+10% AP), reduced to 5 / 10 / 15 / 20 / 25 (+5% AP) for subsequent hits against the same enemy, up to 7 retaliations per enemy for a total of 65 - 205 (+40% AP)': '反击伤害：35 / 40 / 45 / 50 / 55（+10% 法强），对同一目标后续命中降至 5 / 10 / 15 / 20 / 25（+5% 法强），每名敌人最多反击 7 次，总计 65 - 205（+40% 法强）',
  'Shield: 80 / 110 / 140 / 170 / 200 (+70% AP) for 2 seconds': '护盾值：80 / 110 / 140 / 170 / 200（+70% 法强），持续 2 秒',
  'Move Speed: 10 - 30% (scaling with Champion Level) for 2 seconds': '移动速度：10 - 30%（随英雄等级成长），持续 2 秒',
  'Root Duration: 1.5 seconds ⇒ [0.8 - 1.6] / [0.85 - 1.75] / [0.9 - 1.9] / [0.95 - 2.05] / [1.0 - 2.2] seconds, increasing with distance': '禁锢时长：1.5 秒 ⇒ [0.8 - 1.6] / [0.85 - 1.75] / [0.9 - 1.9] / [0.95 - 2.05] / [1.0 - 2.2] 秒（随距离提升）',
  'Bugfix: No longer reveals invisible enemies if they stealth after being hit by Tempest.': '缺陷修复：敌人被天雷破命中后再进入隐身时，不再显形。',
  'Damage Increase over the First 3s of Channeling: +0 - 166.67% Base Damage, 0 - 100% Ratio Damage ⇒ +0 - 200%': '前 3 秒引导增伤：基础伤害 +0 - 166.67%、加成伤害 +0 - 100% ⇒ 统一 +0 - 200%',
  'Bugfix: Tooltip now displays the correct minimum and maximum bonus AD ratios (40-120%). It displayed an incorrect Bonus AD Scaling (60%-120%). It was never actually changed in patch 25.16 beyond the tooltip.': '缺陷修复：修正了技能说明中额外攻击力加成的最小/最大数值显示（正确为 40% - 120%，原说明误标为 60% - 120%，实际数值并未改动）。',
  'Monster Damage: Deals 225% damage to monsters.': '对野怪伤害：对野怪造成 225% 伤害。',
  'Cast Behavior: Q casts when allies are untargetable will now successfully fire.': '施法机制：友军处于不可选取状态时，Q 技能现可正常施放。',
  'Cast Behavior: E casts when allies are untargetable will now successfully fire.': '施法机制：友军处于不可选取状态时，E 技能现可正常施放。',
  'Tooltip: Updated to include “Dazzle will not cast from Vanished allies”.': '技能说明：补充标注“炫光不会从消失状态的友军身上施放”。',
  'Cast Behavior: R casts when allies are untargetable will now successfully fire.': '施法机制：友军处于不可选取状态时，R 技能现可正常施放。',
  'Reveal: Now reveals untargetable units.': '视野显形：现在可显形不可选取单位。',
  'Sabotage Duration Context: This is how long you have to use the bonus damage against objectives.': '效果说明：表示对防御塔/史诗野怪触发额外伤害的可持续窗口时长。',
  'Damage Calculation: Max Damage scaling, 53.33 - 240 (+80% bonus AD) to 80 - 360 (+120% bonus AD) ⇒ Min Damage scaling, 50 - 230 (+80% bonus AD) to 85 - 391 (+136% bonus AD)': '伤害计算：蓄力满额 53.33 - 240（+80% 额外攻击力）至 80 - 360（+120% 额外攻击力） ⇒ 蓄力基准 50 - 230（+80% 额外攻击力）至 85 - 391（+136% 额外攻击力）',
  'Active Missing Health Damage: 6 - 14%, increased by up to 50% based on Q Channel ⇒ 6 - 10%, increased by up to 70% based on Q Channel': '主动已损生命值伤害：6 - 14%（随 Q 蓄力最高提升 50%） ⇒ 6 - 10%（随 Q 蓄力最高提升 70%）',
  'Basic Ability Cooldown Refund: 13% per stack, increased by up to 50% based on Q Channel ⇒ 11%, increased by up to 70% based on Q Channel': '基础技能冷却返还：每层 13%（随 Q 蓄力最高提升 50%） ⇒ 每层 11%（随 Q 蓄力最高提升 70%）',
  'Passive Bonus AD and AP on Kill/Takedown: (1.1 per 10% AS) as bonus AD and AP ⇒ 1.4 per 10% AS': '被动击杀/参与击杀额外攻击力与法强：每 10% 攻速提供 1.1 ⇒ 每 10% 攻速提供 1.4',
  'Attack Speed Scaling: 1% per 5% bonus Attack Speed from permanent sources ⇒ 1% per 4% bonus Attack Speed from permanent sources': '攻速收益：每 5% 永久额外攻速提供 1% ⇒ 每 4% 永久额外攻速提供 1%',
});

const FIELD_PREFIX_ZH = [
  ['Maximum Non-Evolved Single Target Damage', '未进化单体最高伤害'],
  ['Maximum Evolved Single Target Damage', '进化后单体最高伤害'],
  ['Maximum Single Target Damage', '单体最高伤害'],
  ['Maximum Damage Ability Power Ratio', '最高伤害法强加成'],
  ['Multi-Target Ability Power Ratio', '多目标法强加成'],
  ['Single-Target Ability Power Ratio', '单目标法强加成'],
  ['Ability Power Ratio (Both Initial and Mark)', '法强加成（初始与印记）'],
  ['Ability Power per 100% Base Mana Regeneration', '每 100% 基础法力回复提供法强'],
  ['All Out Charge Time Damage Increase', '全盛姿态蓄力增伤'],
  ['Grey Health Store Based on Current Health', '当前生命值转化灰血上限'],
  ['Damage Increase over Channel Time', '蓄力增伤上限'],
  ['Shield Amount (Also affects R)', '护盾值（同步影响 R）'],
  ['Tibbers Aura Damage per Second', '提伯斯光环每秒伤害'],
  ['Tibbers Attack Damage', '提伯斯攻击力'],
  ['Tibbers Health', '提伯斯生命值'],
  ['Two-Shiv Poison Bonus Damage', '双面毒刃额外伤害'],
  ['First Stack Damage Against Minions', '首层对小兵伤害'],
  ['Health Regeneration per 5', '每 5 秒生命回复'],
  ['Health Regeneration', '基础生命回复'],
  ['On Hit / Attack Damage Ratio', '攻击特效 / 攻击力收益'],
  ['On-Hit and On-Attack Effects', '攻击与命中特效'],
  ['Self On-Hit Damage', '自身普攻附带伤害'],
  ['On-Hit Damage', '命中特效伤害'],
  ['Bonus Attack Damage per Stack', '每层额外攻击力'],
  ['Base Bonus Attack Damage', '基础额外攻击力'],
  ['Bonus Attack Damage', '额外攻击力'],
  ['Attack Damage Growth', '攻击力成长'],
  ['Attack Damage', '基础攻击力'],
  ['Attack Speed Duration', '攻速加成时长'],
  ['Attack Speed Ratio', '攻速收益'],
  ['Attack Speed Buff', '攻速加成'],
  ['Attack Speed', '攻击速度'],
  ['Attack Range', '攻击距离'],
  ['Magic Resistance Growth', '魔抗成长'],
  ['Bonus Magic Resistance', '额外魔抗'],
  ['Armor Growth', '护甲成长'],
  ['Bonus Armor', '额外护甲'],
  ['Armor per Stack', '每层护甲'],
  ['Armor', '基础护甲'],
  ['Health Growth', '生命值成长'],
  ['Current Health Store', '灰血存储上限'],
  ['Health', '生命值'],
  ['Mana Growth', '法力值成长'],
  ['Mana Cost', '法力消耗'],
  ['Mana', '法力值'],
  ['Ability Power Ratio', '法强加成'],
  ['Ability Haste', '技能急速'],
  ['Bleed Damage per Stack', '每层流血伤害'],
  ['Maximum Bleed Damage', '最高流血伤害'],
  ['Maximum Stack Damage', '满层伤害'],
  ['Stack Bonus Damage', '叠层额外伤害'],
  ['Subsequent Bolt Damage', '后续飞弹伤害'],
  ['Bonus Damage Per Bolt', '每发额外伤害'],
  ['First Hit Damage', '首次命中伤害'],
  ['Multi-Hit Damage', '多次命中伤害'],
  ['Damage per 0.25 Seconds', '每 0.25 秒伤害'],
  ['Damage per Second', '每秒伤害'],
  ['Damage per Strike', '每次斩击伤害'],
  ['Damage per Hit', '每次命中伤害'],
  ['Per Stack Damage', '每层伤害'],
  ['Monster Damage Modifier', '对野怪伤害系数'],
  ['Monster Damage', '对野怪伤害'],
  ['Champion Damage', '对英雄伤害'],
  ['Collision Damage', '碰撞伤害'],
  ['Explosion Damage', '爆炸伤害'],
  ['Detonation Damage', '引爆伤害'],
  ['Conjure Damage', '召唤伤害'],
  ['Blink Damage', '闪烁伤害'],
  ['Kick Damage', '踢击伤害'],
  ['Wall Damage', '撞墙伤害'],
  ['Mini Damage', '小型形态伤害'],
  ['Mega Damage', '巨型形态伤害'],
  ['Big One Damage', '超级导弹伤害'],
  ['Clone Damage', '分身伤害'],
  ['Flux Bonus Damage', '涌动额外伤害'],
  ['Shaped Charge Damage', '定向爆破伤害'],
  ['Critical Strike Damage', '暴击伤害'],
  ['Total Magic Damage', '总魔法伤害'],
  ['Maximum Damage', '最高伤害'],
  ['Total Damage', '总伤害'],
  ['Base Damage', '基础伤害'],
  ['Bonus Damage', '额外伤害'],
  ['Q Minimum Damage', 'Q 最小伤害'],
  ['Damage', '伤害'],
  ['Minimum Root Duration', '最短禁锢时长'],
  ['Root Duration', '禁锢时长'],
  ['Sabotage Duration', '破坏效果时长'],
  ['Duration', '持续时间'],
  ['Seed Ammo Cooldown', '种子充能时间'],
  ['Cooldown', '冷却时间'],
  ['Bonus Move Speed', '额外移速'],
  ['Move Speed', '移动速度'],
  ['Slow Amount', '减速幅度'],
  ['Missile Speed', '弹道速度'],
  ['Unused Charge Refund', '未使用充能返还'],
  ['Retaliation', '反击伤害'],
  ['Retribution', '惩戒加成'],
  ['Shield', '护盾值'],
  ['Heal', '治疗量'],
  ['Lethality', '穿甲'],
  ['Total Cost', '总费用'],
  ['AR', '护甲'],
  ['AD', '攻击力'],
  ['AS', '攻速'],
];

const INLINE_TERMS_ZH = [
  [/\. Reminder that this can also Critically Strike for bonus damage\./g, '（可触发暴击造成额外伤害）'],
  [/\(takes \.047s longer to travel to max range\)/gi, '（飞至最远距离多耗时 0.047 秒）'],
  [/\(Scaling with Champion Level\)/gi, '（随英雄等级成长）'],
  [/\(based on Champion Level\)/gi, '（随英雄等级成长）'],
  [/\(based on level\)/gi, '（随等级成长）'],
  [/\(both level based\)/gi, '（均随等级成长）'],
  [/per 100% bonus AS/gi, '每 100% 额外攻速'],
  [/per 1% per Crit Chance/gi, '每 1% 暴击几率'],
  [/per 1% Bonus Crit Damage/gi, '每 1% 额外暴击伤害'],
  [/per 100 AP/gi, '每 100 法强'],
  [/Kicked Champion's Health/gi, '被踢英雄最大生命值'],
  [/Target Maximum Health/gi, '目标最大生命值'],
  [/target's current hp/gi, '目标当前生命值'],
  [/of his Max HP/gi, '自身最大生命值'],
  [/based on % Missing Health/gi, '随已损生命值百分比提升'],
  [/mana and cooldown refund/gi, '法力与冷却返还'],
  [/increased damage/gi, '额外增伤'],
  [/bonus mana/gi, '额外法力值'],
  [/Bonus HP/gi, '额外生命值'],
  [/bonus AD/gi, '额外攻击力'],
  [/total AD/gi, '总攻击力'],
  [/Magic Resistance/gi, '魔抗'],
  [/\bArmor\b/g, '护甲'],
  [/\bLethality\b/g, '穿甲'],
  [/\bUp to\b/gi, '最高'],
  [/\bInfinite\b/gi, '无限'],
  [/\bMelee\b/g, '近战'],
  [/\bRanged\b/g, '远程'],
  [/\bDamage\b/gi, '伤害'],
  [/\bLess\b/g, '降低'],
  [/\bover\s+(\d+(?:\.\d+)?)s\b/gi, '（持续 $1 秒）'],
  [/\bseconds\b/gi, '秒'],
  [/\s*\/\s*Level\b/gi, ' / 级'],
  [/\bAP\b/g, '法强'],
  [/\bAD\b/g, '攻击力'],
  [/(\d)g\b/g, '$1 金币'],
];

export function localizePatchItemName(name, data) {
  if (!name) return '';
  const cleaned = stripItemMarkup(name);
  if (ITEM_NAME_ZH[cleaned]) return ITEM_NAME_ZH[cleaned];
  if (SYSTEM_NAME_ZH[cleaned]) return SYSTEM_NAME_ZH[cleaned];
  if (data?.items) {
    const lower = cleaned.toLowerCase();
    for (const item of Object.values(data.items)) {
      if (item?.enName && item.enName.toLowerCase() === lower) return stripItemMarkup(item.name);
    }
  }
  return cleaned;
}

export function localizePatchSkill(skill, heroId, data) {
  if (!skill) return '';
  const trimmed = String(skill).trim();
  if (/^Base Stats$/i.test(trimmed)) return '基础属性';
  const match = trimmed.match(/^(Passive|P|Q|W|E|R)\s*[-–—·:]\s*(.+)$/i);
  if (!match) {
    if (/^Passive$/i.test(trimmed)) return '被动';
    return localizePatchItemName(trimmed, data);
  }
  const rawKey = match[1].toUpperCase();
  const key = rawKey === 'PASSIVE' ? 'P' : rawKey;
  const label = key === 'P' ? '被动' : key;
  const hero = heroId && data?.champions ? data.champions.find(c => c.id === heroId) : null;
  let zhName = '';
  if (hero?.mechanicSource) {
    if (key === 'P') zhName = hero.mechanicSource.passive?.name || '';
    else {
      const idx = ['Q', 'W', 'E', 'R'].indexOf(key);
      zhName = hero.mechanicSource.spells?.[idx]?.name || '';
    }
  }
  if (!zhName && heroId && data?.abilityReference?.champions) {
    const ab = data.abilityReference.champions.find(c => c.id === heroId)?.abilities?.find(a => a.key === key);
    if (ab?.name) zhName = ab.name;
  }
  const suffix = /\(Reworked\)/i.test(match[2]) ? '（重做）' : '';
  return zhName ? `${label} · ${zhName}${suffix}` : `${label} 技能${suffix}`;
}

const MONTH_ZH = Object.freeze({
  January: 1, February: 2, March: 3, April: 4, May: 5, June: 6,
  July: 7, August: 8, September: 9, October: 10, November: 11, December: 12,
});

export function localizePatchNote(note) {
  if (!note) return '';
  const trimmed = String(note).trim();
  const dateMatch = trimmed.match(/^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\s+Updates?$/i);
  if (dateMatch) {
    const month = MONTH_ZH[dateMatch[1][0].toUpperCase() + dateMatch[1].slice(1).toLowerCase()];
    return `${dateMatch[3]}年${month}月${Number(dateMatch[2])}日热修`;
  }
  if (/^Mid-Patch Updates:.*Varus/i.test(trimmed)) {
    return '版本热修：修复了韦鲁斯 Q 技能对后续穿透目标伤害未正常衰减的缺陷，并同步调整数值作为补偿。';
  }
  if (/^Mid-Patch Updates:/i.test(trimmed)) {
    return '版本热修：' + localizePatchText(trimmed.replace(/^Mid-Patch Updates:\s*/i, ''));
  }
  return trimmed;
}

export function localizePatchText(text) {
  if (!text) return '';
  const trimmed = String(text).trim();
  if (EXACT_SENTENCES_ZH[trimmed]) return EXACT_SENTENCES_ZH[trimmed];
  if (!/[A-Za-z]{3,}/.test(trimmed)) return trimmed;

  // Handle multi-line text recursively
  if (trimmed.includes('\n')) {
    return trimmed.split('\n').map(line => localizePatchText(line)).join('\n');
  }

  let out = trimmed;
  // Translate leading "Field Name: value"
  const colonIdx = out.indexOf(':');
  if (colonIdx > 0 && colonIdx < 64) {
    const head = out.slice(0, colonIdx).trim();
    const body = out.slice(colonIdx + 1).trim();
    const mapped = FIELD_PREFIX_ZH.find(([en]) => en.toLowerCase() === head.toLowerCase());
    if (mapped) {
      out = `${mapped[1]}：${body}`;
    } else if (/^Bug\s*Fix$/i.test(head)) {
      out = `缺陷修复：${body}`;
    }
  }

  for (const [pattern, replacement] of INLINE_TERMS_ZH) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function patchDirectionArrow(direction) {
  return direction === 'buff' ? '↑' : direction === 'nerf' ? '↓' : '⇄';
}

function extractNumbers(text) {
  return (String(text || '').match(/\d*\.\d+|\d+/g) || []).map(Number).filter(Number.isFinite);
}

export function inferPatchChangeDirection(change) {
  if (!change) return 'adjustment';
  if (change.direction === 'buff' || change.direction === 'nerf') return change.direction;
  const raw = String(change.text || '').trim();
  if (!raw) return 'adjustment';

  const parts = raw.split(/\s*(?:⇒|=>)\s*/);
  if (parts.length !== 2) {
    if (/^(?:Bug\s*Fix|Tooltip|Context|Sabotage Duration Context|Cast Behavior)/i.test(raw)) return 'adjustment';
    if (/^(?:NEW\b|New\s*[-–:]|Reveal:\s*Now reveals)/i.test(raw)) return 'buff';
    return 'adjustment';
  }

  const [leftFull, right] = parts;
  const colonIdx = leftFull.indexOf(':');
  const field = colonIdx > 0 && colonIdx < 64 ? leftFull.slice(0, colonIdx).trim() : '';
  const left = colonIdx > 0 && colonIdx < 64 ? leftFull.slice(colonIdx + 1).trim() : leftFull;
  const lowerIsBetter =
    /\b(cooldown|mana cost|energy cost|health cost|total cost|combine cost|cost|charge time|recharge|reload|delay|cast time|windup|lockout)\b/i.test(field) &&
    !/\b(refund|reduction|haste|increase)\b/i.test(field);

  // Special case: "1% per 5% ... ⇒ 1% per 4% ..." (smaller threshold = buff)
  const perLeft = left.match(/^1%\s*per\s*(\d+(?:\.\d+)?)%/i);
  const perRight = right.match(/^1%\s*per\s*(\d+(?:\.\d+)?)%/i);
  if (perLeft && perRight) {
    const b = Number(perLeft[1]);
    const a = Number(perRight[1]);
    if (a < b) return 'buff';
    if (a > b) return 'nerf';
    return 'adjustment';
  }

  // Special case: finite duration ⇒ Infinite
  if (/^Infinite\b/i.test(right.trim())) {
    return lowerIsBetter ? 'nerf' : 'buff';
  }

  const bNums = extractNumbers(left);
  const aNums = extractNumbers(right);
  if (!bNums.length || !aNums.length) return 'adjustment';

  if (bNums.length === aNums.length) {
    let ups = 0;
    let downs = 0;
    for (let i = 0; i < bNums.length; i++) {
      if (aNums[i] > bNums[i]) ups++;
      else if (aNums[i] < bNums[i]) downs++;
    }
    if (ups > 0 && downs === 0) return lowerIsBetter ? 'nerf' : 'buff';
    if (downs > 0 && ups === 0) return lowerIsBetter ? 'buff' : 'nerf';
    return 'adjustment';
  }

  // Melee / Ranged split from single baseline value
  if (bNums.length === 1 && aNums.length === 2 && /\bMelee\b/i.test(right) && /\bRanged\b/i.test(right)) {
    const base = bNums[0];
    const [melee, ranged] = aNums;
    if (melee >= base && ranged >= base && (melee > base || ranged > base)) return lowerIsBetter ? 'nerf' : 'buff';
    if (melee <= base && ranged <= base && (melee < base || ranged < base)) return lowerIsBetter ? 'buff' : 'nerf';
    return 'adjustment';
  }

  // Added positive scaling term with all existing values non-decreasing (e.g. Neeko W, Annie R)
  if (
    !lowerIsBetter &&
    aNums.length === bNums.length + 1 &&
    bNums.every((v, i) => aNums[i] >= v) &&
    /(?:\(\s*\+|\+\s*\d)/.test(right.slice(Math.floor(right.length / 2)))
  ) {
    return 'buff';
  }

  return 'adjustment';
}

export function inferPatchRowDirection(row) {
  if (!row) return 'adjustment';
  if (row.direction === 'buff' || row.direction === 'nerf') return row.direction;
  const changes = row.changes || [];
  if (!changes.length) return 'adjustment';
  let hasBuff = false;
  let hasNerf = false;
  for (const c of changes) {
    const dir = inferPatchChangeDirection(c);
    if (dir === 'buff') hasBuff = true;
    else if (dir === 'nerf') hasNerf = true;
  }
  if (hasBuff && !hasNerf) return 'buff';
  if (hasNerf && !hasBuff) return 'nerf';
  return 'adjustment';
}
