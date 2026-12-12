import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {startWindowObserver} from '../services/window-observer.mjs';

const safe={client:null,game:null,gameProcessPresent:false,gameExclusiveFullscreen:false};
const frame=value=>JSON.stringify(value)+'\n';

function fixture(){
 let now=0;
 const timers=new Set(),workers=[],errors=[],snapshots=[];
 const clock={
  setTimeout(fn,ms){const entry={fn,at:now+ms};timers.add(entry);return entry;},
  clearTimeout(entry){timers.delete(entry);}
 };
 function advance(ms){
  const end=now+ms;
  while(timers.size){
   const next=[...timers].sort((a,b)=>a.at-b.at)[0];
   if(next.at>end)break;
   now=next.at;timers.delete(next);next.fn();
  }
  now=end;
 }
 const observer=startWindowObserver({executable:'fixture.exe',now:()=>now,timers:clock,
  onError:value=>errors.push(value),onSnapshot:value=>snapshots.push(value),
  spawnChild:()=>{
   const worker=Object.assign(new EventEmitter(),{pid:workers.length+1,exitCode:null,signalCode:null,
    stdin:new PassThrough(),stdout:new PassThrough(),kills:0,kill(){this.kills++;return true;}});
   workers.push(worker);return worker;
  }});
 return {...observer,workers,errors,snapshots,advance,
  exit(worker){worker.exitCode=1;worker.emit('exit',1);worker.emit('close',1);}};
}

test('a child that never produces a native snapshot expires at 5 seconds and cannot overlap its replacement',t=>{
 const f=fixture();t.after(f.stop);
 const worker=f.workers[0];
 f.advance(4999);assert.equal(f.errors.length,0);
 f.advance(1);assert.equal(f.errors.length,1);assert.equal(worker.kills,1);
 worker.stdout.write(frame(safe));
 f.advance(8000);
 assert.equal(f.snapshots.length,0);
 assert.equal(f.workers.length,1,'Wait for native child termination');
 worker.emit('error',Error('late process error'));
 f.exit(worker);
 f.advance(499);assert.equal(f.workers.length,1);
 f.advance(1);assert.equal(f.workers.length,2);
 assert.equal(f.errors.length,1);
 f.advance(999);assert.equal(f.workers.length,2);
});

test('only complete native frames renew a heartbeat after the first snapshot',t=>{
 const f=fixture();t.after(f.stop);
 const worker=f.workers[0];
 worker.stdout.write(frame(safe));
 f.advance(4500);
 worker.stdout.write('\n{\n{}\nnull\n[]\n'+frame({...safe,gameProcessPresent:null})+frame({...safe,game:{x:0,y:0,width:800,height:600}}));
 worker.stdout.write('x'.repeat(17000));
 worker.stdout.write(frame(safe)); // Tail of an oversized physical line.
 assert.equal(f.snapshots.length,1);
 f.advance(500);assert.equal(f.errors.length,1);assert.equal(worker.kills,1);
});

test('valid steady frames keep one observer alive, then silence invalidates its last frame',t=>{
 const f=fixture();t.after(f.stop);
 const worker=f.workers[0],game={x:0,y:0,width:1280,height:720,minimized:false,foreground:true};
 for(let n=0;n<23;n++){
  const sample=frame({...safe,game,gameProcessPresent:true});
  worker.stdout.write(sample.slice(0,15));worker.stdout.write(sample.slice(15));
  f.advance(500);
 }
 assert.equal(f.workers.length,1);assert.equal(f.snapshots.length,23);
 f.advance(4499);assert.equal(f.errors.length,0);
 f.advance(1);assert.equal(f.errors.length,1);assert.equal(worker.kills,1);
 f.exit(worker);f.advance(500);assert.equal(f.workers.length,2);
});

test('process error, exit and close share one failure and exponential restart',t=>{
 const f=fixture();t.after(f.stop);
 const first=f.workers[0];
 first.emit('error',Error('process failed'));f.exit(first);
 f.advance(500);assert.equal(f.workers.length,2);assert.equal(f.errors.length,1);
 const second=f.workers[1];
 f.exit(second);second.emit('error',Error('closing Windows pipe'));
 f.advance(999);assert.equal(f.workers.length,2);
 f.advance(1);assert.equal(f.workers.length,3);assert.equal(f.errors.length,2);
});
