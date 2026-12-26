import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createPublicKey,generateKeyPairSync,sign,X509Certificate} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createDataHttpsServer} from '../server/data-https-server.mjs';
import {createRelayServer} from '../relay/node-server.mjs';
import {createFeedbackProxy} from '../relay/tls-server.mjs';
import {createPinnedHttpsFetch,HANGZHOU_DATA_ORIGIN,HANGZHOU_RELAY_URL,HANGZHOU_FEEDBACK_URL,
 HANGZHOU_TLS_CA,hangzhouTlsOptions,isHangzhouDataOrigin,isHangzhouRelayEndpoint} from '../services/hangzhou-tls.mjs';
import {DATA_FEED_KEYS,DATA_FEED_NAMES,feedHash,verifyFeedEnvelope} from '../services/data-feed.mjs';
import {downloadSignedFeed,SIGNED_FEED_ORIGINS} from '../services/signed-feed-download.mjs';
import {fetchAramHexSource} from '../services/aramhex-source.mjs';
import {PinnedRelayWebSocket} from '../services/pinned-relay-websocket.mjs';
import {createRoomService} from '../services/room.mjs';
import {DEFAULT_RELAY_URL,FALLBACK_RELAY_URL,initialRelayUrl,normalizeRelayUrl} from '../src/core/room-relay.mjs';
import {FEEDBACK_URL,FALLBACK_FEEDBACK_URL,FEEDBACK_LIMITS} from '../src/core/feedback.mjs';
import {createFeedbackClient} from '../services/feedback.mjs';

const hz='data-20261226-hz',sydney='data-20261014';
test('both trusted Ed25519 IDs select their own key, including cached envelopes',()=>{
 const keys={},pairs={},files={};
 for(const id of [hz,sydney]){
  const pinned=createPublicKey(DATA_FEED_KEYS[id]);
  assert.equal(pinned.asymmetricKeyType,'ed25519');
  pairs[id]=generateKeyPairSync('ed25519');
  keys[id]=pairs[id].publicKey.export({format:'pem',type:'spki'});
 }
 assert.notEqual(DATA_FEED_KEYS[hz],DATA_FEED_KEYS[sydney]);
 for(const name of DATA_FEED_NAMES){
  const sha256=feedHash(name);
  files[name]={file:sha256+'.json.gz',sha256,rawSha256:sha256,bytes:1,rawBytes:1};
 }
 const manifest={schema:1,patch:'16.24',sequence:1,publishedAt:new Date().toISOString(),files};
 manifest.release=feedHash(JSON.stringify({patch:manifest.patch,files}));
 const bytes=Buffer.from(JSON.stringify(manifest));
 for(const keyId of [hz,sydney]){
  const envelope={keyId,payload:bytes.toString('base64'),signature:sign(null,bytes,pairs[keyId].privateKey).toString('base64')};
  assert.deepEqual(verifyFeedEnvelope(envelope,{keys}),manifest);
  assert.throws(()=>verifyFeedEnvelope({...envelope,keyId:keyId===hz?sydney:hz},{keys}),/校验失败/);
  assert.throws(()=>verifyFeedEnvelope(envelope),/校验失败/);
 }
});

