import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {localDirectory} from './game-installation.mjs';

const limit=256;
const sizeLimit=512*1024;
const uidPattern=/^rift-buddy-[1-9]\d*-(?:top|jungle|mid|bottom|support)-(?:rift|hex)$/;
const digestPattern=/^[a-f0-9]{64}$/;
const normalize=filename=>path.resolve(filename).toLowerCase();
const validPath=value=>typeof value==='string'&&value.length<=760&&path.isAbsolute(value)&&!/[\r\n\0]/.test(value)&&normalize(value)===value;

export const itemSetHash=bytes=>createHash('sha256').update(bytes).digest('hex');

// Only successful game writes enter this bounded record. It lives beside the
// local app settings, outside settings exports and the distributed bundle.
export function createItemSetOwnership(root,{io=fs}={}){
 const filename=typeof root==='string'&&path.isAbsolute(root)?path.join(root,'item-set-ownership.json'):null;
 async function read(){
  if(!filename)return null;
  try{
   await localDirectory(root,io);
   let stat;
   try{stat=await io.lstat(filename);}catch(error){if(error.code==='ENOENT')return [];throw error;}
   if(!stat.isFile()||stat.isSymbolicLink()||stat.size>sizeLimit)return null;
   const bytes=await io.readFile(filename);
   if(bytes.length>sizeLimit)return null;
   const value=JSON.parse(bytes.toString('utf8'));
   if(value.version!==1||!Array.isArray(value.entries)||value.entries.length>limit)return null;
   const names=new Set();
   for(const entry of value.entries){
    if(!validPath(entry?.game)||!validPath(entry.filename)||typeof entry.uid!=='string'||!uidPattern.test(entry.uid)||typeof entry.sha256!=='string'||!digestPattern.test(entry.sha256)||names.has(entry.filename))return null;
    names.add(entry.filename);
   }
   return value.entries;
  }catch{return null;}
 }
 function owns(entries,game,file,uid,bytes){
  if(!bytes||!entries?.length)return false;
  const name=normalize(file),install=normalize(game),entry=entries.find(candidate=>candidate.filename===name&&candidate.game===install&&candidate.uid===uid);
  return entry?.sha256===itemSetHash(bytes);
 }
 async function remember(game,file,uid,bytes){
  const entries=await read();
  if(!entries)return false;
  const entry={game:normalize(game),filename:normalize(file),uid,sha256:itemSetHash(bytes)};
  if(!validPath(entry.game)||!validPath(entry.filename)||!uidPattern.test(uid))return false;
  const next=JSON.stringify({version:1,entries:[entry,...entries.filter(prior=>prior.filename!==entry.filename)].slice(0,limit)});
  if(Buffer.byteLength(next)>sizeLimit)return false;
  const temporary=filename+'.'+randomUUID()+'.tmp';let created=false;
  try{
   await io.writeFile(temporary,next,{flag:'wx',mode:0o600});created=true;
   if(JSON.stringify(await read())!==JSON.stringify(entries))return false;
   await localDirectory(root,io);
   await io.rename(temporary,filename);created=false;
   return true;
  }catch{return false;}
  finally{if(created)try{await localDirectory(root,io);await io.unlink(temporary);}catch{}}
 }
 return {read,owns,remember};
}
