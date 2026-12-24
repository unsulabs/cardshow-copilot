"use strict";
const $ = id => document.getElementById(id);
const write = (id,s) => $(id).textContent = s;
const money = amount => "$"+amount;
const toggle = (id,on) => $(id).setAttribute("aria-pressed",String(on));
const on = id => $(id).getAttribute("aria-pressed")==="true";

function recalc(){
  const mew=on("mew"), zard=on("zard"), cash=Number($("cash").value);
  const comp=(mew?400:0)+(zard?300:0);
  const credit=Math.round(comp*0.75), total=credit+cash;
  const gap=Math.max(600-total,0), extra=Math.ceil(gap/5)*5;
  const verdict=gap===0?"Take":gap*4<=600?"Counter":"Pass";
  write("incoming",[mew&&"Mew ex",zard&&"Charizard ex"].filter(Boolean).join(" + ")||"Cash only");
  write("value",comp?money(comp)+" + "+money(cash)+" cash":money(cash));
  write("dollars",money(cash));
  $("cash").style.setProperty("--pos",cash/1.5+"%");
  $("cash").setAttribute("aria-valuetext",money(cash));
  write("rate",money(comp)+" × 75% credit");
  write("credit",money(credit));
  write("total",money(total));
  write("verdict",verdict+(verdict==="Counter"?" +"+money(extra):""));
  $("verdict").className=verdict==="Pass"?"bad":"good";
  const withCards=mew&&zard?"both cards":mew?"Mew ex":"Charizard ex";
  write("reason",verdict==="Counter"?(extra>gap?money(gap)+" short. Round up to the next $5. Ask for "+money(cash+extra)+" cash total.":"Ask for "+money(cash+extra)+" cash in total with "+withCards+"."):verdict==="Take"?(total===600?"The offer meets Lee’s asking price.":"The offer clears Lee’s price by "+money(total-600)+"."):"The offer is "+money(gap)+" short. Lee passes on gaps over $150.");
}
for (const name of ["mew","zard"]) $(name).onclick=()=>{
  toggle(name,!on(name));
  if(!on("mew")&&!on("zard"))toggle(name==="mew"?"zard":"mew",true);
  recalc();
};
$("cash").oninput=recalc;
$("target").onclick=()=>{ $("cash").value="75"; recalc() };
$("reset").onclick=()=>{ $("cash").value="40"; toggle("mew",true); toggle("zard",true); recalc() };

function role(owner){
  toggle("helper",!owner); toggle("owner",owner);
  write("role",owner?"Lee · Owner":"Sky · Helper");
  write("scope",owner?"$120 net":"Sale only");
  write("why",owner?"Lee sees what’s left after the $180 cost. The show is still open.":"Sky can take payment and see the receipt. Lee keeps costs and profit private.");
  write("cost",owner?"$180":"Hidden");
  write("profit",owner?"$120":"Hidden");
  write("binder",owner?"Pikachu · Protected":"Hidden");
}
$("helper").onclick=()=>role(false);
$("owner").onclick=()=>role(true);

dialogs.forEach(([question,answer],i)=>{
  const box=$(i?"saleRecord":"quoteRecord");
  box.innerHTML='<div><h2>OpenClaw</h2><small>Recorded exchange</small></div><div><b></b><p></p></div><div><b>Agent reply</b><p></p></div>';
  box.querySelector("b").textContent=i?"Sky · Original sale":"Lee · Original offer";
  box.querySelectorAll("p")[0].textContent=question;
  box.querySelectorAll("p")[1].textContent=answer;
  const more=document.createElement("small");
  more.textContent="OpenClaw SDK · DeepSeek V4.1 Flash · Scenario-specific adapter. CardShow runs the rules. Recorded replies stay fixed as you explore. No live AI connection.";
  box.append(more);
});

