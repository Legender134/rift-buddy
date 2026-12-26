import {feedHash,validFeedPatch} from './data-feed.mjs';

const upstream='https://raw.githubusercontent.com/czgreat/aramhex-data/main/';
const mirrors=['testingcf','cdn','gcore'].map(host=>'https://'+host+'.jsdelivr.net/gh/czgreat/aramhex-data@main/');
const limits={'meta.json':256*1024,'heroes.json':512*1024,'augments.json':256*1024,'hero_augments.json':8*1024*1024};
const license='CC BY-NC 4.0';
const identity={
 schema:1,kind:'hex-statistics',source:'AramHex',sourceUrl:'https://github.com/czgreat/aramhex-data',
 region:'CN',rules:'normal',license,licenseUrl:'https://creativecommons.org/licenses/by-nc/4.0/',
 attribution:'czgreat/aramhex-data · CC BY-NC 4.0 · 开黑搭子按英雄与强化 ID 整理，限非商业使用',
 measure:'国服部分对局，常规规则，按结算持有去重统计，不代表三选一出现率、可选资格或因果收益。',
};
const payloadKeys=new Set([...Object.keys(identity),'patch','sequence','sourceTag','sourceHashes','windowStart','windowEnd','sourceUpdatedAt','fetchedAt',
 'validMatches','regions','lowSampleThreshold','heroes','augments','heroAugments','coverage']);
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const integer=(v,max=1e9)=>Number.isSafeInteger(v)&&v>0&&v<=max;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const time=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const requireValid=(ok,field)=>{if(!ok)throw Error('AramHex 数据无效 · '+field);};
const known=(id,ids)=>/^[1-9]\d{0,5}$/.test(id)&&ids.has(Number(id));
const validCount=row=>integer(row?.games)&&Number.isSafeInteger(row.wins)&&row.wins>=0&&row.wins<=row.games;
const validWindow=(start,end,at)=>time(start)<time(end)&&time(end)<=time(at);

export function validateAramHexIndex(index,patch){
 requireValid(validFeedPatch(patch)&&index?.schema_version===1&&index.patch===patch&&index.mode==='normal'&&index.path==='patches/'+patch+'/normal'&&integer(index.seq),'补丁、常规规则或序号');
 requireValid(validWindow(index.window?.start,index.window?.end_exclusive,index.snapshot_at)&&!index.window.periods&&integer(index.matches),'样本窗口');
 for(const [name,limit] of Object.entries(limits)){
  const entry=index.files?.[name];
  requireValid(integer(entry?.size,limit)&&digest(entry.sha256),'文件清单');
 }
 return index;
}

export function validStatisticsCoverage(c){
 return record(c)&&Object.keys(c).length===5&&integer(c.totalHeroes,1000)&&integer(c.heroes,c.totalHeroes)&&
  integer(c.heroesWithStats,c.heroes)&&c.heroesWithStats>=Math.ceil(c.totalHeroes*0.95)&&
  integer(c.positivePairs,c.heroesWithStats*500)&&c.positivePairs>=c.heroesWithStats&&integer(c.augments,500);
}

