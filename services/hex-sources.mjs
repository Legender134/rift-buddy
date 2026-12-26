import {decodeHydration,itemRows,separateComponents} from './source-parser.mjs';
export async function readHexPage(response){
 const limit=4_000_000;
 if(!response.ok||response.redirected||!response.body||Number(response.headers.get('content-length'))>limit){
  await response.body?.cancel().catch(()=>{});throw Error('海克斯来源响应异常或过大');
 }
 const chunks=[];let bytes=0;
 for await(const chunk of response.body){
  bytes+=chunk.byteLength;
  if(bytes>limit)throw Error('海克斯来源响应过大');
  chunks.push(chunk);
 }
 return Buffer.concat(chunks).toString('utf8');
}

export function parseHexBuildPage(html,{champion,data,url}){
 const links=String(html).match(/<link\b[^>]*>/gi)||[];
 const canonical=links.filter(tag=>/\srel\s*=\s*["']canonical["']/i.test(tag)).map(tag=>tag.match(/\shref\s*=\s*["']([^"']+)["']/i)?.[1]);
 const expected=`https://op.gg/lol/modes/aram-mayhem/${champion.id.toLowerCase()}/build`;
 if(canonical.length!==1||canonical[0]!==expected)throw Error('来源没有返回该英雄的海克斯大乱斗资料');
 const {nodes,refs}=decodeHydration(html);
 const context=nodes.find(v=>!Array.isArray(v)&&v.patch===data.patch&&v.region==='global'&&v.tier==='all');
 if(!context||!nodes.some(v=>v.championName===champion.id.toLowerCase()&&['aram','aram-mayhem'].includes(v.type)))throw Error('海克斯来源的版本或英雄不匹配');
 // Some layouts use a singular key, a dash or no row suffix.
 const table=nodes.map(row=>{
  if(!Array.isArray(row)||row[1]!=='tr'||typeof row[2]!=='string'||!/^core[-_]items?(?:[-_]|$)/i.test(row[2]))return row;
  return [row[0],row[1],'core_items_'+row[2],row[3]];
 });
 const extract=prefix=>itemRows(table,refs,prefix).filter(r=>r.items.every(id=>data.items[id]?.maps?.['12']));
 const core=extract('core_items_').map(row=>separateComponents(row,data)).filter(r=>r.items.length===3&&new Set(r.items).size===3);
 const augmentIds=[...new Set(nodes.filter(v=>v.metaType==='aram-augment'&&Number.isInteger(v.metaId)).map(v=>v.metaId))].filter(id=>data.augments.some(a=>a.id===id));
 if(!core.length)throw Object.assign(Error('该英雄缺少可校验的海克斯三件套'),{code:augmentIds.length&&!table.some(row=>Array.isArray(row)&&row[2]?.startsWith?.('core_items_'))?'HEX_NO_CORE':'HEX_INVALID_CORE'});
 // A missing optional augment widget does not invalidate an authentic build.
 const priority=[...new Set(nodes.filter(v=>v.metaType==='skill'&&/^[QWE]$/.test(v.extraData)).map(v=>v.extraData))].join('');
 const summoners=nodes.filter(v=>v.metaType==='spell'&&Number.isInteger(v.metaId)).slice(0,2).map(v=>Object.keys(data.spells).find(id=>Number(data.spells[id].key)===v.metaId)).filter(Boolean);
 return {schema:1,parserVersion:3,mode:'hex',champion:champion.id,patch:data.patch,region:'global',tier:'all',source:'OP.GG',sourceUrl:url,
  fetchedAt:new Date().toISOString(),core:core.slice(0,3),boots:extract('boots_').slice(0,2),start:extract('starter_items_').slice(0,2),later:[],
  augmentIds,priority:priority.length===3?priority:null,summoners:summoners.length===2?summoners:null};
}
export async function fetchHexBuild(champion,data,{fetcher=fetch}={}){
 const url=`https://op.gg/lol/modes/aram-mayhem/${encodeURIComponent(champion.id.toLowerCase())}/build?region=global&tier=all&patch=${encodeURIComponent(data.patch)}`;
 const response=await fetcher(url,{signal:AbortSignal.timeout(25000),redirect:'error',credentials:'omit'});
 const html=await readHexPage(response);
 return parseHexBuildPage(html,{champion,data,url});
}
