// The scan renderer displays one note per recognized card. Prepare its text at the IPC
// boundary so game-state consumers keep the original mechanical conflicts and synergies.
export function hexOverlayState(result){
 if(!result)return result;
 const state={...result,diagnosticOnly:!!result.diagnosticOnly},verdict=result.verdict;
 if(!verdict?.cards?.length)return state;
 const cards=verdict.cards.map((card,index)=>{
  const match=card.radarMatch;
  const partial=verdict.incompleteOffers&&index===0;
  if(!match&&!partial)return card;
  const conflict=card.conflicts[0];
  const notes=[];
  const expected=verdict.expectedCount===4||result.slots?.length===4?4:3;
  if(partial)notes.push(`仅识别到 ${verdict.cards.length}/${expected} 张候选，请补全后再比较首选`);
  if(conflict)notes.unshift(conflict);
  if(match){
   const warning=card.radarConflict||match.evidenceTier==='conflict-warning';
   const badge=warning?'套路冲突':match.completesCombo&&!conflict?'凑齐套路':'单卡匹配';
   notes.push(`【${badge}】${match.title} · ${match.evidenceScope}`);
  }
  const synergy=card.synergies.find(note=>note!==`社区套路成型「${match?.title}」`);
  const reason=synergy||card.why?.find(note=>note.includes('第 2 轮'))||card.why?.find(note=>!/ · 单卡 | · 结算持有 |联合统计/.test(note));
  if(reason&&!conflict)notes.push(reason);
  const field=conflict?'conflicts':'synergies';
  return {...card,[field]:[notes.join(' · '),...card[field].slice(1)]};
 });
 state.verdict={...verdict,cards};
 return state;
}