// Payload keys are official numeric IDs. Recompute coverage and cross-table
// totals at both ends, without copying arbitrary fields from the source.
function inspectTables({heroes,augments,heroAugments,validMatches,lowSampleThreshold},game){
 requireValid(record(heroes)&&record(augments)&&record(heroAugments),'统计表');
 const heroIds=new Set(game.champions.map(c=>c.key)),augmentIds=new Set(game.augments.map(a=>a.id));
 let games=0,wins=0,positivePairs=0;
 const used=new Set();
 for(const [id,row] of Object.entries(heroes)){
  requireValid(known(id,heroIds)&&validCount(row)&&Object.keys(row).length===2,'英雄 ID 或胜场');
  games+=row.games;wins+=row.wins;
 }
 requireValid(integer(validMatches)&&games===10*validMatches&&wins===5*validMatches,'有效对局总量');
 for(const [id,row] of Object.entries(augments)){
  requireValid(known(id,augmentIds)&&typeof row?.name==='string'&&/^[^<>\x00-\x1f]{1,100}$/.test(row.name)&&
   ['silver','gold','prismatic'].includes(row.rarity)&&Object.keys(row).length===2,'强化 ID 或稀有度');
 }
 for(const [hero,rows] of Object.entries(heroAugments)){
  const base=heroes[hero];
  requireValid(known(hero,heroIds)&&base&&record(rows)&&Object.keys(rows).length,'英雄配对');
  for(const [id,row] of Object.entries(rows)){
   requireValid(known(id,augmentIds)&&augments[id]&&validCount(row)&&row.wins<=base.wins&&row.games-row.wins<=base.games-base.wins&&
    row.lowSample===(row.games<lowSampleThreshold)&&Object.keys(row).length===3,'强化配对、胜场或低样本标记');
   positivePairs++;used.add(id);
  }
 }
 const coverage={totalHeroes:heroIds.size,heroes:Object.keys(heroes).length,heroesWithStats:Object.keys(heroAugments).length,positivePairs,augments:used.size};
 requireValid(validStatisticsCoverage(coverage)&&used.size>=Math.ceil(augmentIds.size*0.75)&&positivePairs>=Math.ceil(heroIds.size*augmentIds.size*0.15),'统计覆盖率不足');
 return coverage;
}

export function validateHexStatisticsPayload(value,game){
 requireValid(record(value)&&Object.keys(value).every(k=>payloadKeys.has(k))&&Object.entries(identity).every(([k,v])=>value[k]===v)&&validFeedPatch(value.patch)&&value.patch===game.patch&&integer(value.sequence)&&value.sourceTag==='data-v'+value.sequence,'来源、规则、许可或版本');
 requireValid(validWindow(value.windowStart,value.windowEnd,value.sourceUpdatedAt)&&time(value.sourceUpdatedAt)<=time(value.fetchedAt)+300000&&integer(value.lowSampleThreshold,1e6),'时间或样本门槛');
 requireValid(Array.isArray(value.regions)&&value.regions.length>0&&value.regions.length<=32&&value.regions.every(r=>typeof r==='string'&&/^[\u4e00-\u9fff0-9]{1,24}$/.test(r))&&new Set(value.regions).size===value.regions.length,'国服大区');
 requireValid(Object.keys(limits).every(name=>digest(value.sourceHashes?.[name]))&&Object.keys(value.sourceHashes).length===4,'来源哈希');
 const coverage=inspectTables(value,game);
 requireValid(validStatisticsCoverage(value.coverage)&&Object.keys(coverage).every(k=>coverage[k]===value.coverage[k]),'覆盖率不一致');
 return value;
}

