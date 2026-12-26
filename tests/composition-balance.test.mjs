import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import builds from '../data/builds.json' with {type:'json'};
import {profile} from '../src/core/rules.mjs';
import {compositionFit} from '../src/core/composition-fit.mjs';
import {createCooperationGraph} from '../src/core/cooperation.mjs';
import {saturation} from '../src/core/strategy.mjs';
import {buildRoleEvidence} from '../src/core/builds.mjs';

const graph=createCooperationGraph(game.champions,{links:[],currentPatch:game.patch});
const member=(champion,role)=>{
 const c=game.champions.find(c=>c.id===champion);
 return {champion,role,c,p:profile(c,role)};
};
const fit=(...members)=>compositionFit({members},graph);
const mid=id=>member(id,'mid'),jungle=id=>member(id,'jungle');

test('initiation is bounded with the same Lee Sin and Galio, including warm scalar caches',()=>{
 const lee=jungle('LeeSin'),galio=mid('Galio'),ahri=mid('Ahri');
 const without={...galio,p:{...galio.p,engage:false}};
 const gap=fit(lee,galio).rawScore-fit(lee,without).rawScore;
 assert.ok(gap>=0&&gap<=12);
 assert.ok(Math.abs(fit(lee,galio).rawScore-fit(lee,ahri).rawScore)<=12);
 for(const m of [galio,without,ahri,galio]){
  const result=fit(lee,m);
  assert.equal(result.rawScore,compositionFit({members:[lee,m]},graph,{details:false}).rawScore);
  assert.equal(result.breakdown.reduce((s,row)=>s+row.max,0),100);
  assert.equal(result.breakdown.filter(r=>['tactics','connections'].includes(r.key)).reduce((s,r)=>s+r.max,0),32);
 }
 assert.ok(saturation(4)-saturation(3)<.05*(saturation(1)-saturation(0)));
});

test('non-initiation plans have separate partners and real execution labels',()=>{
 for(const [a,b,id] of [['LeeSin','Ahri','burst'],['Kayn','Lux','cleanup'],['Kindred','Ahri','burst'],
  ['LeeSin','Orianna','burst'],['Kayn','Katarina','cleanup'],['Lillia','Lucian','kite'],
  ['Karthus','Viktor','poke'],['Taliyah','Orianna','zone'],['LeeSin','Yasuo','dive']]){
  const left=jungle(a),right=mid(b);
  assert.ok(!left.p.engage&&!right.p.engage);
  const result=fit(left,right);
  assert.equal(result.tactic.id,id,a+' + '+b);
  assert.ok(result.tactic.name);
  assert.ok(result.relationships.every(r=>!r.sourceUrls));
 }
});

test('all legal jungle/mid pairs have a bounded gap in 60-point qualification',()=>{
 const source=buildRoleEvidence({...game,builds:builds.entries});
 const lane=role=>game.champions.map(c=>member(c.id,role)).filter(m=>m.p.roles.includes(role)||source.some(r=>r.role===role&&r.champion===m.champion));
 const bins=[{total:0,passed:0},{total:0,passed:0}],mids=lane('mid');
 for(const left of lane('jungle'))for(const right of mids){
  if(left.champion===right.champion)continue;
  const bin=bins[Number(left.p.engage||right.p.engage)];
  bin.total++;
  if(compositionFit({members:[left,right]},graph,{details:false}).score>=60)bin.passed++;
 }
 assert.equal(bins[0].total+bins[1].total,4605);
 const [ordinary,engage]=bins.map(bin=>bin.passed/bin.total);
 assert.ok(Math.abs(ordinary-engage)<=.25);
 assert.ok(bins.every(bin=>bin.total>bin.passed&&bin.passed>0));
});

test('exposure penalties share a cap, while the lineup still reports every material weakness',()=>{
 const team=[member('Vayne','top'),jungle('Kindred'),mid('Tristana'),member('Jinx','bottom'),member('Ashe','support')];
 const result=fit(...team),gaps=result.breakdown.find(r=>r.key==='gaps');
 assert.ok(gaps.points<0&&gaps.points>=-9);
 assert.match(result.gaps.join(' '),/前排|承接正面/);
 assert.match(result.gaps.join(' '),/缺少队友保护/);
 assert.match(result.gaps.join(' '),/输出职责集中/);
});

test('replacing Alistar with Lux costs one coverage gap rather than three overlapping penalties',()=>{
 const team=[member('Vayne','top'),jungle('MasterYi'),mid('Zed'),member('Jinx','bottom')];
 const guard=fit(...team,member('Alistar','support')),mage=fit(...team,member('Lux','support'));
 assert.ok(guard.rawScore>mage.rawScore&&guard.rawScore-mage.rawScore<=12);
 assert.ok(mage.breakdown.find(row=>row.key==='gaps').points>=-9);
 assert.match(mage.gaps.join(' '),/缺少队友保护/);
});