test('the private CA is scoped to the fixed TLS endpoints',()=>{
 const ca=new X509Certificate(HANGZHOU_TLS_CA);
 assert.ok(ca.ca&&ca.verify(ca.publicKey));
 assert.deepEqual(SIGNED_FEED_ORIGINS,['https://47.98.123.93:3425','https://data.riftbuddy.dpdns.org','https://rift-buddy-data.3-27-57-181.sslip.io']);
 assert.equal(DEFAULT_RELAY_URL,HANGZHOU_RELAY_URL);
 assert.equal(FEEDBACK_URL,HANGZHOU_FEEDBACK_URL);
 assert.equal(FALLBACK_FEEDBACK_URL,'https://rift-buddy-room.3-27-9-233.sslip.io/v1/feedback');
 assert.ok(isHangzhouDataOrigin(HANGZHOU_DATA_ORIGIN));
 assert.ok(!isHangzhouDataOrigin(HANGZHOU_DATA_ORIGIN+'/'));
 assert.ok(isHangzhouRelayEndpoint('47.98.123.93',3430));
 assert.ok(!isHangzhouRelayEndpoint('47.98.123.93',3425));
 assert.ok(isHangzhouRelayEndpoint(new URL(HANGZHOU_RELAY_URL+'/room/123456')));
 for(const target of [HANGZHOU_DATA_ORIGIN+'/v3/latest.json',HANGZHOU_RELAY_URL,FEEDBACK_URL]){
  assert.deepEqual(hangzhouTlsOptions(target),{ca:HANGZHOU_TLS_CA,rejectUnauthorized:true});
 }
 for(const target of [...SIGNED_FEED_ORIGINS.slice(1),FALLBACK_RELAY_URL,FALLBACK_FEEDBACK_URL,'https://47.98.123.93:3431',
  'https://47.98.123.93.example.org:3430','http://47.98.123.93:3430','wss://47.98.123.93:3425','https://x@47.98.123.93:3425']){
  assert.equal(hangzhouTlsOptions(target),null);
 }
});

test('default feed transport pins only Hangzhou and falls back through both system-trusted origins',async t=>{
 const calls=[];
 t.mock.method(https,'request',(url,options)=>{
  calls.push(url.href);
  assert.equal(options.ca,HANGZHOU_TLS_CA);
  assert.equal(options.rejectUnauthorized,true);
  const req=new EventEmitter();
  req.end=()=>queueMicrotask(()=>req.emit('error',Error('offline')));
  return req;
 });
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push(url);
  assert.equal(options.ca,undefined);
  if(calls.length===2)throw Error('DNS unavailable');
  return new Response('ok');
 });
 const bytes=await downloadSignedFeed('/v3/latest.json',{limit:32});
 assert.equal(bytes.toString(),'ok');
 assert.deepEqual(calls,SIGNED_FEED_ORIGINS.map(origin=>origin+'/v3/latest.json'));
});

// Generate a one-day loopback fixture entirely in memory. No key files.
function localTls(){
 const pem=execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
  '-nodes','-keyout','-','-out','-','-days','1','-subj','/CN=loopback.invalid',
  '-addext','subjectAltName=IP:127.0.0.1','-config','-'],{input:'[req]\n',encoding:'utf8',stdio:'pipe'});
 const split=pem.indexOf('-----BEGIN CERTIFICATE-----');
 return {cert:pem.slice(split),key:pem.slice(0,split)};
}
async function listen(t,server){
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>{server.close();server.closeAllConnections();});
 return server.address().port;
}
test('pinned HTTPS validates the chain and IP SAN, streams, aborts and refuses redirects and credentials',async t=>{
 const tls=localTls();
 const server=https.createServer(tls,(req,res)=>{
  if(req.url==='/redirect'){res.writeHead(302,{Location:'/'}).end();return;}
  if(req.url==='/stream'){res.write('part');return;}
  res.writeHead(200,{'Content-Length':2}).end('ok');
 });
 const base='https://127.0.0.1:'+await listen(t,server);
 const get=createPinnedHttpsFetch({ca:tls.cert});
 const response=await get(base,{credentials:'omit',redirect:'error'});
 assert.equal(response.headers.get('content-length'),'2');
 assert.equal(await response.text(),'ok');
 assert.equal((await get(base,{method:'HEAD'})).body,null);
 await assert.rejects(createPinnedHttpsFetch({ca:HANGZHOU_TLS_CA})(base),/certificate|issuer/i);
 await assert.rejects(get(base.replace('127.0.0.1','localhost')),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
 await assert.rejects(get(base+'/redirect'),/redirect/);
 for(const opts of [{method:'POST'},{redirect:'follow'},{credentials:'include'},{headers:{Cookie:'x'}},{headers:{Authorization:'x'}}]){
  await assert.rejects(get(base,opts),TypeError);
 }
 await assert.rejects(get(base.replace('https:','http:')),TypeError);
 await assert.rejects(get(base.replace('//','//user@')),TypeError);
 const abort=new AbortController(),stream=await get(base+'/stream',{signal:abort.signal});
 const reader=stream.body.getReader();
 assert.equal(Buffer.from((await reader.read()).value).toString(),'part');
 abort.abort();
 await assert.rejects(reader.read());
 await assert.rejects(get(base,{signal:abort.signal}),{name:'AbortError'});
});

// Supply the raw request-target so the URL parser cannot erase traversal attempts.
function rawRequest(port,ca,path,{method='GET',headers={},body}={}){
 return new Promise((resolve,reject)=>{
  const req=https.request({host:'127.0.0.1',port,path,method,headers,agent:false,ca,rejectUnauthorized:true},res=>{
   const parts=[];
   res.on('data',chunk=>parts.push(chunk));
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts).toString()}));
   res.on('error',reject);
  });
  req.on('error',reject);
  if(body)req.write(body);
  req.end();
 });
}

