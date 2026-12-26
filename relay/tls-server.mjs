import {readFileSync} from 'node:fs';
import {request} from 'node:http';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {FEEDBACK_LIMITS} from '../src/core/feedback.mjs';
import {createRelayServer} from './node-server.mjs';

// Only forward the submission endpoint. Never copy client-supplied proxy,
// authentication, routing or hop-by-hop headers to the private service.
export function createFeedbackProxy(port=8790){
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid loopback feedback port');
 let active=0;
 return async function feedback(req,res){
  const respond=(status,body='{}')=>{
   if(res.destroyed||res.writableEnded)return;
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',Connection:'close',...(status===429?{'Retry-After':'600'}:{})}).end(body);
  };
  if(Number(req.headers['content-length'])>FEEDBACK_LIMITS.bodyBytes)return respond(413);
  if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])return respond(415);
  if(active>=2)return respond(429);
  active++;
  let upstream;
  const cancel=()=>upstream?.destroy();
  res.once('close',cancel);
  try{
   // Limit chunked requests as well as declared sizes, before submission.
   const chunks=[];
   let size=0;
   for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>FEEDBACK_LIMITS.bodyBytes)return respond(413);
    chunks.push(chunk);
   }
   if(res.destroyed||!req.complete)return;
   const key=req.headers['x-feedback-idempotency-key'];
   const response=await new Promise((resolve,reject)=>{
    upstream=request({host:'127.0.0.1',port,path:'/v1/feedback',method:'POST',agent:false,
     signal:AbortSignal.timeout(20000),headers:{
      'Content-Type':'application/json','Content-Length':size,
      'X-Feedback-Client-IP':req.socket.remoteAddress,
      ...(key===undefined?{}:{'X-Feedback-Idempotency-Key':key}),
     }},resolve);
    upstream.on('error',reject);
    for(const chunk of chunks)upstream.write(chunk);
    upstream.end();
   });
   const parts=[];
   let bytes=0;
   for await(const chunk of response){
    bytes+=chunk.length;
    if(bytes>4096)throw Error('Invalid feedback receipt');
    parts.push(chunk);
   }
   respond(response.statusCode,Buffer.concat(parts));
  }catch{
   if(upstream)respond(503,'{"uncertain":true}');
   else respond(400);
  }finally{
   res.off('close',cancel);
   active--;
  }
 };
}

if(import.meta.main){
 const {values}=parseArgs({options:{
  host:{type:'string',default:'0.0.0.0'},port:{type:'string',default:'3430'},
  cert:{type:'string'},key:{type:'string'},
 }});
 const port=Number(values.port);
 if(!Number.isInteger(port)||port<1||port>65535||!values.cert||!values.key)throw Error('Expected --cert, --key and a valid --port');
 // ESM bare imports ignore NODE_PATH. Resolve only the isolated server copy.
 const require=createRequire(import.meta.url);
 const dependency='/opt/rift-buddy-relay/runtime-deps/node_modules/ws';
 if(require(dependency+'/package.json').version!=='8.22.0')throw Error('Expected ws 8.22.0');
 const relay=createRelayServer({
  ws:require(dependency),tls:{cert:readFileSync(values.cert),key:readFileSync(values.key)},
  feedbackUpstream:createFeedbackProxy(),
 });
 relay.server.listen(port,values.host);
 function stop(){
  relay.stop().then(()=>process.exit(0));
  setTimeout(()=>process.exit(1),5000).unref();
 }
 process.once('SIGTERM',stop);
 process.once('SIGINT',stop);
}
