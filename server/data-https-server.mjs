import {constants,realpathSync,readFileSync} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {createServer} from 'node:https';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {parseArgs} from 'node:util';
import {isSignedFeedPath} from '../services/signed-feed-path.mjs';

// Pin each parent directory while opening its child on the Linux server.
// O_NOFOLLOW alone only protects the final component of a path.
async function openPublicFile(root,pathname){
 const parts=pathname.slice(1).split('/');
 let directory=root,parent;
 try{
  for(const part of parts.slice(0,-1)){
   const next=path.join(directory,part);
   if(process.platform==='linux'){
    const handle=await open(next,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    await parent?.close();
    parent=handle;
    directory='/proc/self/fd/'+handle.fd;
   }else{
    if(!(await lstat(next)).isDirectory())return null;
    directory=next;
   }
  }
  const file=path.join(directory,parts.at(-1));
  if(!(await lstat(file)).isFile())return null;
  return await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 }finally{await parent?.close();}
}

export function createDataHttpsServer({root='/srv/rift-buddy-data',cert,key}){
 const base=realpathSync(root);
 const server=createServer({cert,key},async(req,res)=>{
  const pathname=req.url;
  if(req.method!=='GET'&&req.method!=='HEAD'){
   res.writeHead(405,{Allow:'GET, HEAD'}).end();return;
  }
  if(pathname!=='/health/v1/status.json'&&!isSignedFeedPath(pathname)){
   res.writeHead(404).end();return;
  }
  let handle;
  try{
   handle=await openPublicFile(base,pathname);
   const stat=await handle?.stat();
   if(!stat?.isFile()){res.writeHead(404).end();return;}
   const asset=pathname.endsWith('.json.gz');
   res.writeHead(200,{
    'Content-Type':asset?'application/octet-stream':'application/json; charset=utf-8',
    'Content-Length':stat.size,'X-Content-Type-Options':'nosniff',
    'Cache-Control':asset?'public, max-age=31536000, immutable':'no-cache',
   });
   if(req.method==='HEAD'){res.end();return;}
   await pipeline(handle.createReadStream({autoClose:false}),res);
  }catch{
   if(!res.headersSent)res.writeHead(404).end();
   else res.destroy();
  }finally{await handle?.close().catch(()=>{});}
 });
 server.headersTimeout=10000;
 server.requestTimeout=15000;
 server.keepAliveTimeout=5000;
 server.maxConnections=300;
 return server;
}

if(import.meta.main){
 const {values}=parseArgs({options:{
  host:{type:'string',default:'0.0.0.0'},port:{type:'string',default:'3425'},
  root:{type:'string'},cert:{type:'string'},key:{type:'string'},
 }});
 const port=Number(values.port);
 if(!Number.isInteger(port)||port<1||port>65535||!values.cert||!values.key)throw Error('Expected --cert, --key and a valid --port');
 const server=createDataHttpsServer({root:values.root,cert:readFileSync(values.cert),key:readFileSync(values.key)});
 server.listen(port,values.host);
 function stop(){
  server.close();
  setTimeout(()=>server.closeAllConnections(),5000).unref();
 }
 process.once('SIGTERM',stop);
 process.once('SIGINT',stop);
}