export function parseAramHexSource({latest,meta,heroes,augments,heroAugments},game,{fetchedAt}={}){
 validateAramHexIndex(latest,game.patch);
 requireValid(record(heroes)&&meta?.schema_version===1&&meta.mode==='normal'&&(!meta.mode_label||meta.mode_label==='常规')&&meta.patch===game.patch&&meta.license===license&&
  (meta.seq===undefined||meta.seq===latest.seq)&&meta.regions_combined===true&&meta.window?.start===latest.window.start&&
  meta.window.end_exclusive===latest.window.end_exclusive&&!meta.window.periods&&meta.snapshot_at===latest.snapshot_at&&
  meta.matches?.valid===latest.matches&&meta.hero_participations===latest.matches*10&&meta.heroes===Object.keys(heroes).length&&
  /^对局结束时持有/.test(meta.augment_exposure),'元数据、结算口径或许可');
 const sourceHashes=Object.fromEntries(Object.keys(limits).map(name=>[name,latest.files[name].sha256]));
 for(const name of ['heroes.json','augments.json','hero_augments.json'])requireValid(meta.files?.[name]===sourceHashes[name],'元数据文件身份');
 const map=(rows,convert)=>{
  requireValid(record(rows),'记录格式');
  return Object.fromEntries(Object.entries(rows).map(([id,row])=>[id,convert(row)]));
 };
 const counts=row=>{
  requireValid(validCount(row)&&Number.isFinite(row.win_rate)&&row.win_rate>=0&&row.win_rate<=1&&Math.abs(row.win_rate-row.wins/row.games)<=0.000001,'胜场或胜率');
  return {games:row.games,wins:row.wins};
 };
 const value={...identity,patch:game.patch,sequence:latest.seq,sourceTag:'data-v'+latest.seq,sourceHashes,
  windowStart:meta.window.start,windowEnd:meta.window.end_exclusive,sourceUpdatedAt:meta.snapshot_at,fetchedAt,
  validMatches:latest.matches,regions:meta.regions,lowSampleThreshold:meta.low_sample_threshold,
  heroes:map(heroes,counts),augments:map(augments,({name,rarity})=>({name,rarity})),
  heroAugments:map(heroAugments,rows=>map(rows,row=>({...counts(row),lowSample:row.low_sample})))};
 value.coverage=inspectTables(value,game);
 return validateHexStatisticsPayload(value,game);
}

async function readJSON(file,limit,{roots,fetcher,deadline},entry){
 let lastError;
 for(const root of roots){
  deadline.throwIfAborted();
  const signal=AbortSignal.any([deadline,AbortSignal.timeout(8000)]);
  const parts=[];
  let bytes=0;
  try{
   const response=await fetcher(root+file,{redirect:'error',credentials:'omit',signal});
   if(response.status!==200||response.redirected||!response.body){
    await response.body?.cancel().catch(()=>{});throw Error('AramHex 响应不可用或过大');
   }
   if(Number(response.headers.get('content-length'))>limit){
    await response.body.cancel().catch(()=>{});throw RangeError('AramHex 响应过大');
   }
   for await(const chunk of response.body){
    bytes+=chunk.byteLength;
    if(bytes>limit)throw RangeError('AramHex 响应过大');
    parts.push(chunk);
   }
   signal.throwIfAborted();
  }catch(error){
   if(error instanceof RangeError)throw error;
   lastError=error;continue;
  }
  // A successful response is final. Never change the index or shop for a
  // different file after a size, digest, JSON or semantic validation failure.
  const buffer=Buffer.concat(parts);
  if(entry)requireValid(bytes===entry.size&&feedHash(buffer)===entry.sha256,'来源文件校验');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
 }
 throw lastError;
}

export async function fetchAramHexSource(game,{fetcher=fetch,clock=()=>new Date().toISOString(),previous,preferMirror=process.env.RIFT_ARAMHEX_PREFER_MIRROR==='1'}={}){
 const source={roots:preferMirror?[...mirrors,upstream]:[upstream,...mirrors],fetcher,deadline:AbortSignal.timeout(60000)};
 const latest=validateAramHexIndex(await readJSON('latest.json',128*1024,source),game.patch);
 if(previous?.patch===game.patch&&previous.sequence===latest.seq&&Object.keys(limits).every(name=>latest.files[name].sha256===previous.sourceHashes[name])){
  requireValid(previous.windowStart===latest.window.start&&previous.windowEnd===latest.window.end_exclusive&&previous.sourceUpdatedAt===latest.snapshot_at&&previous.validMatches===latest.matches,'同序号元数据变动');
  return validateHexStatisticsPayload(previous,game);
 }
 const read=name=>readJSON(latest.path+'/'+name,latest.files[name].size,source,latest.files[name]);
 const meta=await read('meta.json'),heroes=await read('heroes.json'),augments=await read('augments.json'),heroAugments=await read('hero_augments.json');
 return parseAramHexSource({latest,meta,heroes,augments,heroAugments},game,{fetchedAt:clock()});
}
