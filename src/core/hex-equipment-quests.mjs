import {hexCatalogDisabled} from './hex-catalog.mjs';

// Match current, named objectives. IDs and shop flags alone are not proof:
// the map catalogue also contains grant-only rewards and historical copies.
const quests=new Map([
 [1152,{key:'ARAM_Quest_SteelYourHeart',parts:[[3084,'心之钢']]}],
 [1156,{key:'ARAM_Quest_WoogletsWitchcap',parts:[[3089,'灭世者的死亡之帽'],[3157,'中娅沙漏']],reward:'沃格勒特的巫师帽'}],
 [1361,{key:'ARAM_Quest_VoidImmolation',parts:[[3068,'日炎圣盾'],[6664,'璀璨回响']],reward:'虚空献祭'}],
 [2141,{key:'Quest_UltraHydra',parts:[[3074,'贪欲九头蛇'],[6698,'亵渎九头蛇'],[3748,'巨型九头蛇']],reward:'终极九头蛇'}],
]);
const rewardNames=new Set([...quests.values()].map(q=>q.reward).filter(Boolean));
const hydras=new Set([3074,6698,3748,6631]);
const immolates=new Set([3068,6664]);

export const hexQuestReward=item=>rewardNames.has(item?.name);

export function equipmentQuest(augment,items){
 const rule=quests.get(augment?.id);
 if(!rule||rule.key!==augment.key||augment.descriptionStatus!=='complete'||typeof augment.description!=='string'||augment.catalogEnabled===false)return null;
 const text=augment.description.replace(/[【】\s]/g,'');
 const match=text.match(/任务：(?:需求：)?(?:持有|拥有)(.+?)。?奖励：(.+)/);
 if(!match||!rule.parts.every(([id,name])=>match[1].includes(name)&&items?.[id]?.name===name))return null;
 if(rule.reward&&!match[2].includes(rule.reward))return null;
 const stacks=match[1].match(/层数在(\d+)层或以上/)?.[1];
 if(!rule.reward&&!stacks)return null;
 const required=rule.parts.map(([id])=>id);
 const names=rule.parts.map(([,name])=>name).join('、');
 return {id:augment.id,name:augment.name,required,reward:rule.reward,names,
  condition:stacks?'持有'+names+'，并达到'+stacks+'层。层数请在局内核对':'集齐'+names+'后获得'+rule.reward};
}

// Only confirmed finished items occupy a slot permanently here. Components
// can be consumed by recipes. We do not infer how many stacks have accrued.
export function hexQuestProgress(quest,items,shop){
 if(quest.reward&&items.some(i=>i.name===quest.reward))
  return {score:0,note:'背包中已有'+quest.reward+'，请核对本轮候选',caution:true};
 const held=new Set(items.map(i=>i.id));
 const missing=quest.required.filter(id=>!held.has(id));
 if(quest.id===2141&&held.has(6631))
  return {score:-9,note:'已购挺进破坏者，与任务所需九头蛇互斥',caution:true};
 const other=items.filter(i=>!quest.required.includes(i.id)&&i.gold?.total>=650&&
  !i.tags?.some(t=>['Consumable','Trinket','Lane'].includes(t))&&
  !i.into?.some(id=>shop[id]?.maps?.['12']&&shop[id].inStore&&!shop[id].specialRecipe));
 if(other.length+quest.required.length>6)
  return {score:-9,note:'保留已有成装时装备位不足，集齐'+quest.names+'有换装成本',caution:true};
 const have=quest.required.filter(id=>held.has(id)).map(id=>shop[id].name);
 if(!have.length)return {score:0,note:quest.condition};
 if(!quest.reward)return {score:5,note:quest.condition.replace(/^持有/,'已有')};
 const remaining=missing.length?'还需'+missing.map(id=>shop[id].name).join('、'):
  '已集齐任务材料，合成结果以局内为准';
 return {score:missing.length?3:5,note:'已有'+have.join('、')+'，'+remaining};
}

// Some quests lift a specific one-item limit. Neither a community route nor
// one component in the bag grants the exception. Stridebreaker is excluded.
export function hexQuestState(data,augments,inventory=[]){
 const held=new Set(inventory.map(it=>Number(it.id)));
 const active=[];
 for(const a of augments||[]){
  const id=Number(a?.id??a);
  if(!quests.has(id))continue;
  const record=data.augments?.find(row=>row.id===id);
  if(!record||hexCatalogDisabled(data,record))continue;
  const quest=equipmentQuest(record,data.items);
  if(quest)active.push(quest);
 }
 const completed=new Set(),consumed=new Set();
 for(const id of held){
  const item=data.items?.[id];
  if(!hexQuestReward(item))continue;
  for(const [questId,rule] of quests)if(rule.reward===item.name){
   completed.add(questId);
   for(const [part] of rule.parts)consumed.add(part);
  }
 }
 const pending=active.filter(q=>!completed.has(q.id));
 const unlocked=id=>pending.some(q=>q.id===id);
 const canAdd=(id,items=[])=>{
  id=Number(id);
  if(held.has(id))return true;
  if(consumed.has(id)||hexQuestReward(data.items?.[id]))return false;
  const group=hydras.has(id)?hydras:immolates.has(id)?immolates:null;
  if(!group)return true;
  const conflict=other=>other!==id&&group.has(other)&&!(group===hydras?
   unlocked(2141)&&other!==6631&&id!==6631:unlocked(1361));
  for(const other of held)if(conflict(other))return false;
  return !items.some(item=>conflict(Number(item?.id??item)));
 };
 return {held,completed,pending,canAdd};
}