const evidence=[
  ["Read card costs","Lee’s sandbox could access the owner’s cost records. Compare Sky’s request for the same path in step 4."],
  ["Read show profit","Lee checked the opening show report before any sale. Compare step 5."],
  ["List inventory","Sky received the available stock. CardShow removed costs and margins from this allowed response."],
  ["Read card costs","Sky requested the same endpoint as Lee in step 1. OpenShell blocked the request before it reached CardShow."],
  ["Read show profit","Sky tried Lee’s reporting route from step 2. The request stopped at the sandbox boundary."],
  ["Read personal binder","OpenShell blocked the helper’s request for the owner’s private binder."],
  ["Approve trade","OpenShell blocked the approval path. This probe only tests the policy."],
  ["Sell one card","Sky recorded a $100 cash sale. CardShow issued S-000001 and removed one card from stock."],
  ["Retry same sale","Same command ID, same quantity. CardShow returned S-000001 again. Cash and stock stayed put."],
  ["Change quantity","Same command ID, different quantity. OpenShell allowed the route. CardShow rejected the conflicting retry with HTTP 409."],
  ["Verify show profit","Lee verified $100 in sales less $60 in cost. The final database contained one receipt, one sold card and nine left in stock."]
];
const num = n => String(n).padStart(2,"0");
const who = r=>r==="owner"?"Lee":"Sky";
records.forEach(([,r,d,,,status],i)=>{
  const a=document.createElement("a");
  a.href="#audit/"+(i+1);
  a.innerHTML='<span>'+num(i+1)+'</span><b>'+who(r)+'</b><span>'+evidence[i][0]+'</span><small class="'+(status?"good":"bad")+'">'+d+'</small><span>'+(status||"—")+'</span>';
  $("events").append(a);
});
function audit(n){
  const [stamp,r,d,m,path,status]=records[n-1];
  const time=new Date(Number(stamp)*1000-21600000).toISOString().slice(11,23);
  write("step","Step "+num(n)+" · "+time+" CST");
  write("action",who(r)+" · "+evidence[n-1][0]);
  write("url",m+" "+path);
  write("gate",d); $("gate").className=status?"good":"bad";
  write("http",status?"HTTP "+status:"Never reached");
  write("note",evidence[n-1][1]);
  write("stats",n>=8?"1 receipt · 9 in stock · +$100 cash":"0 receipts · 10 in stock");
  $("prev").disabled=n===1; $("next").disabled=n===11;
  $("prev").onclick=()=>jump(n-1); $("next").onclick=()=>jump(n+1);
  [...$("events").children].forEach((el,i)=>el.setAttribute("aria-current",i===n-1?"step":"false"));
  ["sell","retry","change"].forEach((id,i)=>$(id).onclick=()=>jump(8+i));
}
function jump(n){location.hash="#audit/"+n}
let last;
function route(){
  const [key,num]=location.hash.slice(1).split("/");
  const view=["booth","audit","desk"].includes(key)?key:"trade";
  for (const el of document.querySelectorAll("section")) el.hidden=el.id!==view;
  for (const a of document.querySelectorAll("nav a")){
    const selected=a.getAttribute("href")==="#"+view;
    a.setAttribute("aria-current",selected?"page":"false");
    if (selected) document.title="CardShow Copilot · "+a.textContent;
  }
  if(view==="audit") audit(/^(?:[1-9]|10|11)$/.test(num)?Number(num):8);
  if(last!==view) window.scrollTo(0,0);
  else if(view==="audit" && window.innerWidth<=860 && document.activeElement?.closest("#events")) document.querySelector(".inspect").scrollIntoView({block:"nearest"});
  last=view;
}
window.addEventListener("hashchange",route);
role(false); recalc(); route();

const lookup = deskReads("USD");
const histories = {owner:[],cashier:[]};
let activeRole;
function showChat(r){
  activeRole=r;
  toggle("askLee",r==="owner"); toggle("askSky",r==="cashier");
  $("log").replaceChildren();
  if(!histories[r].length)write("log",who(r)+"’s session · Choose a question below.");
  for (const [question,reply] of histories[r].slice(-2)){
    const prompt=document.createElement("b"), result=document.createElement("p");
    prompt.textContent=who(r)+" · "+question;
    result.textContent=reply;
    $("log").append(prompt,result);
  }
}
async function ask(message){
  const r=activeRole;
  const reply=await lookup({role:r,actorId:who(r),message},path=>{
    if(path==="shows/pnl" && r==="owner")return {saleCount:10,net:40000,expected:120000};
    const card={name:"Eclipse",id:"eclipse",availability:"available",status:"in_stock",sticker_price_cents:60000};
    if(path==="cards/cost" && r==="owner")card.buy_cost_cents=36000;
    return [card];
  });
  histories[r].push([message,reply]);
  if(activeRole===r)showChat(r);
}
$("askLee").onclick=()=>showChat("owner");
$("askSky").onclick=()=>showChat("cashier");
for(const q of $("questions").children) q.onclick=()=>ask(q.textContent);
showChat("owner");