test('read-only HTTPS serves only canonical manifests, hashes and health, rejecting traversal and symlinks',async t=>{
 const tls=localTls(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'rb-public-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const root=path.join(temp,'public'),asset='/v3/assets/'+'a'.repeat(64)+'.json.gz';
 for(const name of ['/v3/latest.json',asset,'/health/v1/status.json','/v1/patches/16.24/latest.json','/unknown.json']){
  const file=path.join(root,name);
  await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,'payload');
 }
 await fs.mkdir(path.join(root,'hex-items/v1/latest.json'),{recursive:true});
 await fs.writeFile(path.join(temp,'latest.json'),'private');
 await fs.symlink(temp,path.join(root,'v2'),process.platform==='win32'?'junction':'dir');
 const port=await listen(t,createDataHttpsServer({root,...tls}));
 const request=(name,options)=>rawRequest(port,tls.cert,name,options);
 for(const name of ['/v3/latest.json','/health/v1/status.json','/v1/patches/16.24/latest.json',asset]){
  const result=await request(name);
  assert.equal(result.status,200);assert.equal(result.body,'payload');
  assert.equal(result.headers['cache-control'],name===asset?'public, max-age=31536000, immutable':'no-cache');
  const head=await request(name,{method:'HEAD'});
  assert.equal(head.headers['content-length'],'7');assert.equal(head.body,'');
 }
 for(const name of ['/','/unknown.json','/v3/../v3/latest.json','/v3/%2e%2e/latest.json','/v2/latest.json','/hex-items/v1/latest.json',
  '/v3/latest.json?x','/v3/assets/bad.json.gz','//v3/latest.json','/v1/patches/0.0/latest.json']){
  assert.equal((await request(name)).status,404,name);
 }
 assert.equal((await request('/v3/latest.json',{method:'POST'})).status,405);
});

test('default relay migrations, explicit ports and pinned WebSocket TLS remain scoped',()=>{
 for(const legacy of ['wss://room.riftbuddy.dpdns.org',FALLBACK_RELAY_URL]){
  assert.equal(initialRelayUrl(legacy+'/'),DEFAULT_RELAY_URL);
  for(const port of [443,8443])assert.equal(initialRelayUrl(normalizeRelayUrl(legacy+':'+port)),legacy+':'+port);
 }
 assert.equal(initialRelayUrl('wss://custom.example.org'),'wss://custom.example.org');
 assert.equal(normalizeRelayUrl(DEFAULT_RELAY_URL),'wss://47.98.123.93:3430');
 for(const [url,ca] of [[DEFAULT_RELAY_URL,HANGZHOU_TLS_CA],[FALLBACK_RELAY_URL,undefined],['wss://47.98.123.93:443',undefined]]){
  let options;
  new PinnedRelayWebSocket(url+'/room/123456',[{address:'47.98.123.93',family:4}],opts=>{options=opts;return new EventEmitter();});
  assert.equal(options.ca,ca);
  assert.equal(options.rejectUnauthorized,true);
 }
});

