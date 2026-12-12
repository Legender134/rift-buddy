import {isDeepStrictEqual} from 'node:util';
import {parseDeltaManifest,parseMirrorManifest,setupFileName} from '../src/core/app-update.mjs';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';

const prefix='# rift-buddy-release-signature ';
const signaturePattern=/^[A-Za-z0-9+/]{86}==$/;
const isEd25519=key=>key.asymmetricKeyType==='ed25519';
const invalidSignature=message=>Object.assign(Error(message),{releaseSignature:true});

function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
 return JSON.stringify(value);
}

function signedBytes(kind,manifest){
 const {signature,...payload}=manifest;
 return Buffer.from(`Rift Buddy release manifest v1\n${kind}\n${canonical(payload)}`);
}

export function signReleaseManifest(kind,manifest,privateKey){
 const key=privateKey?.type==='private'?privateKey:createPrivateKey(privateKey);
 if(!isEd25519(key))throw Error('发布清单签名私钥必须使用 Ed25519');
 return {...manifest,signature:sign(null,signedBytes(kind,manifest),key).toString('base64')};
}

export function verifyReleaseManifest(kind,manifest,publicKey){
 if(publicKey==null)return false;
 if(!manifest||!Object.hasOwn(manifest,'signature'))throw invalidSignature('发布清单缺少签名，请等待维护者核对发布资产');
 const signature=manifest.signature;
 try{
  const key=publicKey?.type==='public'?publicKey:createPublicKey(publicKey);
  if(typeof signature==='string'&&signaturePattern.test(signature)&&isEd25519(key)){
   const raw=Buffer.from(signature,'base64');
   if(raw.toString('base64')===signature&&verify(null,signedBytes(kind,manifest),key,raw))return true;
  }
 }catch{}
 throw invalidSignature('发布清单签名无效，请等待维护者核对发布资产');
}

export function signedChecksumLine(manifest,privateKey){
 if(!privateKey)return '';
 const signed=signReleaseManifest('full',manifest,privateKey);
 return `${prefix}${signed.bytes} ${signed.signature}\n`;
}

export function verifiedChecksumProof(text,manifest,publicKey){
 if(publicKey==null)return null;
 const lines=text.split(/\r?\n/).filter(line=>line.startsWith(prefix.trimEnd()));
 if(!lines.length)throw invalidSignature('完整安装包缺少发布签名，请等待维护者核对发布资产');
 const match=lines.length===1&&lines[0].startsWith(prefix)&&/^(\d+) (\S+)$/.exec(lines[0].slice(prefix.length));
 const bytes=match&&Number(match[1]);
 if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>512*1024*1024)throw invalidSignature('发布清单签名格式不正确');
 const signed={...manifest,bytes,signature:match[2]};
 verifyReleaseManifest('full',signed,publicKey);
 return {kind:'full',manifest:signed};
}

export function verifySignedChecksum(text,manifest,publicKey){
 return verifiedChecksumProof(text,manifest,publicKey)?.manifest.bytes??null;
}

// Keep the original signed fields, including the signature that the mirror
// parser deliberately omits from its download projection.
export function verifiedReleaseProof(kind,text,publicKey){
 if(publicKey==null)return null;
 try{
  if(Buffer.byteLength(text)>65536)throw Error();
  const manifest=JSON.parse(text);
  verifyReleaseManifest(kind,manifest,publicKey);
  return {kind,manifest};
 }catch(error){
  if(error.releaseSignature)throw error;
  throw invalidSignature('发布清单签名格式不正确');
 }
}

export function verifyCachedRelease(record,publicKey,currentVersion){
 if(publicKey==null)return;
 try{
  const {kind,manifest,selected}=record.proof;
  if(!['full','mirror','delta'].includes(kind)||Buffer.byteLength(JSON.stringify(manifest))>65536)throw Error();
  verifyReleaseManifest(kind,manifest,publicKey);
  let asset;
  if(kind==='delta'){
   const delta=parseDeltaManifest(JSON.stringify(manifest),record);
   asset=delta.packages.find(item=>item.from===currentVersion);
   if(!asset||!isDeepStrictEqual(asset,selected)||record.kind!=='incremental'||record.fromVersion!==currentVersion||record.baseManifestSha256!==asset.baseManifestSha256)throw Error();
  }else{
   if(record.kind!=='full'||record.fromVersion!=null||record.baseManifestSha256!=null)throw Error();
   if(kind==='mirror'){
    if(record.via!=='gitee')throw Error();
    asset=parseMirrorManifest(JSON.stringify(manifest),record);
   }else{
    if(!['direct','mirror'].includes(record.via)||manifest.schema!==1||manifest.version!==record.version||manifest.file!==setupFileName(record.version))throw Error();
    asset=manifest;
   }
  }
  if(asset.sha256!==record.sha256||asset.bytes!==record.bytes)throw Error();
 }catch{
  throw invalidSignature('安装包发布签名与缓存不符，请重新下载');
 }
}
