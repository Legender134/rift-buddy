'use strict';

const timers=new WeakMap();
const {EventEmitter}=require('node:events');

// The real observer sends heartbeats even before it finds any windows. A
// silent fixture can expire during image decoding or a slow renderer start.
function createObserver(){
 const observer=new EventEmitter();
 observer.stdout=new EventEmitter();observer.stdout.setEncoding=()=>{};
 observer.stderr=new EventEmitter();observer.stderr.setEncoding=()=>{};
 observer.exitCode=null;
 observer.stdin={end(){
  if(observer.exitCode!==null)return;
  observer.exitCode=0;observer.emit('exit',0);
 }};
 observer.kill=()=>{observer.stdin.end();return true;};
 publishObservation(observer,{});
 return observer;
}

function publishObservation(observer,{client=null,game=null,gameProcessPresent=!!game,gameExclusiveFullscreen=false},{repeat=true}={}){
 const line=JSON.stringify({client,game,gameProcessPresent,gameExclusiveFullscreen})+'\n';
 if(repeat){
  if(!timers.has(observer))observer.once('exit',()=>{clearInterval(timers.get(observer));timers.delete(observer);});
  clearInterval(timers.get(observer));
  const timer=setInterval(()=>observer.stdout.emit('data',line),500);
  timer.unref();
  timers.set(observer,timer);
 }
 observer.stdout.emit('data',line);
}
module.exports=publishObservation;
module.exports.createObserver=createObserver;