test('only default room transport failures use the Sydney relay during initial join',async()=>{
 for(const [url,code,expected] of [[DEFAULT_RELAY_URL,1006,[DEFAULT_RELAY_URL,FALLBACK_RELAY_URL]],
  ['wss://custom.example.org',1006,Array(2).fill('wss://custom.example.org')],[DEFAULT_RELAY_URL,4002,[DEFAULT_RELAY_URL]]]){
  const calls=[];
  const room=createRoomService({relayJoinAttempts:2,relayBackoffMs:1,webSocketFactory:endpoint=>{
   calls.push(new URL(endpoint).origin);
   const socket={readyState:0,close(){}};
   queueMicrotask(()=>socket.onclose?.({code}));
   return socket;
  }});
  await assert.rejects(room.relay({url,room:'123456',pin:'123456'}));
  assert.deepEqual(calls,expected);
 }
});

test('TLS relay accepts only feedback POSTs, replaces spoofed IP, preserves idempotency and caps streamed bodies',async t=>{
 const tls=localTls(),received=[];
 const port=await listen(t,http.createServer(async(req,res)=>{
  const parts=[];
  for await(const chunk of req)parts.push(chunk);
  received.push({headers:req.headers,url:req.url,body:Buffer.concat(parts).toString()});
  res.writeHead(201).end('{"id":"ok"}');
 }));
 const ws={WebSocket:{OPEN:1},WebSocketServer:class{close(){}}};
 const relay=createRelayServer({tls,feedbackUpstream:createFeedbackProxy(port),ws});
 const publicPort=await listen(t,relay.server);
 t.after(relay.stop);
 const send=options=>rawRequest(publicPort,tls.cert,'/v1/feedback',options);
 assert.equal((await rawRequest(publicPort,tls.cert,'/healthz')).status,200);
 assert.equal((await send()).status,404);
 const headers={'Content-Type':'application/json','X-Feedback-Client-IP':'1.2.3.4','X-Feedback-Idempotency-Key':'test',Cookie:'ignored'};
 const result=await send({method:'POST',headers,body:'{}'});
 assert.equal(result.status,201);assert.equal(result.body,'{"id":"ok"}');
 assert.equal(received[0].headers['x-feedback-client-ip'],'127.0.0.1');
 assert.equal(received[0].headers['x-feedback-idempotency-key'],'test');
 assert.equal(received[0].headers.cookie,undefined);
 assert.equal(received[0].url,'/v1/feedback');
 assert.equal(received[0].body,'{}');
 assert.equal((await send({method:'POST',headers:{...headers,'Content-Length':FEEDBACK_LIMITS.bodyBytes+1}})).status,413);
 assert.equal((await send({method:'POST',headers,body:Buffer.alloc(FEEDBACK_LIMITS.bodyBytes+1)})).status,413);
 assert.equal(received.length,1);
});

test('uncertain feedback stays on the same endpoint with the same key only on explicit retry',async()=>{
 let time=0;
 const calls=[],client=createFeedbackClient({version:'1.0.0',now:()=>time,request(url,options,callback){
  calls.push({url:url.href,options});
  const req=new EventEmitter();
  req.end=()=>queueMicrotask(()=>callback(Object.assign(Readable.from([Buffer.from('{"uncertain":true}')]),{statusCode:503})));
  return req;
 }});
 const input={consent:true,text:'test',images:[]};
 await assert.rejects(client.send(input),/尚未确认/);
 assert.equal(calls.length,1);assert.equal(client.status().retryAfterMs,30000);
 time+=30000;
 await assert.rejects(client.send(input),/尚未确认/);
 assert.equal(calls.length,2);
 assert.deepEqual(calls[0],calls[1]);
 assert.equal(calls[0].url,HANGZHOU_FEEDBACK_URL);
 assert.equal(calls[0].options.ca,HANGZHOU_TLS_CA);
 assert.equal(calls[0].options.rejectUnauthorized,true);
});

