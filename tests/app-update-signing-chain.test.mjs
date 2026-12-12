import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHash,generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {compileFunction} from 'node:vm';
import {checksumRecord} from '../scripts/installer-script.mjs';
import {INSTALL_MANIFEST,installManifestText,manifestHash,payloadManifest} from '../scripts/installer-payload.mjs';
import {buildSingleDelta} from '../scripts/package-delta-update.mjs';
import {packageGiteeMirror} from '../scripts/package-gitee-mirror.mjs';
import {signedChecksumLine,verifiedChecksumProof,verifiedReleaseProof} from '../services/app-update-signature.mjs';
import {createAppUpdateService} from '../services/app-update.mjs';
import {
 GITEE_REPOSITORY_URL, checksumFileName, deltaManifestName, giteeDownloadUrl, mirrorManifestName,
 parseChecksumFile, parseMirrorManifest, releaseDownloadUrl, setupFileName,
} from '../src/core/app-update.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const currentVersion='99.0.0';
const release={version:'99.0.1',tag:'v99.0.1'};

function sampleInstaller(marker){
 // The compiler is a fixture. The production Delta generator still validates
 // the emitted file's PE signature, size, hash and declared base manifest.
 const bytes=Buffer.alloc(256,marker);
 bytes.write('MZ');
 bytes.writeUInt32LE(64,0x3c);
 bytes.write('PE\0\0',64);
 return bytes;
}

async function writeFullChecksums(checksumFile,record,signingKey){
 // Run the production installer's checksum creation and write in isolation.
 // Stub only the path of the output and keep the temporary key in memory.
 const source=await fs.readFile(new URL('../scripts/installer.mjs',import.meta.url),'utf8');
 const start=source.indexOf('const checksum='),end=source.indexOf("await fs.writeFile('release/installer-latest.json'",start);
 assert(start>=0&&end>start,'Full installer checksum generation must be exercised');
 const write=compileFunction('return (async()=>{'+source.slice(start,end)+'})();',
  ['checksumRecord','signedChecksumLine','record','output','manifest','signingKey','path','fs']);
 await write(checksumRecord,signedChecksumLine,record,record.output,record,signingKey,path,{
  writeFile:(filename,content)=>{
   assert.equal(filename,path.join('release',checksumFileName(record.version)));
   return fs.writeFile(checksumFile,content);
  }
 });
}

function requestFixture(assets,hits){
 return (url,options,onResponse)=>{
  assert.equal(url.protocol,'https:');
  assert.equal(options.method,'GET');
  assert.equal(options.headers.Range,undefined);
  hits.push(url.href);
  const bytes=assets.get(url.href);
  const request=new EventEmitter();
  request.destroy=()=>{};
  request.end=()=>queueMicrotask(()=>{
   const response=new EventEmitter();
   response.statusCode=bytes?200:404;
   response.headers=bytes?{'content-length':String(bytes.length)}:{};
   onResponse(response);
   if(bytes)response.emit('data',bytes);
   response.emit('end');
  });
  return request;
 };
}

