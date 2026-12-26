import {hexAugmentCoverage} from './data-status.mjs';
import {communityRouteCoverage} from './hex-routes.mjs';
import {BUILD_REGIONS,BUILD_TIERS} from './build-source.mjs';

const regionLabel=id=>BUILD_REGIONS.find(r=>r.id===id)?.name||id;
const tierLabel=id=>BUILD_TIERS.find(t=>t.id===id)?.name||id;

export const COMMUNITY_RADAR_SOURCE_LABELS=Object.freeze({
 all:'全部',bilibili:'B站',youtube:'YouTube','mayhem-meta':'数据组合',
 expcarry:'ExpCarry',deeparam:'DeepARAM',douyin:'抖音',manual:'精选收录',
});

export function formatCommunityRadarSourceCounts(counts){
 return Object.entries(COMMUNITY_RADAR_SOURCE_LABELS)
  .filter(([source])=>source!=='all'&&Number.isSafeInteger(counts?.[source])&&counts[source]>0)
  .map(([source,label])=>`${label} ${counts[source]}`).join(' · ');
}

const when=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN',{hour12:false}):'未知';
const timing=(checked,changed)=>' · 最后检查 '+when(checked)+' · 最后内容变化 '+when(changed);
const optionalKeys={'hex-rankings':'hexRankings','hex-items':'hexItems','hex-statistics':'hexStatistics','community-radar':'communityRadar',pairs:'pairs',abilities:'abilities','builds-scopes':'extraBuilds'};