test('feedback can switch stores only on an initial pre-send connection failure',async()=>{
 const calls=[],client=createFeedbackClient({version:'1.0.0',request(url,options,callback){
  calls.push({url:url.href,options});
  const req=new EventEmitter();
  req.end=()=>queueMicrotask(()=>{
   if(calls.length===1)req.emit('error',Object.assign(Error('offline'),{syscall:'connect',code:'ECONNREFUSED'}));
   else callback(Object.assign(Readable.from([Buffer.from('{"id":"d99c020c-949a-49c1-a66e-b8cf1331a251"}')]),{statusCode:201}));
  });
  return req;
 }});
 await client.send({consent:true,text:'test',images:[]});
 assert.deepEqual(calls.map(call=>call.url),[FEEDBACK_URL,FALLBACK_FEEDBACK_URL]);
 assert.equal(calls[1].options.ca,undefined);
 assert.equal(calls[1].options.headers['X-Feedback-Idempotency-Key'],calls[0].options.headers['X-Feedback-Idempotency-Key']);
});

test('AramHex retries only transport failures in fixed order and rejects a tampered file immediately',async()=>{
 const game={patch:'16.24'},index={schema_version:1,patch:game.patch,path:'patches/16.24/normal',mode:'normal',seq:1,matches:1,
  window:{start:'2026-12-21T00:00:00Z',end_exclusive:'2026-12-22T00:00:00Z'},snapshot_at:'2026-12-23T00:00:00Z',files:{}};
 for(const file of ['meta.json','heroes.json','augments.json','hero_augments.json'])index.files[file]={size:2,sha256:feedHash('{}')};
 const mirrors=['testingcf','cdn','gcore'].map(host=>'https://'+host+'.jsdelivr.net/gh/czgreat/aramhex-data@main/');
 const raw='https://raw.githubusercontent.com/czgreat/aramhex-data/main/';
 for(const preferMirror of [true,false]){
  const calls=[],origins=preferMirror?[...mirrors,raw]:[raw,...mirrors];
  const fetcher=async(url,opts)=>{
   calls.push(url);
   assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
   if(calls.length===1)throw TypeError('offline');
   if(calls.length===2)throw new DOMException('timeout','TimeoutError');
   if(calls.length===3||calls.length===5)return new Response(null,{status:503});
   if(calls.length===4)return Response.json(index);
   return new Response('[]');
  };
  await assert.rejects(fetchAramHexSource(game,{fetcher,preferMirror}),/文件校验/);
  assert.deepEqual(calls,[...origins.map(root=>root+'latest.json'),...origins.slice(0,2).map(root=>root+index.path+'/meta.json')]);
 }
});

test('all collection CLIs pass key-id through to publishers, including both extra builds schemas',async()=>{
 for(const name of ['collect-server-data','collect-server-hex-statistics','collect-server-community-radar','collect-server-pairs',
  'collect-server-abilities','collect-server-extra-builds','publish-server-data','publish-community-data']){
  const script=await fs.readFile('scripts/'+name+'.mjs','utf8');
  assert.match(script,/'key-id':\{type:'string',default:'data-20261014'\}/,name);
  assert.match(script,/Object\.hasOwn\(DATA_FEED_KEYS,keyId\)/,name);
  const calls=[...script.matchAll(/await publish\w+\(\{(.+)\}\)/g)];
  assert.ok(calls.length>0,name);
  for(const call of calls)assert.match(call[1],/\bkeyId\b/,name);
 }
 for(const file of (await fs.readdir('services')).filter(name=>name.endsWith('-publish.mjs'))){
  const source=await fs.readFile('services/'+file,'utf8');
  assert.match(source,/keys=DATA_FEED_KEYS/,file);
  assert.match(source,/keys\[keyId\]/,file);
  assert.match(source,/\{keyId,payload:/,file);
 }
});
