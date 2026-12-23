const main=document.querySelector('main'),statusLine=document.querySelector('#status');
let phone,pass,timer,busy=false;
const say=text=>statusLine.textContent=text;
function node(parent,tag,text=''){
 const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
}
function panel(name){const p=node(main,'section');node(p,'h2',name);return p}
function entry(p,text,type='text'){
 const l=node(p,'label',text),el=node(l,'input');el.type=type;el.autocomplete='off';return el;
}
function action(p,text,fn){
 const b=node(p,'button',text);
 b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;
 try{await fn()}catch(e){say(e.message||'Check the file and passphrase')}finally{busy=false;b.disabled=false}};
}
function save(name,data){
 const link=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/octet-stream'}));
 link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 say('Check that '+name+' was saved locally.');
}
const read=async el=>{if(!el.files[0])throw Error('Select a file');return JSON.parse(await el.files[0].text())};
async function persist(){
 const file=await lock(phone,pass);
 if(phone)save('vault-'+Date.now()+'.cardshow',file);
}
function reset(){
 clearTimeout(timer);phone=pass=null;main.replaceChildren();say('Locked · Keep the latest encrypted vault');
 const p=panel('Device access');
 node(p,'p','Use a separate passphrase, 16+ characters. Keep files on this device. Never use your booth PIN.');
 const pw=entry(p,'Private passphrase','password'),file=entry(p,'Latest vault to reopen','file');
 action(p,'Unlock vault',async()=>{phone=await unlock(await read(file),pw.value);pass=pw.value;render()});
 action(p,'Create new device',async()=>{if(pw.value.length<16)throw Error('Use at least 16 characters');phone=await device();pass=pw.value;render();await persist()});
}
function touch(){clearTimeout(timer);if(phone)timer=setTimeout(reset,120000)}
document.addEventListener('pointerdown',touch);document.addEventListener('keydown',touch);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&phone)reset()});
window.addEventListener('pagehide',reset);
function render(){
 touch();main.replaceChildren();say('Unlocked · Locks in two minutes of inactivity');
 const p=panel('Private files');
 action(p,'Save encrypted vault',persist);action(p,'Lock now',reset);
 if(!phone.grant){
  const pair=panel('Pair with owner');
  const current=phone;
  crypto.subtle.digest('SHA-256',unpack(phone.request)).then(bytes=>{if(phone===current)node(pair,'p','Compare · '+Array.from(new Uint8Array(bytes).slice(0,10),b=>b.toString(16).padStart(2,'0')).join(''))});
  action(pair,'Save public pairing request',()=>save('pair.cardshow',{request:phone.request}));
  const file=entry(pair,'Assignment from owner','file');
  action(pair,'Open assignment',async()=>{await receive(phone,await read(file));render();await persist()});
  return;
 }
 const g=phone.grant,items=panel(g.role+' · '+g.currency);
 node(items,'p','Valid until '+new Date(g.expires).toLocaleString('en-US'));
 for(const x of g.items)node(items,'p',x.name+' · '+(x.price/100).toFixed(2));
 const queuePanel=panel('Pending owner review · '+phone.queue.length);
 for(const r of phone.queue)node(queuePanel,'p',r.kind+' · '+(r.name||g.items.find(i=>i.id===r.product)?.name||'Unassigned')+' · '+r.state+(r.kind==='quote'?' · Cash gap '+(r.difference/100).toFixed(2):'')+' · '+r.id.slice(0,8));
 node(queuePanel,'p','Keep the newest vault after every entry. No payment is processed here.');
 const add=async entry=>{enqueue(phone,entry);render();await persist()};
 if(Date.now()<Date.parse(g.expires)){
  const sale=panel('Sell or negotiate'),selectItem=node(sale,'select');
  for(const x of g.items)node(selectItem,'option',x.name+' · '+(x.price/100).toFixed(2)).value=x.id;
  node(selectItem,'option','Not allocated · draft only').value='unassigned';
  action(sale,'Record cash received',()=>add({kind:'cash',product:selectItem.value}));
  const credit=entry(sale,'Trade credit offered','number');
  action(sale,'Quote cash difference',()=>add({kind:'quote',product:selectItem.value,credit:Math.round(Number(credit.value)*100)}));
  const buy=panel('Buy sealed ETBs'),name=entry(buy,'Product / set'),qty=entry(buy,'Quantity','number'),cost=entry(buy,'Total paid in cash','number');
  action(buy,'Queue purchase',()=>add({kind:'buy',name:name.value,qty:Number(qty.value),total:Math.round(Number(cost.value)*100)}));
  const photo=panel('Card photo'),label=entry(photo,'Card or variant'),pick=entry(photo,'Photo','file');
  pick.accept='image/*';
  action(photo,'Queue card photo',async()=>{
   const image=new Image(),url=URL.createObjectURL(pick.files[0]);
   try{
    image.src=url;await image.decode();
    const scale=Math.min(1,1200/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
    canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    await add({kind:'photo',name:label.value,data:canvas.toDataURL('image/jpeg',0.82).split(',')[1]});
   }finally{URL.revokeObjectURL(url)}
  });
 }
 action(items,'Export encrypted return',async()=>save('return.cardshow',await outbound(phone)));
}
if(globalThis.crypto?.subtle)reset();
