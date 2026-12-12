import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {discoverClient,lcuRequest} from './lcu.mjs';
import {itemSetTitlePrefix,validateItemSet} from '../src/core/item-sets.mjs';
import {installedGameDirectory,localDirectory as directory,samePath} from './game-installation.mjs';
import {createItemSetOwnership} from './item-set-ownership.mjs';
let pending=Promise.resolve();
async function recommendedDirectory(installDir,champion,io){
 const game=await installedGameDirectory(installDir,io);
 let target=game;
 // On-disk sets are scoped by their directory, not associatedChampions.
 if(!/^[A-Za-z][A-Za-z0-9]{0,49}$/.test(champion.id))throw Error('无法确认英雄装备集目录，请使用导出 JSON');
 for(const part of ['Config','Champions',champion.id,'Recommended']){
  await directory(target,io);target=path.join(target,part);
  try{await io.mkdir(target);}catch(error){if(error.code!=='EEXIST')throw error;}
  await directory(target,io);
 }
 return {target,game};
}
function preserveCollision(){
 return Error('同名装备集没有匹配的本机写入记录或内容已变化，已保留原文件；请使用导出 JSON');
}
async function existingFile(filename,io){
 let stat;try{stat=await io.lstat(filename);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size>50000)throw preserveCollision();
 const content=await io.readFile(filename);
 if(content.length>50000)throw preserveCollision();
 return content;
}
const sameBytes=(a,b)=>a===null?b===null:b!==null&&a.equals(b);
const ownedSetName=/^rift-buddy-([1-9]\d*)-(top|jungle|mid|bottom|support)-(rift|hex)\.json$/;
function ownedSet(content,name,champion){
 const match=ownedSetName.exec(name);
 if(!champion||match?.[1]!==String(champion.key))return false;
 let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(content));}catch{return false;}
 const map=match[3]==='rift'?11:12,title=itemSetTitlePrefix(champion,match[2],match[3]);
 return value?.uid+'.json'===name&&typeof value.title==='string'&&value.title.startsWith(title)&&
  ['custom','global'].includes(value.type)&&['any',map===11?'SR':'HA'].includes(value.map)&&value.mode==='any'&&
  JSON.stringify(value.associatedChampions)===JSON.stringify([champion.key])&&JSON.stringify(value.associatedMaps)===JSON.stringify([map])&&Array.isArray(value.blocks)&&value.blocks.length>0;
}
async function removeOlderOwnedSets({game,selectedPath,selectedContent,data,io,beforeCommit,legacyPath,ownership,entries}){
 const champions=new Map(data.champions.map(champion=>[String(champion.key),champion]));
 const config=path.join(game,'Config'),globalFolder=path.join(config,'Global','Recommended');
 let removed=0,incomplete=false,legacyMigrated=false;
 if(beforeCommit)await beforeCommit();
 const currentRecords=await ownership.read();
 if(!currentRecords)return {removed,incomplete:true,legacyMigrated};
 // Only examine recorded paths with valid game scopes. A name or a matching
 // UID, on its own, never grants ownership.
 const candidates=entries.flatMap(({game:scope,filename:recorded,uid})=>{
  if(!samePath(scope,game)||samePath(recorded,selectedPath))return [];
  const basename=uid+'.json',champion=champions.get(ownedSetName.exec(basename)?.[1]);
  if(!champion)return [];
  const ownFolder=path.join(config,'Champions',champion.id,'Recommended');
  const filename=[globalFolder,ownFolder].map(folder=>path.join(folder,basename)).find(candidate=>samePath(recorded,candidate));
  return filename?[{filename,folder:path.dirname(filename),basename,champion,uid}]:[];
 });
 for(let offset=0;offset<candidates.length;offset+=8){
  const batch=candidates.slice(offset,offset+8);
  const reads=await Promise.allSettled(batch.map(async({filename,folder})=>{
   await directory(folder,io);
   return existingFile(filename,io);
  }));
  for(const [index,{filename,folder,basename,champion,uid}] of batch.entries()){
   const read=reads[index];
   if(read.status==='rejected'){if(read.reason?.code!=='ENOENT')incomplete=true;continue;}
   const content=read.value;
   if(!content)continue;
   if(!ownedSet(content,basename,champion)||!ownership.owns(entries,game,filename,uid,content)||!ownership.owns(currentRecords,game,filename,uid,content)){incomplete=true;continue;}
   try{
    await directory(path.dirname(selectedPath),io);
    if(!sameBytes(await existingFile(selectedPath,io),selectedContent))return {removed,incomplete:true,legacyMigrated};
   }catch{return {removed,incomplete:true,legacyMigrated};}
   try{
    await directory(folder,io);
    if(!sameBytes(await existingFile(filename,io),content)){incomplete=true;continue;}
    await io.unlink(filename);removed++;
    if(samePath(filename,legacyPath))legacyMigrated=true;
   }catch(error){if(error.code!=='ENOENT')incomplete=true;}
  }
 }
 return {removed,incomplete,legacyMigrated};
}
const maxShopRank=2147483647;
// Custom sets with priority sort by descending rank in Riot's documented
// format. Use the game's ordering while leaving every competing set in place.
async function preferredRank(folders,selected,io){
 let rank=0;
 for(const folder of folders){
  try{await directory(folder,io);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  const files=await io.readdir(folder,{withFileTypes:true});if(files.length>512)return maxShopRank;
  for(const file of files){
   if(!file.isFile()||!file.name.toLowerCase().endsWith('.json'))continue;
   const filename=path.join(folder,file.name);let stat;
   try{stat=await io.lstat(filename);}catch(error){if(error.code==='ENOENT')continue;throw error;}
   if(!stat.isFile()||stat.isSymbolicLink()||stat.size>50000)continue;
   let value;try{value=JSON.parse((await io.readFile(filename,'utf8')).replace(/^\uFEFF/,''));}catch{continue;}
   if(value?.type!=='custom'||value.priority!==true||typeof value.title!=='string'||!Array.isArray(value.blocks)||!value.blocks.length)continue;
   if(!['any',selected.map].includes(value.map)||!['any',selected.map==='SR'?'CLASSIC':'ARAM'].includes(value.mode))continue;
   const scoped=(list,expected)=>!Array.isArray(list)||!list.length||list.some(name=>String(name)===String(expected));
   if(!scoped(value.associatedChampions,selected.associatedChampions?.[0])||!scoped(value.associatedMaps,selected.associatedMaps?.[0]))continue;
   if(Number.isInteger(value.sortrank)&&value.sortrank>=0&&value.sortrank<=maxShopRank)rank=Math.max(rank,value.sortrank);
  }
 }
 return rank;
}
async function assertNoDuplicateUid(folder,filename,uid,io){
 let files;
 try{files=await io.readdir(folder,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
 // Keep the same upper bound as the ranking scan. An oversized directory
 // cannot provide reliable uniqueness evidence.
 if(files.length>512)throw Error('未能确认装备集 UID 是否重复，已保留原文件；请使用导出 JSON');
 for(const file of files){
  if(!file.isFile()||file.isSymbolicLink()||!file.name.toLowerCase().endsWith('.json'))continue;
  const other=path.join(folder,file.name);
  if(samePath(other,filename))continue;
  let content,value;
  try{content=await existingFile(other,io);}catch(error){if(error?.code==='ENOENT')continue;throw error;}
  if(!content)continue;
  try{value=JSON.parse(content.toString('utf8').replace(/^\uFEFF/,''));}catch{continue;}
  if(value?.uid===uid)throw Error('发现相同 UID 的装备集，已保留原文件；请使用导出 JSON');
 }
}
async function writeItemSet({itemSet,data,installPath='',ownershipRoot},{discover=discoverClient,request=lcuRequest,io=fs,beforeCommit,ownership=createItemSetOwnership(ownershipRoot)}={}){
 const selected=validateItemSet(itemSet,data),auth=await discover(installPath);
 if(!auth?.port)throw Error('请先连接英雄联盟客户端；也可以直接导出 JSON');
 const champion=data.champions.find(c=>c.key===selected.associatedChampions[0]);let target,game;
 try{({target,game}=await recommendedDirectory(await request(auth,'/data-store/v1/install-dir'),champion,io));}catch(error){
  if(error.code==='EACCES'||error.code==='EPERM')throw Error('没有写入游戏目录的权限，请确认 Windows 权限后重试，或导出 JSON');
  if(error.code)throw Error('未能确认游戏装备集目录，请使用导出 JSON');throw Error(error.message+'，请使用导出 JSON');
 }
 const filename=path.join(target,selected.uid+'.json'),task=(async()=>{
  const legacyDirectory=path.join(game,'Config','Global','Recommended'),legacyFilename=path.join(legacyDirectory,selected.uid+'.json');
  const readLegacy=async()=>{
   try{await directory(legacyDirectory,io);}catch(error){if(error.code==='ENOENT')return null;throw error;}
   await assertNoDuplicateUid(legacyDirectory,legacyFilename,selected.uid,io);
   return existingFile(legacyFilename,io);
  };
  const entries=await ownership.read(),legacy=await readLegacy();
  await assertNoDuplicateUid(target,filename,selected.uid,io);
  const previous=await existingFile(filename,io);
  for(const [file,bytes] of [[filename,previous],[legacyFilename,legacy]]){
   if(bytes&&(!ownedSet(bytes,path.basename(file),champion)||!ownership.owns(entries,game,file,selected.uid,bytes)))throw preserveCollision();
  }
  const rank=await preferredRank([target,legacyDirectory],selected,io);
  const sortrank=Math.min(maxShopRank,Math.max(rank+1,Math.floor(Date.now()/1000)));
  const content=Buffer.from(JSON.stringify({...selected,sortrank},null,2)),temporary=filename+'.'+process.pid+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';let created=false;
  try{
   await io.writeFile(temporary,content,{flag:'wx'});created=true;
   if(beforeCommit)await beforeCommit();
   if(previous||legacy){
    const currentRecords=await ownership.read();
    if(previous&&!ownership.owns(currentRecords,game,filename,selected.uid,previous)||legacy&&!ownership.owns(currentRecords,game,legacyFilename,selected.uid,legacy))throw preserveCollision();
   }
   // Check directories and both visible names after the last awaited client
   // guard. A new filename must be claimed without clobbering a concurrent file.
   if(!sameBytes(await readLegacy(),legacy))throw Error('旧版同名文件在写入前发生变化，已保留；请重试或导出 JSON');
   await directory(target,io);
   await assertNoDuplicateUid(target,filename,selected.uid,io);
   await directory(target,io);
   if(!sameBytes(await existingFile(temporary,io),content)||!sameBytes(await existingFile(filename,io),previous))throw Error('装备集文件在写入前发生变化，已取消本次更新；请重试或导出 JSON');
   if(previous){
    await io.rename(temporary,filename);created=false;
   }else{
    await io.link(temporary,filename);
   }
  }catch(error){
   if(error.code==='EACCES'||error.code==='EPERM')throw Error('装备集写入被拒绝，请确认 Windows 权限后重试，或导出 JSON');
   if(error.code==='EEXIST')throw preserveCollision();
   if(error.code)throw Error('装备集未能写入，原文件已保留；请重试或导出 JSON');throw error;
  }finally{
   if(created)try{await directory(target,io);await io.unlink(temporary);}catch{}
  }
  let confirmed;try{await directory(target,io);confirmed=await existingFile(filename,io);}catch{throw Error('装备集已写入，但未能读取确认；请在客户端或商店核对');}
  if(!sameBytes(confirmed,content))throw Error('装备集写入后发生变化，请在客户端或商店核对');
  const recorded=await ownership.remember(game,filename,selected.uid,confirmed);
  if(!sameBytes(await readLegacy(),legacy))throw Error('装备集已写入，但旧版同名文件发生变化，已保留；请重新导入核对');
  const {removed,incomplete,legacyMigrated=false}=recorded&&entries?
   await removeOlderOwnedSets({game,selectedPath:filename,selectedContent:confirmed,data,io,beforeCommit,legacyPath:legacyFilename,ownership,entries}).catch(()=>({removed:0,incomplete:true})):
   {removed:0,incomplete:true};
  if(beforeCommit)try{await beforeCommit();}catch(error){throw Error('装备集已写入，但选人已变化，请在客户端核对。'+error.message);}
  return {uid:selected.uid,title:selected.title,replaced:previous!==null||legacy!==null,confirmation:'disk',preferred:rank<maxShopRank,legacyMigrated,removedOwnedSets:removed,...(incomplete?{cleanupIncomplete:true}:{}),...(!recorded?{ownershipUnrecorded:true}:{})};
 })().catch(error=>{
  if(error.code==='EACCES'||error.code==='EPERM')throw Error('装备集写入被拒绝，请确认 Windows 权限后重试，或导出 JSON');
  if(error.code)throw Error('未能读取或更新原装备集，请重试或导出 JSON');throw error;
 });
 return task;
}
export async function importItemSet(value,dependencies){
 // Queue at the click boundary, before discovery/directory I/O can reorder
 // two roles. The most recent successful click receives the highest rank.
 const selected=validateItemSet(value.itemSet,value.data),task=pending.catch(()=>{}).then(()=>writeItemSet({...value,itemSet:selected},dependencies));
 pending=task;return task;
}
