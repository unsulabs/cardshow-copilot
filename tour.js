"use strict";
let state=newShow(),page="binder",warn="";
const current=()=>offer(on("mew"),on("zard"),Number($("cash").value));
const html=(id,t)=>$(id).innerHTML=t;
const button=(label,action,cls="cta")=>'<button class="'+cls+'" data-do="'+action+'">'+label+'</button>';
const pair=(label,value)=>'<div class="row"><span>'+label+'</span><b>'+value+'</b></div>';
const link=(url,label)=>'<a class="cta" href="#'+url+'">'+label+' →</a>';
const ref=n=>"T-"+String(n).padStart(6,"0");
const denied=()=>'<div class="panel"><h2>Helper view</h2><strong>Owner only</strong><p>Sky can work at the booth. Lee keeps personal cards, costs and results private.</p>'+button("View as Lee","owner")+'</div>';
function refresh(view=page){
  page=view;
  const s=state,o=s.role==="owner",d=summary(s),guided=s.mode==="guided";
  for(const id of ["lee","owner"])toggle(id,o);
  for(const id of ["sky","helper"])toggle(id,!o);
  toggle("guided",guided);toggle("free",!guided);
  const step=({binder:1,trade:2,booth:3,close:4})[page];
  write("rail",page==="audit"?"Independent test":s.closed?"Show closed":guided&&step?"Step "+step+" / 4 · "+["Binder","Quote","Sale","Reconcile"][step-1]:s.quotes.length+(s.quotes.length===1?" quote":" quotes")+" · "+d.receipts+(d.receipts===1?" receipt":" receipts"));
  $("confirm").hidden=true;
  write("lead",o?guided?"Finish your set, price a trade and let a friend cover the table.":"Pick any tab. Your cards, quotes and drawer stay in sync.":"Sky can sell listed cards. Lee’s binder stays private.");
  $("collector").hidden=!o;
  document.querySelector("#trade .frames a").hidden=!o;
  write("items",o?d.items+" items · "+(d.items===14?"$6,066.37":"$5,766.37")+" estimated":"");
  const titles={missing:"One card to go",draft:"Check the match",saved:"Set complete",listed:"Ready to sell",sold:"Back to 3/4"};
  const body={
    missing:"You need Charizard ex for your 151 goal. Start with the sample photo.",
    draft:"Review this preset match before saving. The card starts private.",
    saved:"You own the fourth card. Only Lee can see it until you list it.",
    listed:"Sky can now sell this copy. A visitor wants Gengar in exchange for two other cards and cash.",
    sold:"Your Charizard left the binder. The goal needs one more copy. Gengar stayed with you."
  };
  const details=s.card==="draft"?pair("Card","Charizard ex · 199/165")+pair("Condition","Raw · Near Mint")+pair("Paid","$180"):s.card==="saved"?pair("Asking price","$300")+pair("Visibility","Private"):"";
  const controls={missing:button("Use sample photo →","photo"),draft:button("Confirm & save to binder","save"),saved:button("List for $300","list"),listed:link(guided?"trade":"booth",guided?"Review the offer":"Open booth"),sold:link("close","View results")};
  html("bindArea",!o?denied():'<div class="photo '+s.card+'"><div class="smalllabel">151 · 199/165</div><img src="assets/charizard.jpg" alt="Sample photo of Charizard ex"><div class="photofoot">Charizard ex · '+({missing:"Sample photo",draft:"Draft",saved:"Private",listed:"Listed",sold:"Sold"})[s.card]+'</div></div><div class="panel binderPanel"><div class="row"><h2>151 collection goal</h2><b>'+d.goal+'/4</b></div><div class="meter"><i></i><i></i><i></i><i class="'+(d.goal===4?"":"empty")+'"></i></div><strong>'+titles[s.card]+'</strong><p>'+body[s.card]+'</p>'+details+controls[s.card]+'</div>');
  $("saveQuote").disabled=s.closed;
  write("advice",s.closed?"Show closed. Advice is for exploration only.":o?"Quote only. Gengar stays in stock.":"$600 exceeds Sky’s limit. Lee must review.");
  const recent=s.quotes.map((q,i)=>({...q,number:ref(i+1)})).filter(q=>o||q.actor==="cashier").slice(-3).map(q=>pair(q.number+" · "+who(q.actor)+" · $"+q.credit+" + $"+q.cash,q.verdict+(q.extra?" +$"+q.extra:"")+(q.actor==="cashier"?" · Pending Lee":""))).join("");
  html("saved",recent?'<div class="strip"><div><h2>Recent quotes · No trade settled</h2>'+recent+'</div>'+(s.card==="listed"?button("Hand booth to Sky →","handoff"):link(s.card==="sold"?"close":"binder",s.card==="sold"?"Results":"Finish listing"))+'</div>':"");
  const ready=s.card==="listed";
  $("product").hidden=!(ready||d.sold);
  write("soldFor",d.sold?"Sold for cash":"Listed for sale");
  write("receipt",d.sold?"S-000001":"No sale yet");
  write("role",o?"Lee · Owner":"Sky · Helper");
  write("scope",o?"$"+d.net+" net":"Sales access");
  write("why",o?(d.sold?"$300 sale less $180 cost. "+(s.closed?"Show closed.":"Show still open."):"Switch to Sky to ring up a sale."):"Sky can sell public listings. Costs, profit and personal cards stay private.");
  write("cost",o?(d.sold||d.goal===4?"$180":"—"):"Hidden");
  write("profit",o?"$"+d.net:"Hidden");write("binderValue",o?"Pikachu · Protected":"Hidden");
  let action=s.closed?link("close","Final result"):!(ready||d.sold)?button("Open Lee’s binder","add"):o?button("Switch to Sky","cashier"):!d.sold?button("Sell one for $300 cash","sale"):button("Retry same sale","sale")+button("Retry with 2 cards","change","quiet");
  if(d.sold&&!s.closed)action+=button("Review as Lee →","review","quiet");
  const msg=s.closed?"Show closed":d.sold?s.conflict?"409 · Different quantity, same command ID. One receipt.":s.retries?"Same receipt returned · No second charge.":"One sale recorded. Try sending it again.":ready?"One listed copy · Cash only":"No listed Charizard. Confirm and list the sample first.";
  html("saleActions",'<div class="strip"><b>'+msg+'</b><div class="actions">'+action+'</div></div>');
  html("totals",!o?denied():'<div class="panel"><h2>Show report · '+(s.closed?"Closed":"Provisional")+'</h2><strong>$'+d.net+' net</strong>'+pair("Cash sales","$"+d.revenue)+pair("Cost of goods sold","$"+d.cost)+pair("Receipts",d.receipts)+pair("Gengar","Still in stock")+pair("151 goal",d.goal+"/4")+'</div><div class="panel"><h2>Cash reconciliation</h2>'+pair("Opening float","$100")+pair("Cash sales","$"+d.revenue)+pair("Expected cash","$"+d.cash)+(s.closed?'<strong>Balanced</strong><p>Counted $400 · Difference $0</p>'+button("Run another show","restart"):!d.sold?link(ready?"booth":"binder",ready?"Record a sale":"List Charizard"):'<label for="counted">Counted cash in USD</label><input id="counted" inputmode="decimal" type="number" min="0" max="100000" placeholder="Enter count"><span role="status" class="bad">'+warn+'</span>'+button("Close simulated show","close"))+'</div>');
  write("speaker",who(s.role)+" · "+(o?"Owner":"Helper"));
  $("session").replaceChildren();
  for(const [prompt,reply] of s.history[s.role].slice(-3)){
    const b=document.createElement("b"),p=document.createElement("p");b.textContent=prompt;p.textContent=reply;$("session").append(b,p);
  }
  if(!s.history[s.role].length)write("session","Try “Find Charizard”, then “What did it cost?”");
  $("summaryStep").hidden=s.closed||!o;
  $("suggestions").replaceChildren();
  const counterIndex=s.quotes.findLastIndex(q=>q.actor==="owner"&&q.verdict==="Counter");
  for(const question of [s.closed?"Show results":"Review my table",o&&counterIndex>=Math.max(0,s.quotes.length-100)?"Explain "+ref(counterIndex+1):"Explain this offer","What if they add $20?","Find Charizard","What did it cost?","What can I sell?"]){
    const b=document.createElement("button");b.textContent=question;b.onclick=()=>reply(question);$("suggestions").append(b);
  }
  $("query").value="";
}
let review=deskReads("USD");
async function reply(msg){
  if(!msg.trim())return;
  const s=state,r=s.role,d=summary(s);
  let result;
  if(/^(review (my |the )?table|table summary|explain T-\d{6})\??$/i.test(msg.trim())){
    const data={cards:Array.from({length:s.card==="listed"?9:8},()=>({status:"in_stock",availability:"available"})),
      trades:s.quotes.map((q,i)=>({number:ref(i+1),decision:q.verdict.toUpperCase(),status:q.actor==="owner"?"quoted":"pending_owner",incoming_credit_cents:q.credit*100,incoming_cash_cents:q.cash*100,suggested_counter_cash_cents:q.extra*100})).slice(-100),
      "shows/pnl":{show:{status:s.closed?"closed":"open"},saleCount:d.receipts,net:d.net*100,expected:d.cash*100}};
    result=await review({role:r,actorId:who(r),message:msg},path=>data[path]);
  }else result=answer(s,msg,current());
  if(s===state){s.history[r].push([msg,result]);refresh()}
}
$("askform").onsubmit=e=>{e.preventDefault();reply($("query").value);$("query").focus()};
function switchRole(r){state.role=r;warn="";refresh()}
function startOver(){
  state=newShow();warn="";$("reset").click();$("judgeday").open=false;
  lookup=deskReads("USD");review=deskReads("USD");
  histories.owner.length=histories.cashier.length=0;showChat("owner");
  location.hash="#binder";refresh("binder");window.scrollTo(0,0);
}
function confirmReset(){$("confirm").hidden=false;$("confirm").scrollIntoView({block:"nearest"});$("no").focus()}
$("restart").onclick=confirmReset;$("yes").onclick=startOver;$("no").onclick=()=>$("confirm").hidden=true;
$("guided").onclick=()=>{state.mode="guided";refresh()};
$("free").onclick=()=>{state.mode="free";refresh()};
$("owner").onclick=$("lee").onclick=()=>switchRole("owner");
$("helper").onclick=$("sky").onclick=()=>switchRole("cashier");
$("saveQuote").onclick=()=>{act(state,"quote",current());refresh()};
document.addEventListener("click",e=>{
 const a=e.target.closest("[data-do]")?.dataset.do;
 if(!a)return;
 if(a==="restart")return confirmReset();
 if(a==="cashier"||a==="owner")return switchRole(a);
 if(a==="handoff"||a==="review"||a==="add"){
   switchRole(a==="handoff"?"cashier":"owner");location.hash=a==="handoff"?"#booth":a==="review"?"#close":"#binder";return;
 }
 if(a==="close"){
   const value=Number($("counted").value);warn=value===400?"":"Count does not match. Recheck the drawer.";
   act(state,"close",value);
 }else act(state,a);
 refresh();
});
recalc();route();
