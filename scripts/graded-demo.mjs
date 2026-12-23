import assert from 'node:assert/strict';
import {join} from 'node:path';
import {Shop} from '../server/shop.mjs';
import {intake} from '../server/cards.mjs';
import {references} from '../server/market.mjs';
import {pnl} from '../server/shows.mjs';
const target=process.argv[2]||'unified';
assert(/^[a-z0-9-]+$/.test(target));
const s=Shop.open(join(process.env.CARDSHOW_HOME,'data/demo',target,'demo/kanto-vault-collectibles.db'));
const owner={...s.staffList().find(x=>x.role==='owner'),channel:'ui'};
const before=pnl(s);
const grades=[
 [246723,'PSA',323783,'evolving-skies/umbreon-vmax-215'],
 [517045,'PSA',106501,'scarlet-%26-violet-151/charizard-ex-199'],
 [534919,'CGC',100836,'paldean-fates/mew-ex-232'],
 [590027,'BGS',133889,'surging-sparks/pikachu-ex-238']
];
s.tx(()=>{
 assert.equal(references(s).length,0);
 const refs=s.all("SELECT * FROM cards WHERE comp_source LIKE 'tcgplayer|%'").map(c=>{
  const [,id,date,rarity]=c.comp_source.split('|');
  return {id:'raw-'+id,name:c.name,setName:c.set_name,setCode:c.set_code,cardNumber:c.card_number,variant:c.variant,
   grading:'raw',grader:null,grade:null,condition:'NM',marketCompCents:c.market_comp_cents,photo:c.photo_path,source:c.comp_source,rarity,date,
   url:'https://www.tcgplayer.com/product/'+id};
 });
 assert.equal(refs.length,20);
 for(const [sku,grader,marketCompCents,slug] of grades){
  const raw=refs.find(r=>r.id==='raw-'+sku);assert(raw);
  refs.push({...raw,id:grader+'-10-'+sku,grading:'graded',condition:null,grader,grade:'10',marketCompCents,date:'2026-12-18',
   source:'pricecharting|'+slug+'|2026-12-18|'+grader+' 10',url:'https://www.pricecharting.com/game/pokemon-'+slug});
 }
 s.setMeta('market_reference_v1',JSON.stringify(refs));
 for(const [i,r] of refs.slice(20).entries()){
  const stickerPriceCents=Math.ceil(r.marketCompCents/500)*500;
  intake(s,owner,{referenceId:r.id,storageKind:'case',storageSlot:'Vault · '+(i+1),certNumber:'DEMO-GRADE-'+(i+1),
   stickerPriceCents,buyCostCents:Math.round(r.marketCompCents*.65)},'opening');
 }
 s.audit(owner,'market.graded','Added four simulated graded copies with independent grade prices',{references:refs.length});
 assert.equal(pnl(s).net,before.net);
});
console.log(JSON.stringify({catalog:references(s).length,graded:s.all("SELECT name,grader,grade,market_comp_cents FROM cards WHERE comp_source LIKE 'pricecharting|%'"),audit:s.verifyAudit().ok}));
s.close();
