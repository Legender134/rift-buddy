import {profile} from './rules.mjs';
import {hexSkillSignals,matchingSkillSource} from './hex-skill-signals.mjs';

// These describe possible pressures to confirm in-game, never an observed
// enemy build, assigned position, available cooldown or matchup win rate.
export const MATCHUP_PRESSURE_GROUPS={
 burst:'Zed Khazix Rengar Talon Qiyana Naafiri Nocturne Leblanc Fizz Akali Annie Syndra Veigar Renekton Tristana',
 poke:'Caitlyn Ezreal Ashe Varus Jayce Kennen Teemo Xerath Velkoz Ziggs Lux Zyra Brand Karma Vayne Tristana',
 dive:'Nautilus Leona Blitzcrank Thresh Alistar Rell Malphite Vi JarvanIV Hecarim Zac',
 control:'Morgana Janna Ahri Nautilus Leona Thresh Blitzcrank Lux Neeko Maokai Rell Jax Renekton Vayne Tristana',
 blockedControl:'Morgana Sivir Fiora Gwen',
 short:'Fiora Khazix Ahri Leblanc Akali Zed Janna Poppy Jax Renekton',
 chasing:'Jax Tryndamere Vayne Renekton Tristana',
 attacks:'Jax Tryndamere Vayne Renekton Tristana',
 healing:'Soraka Yuumi Sona Nami Vladimir Aatrox Warwick DrMundo Swain Tryndamere Renekton',
 armor:'Malphite Rammus Ornn Sion Shen Sejuani Nautilus Leona Rell',
};
const pressures=new Map();
for(const [tag,ids] of Object.entries(MATCHUP_PRESSURE_GROUPS))for(const id of ids.split(' '))pressures.set(id,[...(pressures.get(id)||[]),tag]);

// An airborne displacement and suppression alone do not justify recommending
// Mikael's. Look for a separate debuff in matching, localized spell data.
const clean=value=>String(value||'').replace(/<[^>]*>|\s/g,'');
function removableControl(source){
 for(const s of [source?.passive,...(source?.spells||[])]){
  const brief=clean(s?.description),tooltip=clean(s?.tooltip);
  const text=brief+'。'+tooltip;
  if(!/晕眩|眩晕|击晕|禁锢|魅惑|嘲讽|恐惧|束缚|陷入昏睡|陷入狂暴|造成定身/.test(text))continue;
  if(/击飞|击退|强制位移|拉拽|震开|抛向|压制|浮空/.test(text))continue;
  if(hexSkillSignals(brief,tooltip).control)return true;
 }
 return false;
}

const known=new WeakMap();
export function enemyPressures(enemy,data){
 const spells=matchingSkillSource(data,enemy);
 const cached=known.get(enemy);
 if(cached&&cached.spells===spells)return cached.tags;
 const tags=new Set(pressures.get(enemy.id)||[]),p=profile(enemy);
 // An AP poke spell, physical combo and a tank's initiation imply
 // different choices. Sustain in this profile means DPS, not healing.
 if(p.poke)tags.add('poke');
 if(p.engage)tags.add('dive');
 if(p.burst)tags.add('burst');
 if(p.frontline)tags.add('armor');
 if(p.sustain)tags.add('sustained');
 if(p.damageWeights.ad>=.8&&p.build!=='tank'&&(p.burst||p.poke||p.sustain||
    tags.has('burst')||tags.has('attacks')||enemy.tags?.includes('Marksman')))tags.add('physical');
 if(p.damageWeights.ap>=.8&&!['tank','enchanter'].includes(p.build))tags.add('magic');
 if(removableControl(spells))tags.add('removable');
 known.set(enemy,{spells,tags});
 return tags;
}

function laneWeight(enemy,role){
 const chance=r=>{
  const x=enemy.roleWeights?.[r];
  return Number.isFinite(x)?Math.min(1,Math.max(0,x)):Number(enemy.role===r);
 };
 // Both opponents matter in a duo lane. An estimated role stays a
 // distribution and never gets copied into the public player record.
 const other=role==='bottom'?'support':role==='support'?'bottom':null;
 return Math.min(1,chance(role)+(other ? .85*chance(other) : 0));
}

export function publicPressures(data,enemies,role){
 const threats=[];
 for(const enemy of enemies){
  const id=enemy?.champion;
  if(!id||threats.some(row=>row.champion===id))continue;
  const hero=data.champions.find(c=>c.id===id);
  if(!hero)continue;
  const lane=laneWeight(enemy,role);
  threats.push({champion:id,tags:enemyPressures(hero,data),lane,weight:1+lane});
 }
 return threats.sort((a,b)=>a.champion.localeCompare(b.champion));
}
