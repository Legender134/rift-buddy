import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {cacheMissingImages,loadImageOverrides} from '../services/image-cache.mjs';
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(120)]);
const data={version:'16.19.1',champions:[{id:'Example',icon:'https://ddragon.leagueoflegends.com/example.png'}],items:{},augments:[],spells:{},runes:[]};
test('new images survive offline restart; existing bundle images need no network',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-images-'));let calls=0;
 const fetchImage=async()=>{calls++;return new Response(png,{status:200,headers:{'content-type':'image/png'}});};
 const options={root:path.join(root,'cache'),bundleRoot:path.join(root,'bundle'),data,fetchImage};
 assert.equal((await cacheMissingImages(options)).saved,1);
 const cached=await loadImageOverrides(options.root,data);assert.ok(cached['champion/Example'].startsWith('file:///'));
 assert.equal((await cacheMissingImages(options)).total,0);assert.equal(calls,1);
 const bundled={...options,root:path.join(root,'fresh'),bundleRoot:options.root};assert.equal((await cacheMissingImages(bundled)).total,0);assert.equal(calls,1);
});
test('broken downloads and unsupported destinations cannot replace the image cache',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-bad-images-'));
 const result=await cacheMissingImages({root,bundleRoot:path.join(root,'bundle'),data,fetchImage:async()=>new Response('<html>error</html>')});
 assert.equal(result.failed,1);assert.deepEqual(result.overrides,{});
 let calls=0;await cacheMissingImages({root,bundleRoot:path.join(root,'bundle'),data:{...data,champions:[{id:'Example',icon:'https://example.com/image.png'}]},fetchImage:async()=>{calls++;}});
 assert.equal(calls,0);
});
test('an existing bundled image with a different source is downloaded into its new namespace',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-image-source-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const bundleRoot=path.join(root,'bundle');await fs.mkdir(path.join(bundleRoot,'champion'),{recursive:true});await fs.writeFile(path.join(bundleRoot,'champion/Example.png'),png);let requests=0;
 const result=await cacheMissingImages({root:path.join(root,'new-generation'),bundleRoot,data,bundledKeys:new Set(),fetchImage:async()=>{requests++;return new Response(png);}});assert.equal(requests,1);assert.equal(result.saved,1);assert.ok(result.overrides['champion/Example'].includes('new-generation'));
});
test('small ASAR images validate without extraction and never bypass signature, size or source checks',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rift-image-archive-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const bundleRoot=path.join(dir,'app.asar','data','images'),root=path.join(dir,'local');
 const put=async(base,name,bytes)=>{
  await fs.mkdir(path.join(base,'champion'),{recursive:true});
  await fs.writeFile(path.join(base,'champion',name+'.png'),bytes);
 };
 await put(bundleRoot,'Good',png);
 await put(bundleRoot,'Invalid',Buffer.alloc(png.length));
 await put(bundleRoot,'Short',png.subarray(0,100));
 await put(bundleRoot,'Large',Buffer.concat([png,Buffer.alloc(512*1024)]));
 await put(bundleRoot,'Changed',png);
 await put(root,'Local',png);
 const opened=[],read=[],fetched=[],{open,readFile}=fs;
 t.mock.method(fs,'open',(file,...args)=>{opened.push(path.basename(file));return open(file,...args);});
 t.mock.method(fs,'readFile',(file,...args)=>{read.push(path.basename(file));return readFile(file,...args);});
 const champions=['Good','Invalid','Short','Large','Changed','Local'].map(id=>({id,icon:'https://ddragon.leagueoflegends.com/'+id}));
 const options={root,bundleRoot,data:{...data,champions},bundledKeys:new Set(champions.filter(c=>c.id!=='Changed').map(c=>'champion/'+c.id)),
  fetchImage:async url=>{fetched.push(path.basename(url));throw Error('fixture is offline');}};
 const result=await cacheMissingImages(options);
 assert.deepEqual(fetched.sort(),['Changed','Invalid','Short']);
 assert.deepEqual(Object.keys(result.overrides),['champion/Local']);
 assert.deepEqual(read.sort(),['Good.png','Invalid.png']);
 assert.deepEqual(opened.sort(),['Large.png','Local.png']);
 // A previously verified member must not mask a replaced or truncated image.
 await put(bundleRoot,'Good',Buffer.alloc(120));
 fetched.length=0;
 await cacheMissingImages(options);
 assert.deepEqual(fetched.sort(),['Changed','Good','Invalid','Short']);
});
