"use strict";
// All state lives in this tab. Synthetic data only.
function newShow(){
  return {card:"missing",role:"owner",mode:"guided",quotes:[],closed:false,retries:0,conflict:false,
    context:{owner:{},cashier:{}},history:{owner:[],cashier:[]}};
}
function summary(s){
  const sold=s.card==="sold";
  return {sold,items:13+Number(s.card==="saved"||s.card==="listed"),goal:["saved","listed"].includes(s.card)?4:3,
    cash:sold?400:100, receipts:Number(sold),net:sold?120:0, revenue:sold?300:0, cost:sold?180:0};
}
function offer(mew,zard,cash){
  if(!Number.isInteger(cash)||cash<0||cash>150||!(mew||zard))throw Error("Check this offer.");
  const comp=(mew?400:0)+(zard?300:0), credit=Math.round(comp*.75),total=credit+cash;
  const gap=Math.max(600-total,0),verdict=!gap?"Take":gap<=150?"Counter":"Pass";
  return {mew,zard,cash,comp,credit,total,gap,verdict,extra:verdict==="Counter"?Math.ceil(gap/5)*5:0};
}
function act(s,action,q){
  if(s.closed)return "Show closed";
  if(action==="sale"&&s.role==="cashier"){
    if(s.card==="listed"){s.card="sold";return "S-000001"}
    if(s.card==="sold"){s.retries++;s.conflict=false;return "S-000001"}
  }
  if(action==="change"&&s.role==="cashier"&&s.card==="sold"){s.conflict=true;return "409"}
  if(action==="quote"&&q){
    const entry={...offer(q.mew,q.zard,q.cash),actor:s.role};
    if(JSON.stringify(s.quotes.at(-1))!==JSON.stringify(entry))s.quotes.push(entry);
    return s.role==="owner"?"Quote saved":"Owner review required";
  }
  if(s.role!=="owner")return "Owner only";
  for(const [a,b,c] of [["photo","missing","draft"],["save","draft","saved"],["list","saved","listed"]]){
    if(action===a&&s.card===b){s.card=c;return c}
  }
  if(action==="close"&&s.card==="sold"&&q===400){s.closed=true;return "Closed"}
  return "Check the current step";
}
function answer(s,message,current,now=Date.now()){
  const text=message.trim().toLowerCase(),owner=s.role==="owner",stats=summary(s),ctx=s.context[s.role];
  if(/review (my |the )?table|table summary/.test(text)){
    if(!owner)return "Table review requires the owner.";
    return (s.card==="listed"?9:8)+" available singles · "+s.quotes.slice(-100).filter(q=>q.actor==="owner"&&q.verdict==="Counter").length+" active counters · "+(s.closed?"No open show.":stats.receipts+" sales · $"+stats.net+" net · $"+stats.cash+" expected cash");
  }
  const personal=/pikachu|umbreon|binder|protected|private|personal|collection|goal/.test(text);
  const cost=/cost|paid|purchase/.test(text),profit=/margin|profit|net\b|results|p&l|how did|drawer|cash balance/.test(text);
  if(!owner&&(personal||cost||profit||/approve|close the show/.test(text)))return "Owner only. Sky can check public listings and sell a listed copy.";
  if(/^(sell|buy|list|approve|accept|close|add|save|cancel|reset)\b/.test(text))return "Read-only chat. Use the controls on the corresponding tab to confirm an action.";
  if(personal)return "Pikachu and Umbreon stay protected. Lee’s 151 goal reached "+stats.goal+"/4. "+stats.items+" items in the binder.";
  if(profit)return "$"+stats.revenue+" in sales less $"+stats.cost+" in costs. Net $"+stats.net+(s.closed?" at close.":" so far.")+" Drawer $"+stats.cash+" including the $100 float.";
  if(/receipt|retry|replay|cash sale|sold|sales?\b/.test(text))return stats.sold?"S-000001 · One $300 sale. Replaying the same request keeps one receipt.":"No sale yet. List Charizard first, then have Sky take payment.";
  const card=/charizard|zard/.test(text)?"Charizard ex":/gengar/.test(text)?"Gengar VMAX":null;
  const previous=now-ctx.time<120000?ctx.card:null;
  if(card){ctx.card=card;ctx.time=now}
  const subject=card||previous;
  if(cost){
    if(!subject)return "Find Charizard or Gengar first, then ask what it cost.";
    if(subject==="Gengar VMAX")return "Gengar’s purchase cost is outside this scenario.";
    return stats.goal===4||stats.sold?"Charizard ex cost $180.":"Confirm the Charizard draft first.";
  }
  if(/trade|counter|offer|quote|pass|take|credit|gap|extra|more cash|why|how much cash|t-\d+|what if|add |another |\$\d+|\d+ cash/i.test(text)){
    const saved=/last|saved|previous/.test(text);
    if(saved&&!s.quotes.length)return "No saved quote yet. Use Save quote on the Trade desk.";
    const id=text.match(/t-(\d+)/);
    if(!owner&&(id||saved))return "Ask the owner to review this quote.";
    if(id&&!s.quotes[Number(id[1])-1])return "No such saved quote. Use Save quote on the Trade desk.";
    const q=id?s.quotes[Number(id[1])-1]:saved?s.quotes.at(-1):current;
    if(id&&(q.actor!=="owner"||q.verdict!=="Counter"))return "Check the current offer in Trade desk.";
    const clean=text.replaceAll(",","");
    const whole=/mew/.test(clean)&&/charizard/.test(clean);
    const ask=clean.match(/(-?)\$?(-?\d+(?:\.\d+)?)\s*(?:in )?cash\b/)||clean.match(/(-?)\$(-?\d+(?:\.\d+)?)/)||clean.match(/(-?)(\d+(?:\.\d+)?)/);
    const increment=!whole&&/(?:add|extra|another|increase)(?: by)?\s*\$?\d+|\d+\s*(?:more|extra|on top)/.test(text);
    const amount=!id&&!saved&&ask?Number(ask[1]+ask[2])+(increment?q.cash:0):q.cash;
    if(!Number.isInteger(amount)||amount<0||amount>150)return "Choose a cash total from $0 to $150 in whole dollars.";
    const simulated=offer(whole||q.mew,whole||q.zard,amount);
    const x=simulated;
    return x.verdict+" · $"+x.comp+" × 75% = $"+x.credit+" credit. Add $"+x.cash+" cash for $"+x.total+" against $600. "+
      (x.extra?"$"+x.gap+" short. Ask for $"+x.extra+" more ($"+(x.cash+x.extra)+" cash total).":x.gap?"Gap over $150.":"Price met.")+
      (owner?" Quote only.":" Owner approval required.");
  }
  if(subject&&(card||/price|how much|where is it|available|in stock/.test(text))){
    if(subject==="Gengar VMAX")return "Gengar VMAX PSA 10 · $600. Still in stock. No trade settled.";
    if(s.card==="listed")return "Charizard ex 199/165 · $300. Available at the booth.";
    if(stats.sold)return "Charizard ex sold for $300. One receipt.";
    return owner?"Charizard is not listed yet. Finish the binder steps.":"No listed Charizard available.";
  }
  if(/stock|inventory|available|what can|which cards|can i sell/.test(text))return "Gengar VMAX · $600"+(s.card==="listed"?" and Charizard ex · $300.":". No listed Charizard available.");
  return "Try “Find Charizard”, “What did it cost?”, “Why counter?” or “Show results”. This local desk matches a limited set of topics.";
}
