// Static own-side camp areas, in percentages on Riot's map11 image. These are
// diagram anchors, never observed unit coordinates or navigable waypoints.
export const camps={
 red:{name:'红BUFF',half:'red',point:[53,74]},krugs:{name:'石甲虫',half:'red',point:[60,83]},raptors:{name:'锋喙鸟',half:'red',point:[49,65]},
 wolves:{name:'三狼',half:'blue',point:[26,57]},blue:{name:'蓝BUFF',half:'blue',point:[21,48]},gromp:{name:'魔沼蛙',half:'blue',point:[13,43]}
};

const edges={blue:'gromp',red:'krugs'},inner={blue:'wolves',red:'raptors'};
export const opposite=half=>half==='red'?'blue':'red';
export function laneNear(camp,side){
 const {half}=camps[camp];
 if(camp===inner[half])return 'mid';
 return side?half===side?'top':'bottom':null;
}
export function openingCamps(start,shape){
 const end=opposite(start);
 const home=[start,edges[start],inner[start]];
 const far=[inner[end],end,edges[end]];
 switch(shape){
  case 'edge':return [start,inner[start],edges[start],...far];
  case 'middle':return [...home,end,edges[end],inner[end]];
  case 'duel':return start==='red'?
   ['red','blue','gromp','wolves','raptors','krugs']:
   ['blue','gromp','red','raptors','krugs','wolves'];
  case 'mark':return start==='red'?['red','raptors','blue','gromp','wolves']:['blue','gromp','wolves','red','raptors'];
  default:return [...home,...far];
 }
}
export const campNames=ids=>ids.map(id=>camps[id].name);
export const rotationGoals=['standard','mid','edge','small'];
export function rotationCamps(half,mark,goal='standard'){
 const center=inner[half],edge=edges[half];
 if(mark)return half==='red'?[half,center,edge]:[half,edge,center];
 // Different exits serve different plans. "small" is a choice to skip the
 // buff, never an inference about its health or next spawn.
 switch(goal){
  case 'mid':return [edge,half,center];
  case 'edge':return [center,half,edge];
  case 'small':return [center,edge];
  default:return [center,edge,half];
 }
}
