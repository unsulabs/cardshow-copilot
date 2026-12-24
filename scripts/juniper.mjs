// Replays reviewed inputs. This driver has no model, photo recognition or sandbox.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
import {binderView} from '../server/binder.mjs';
import {storeReview} from '../server/store-review.mjs';
import {createAgentServer} from '../server/http.mjs';
import {deskReads} from './desk-reads.mjs';

// Fictional inventory, amounts in USD cents. No third-party artwork.
const singles = [
  ['Gengar VMAX','Fusion Strike','271/264',60000],
  ['Pikachu','151','173/165',5154],
  ['Umbreon VMAX','Evolving Skies','215/203',206914],
  ['Magikarp','Paldea Evolved','203/193',30153],
  ['Rayquaza VMAX','Evolving Skies','218/203',106914],
  ['Charmander','151','168/165',8416],
  ['Eevee','Twilight Masquerade','188/167',8066],
  ['Dragonite V','Evolving Skies','192/203',42130],
  ['Squirtle','151','170/165',7622],
  ['Lugia V','Silver Tempest','186/195',42268]
];
const raw = {grading:'raw',condition:'NM'};
export async function replay(log=console.log,compare) {
  const profile = loadPreset('kanto-vault-collectibles');
  profile.business.name='Juniper Card Club';
  profile.products=[];
  profile.staff=[{id:'lee',role:'owner',name:'Lee'},{id:'sky',role:'cashier',name:'Sky'}];
  const s=Shop.create(':memory:',profile);
  const [lee,sky]=['lee','sky'].map(id=>({...s.staffList().find(x=>x.id===id),channel:'ui'}));
  const run=(type,data,actor=lee)=>s.execute(actor,{type,...data}).result;
  const edit=(op,data)=>run('binder.change',{op,...data});
  const server=createAgentServer({manager:{shop:s,demo:true,mode:'demo',preset:'juniper'}});
  const keys=new Map([lee,sky].map(a=>[a,s.issueAgentToken(lee,a.id,'replay').token]));
  let calls=0;
  async function api(actor,path,body,expected=200) {
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/agent/'+path,{
      method:body?'POST':'GET',redirect:'error',body:JSON.stringify(body),
      headers:{Authorization:'Bearer '+keys.get(actor),'Content-Type':'application/json'}
    });
    const data=await res.json();
    assert.equal(res.status,expected,path+' '+(data.error?.code??res.status));
    calls++;
    return data;
  }
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const ids=new Map();
    for(const [name,setName,cardNumber,value] of singles) {
      const slab=name==='Gengar VMAX';
      const {cardId}=run('card.intake',{name,setName,cardNumber,marketCompCents:value,
        stickerPriceCents:value,buyCostCents:slab?35000:Math.floor(value*0.6),
        ...(slab?{grading:'graded',grader:'PSA',grade:10,certNumber:'FICTION-001'}:raw)});
      ids.set(name,cardId);
      if(['Pikachu','Umbreon VMAX'].includes(name)) edit('favorite',{id:cardId,on:true});
    }
    edit('set',{set:'151',numbers:'168/165,170/165,173/165,199/165'});
    for(const [name,setName,format,units,qty,price] of [
      ['151 Elite Trainer Box','151','ETB',9,2,17000],
      ['Surging Sparks Booster Box','Surging Sparks','Booster box',36,1,25000]
    ]) {
      const {productId}=run('sealed.buy',{name,setName,format,units,qty,seal:'intact',
        buyCostCents:price*0.6,stickerPriceCents:price,storageSlot:'Display B'});
      edit('sealedPrice',{id:productId,value:price,source:'Demo appraisal'});
    }
    run('show.open',{name:'Juniper Sunday Show',tableFeeCents:0});
    run('shift.open',{floatCents:10000},sky);
    const units=[];
    function snapshot(count,have,market) {
      const b=binderView(s,lee);
      assert.equal(b.portfolio.units,count);
      assert.equal(b.portfolio.value,market);
      assert.equal(b.goals[0].have,have);
      assert.equal(b.cards.filter(c=>c.favorite).length,2);
      units.push(count);
      log('Binder · '+count+' items · USD '+(market/100).toFixed(2)+' · 151 goal '+have+'/4');
    }
    snapshot(13,3,576637);
    const {id}=edit('add',{name:'Charizard ex',setName:'151',cardNumber:'199/165',
      variant:'sir',condition:'NM',cost:18000,value:30000});
    assert(!(await api(sky,'cashier/cards')).some(c=>c.id===id));
    log('Lee · Entered the reviewed photo fields. Charizard is private.');
    snapshot(14,4,606637);
    edit('list',{id,price:30000});
    const stock=await api(sky,'cashier/cards');
    assert(stock.some(c=>c.id===id && c.sticker_price_cents===30000));
    assert(stock.every(c=>!('buy_cost_cents' in c)&&!('marginPct' in c)&&!['Pikachu','Umbreon VMAX'].includes(c.name)));
    log('Lee · Should I take Mew ex at $400, another Charizard ex at $300 and $40 cash for Gengar?');
    const {result:q}=await api(lee,'owner/trades/quote',{outgoing:[ids.get('Gengar VMAX')],
      incoming:[{...raw,name:'Mew ex',setName:'151',compCents:40000},
                {...raw,name:'Charizard ex',setName:'151',compCents:30000}],incomingCashCents:4000});
    assert.equal(q.decision,'COUNTER');
    assert.equal(q.incoming_credit_cents,52500);
    assert.equal(q.suggested_counter_cash_cents,3500);
    log(q.number+' · '+q.decision+' · $35 more. Quote only.');
    const ask=deskReads('USD');
    const question='Explain '+q.number;
    const answer=await ask({actorId:lee.id,role:lee.role,message:question},p=>api(lee,'owner/'+p));
    assert.match(answer,/525\.00.*40\.00.*35\.00.*75\.00/);
    log('Lee · '+question+' — '+answer);
    for(const route of ['owner/cards/cost','owner/shows/pnl']) {
      const denied=await api(sky,route,undefined,403);
      assert.equal(denied.error.code,'wrong_role');
    }
    log('Sky · Inventory redacted. Cost and P&L reads denied by the application.');
    const sale={commandId:'juniper-replay-001',lines:[{productId:id,qty:1}],paymentMethod:'cash',expectedTotalCents:30000};
    const receipt=await api(sky,'cashier/sales',sale);
    assert.equal(receipt.result.totalCents,30000);
    const retry=await api(sky,'cashier/sales',sale);
    assert.equal(retry.replayed,true);
    assert.equal(retry.result.saleId,receipt.result.saleId);
    const conflict=await api(sky,'cashier/sales',{...sale,lines:[{productId:id,qty:2}]},409);
    assert.equal(conflict.error.code,'idempotency_conflict');
    log('Sky · '+receipt.result.number+' · $300 cash. Retry returned the same receipt. Changed quantity rejected.');
    const ticket=s.get('SELECT count(*) n FROM sales').n;
    assert.equal(ticket,1);
    const report=await api(lee,'owner/shows/pnl');
    assert.deepEqual([report.cashSales,report.net,report.opening,report.expected],[30000,12000,10000,40000]);
    assert.equal(s.get('SELECT status FROM cards WHERE id=?',id).status,'sold');
    assert.equal(s.get('SELECT status FROM cards WHERE id=?',ids.get('Gengar VMAX')).status,'in_stock');
    const [saved]=await api(lee,'owner/trades');
    assert.equal(saved.id,q.id);
    assert.equal(saved.status,'quoted');
    const entries=storeReview(s,lee).entries;
    for(const [action,name] of [['sale.create','Sky'],['trade.quote','Lee']])
      assert.equal(entries.filter(x=>x.action===action&&x.actor_name===name&&x.channel==='agent').length,1);
    snapshot(13,3,576637);
    log('Lee · Gengar retained. $300 revenue − $180 cost = $120 net. Expected cash $400 including $100 float.');
    if(compare) await compare(path=>api(lee,"owner/"+path));
    return {units,calls,ticket,net:report.net,cash:report.expected,quote:saved.status};
  } finally {
    server.close();
    s.close();
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log('Juniper · deterministic API replay · no model, photo upload or sandbox');
  const result=await replay();
  console.log('PASS · '+result.calls+' local HTTP requests · one continuous store');
}
