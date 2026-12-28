export function matchingSkillSource(data,champion){
 const source=champion.mechanicSource;
 return source&&data.patch&&data.version&&source.champion===champion.id&&
  source.patch===data.patch&&source.version===data.version?source:null;
}

// The localized description and tooltip include subjects other than the
// caster (allies, targets, pets) and effects the caster resists. Match a
// supported action, not every mention of a trigger word.
export function protectsAlly(text){
 const outgoing=text.replace(/从[^。；]{0,10}友军处获得(?:治疗|护盾)[^。；]{0,15}/g,'');
 if(/该友方是一名英雄[^。]{0,24}提供[^。]{0,8}护盾/.test(outgoing))return true;
 return /(?:友军|友方(?:英雄|单位)|队友|挚友)[^。；]{0,24}(?:治疗|护盾|回复[^。；]{0,8}生命)|(?:治疗|护盾)[^。；]{0,24}(?:友军|友方(?:英雄|单位)|队友)|提供护盾[^。]{0,44}。[^。]{0,20}效果传给[^。]{0,8}友方英雄/.test(outgoing);
}

function immobilizes(text){
 const cast=text
  .replace(/品尝恐惧|符文禁锢|自身禁锢|自我嘲讽|造成晕眩或强制位移时|被晕眩的敌人|晕眩一名敌方英雄时/g,'')
  .replace(/(?:恐惧|抓取|击退)[^。，]{0,14}(?:小兵|非英雄单位)|野怪们?造成[^。，]{0,8}晕眩/g,'')
  .replace(/(?:小兵或野怪|小兵和小型野怪)[^。]{0,25}(?:击退|拉向)/g,'');
 // A continuous pull that still allows movement (e.g. Singularity) is
 // distinct from displacing an enemy or putting them to sleep.
 if(/陷入昏睡|敌人们?(?:都)?陷入狂暴|敌人们?(?:强制位移至|扔向)|其它敌人会被震开|被拖拽到中心/.test(cast))return true;
 if(/拉拽到身边|拉拽一个区域内的所有敌人|敌人们?拉拽向[他她]|将一名敌人拽向|敌方英雄向她拉拽|拉拽或推挤敌人|将他们拉拽向[他她]/.test(cast))return true;
 return /晕眩|眩晕|击晕|击飞|击退|禁锢|束缚|魅惑|嘲讽|恐惧|压制|抓取|将[^。；]{0,12}敌人[^。；]{0,8}拉向|使[^。；]{0,8}浮空|(?:定身一名|定身目标|造成定身)/.test(cast);
}

function movesCaster(text){
 const cast=text
  .replace(/(?:强制位移|位移距离|无法使用位移|血性冲刺|无畏冲锋|冲刺期间施放|冲刺来获得额外移动速度|跃向空中|在使用冲刺技能|打断冲刺|敌人冲刺|敌人的突进|中断了一次突进)/g,'')
  .replace(/(?:狗群伙伴们|友军|誓约者|行者们?|小兵)[^。，；]{0,16}(?:跃向|跳跃|冲刺|突进|冲向)/g,'')
  .replace(/(?:冲锋，获得[^。]{0,8}移动速度|突进至目标地点的敌人|人墙向前冲锋|禁军[^。，]{0,6}冲锋)/g,'');
 if(/瞬移到|跳向(?!空中)|传送回|进行翻滚|猛扑向目标|向前猛扑|翻越(?:任何|相距)/.test(cast))return true;
 return /冲刺|冲向|跳跃|闪烁|冲锋|跃向|突进|传送至|传送到|传送并|向后位移|方向位移|再次位移/.test(cast);
}

function channels(text){
 const active=text.replace(/打断[^。；，]{0,10}引导|引导狼灵|引导美洲狮|没有最大引导时长/g,'');
 return /引导|开始蓄力|蓄力：|进行蓄力|在防御姿态下蓄力/.test(active);
}

function slowsEnemy(text){
 const cast=text.replace(/自身减速|自己减速|免疫减速|移除[^。，]{0,10}减速|受到的减速|减速抗性/g,'');
 return /使[^。；]{0,18}减速|(?:造成|施加|受到)[^。；]{0,13}减速|减速[^。；]{0,12}(?:敌人|目标)|(?:减缓|降低)[^。；]{0,14}(?:敌人|目标|敌方)[^。；]{0,8}移动速度/.test(cast);
}

function providesShield(text){
 const source=text.replace(/友军处获得(?:治疗或)?护盾|(?:治疗与|治疗和)?护盾强度|(?:摧毁|移除|打破)[^。，]{0,14}护盾|来自[^。，]{0,16}护盾/g,'');
 if(/友方英雄[^。]{0,10}治疗效果。溢出的治疗效果会转化为护盾/.test(source))return true;
 return source.includes('护盾')&&protectsAlly(source.replace(/治疗|回复[^。；]{0,8}生命/g,''));
}

function shieldsCaster(text){
 const cast=text.replace(/(?:友军|友方英雄)[^。]{0,26}获得[^。]{0,8}护盾|护盾强度|友军处获得[^。，]{0,12}护盾|抵挡掉敌方单个技能的魔法护盾/g,'');
 return /为他提供一层护盾|提供一层专门吸收该类型伤害的护盾|获得[^。，；]{0,14}护盾|为(?:他?自身|自己)[^。，；]{0,10}护盾|(?:创造|制造|套上)(?:一个|一层)护盾|护盾保护|为(?:一层)?护盾(?:充能|攒能)/.test(cast);
}

export function hexSkillSignals(description,tooltip){
 const text=description+'。'+tooltip.replace(/\{\{[^{}]+\}\}/g,'');
 const attack=description.replace(/(?:减[少缓]|降低)[^。，]{0,15}攻击速度|目标的攻击速度|友军[^。，]{0,12}攻击速度/g,'');
 return {
  damage:/造成[^。；]{0,35}(?:物理|真实|魔法|额外|范围|技能|最大生命值)伤害|造成伤害|造(?:物理|真实|魔法)伤害|伤害(?:敌人|最多)|敌人[^。；]{0,8}受到[^。；]{0,8}伤害/.test(text),
  attack:/普攻|普通攻击|攻击速度|下次攻击|下一次攻击/.test(attack),
  burn:/灼烧|持续造成|每秒造成|烈焰焚身|每秒[^。；]{0,20}(?:魔法|物理|真实)伤害/.test(text),
  protect:protectsAlly(text),
  control:immobilizes(text),
  ground:/造成[^。；]{0,22}缚地|使[^。；]{0,18}缚地|缚地效果/.test(text),
  dash:movesCaster(text),
  channel:channels(text),
  slow:slowsEnemy(text),
  shieldAlly:providesShield(text),
  shieldSelf:shieldsCaster(text),
  summon:/召唤[^。；]{0,14}(?:提伯斯|小菊|虚灵|雾行者|迷雾室女|小蜘蛛|黄沙士兵)|放置一座[^。；]{0,8}炮台|生成(?:一条)?触手|生成狗群伙伴|长成[^。；]{0,10}植物|丢出[^。；]{0,12}惊吓魔盒/.test(text),
  manaScaling:/法力值加成的额外伤害|最大法力值会基于/.test(text),
 };
}