test('full, Delta and Gitee Mirror generators produce one consumable signed release',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rb-signing-chain-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const baseDir=path.join(root,'base'),targetDir=path.join(root,'target');
 const installerDir=path.join(root,'installer'),mirrorDir=path.join(root,'mirror');
 const installerName=setupFileName(release.version),checksumName=checksumFileName(release.version);
 const checksumFile=path.join(installerDir,checksumName),deltaName=deltaManifestName(release.version);
 const fullBytes=sampleInstaller(0x41),deltaBytes=sampleInstaller(0x42);
 const output=path.join(installerDir,installerName);
 for(const directory of [baseDir,targetDir,installerDir])await fs.mkdir(directory);
 for(const [directory,marker] of [[baseDir,'old'],[targetDir,'new']]){
  await fs.writeFile(path.join(directory,'runtime.bin'),Buffer.alloc(4096,0x2a));
  await fs.writeFile(path.join(directory,'changed.bin'),marker);
 }
 const base=await payloadManifest(baseDir,currentVersion),target=await payloadManifest(targetDir,release.version);
 const baseFile=path.join(baseDir,INSTALL_MANIFEST);
 await fs.writeFile(baseFile,installManifestText(base));
 await fs.writeFile(path.join(targetDir,INSTALL_MANIFEST),installManifestText(target));
 await fs.writeFile(output,fullBytes);
 const latest={version:release.version,output,bytes:fullBytes.length,sha256:digest(fullBytes)};

 await writeFullChecksums(checksumFile,latest,privateKey);
 const originalSums=await fs.readFile(checksumFile,'utf8');
 const fullSignature=originalSums.split('\n').find(line=>line.startsWith('# rift-buddy-release-signature '));
 assert.ok(fullSignature);
 const fullMetadata={schema:1,version:release.version,file:installerName,sha256:latest.sha256};
 const fullProof=verifiedChecksumProof(originalSums,fullMetadata,publicKey);
 assert.equal(fullProof.manifest.bytes,fullBytes.length);

 let compilations=0;
 const build={baseFile,bundle:{directory:targetDir},latest,target,checksumFile,signingKey:privateKey,
  compile:async(script,installer)=>{
   compilations++;
   assert.equal((await fs.stat(script)).isFile(),true);
   await fs.writeFile(installer,deltaBytes);
  }};
 const delta=await buildSingleDelta(build);
 const deltaText=await fs.readFile(delta.manifestFile,'utf8');
 const deltaProof=verifiedReleaseProof('delta',deltaText,publicKey);
 assert.equal(deltaProof.manifest.targetManifestSha256,manifestHash(target));
 assert.deepEqual(deltaProof.manifest.packages,[{from:currentVersion,baseManifestSha256:manifestHash(base),
  file:delta.file,bytes:deltaBytes.length,sha256:digest(deltaBytes)}]);
 assert.equal((await buildSingleDelta(build)).reused,true);
 assert.equal(compilations,1);
 assert.equal(await fs.readFile(delta.manifestFile,'utf8'),deltaText);
 const augmentedSums=await fs.readFile(checksumFile,'utf8');
 assert.deepEqual(augmentedSums.split('\n').filter(line=>line.startsWith('#')),[fullSignature]);
 assert.deepEqual(verifiedChecksumProof(augmentedSums,fullMetadata,publicKey),fullProof);
 assert.equal(parseChecksumFile(augmentedSums,deltaName),digest(deltaText));

 const mirror=await packageGiteeMirror({installer:latest,outputDir:mirrorDir,partBytes:128,signingKey:privateKey});
 const mirrorName=mirrorManifestName(release.version);
 const mirrorText=await fs.readFile(path.join(mirrorDir,mirrorName),'utf8');
 const mirrorProof=verifiedReleaseProof('mirror',mirrorText,publicKey);
 const projected=parseMirrorManifest(mirrorText,release);
 assert.equal(mirror.attachments.at(-1),mirrorName);
 assert.equal(mirror.attachments.indexOf(delta.file)<mirror.attachments.indexOf(deltaName),true);
 assert.equal(await fs.readFile(path.join(mirrorDir,deltaName),'utf8'),deltaText);
 assert.deepEqual(await fs.readFile(path.join(mirrorDir,delta.file)),deltaBytes);
 assert.equal(projected.parts.length,2);
 const partBytes=await Promise.all(projected.parts.map(({name})=>fs.readFile(path.join(mirrorDir,name))));
 assert.deepEqual(Buffer.concat(partBytes),fullBytes);

 const directAssets=new Map([[installerName,fullBytes],[checksumName,Buffer.from(augmentedSums)],
  [delta.file,deltaBytes],[deltaName,Buffer.from(deltaText)]].map(([name,bytes])=>[releaseDownloadUrl(release.tag,name),bytes]));
 const mirrorAssets=new Map([[mirrorName,Buffer.from(mirrorText)],[delta.file,deltaBytes],[deltaName,Buffer.from(deltaText)],
  ...projected.parts.map(({name},index)=>[name,partBytes[index]])].map(([name,bytes])=>[giteeDownloadUrl(release.tag,name),bytes]));
 for(const example of [
  {label:'full',assets:directAssets,forceFull:true,proof:fullProof,bytes:fullBytes,files:[installerName,checksumName]},
  {label:'delta',assets:directAssets,proof:deltaProof,bytes:deltaBytes,files:[deltaName,checksumName,delta.file]},
  {label:'mirror',assets:mirrorAssets,gitee:true,forceFull:true,proof:mirrorProof,bytes:fullBytes,files:[mirrorName,...projected.parts.map(p=>p.name)]},
  {label:'mirror-delta',assets:mirrorAssets,gitee:true,proof:deltaProof,bytes:deltaBytes,files:[deltaName,delta.file]},
 ])await t.test(example.label,async()=>{
  const hits=[];
  const options={currentVersion,installDir:baseDir,tempDir:path.join(root,'download-'+example.label),
   storeFile:path.join(root,example.label+'.json'),releasePublicKey:publicKey,dryRun:true,
   lookup:async host=>{assert.equal(host,example.gitee?'gitee.com':'github.com');return [{address:'1.1.1.1',family:4}];},
   request:requestFixture(example.assets,hits),
   spawnImpl:()=>assert.fail('The generated fixtures are never executable'),
   ...(example.gitee?{mirrorBase:GITEE_REPOSITORY_URL}:{})};
  const service=createAppUpdateService(options);
  const record=await service.download({...release,giteeAvailable:!!example.gitee},{forceFull:example.forceFull});
  assert.equal(record.proof.kind,example.proof.kind);
  assert.deepEqual(record.proof.manifest,example.proof.manifest);
  assert.deepEqual(await fs.readFile(record.file),example.bytes);
  assert.deepEqual(hits.map(url=>path.posix.basename(new URL(url).pathname)),example.files);
  const offline=createAppUpdateService({...options,request:()=>assert.fail('Offline verification must not use the network')});
  assert.equal(await offline.verify(await offline.pending()),true);
  assert.equal((await offline.install()).dryRun,true);
 });
});
