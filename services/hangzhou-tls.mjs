import https from 'node:https';
import {Readable} from 'node:stream';

export const HANGZHOU_HOST='47.98.123.93';
export const HANGZHOU_DATA_PORT=3425;
export const HANGZHOU_RELAY_PORT=3430;
export const HANGZHOU_DATA_ORIGIN=`https://${HANGZHOU_HOST}:${HANGZHOU_DATA_PORT}`;
export const HANGZHOU_RELAY_URL=`wss://${HANGZHOU_HOST}:${HANGZHOU_RELAY_PORT}`;
export const HANGZHOU_FEEDBACK_URL=`https://${HANGZHOU_HOST}:${HANGZHOU_RELAY_PORT}/v1/feedback`;
export const HANGZHOU_TLS_CA=`-----BEGIN CERTIFICATE-----
MIIB3jCCAYSgAwIBAgIUfFLrRv3hMMjotLi6lqM3gzXaYFYwCgYIKoZIzj0EAwIw
OzEkMCIGA1UEAwwbUmlmdCBCdWRkeSBIYW5nemhvdSBSb290IENBMRMwEQYDVQQK
DApSaWZ0IEJ1ZGR5MB4XDTI2MTIyNjEwMjg1MFoXDTM2MTIyMzEwMjg1MFowOzEk
MCIGA1UEAwwbUmlmdCBCdWRkeSBIYW5nemhvdSBSb290IENBMRMwEQYDVQQKDApS
aWZ0IEJ1ZGR5MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEirQYXQmuqRYeadVO
dSjNcyzAgVSpCewcP7QJ2z182R1sfDD18sorkUw4fViguOvw9j6xWXTtxTaiYzhV
gAOaDaNmMGQwHQYDVR0OBBYEFJFM9AKE7ZJdFrhpXLLO555KkozDMB8GA1UdIwQY
MBaAFJFM9AKE7ZJdFrhpXLLO555KkozDMBIGA1UdEwEB/wQIMAYBAf8CAQAwDgYD
VR0PAQH/BAQDAgEGMAoGCCqGSM49BAMCA0gAMEUCICPUMo+27omgkcmXHYI66+qG
d/1ezH2ZNGRzDvngEQZKAiEA2JKeqwV4h5IH/rCSF0p0h4HqbpbtJ/bvs6tJd5EJ
ZNg=
-----END CERTIFICATE-----
`;

export const isHangzhouDataOrigin=origin=>origin===HANGZHOU_DATA_ORIGIN;
function secureUrl(input){
 try{
  const url=new URL(input);
  if(!url.username&&!url.password&&['https:','wss:'].includes(url.protocol))return url;
 }catch{}
 return null;
}
export function isHangzhouRelayEndpoint(urlOrHost,port){
 if(port!==undefined)return urlOrHost===HANGZHOU_HOST&&String(port)===String(HANGZHOU_RELAY_PORT);
 const url=secureUrl(urlOrHost);
 return url?.hostname===HANGZHOU_HOST&&url.port===String(HANGZHOU_RELAY_PORT);
}
export function hangzhouTlsOptions(input){
 const url=secureUrl(input);
 if(!url||!isHangzhouDataOrigin(url.origin)&&!isHangzhouRelayEndpoint(url.hostname,url.port))return null;
 return {ca:HANGZHOU_TLS_CA,rejectUnauthorized:true};
}

// Only the feed transport uses this client. Never install the CA globally,
// follow redirects, accept credentials or let request headers override Host.
export function createPinnedHttpsFetch({ca}){
 if(!ca)throw TypeError('Missing HTTPS trust anchor');
 return async function pinnedFetch(input,options={}){
  const {redirect='error',credentials='omit',signal,body}=options;
  const url=secureUrl(input),method=String(options.method??'GET').toUpperCase();
  const headers=new Headers(options.headers);
  if(url?.protocol!=='https:'||!['GET','HEAD'].includes(method)||body!=null||
   redirect!=='error'||credentials!=='omit'||[...headers.keys()].some(name=>name!=='accept')){
   throw TypeError('Invalid pinned HTTPS request');
  }
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const req=https.request(url,{method,headers:Object.fromEntries(headers),signal,agent:false,ca,rejectUnauthorized:true},res=>{
    const status=res.statusCode;
    if(status>=300&&status<400&&status!==304){
     res.destroy();reject(TypeError('HTTPS redirect refused'));return;
    }
    try{
     const empty=method==='HEAD'||[204,205,304].includes(status);
     if(empty)res.resume();
     resolve(new Response(empty?null:Readable.toWeb(res),{status,headers:res.headers}));
    }catch(error){res.destroy();reject(error);}
   });
   req.on('error',reject);
   req.end();
  });
 };
}
