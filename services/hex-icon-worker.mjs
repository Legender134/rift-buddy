import {parentPort,workerData} from 'node:worker_threads';
import * as matcher from './hex-card-matcher.mjs';
import {searchIcons} from './hex-icon-search.mjs';

// A single immutable catalog per worker. No Electron API, game state, player
// preferences, raw OCR text or capture handle crosses this boundary.
const templates=await matcher.loadAugmentTemplates({...workerData,withDetail:true});
if(!templates.length)throw Error('No readable augment templates');
parentPort.on('message',({image,plan})=>{
 parentPort.postMessage(searchIcons(matcher,image,templates,plan));
});