export function buildDataChannelsSummary(data){
 if(!data)return [];
 const patch=data.patch||'',version=data.version||'';
 const rows=[];

 // 1. Core v3 / v2 coverage
 const cov=data.dataFeed?.coverage;
 const coreStatus=cov
  ?`v${data.dataFeed.protocol||3} · 榜单 ${cov.rankings.collected}/${cov.rankings.expected} · 出装 ${cov.builds.collected}/${cov.builds.expected} · 海克斯 ${cov.hex.collected}/${cov.hex.expected}`
  :`补丁 ${patch||'—'} · 本地或完整同步`;
 const feed=data.dataFeed||{},pending=feed.phase==='pending';
 const reason=pending?(feed.reason==='manual-base'?' · 待启用，需确认采用服务器资料':' · 待启用，等待回到大厅空闲'):'';
 rows.push({id:'core',label:'核心统计包',pending,state:pending?'pending':feed.phase==='offline'?'stale':cov?'ok':'ready',
  detail:coreStatus+timing(feed.serverCheckedAt,feed.updatedAt||data.fetchedAt)+reason});

 const stats=hexAugmentCoverage(data);
 rows.push({id:'hex-mayhem',label:'海克斯英雄统计',state:stats.usablePairs?stats.heroesWithStats/stats.totalHeroes>=0.97?'ok':'stale':'pending',
  detail:'Mayhem:Meta · '+stats.heroesWithStats+'/'+stats.totalHeroes+' 位英雄 · 强化正样本配对 '+stats.positivePairs+' · 可用 '+stats.usablePairs+
   ' · 最后内容变化 '+when(stats.changedAt)});
 const cn=data.hexStatistics?.patch===patch&&data.hexStatistics.rules==='normal'?data.hexStatistics:null;
 rows.push({id:'hex-statistics',label:'国服海克斯统计',state:cn?.coverage?.positivePairs?Date.now()-Date.parse(cn.checkedAt)>36*3600000?'stale':'ok':'pending',
  detail:cn?.coverage?'AramHex · '+patch+' 第 '+cn.sequence+' 期 · '+cn.coverage.heroesWithStats+'/'+cn.coverage.totalHeroes+' 位英雄 · 强化正样本配对 '+cn.coverage.positivePairs+
   ' · 样本窗口 '+when(cn.windowStart)+' 至 '+when(cn.windowEnd)+'（不含） · '+cn.measure+' · '+cn.attribution+' · '+cn.sourceUrl+' · '+cn.licenseUrl+timing(cn.checkedAt,cn.publishedAt):'AramHex · 等待当版常规规则结算持有统计'});
 const routes=communityRouteCoverage(data);
 rows.push({id:'hex-community',label:'人工社区路线',state:routes.active?'ready':'stale',
  detail:'生效 '+routes.active+'/'+routes.total+' · '+routes.patch+' 人工复核 '+routes.reviewedAt+
   (routes.patch!==patch?' · '+patch+(routes.active?' 仅继承机制指纹一致的路线':' 等待复核'):'')});

 // 2. Hex Global Rankings
 const hr=data.hexRankings?.patch===patch?data.hexRankings:null;
 rows.push({
  id:'hex-rankings',label:'海克斯全局榜',
  state:hr?'ok':'pending',
  detail:hr?`${data.hexRankingsSource==='signed'?'签名同步':'本地汇总'} · ${hr.patch} · ${hr.coverage.heroesWithStats}/${hr.coverage.totalHeroes} 位英雄 · ${data.hexRankingsSource==='signed'?'发布':'统计内容变化'} ${when(hr.publishedAt)}`:'待当前补丁统计同步',
 });

 // 3. Hex Mayhem:Meta Item Build Stats
 const hi=data.hexItemStats?.patch===patch?data.hexItemStats:null;
 const hiCount=hi?Object.keys(hi.champions||{}).length:0;
 rows.push({
  id:'hex-items',label:'海克斯出装胜率',
  state:hiCount?'ok':'pending',
  detail:hiCount?`Mayhem:Meta · ${hi.patch} · ${hiCount} 位英雄`:'等待服务端同步',
 });

 // 4. Pair Statistics
 const snapshots=data.pairStatistics?.snapshots||(data.pairStatistics?[data.pairStatistics]:[]);
 const currentPairs=snapshots.find(s=>s?.patch===patch&&Array.isArray(s.entries)&&s.entries.length);
 const latestPairs=currentPairs||snapshots.find(s=>Array.isArray(s?.entries)&&s.entries.length);
 rows.push({
  id:'pairs',label:'同队搭档统计',
  state:currentPairs?'ok':latestPairs?'stale':'pending',
  detail:currentPairs?`OP.GG · ${currentPairs.patch} · ${currentPairs.entries.length} 条`:latestPairs?`离线基线 ${latestPairs.patch}（${latestPairs.entries.length} 条）· 待同步 ${patch}`:'暂无记录',
 });

 // 5. Pre-warmed OP.GG Build Scopes
 const scopeCounts=new Map();
 for(const ref of Object.values(data.buildSources||{})){
  if(!ref||ref.patch!==patch||ref.scope!==undefined||ref.opponent!==undefined)continue;
  const key=`${ref.region}:${ref.tier}`;
  scopeCounts.set(key,(scopeCounts.get(key)||0)+1);
 }
 const scopeText=[...scopeCounts.entries()]
  .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
  .map(([key,count])=>{const [r,t]=key.split(':');return `${regionLabel(r)}${tierLabel(t)} ${count}`;})
  .join(' · ');
 rows.push({
  id:'builds-scopes',label:'OP.GG 区段预热',
  state:scopeCounts.size>=2?'ok':scopeCounts.size===1?'ready':'pending',
  detail:scopeText||'暂无当前补丁预热出装',
 });

 // 6. Ability Reference
 const exactAbilities=data.abilityReference?.version===version;
 const histAbilities=data.historicalAbilityReference?.version||data.abilityReference?.version||null;
 rows.push({
  id:'abilities',label:'英雄技能参考',
  state:exactAbilities?'ok':histAbilities?'stale':'pending',
  detail:exactAbilities?`精确同版 ${version} · ${data.abilityReference.champions.length} 位英雄`:histAbilities?`离线基线 ${histAbilities} · 待同步 ${version}`:'暂无技能资料',
 });

 const radar=data.communityRadar;
 const synced=radar?.patch===patch&&Array.isArray(radar.plays)&&radar.plays.length>0;
 const sourceCounts=synced?formatCommunityRadarSourceCounts(radar.sourceCounts):'';
 rows.push({
  id:'community-radar',label:'社区套路雷达',
  state:synced?'ok':'pending',
  detail:synced?[radar.patch,`${radar.plays.length} 条套路`,sourceCounts].filter(Boolean).join(' · '):'等待服务端同步（本地可看数据组合）',
 });

 for(const row of rows){
  const phase=data.optionalFeedStatus?.[optionalKeys[row.id]];
  if(phase==='pending'){row.pending=true;row.state='pending';row.detail+=' · 已校验待启用，等待大厅空闲及写入结束';}
  if(phase==='offline'){row.state='stale';row.detail+=' · 检查失败，保留本地资料';}
 }
 return rows;
}
