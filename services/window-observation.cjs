'use strict';

const OBSERVATION_MAX_AGE_MS=5000;
function isFreshWindowObservation(observedAt,now=Date.now(),maxAge=OBSERVATION_MAX_AGE_MS){
 const age=now-observedAt;
 return Number.isFinite(observedAt)&&Number.isFinite(now)&&age>=0&&age<maxAge;
}
function gameWindowForeground(observation,observedAt,now=Date.now()){
 const game=observation?.game;
 return game?.foreground===true&&game.minimized===false&&isFreshWindowObservation(observedAt,now);
}
function foregroundGameBounds(observation,observedAt,now=Date.now()){
 if(!gameWindowForeground(observation,observedAt,now))return null;
 const bounds=observation.game.dip;
 if(!bounds||!['x','y','width','height'].every(key=>Number.isFinite(bounds[key]))||bounds.width<320||bounds.height<200)return null;
 return bounds;
}
module.exports={OBSERVATION_MAX_AGE_MS,isFreshWindowObservation,gameWindowForeground,foregroundGameBounds};
