import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import observation from './window-observation.cjs';
const {OBSERVATION_MAX_AGE_MS}=observation;
export async function buildWindowObserver(directory,source=path.resolve('electron/window-observer.cs')){
 const executable=path.join(directory,'window-observer.exe');
 await fs.mkdir(directory,{recursive:true});
 const compiler=path.join(process.env.SystemRoot||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
 await promisify(execFile)(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/r:System.Web.Extensions.dll',`/out:${executable}`,source],{windowsHide:true});
 return executable;
}
export function windowSnapshot(raw){
 const bounds=value=>{
  if(!value||!['x','y','width','height'].every(k=>Number.isInteger(value[k]))||value.width<200||value.height<100||value.width>20000||value.height>20000||Math.abs(value.x)>50000||Math.abs(value.y)>50000)return null;
  return {x:value.x,y:value.y,width:value.width,height:value.height,minimized:value.minimized===true,foreground:value.foreground===true};
 };
 return {client:bounds(raw?.client),game:bounds(raw?.game),gameProcessPresent:typeof raw?.gameProcessPresent==='boolean'?raw.gameProcessPresent:null,gameExclusiveFullscreen:raw?.gameProcessPresent===true&&raw?.gameExclusiveFullscreen===true};
}
export async function observeWindows({root,onSnapshot,onError=()=>{}}){
 if(process.platform!=='win32')return {stop(){}};
 const packaged=root.endsWith('app.asar');
 const executable=packaged?path.join(path.dirname(root),'window-observer.exe'):await buildWindowObserver(path.join(root,'.local/window-observer'),path.join(root,'electron/window-observer.cs'));
 return startWindowObserver({executable,onSnapshot,onError});
}

const INITIAL_RETRY_MS=500;
const MAX_RETRY_MS=8000;
const STABLE_WINDOW_MS=10000;
const MAX_FRAME_LENGTH=16384;

function parseNativeSnapshot(line){
 let raw;
 try{raw=JSON.parse(line);}catch{return null;}
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||
  typeof raw.gameProcessPresent!=='boolean'||typeof raw.gameExclusiveFullscreen!=='boolean')return null;
 if(!raw.gameProcessPresent&&(raw.game!==null||raw.gameExclusiveFullscreen))return null;
 const snapshot=windowSnapshot(raw);
 for(const key of ['client','game']){
  if(raw[key]!==null&&(!snapshot[key]||typeof raw[key].minimized!=='boolean'||typeof raw[key].foreground!=='boolean'))return null;
 }
 return snapshot;
}

export function startWindowObserver({executable,onSnapshot,onError=()=>{},spawnChild=spawn,now=()=>performance.now(),timers={setTimeout,clearTimeout}}){
 let child=null,retryTimer=null,stopped=false,retryDelay=INITIAL_RETRY_MS;
 let cancelWatchdog=()=>{};

 function scheduleRestart(){
  if(stopped||retryTimer)return;
  retryTimer=timers.setTimeout(()=>{retryTimer=null;start();},retryDelay);
  retryTimer.unref?.();
  retryDelay=Math.min(MAX_RETRY_MS,retryDelay*2);
 }

 function start(){
  if(stopped||child)return;
  const startedAt=now();
  let worker;
  try{worker=spawnChild(executable,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});}
  catch{
   scheduleRestart();
   onError('窗口定位暂不可用，可手动移动助手');
   return;
  }
  child=worker;
  let buffer='',discardLine=false,failed=false,watchdog,heartbeatAt=startedAt;
  // A signal being accepted isn't proof of exit. Keep exactly one bounded-backoff
  // timer until exit/close (or the ChildProcess status) confirms termination.
  let terminationDelay=INITIAL_RETRY_MS;
  const finish=()=>{
   if(child!==worker)return;
   cancelWatchdog();
   child=null;
   scheduleRestart();
  };
  const terminate=()=>{
   if(child!==worker||stopped)return;
   if(worker.exitCode!=null||worker.signalCode!=null)return finish();
   let sent=false;
   try{sent=worker.kill();}catch{}
   if(child!==worker||stopped)return;
   if(!sent)try{worker.stdin?.end();}catch{}
   if(child!==worker||stopped)return;
   watchdog=timers.setTimeout(terminate,terminationDelay);
   watchdog.unref?.();
   terminationDelay=Math.min(MAX_RETRY_MS,terminationDelay*2);
  };
  const fail=(message,{exited=false}={})=>{
   if(child!==worker)return;
   if(failed||stopped){if(exited)finish();return;}
   failed=true;
   cancelWatchdog();
   try{onError(message);}catch{}
   if(exited||worker.pid===undefined)finish();
   else terminate();
  };
  const expire=()=>fail('窗口定位超过 5 秒未响应，可手动移动助手');
  cancelWatchdog=()=>timers.clearTimeout(watchdog);
  const armWatchdog=()=>{
   cancelWatchdog();
   watchdog=timers.setTimeout(expire,OBSERVATION_MAX_AGE_MS);
   watchdog.unref?.();
  };
  armWatchdog();
  worker.stdin?.on?.('error',()=>{});
  worker.stdout.on('error',()=>fail('窗口定位暂不可用，可手动移动助手'));
  worker.stdout.setEncoding('utf8');
  worker.stdout.on('data',chunk=>{
   if(stopped||failed||child!==worker)return;
   if(now()-heartbeatAt>=OBSERVATION_MAX_AGE_MS){expire();return;}
   for(let offset=0;offset<chunk.length;){
    const end=chunk.indexOf('\n',offset);
    const length=(end===-1?chunk.length:end)-offset;
    if(!discardLine){
     if(buffer.length+length>MAX_FRAME_LENGTH){buffer='';discardLine=true;}
     else buffer+=chunk.slice(offset,offset+length);
    }
    if(end===-1)return;
    const snapshot=discardLine?null:parseNativeSnapshot(buffer);
    offset=end+1;buffer='';discardLine=false;
    if(!snapshot)continue;
    heartbeatAt=now();
    if(heartbeatAt-startedAt>=STABLE_WINDOW_MS)retryDelay=INITIAL_RETRY_MS;
    armWatchdog();
    try{onSnapshot(snapshot);}catch{}
    if(stopped||failed)return;
   }
  });
  worker.on('error',()=>fail('窗口定位暂不可用，可手动移动助手'));
  const end=()=>fail('窗口定位已停止，可手动移动助手',{exited:true});
  worker.once('exit',end);
  worker.once('close',end);
 }

 start();
 return {stop(){
  if(stopped)return;
  stopped=true;
  timers.clearTimeout(retryTimer);retryTimer=null;
  cancelWatchdog();
  const worker=child;
  if(!worker)return;
  try{worker.stdin?.end();}catch{}
  const timer=timers.setTimeout(()=>{
   if(child!==worker||worker.exitCode!=null||worker.signalCode!=null)return;
   try{if(!worker.kill())worker.unref?.();}catch{worker.unref?.();}
  },2000);
  timer.unref?.();
  worker.once('close',()=>timers.clearTimeout(timer));
 }};
}
