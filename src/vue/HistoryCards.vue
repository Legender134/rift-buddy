<template>
 <KeepAlive :max="5" :include="included">
  <component :is="activeCards" v-if="tab" :key="tab" :tab="tab" :items="items" :empty="empty" />
 </KeepAlive>
</template>
<script>
// Each player tab keeps its card DOM while another tab is shown. KeepAlive
// moves an inactive tab's nodes out of the document, so the same game in two
// tabs never duplicates element ids, and returning to a tab re-attaches its
// cards (with open disclosures) instead of parsing their HTML again.
import HistoryTabCards from '../generated/HistoryTabCards.mjs';
export default {
 setup(){
  // KeepAlive filters on component names. Use one stable type per open tab.
  return {types:new Map()};
 },
 computed: {
  included(){return this.openTabs.map(id=>'HistoryTab'+id);},
  activeCards(){
   if(!this.types.has(this.tab))this.types.set(this.tab,{...HistoryTabCards,name:'HistoryTab'+this.tab});
   return this.types.get(this.tab);
  },
 },
 watch: {
  openTabs(ids){for(const id of this.types.keys())if(!ids.includes(id))this.types.delete(id);},
 },
 props: {openTabs: {type:Array,default:()=>[]}, tab: {type: [Number, String], default: 0}, items: {type: Array, default: () => []}, empty: String},
};
</script>
