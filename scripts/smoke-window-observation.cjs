'use strict';

const timers=new WeakMap();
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
