import {installBooth} from './booth.js';
// CardShow Copilot web app. No build step, no framework: fast on any shop computer.
const $app = document.getElementById('app');
const S = { pub: null, me: null, opts: null, view: null, cart: [], pay: null, discount: 0, customer: '', cat: 'all', search: '', badge: 0, cache: {} };

// ---------- tiny DOM helper ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}
// Let append() skip empty slots, so views can write cond ? node : null inline.
const nativeAppend = Element.prototype.append;
Element.prototype.append = function (...kids) { return nativeAppend.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); };
const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };

// ---------- API ----------
function saveState(message){
 const el=document.getElementById('save-state');
 if(el){el.hidden=false;el.textContent=message}
}
async function call(method, path, body) {
  const writing=method!=='GET';
  if(writing)saveState('Sending request…');
  const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin',
    keepalive: method === 'DELETE' && path === '/api/session' }).catch(e=>{saveState('Connection lost · Check status before retrying');throw Object.assign(new Error(writing?'Connection interrupted. Check the receipt before retrying.':'The local shop is offline.'),{offline:true})});
  const j = await r.json().catch(()=>{saveState('No confirmation · Check status');throw Error('Missing confirmation')});
  if(!r.ok)saveState('Request failed · Check status before retrying');
  else if(writing||path==='/api/public')document.getElementById('save-state').hidden=true;
  if (!r.ok) {
    if (r.status === 401 && S.me) { S.me = null; render(); }
    const e = new Error(j.error?.message || 'Something went wrong');
    e.code = j.error?.code; e.details = j.error?.details; e.status = r.status;
    throw e;
  }
  return j;
}
const get = (view, params) => call('GET', '/api/data/' + view + (params ? '?' + new URLSearchParams(params) : ''));
let checkoutBusy=false;
const checkoutAction=body=>call('POST','/api/checkout',body);
async function cmd(body){
  const command={commandId:'ui-'+crypto.randomUUID(),...body};
  if(!['sale.create','trade.complete'].includes(body.type))return call('POST','/api/command',command);
  if(checkoutBusy)throw Error('Checking payment status. Please wait.');
  checkoutBusy=true;
  try{
    const draft=await checkoutAction({action:'stage',command});
    const result=draft.receipt||await call('POST','/api/command',command);
    try{await checkoutAction({action:'ack',id:command.commandId});}
    catch{toast('Recorded. Check the receipt before starting another sale.','warn');}
    return result;
  }catch(error){
    recoverCheckout();
    throw error;
  }finally{checkoutBusy=false;}
}
async function recoverCheckout(){
  const host=document.getElementById('checkout-recovery');
  if(!host)return;
  const button=(label,fn)=>h('button',{class:'btn',onclick:async e=>{
    e.currentTarget.disabled=true;
    try{await fn();}catch(error){err(error);recoverCheckout();}
  }},label);
  try{
    const {draft}=await call('GET','/api/checkout');
    if(!draft||!host.isConnected){clear(host);return;}
    const {receipt,command}=draft,id=command.commandId;
    const finish=async action=>{
      await checkoutAction({action,id});S.cart=[];S.selectedTrade=null;renderShell();
    };
    clear(host).append(h('section',{class:'notice',role:'status'},
      h('strong',{},receipt?receipt.summary:'Unconfirmed checkout'),
      h('div',{},command.type+' · '+id),
      receipt?button('Acknowledge receipt',()=>finish('ack')):[
        h('p',{},'No receipt confirmed yet. Check status before taking payment.'),
        button('Check status',recoverCheckout),
        button('Retry same checkout',async()=>{
          if(confirm('Submit the same order once using its original ID?'))await call('POST','/api/command',command);
          await recoverCheckout();
        }),
        button('Cancel unrecorded order',()=>finish('cancel'))
      ]));
  }catch{clear(host).append(button('Check payment status',recoverCheckout));}
}

// ---------- formatting ----------
let moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (c) => moneyFmt.format((c || 0) / 100);
const signed = (c) => (c > 0 ? '+' : '') + money(c);
const qty = (n) => (Math.round(n * 1000) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
const toCents = (v) => { const n = Number(String(v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const time = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dateTime = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const initials = (n) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const pctTxt = (p) => (p === null || p === undefined ? '—' : p.toFixed(1) + '%');
const unitLabel = (u) => ({ liter: 'L', piece: 'pc' }[u] || u);

function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind }, msg);
  const box = document.getElementById('toasts');
  while (box.children.length >= 3) box.firstChild.remove();
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 2600);
}
function modal(title, body, { wide = false } = {}) {
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay', onclick: (e) => e.target === ov && close() },
    h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('div', { class: 'row between' }, h('h2', {}, title), h('button', { class: 'btn ghost', onclick: close, 'aria-label': 'Close' }, '✕')), body));
  document.body.append(ov);
  const first = ov.querySelector('input,select,textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return close;
}
const err = (e) => toast(e.message, 'error');
function field(label, input, hint) { return h('label', { class: 'field' }, label, input, hint ? h('span', { class: 'muted tiny' }, hint) : null); }
function select(options, value, attrs = {}) { return h('select', attrs, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l))); }
function table(cols, rows, empty = 'Nothing here yet') {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'num' : '' }, c.label)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', { class: c.num ? 'num' : '' }, c.render ? c.render(r) : r[c.key])))))));
}
function kpi(label, value, sub, cls = '') { return h('div', { class: 'card kpi ' + cls }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null); }
function pageHead(title, sub, ...actions) { return h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'row wrap' }, actions)); }
function renderMarkdown(md) {
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const box = h('div', { class: 'md' });
  let list = null;
  for (const raw of (md || '').split('\n')) {
    const line = raw.trimEnd();
    if (line.startsWith('<!--')) continue;
    const inline = (s) => { const span = h('span'); span.innerHTML = esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); return span; };
    if (line.startsWith('- ')) { if (!list) { list = h('ul'); box.append(list); } list.append(h('li', {}, inline(line.slice(2)))); continue; }
    list = null;
    if (line.startsWith('## ')) box.append(h('h2', {}, line.slice(3)));
    else if (line.startsWith('# ')) box.append(h('h1', {}, line.slice(2)));
    else if (line.trim()) box.append(h('p', {}, inline(line)));
  }
  return box;
}
const sevChip = (s) => h('span', { class: 'chip ' + (s === 'high' ? 'bad' : s === 'medium' ? 'warn' : '') }, s === 'high' ? 'High' : s === 'medium' ? 'Medium' : 'Low');
const channelChip = (c) => (c === 'agent' ? h('span', { class: 'chip info' }, '🤖 via assistant') : c === 'system' ? h('span', { class: 'chip' }, 'system') : h('span', { class: 'chip' }, 'in app'));
const KIND_LABEL = {trade_over_cap:'Trade above helper limit',card_intake_cost:'New card awaiting cost', 'sale.create': 'Sale with discount / credit', 'sale.void': 'Void a sale', 'expense.create': 'Expense', 'waste.log': 'Waste entry', 'shift.confirm': 'Confirm shift close', 'price.change': 'Price change', 'supplier.pay': 'Supplier payment', 'purchase.order': 'Purchase order', 'stock.count': 'Stock adjustment', 'product.upsert': 'Catalog change', 'settings.update': 'Rule change', 'purchase.receive': 'Delivery with payment' };

// ---------- boot ----------
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
function customerScreen(data){
  const price=new Intl.NumberFormat('en-US',{style:'currency',currency:data.currency});
  const search=h('input',{type:'search',placeholder:'Search cards and sealed products'}),grid=h('div',{class:'showcase'});
  function draw(){
    const visible=data.items.filter(x=>(x.name+' '+x.description).toLowerCase().includes(search.value.trim().toLowerCase()));
    clear(grid).append(visible.slice(0,60).map(x=>h('article',{class:'showpiece'},
      h('img',{class:'art',alt:x.name,src:x.image||'/icon.svg',loading:'lazy'}),
      h('h2',{},x.name),h('div',{class:'muted small'},x.description),h('strong',{},price.format(x.price)))));
    if(visible.length>60)grid.append(h('p',{},'Search to narrow the results.'));
  }
  search.oninput=draw;
  clear($app).append(h('main',{class:'content'},h('div',{class:'row between'},h('h1',{},'Show Case'),
    h('button',{class:'btn',onclick:async()=>{await call('DELETE','/api/session');location.reload()}},'Return to sign-in')),search,grid));
  if(data.terms){
    const t=data.terms;
    search.before(h('section',{class:'card stack'},h('h2',{},'Offer '+t.number+' · Review only'),
      h('div',{},'You give · '+t.give.join(' + ')),h('div',{},'You receive · '+t.receive.join(' + ')),
      h('strong',{},t.buyerPays===0?'No cash':(t.buyerPays>0?'You pay ':'You receive ')+price.format(Math.abs(t.buyerPays)/100))));
  }
  draw();
}
function connectionPanel(error,retry){
 const button=h('button',{class:'btn primary',onclick:async()=>{
   button.disabled=true;
   try{await retry()}finally{button.disabled=false}
 }},'Reconnect');
 return h('section',{class:'card stack reconnect',role:'alert'},
   h('h2',{},error.offline?'Shop connection lost':'Cannot load this view'),
   h('p',{},error.offline?'Check that the shop server is running on this Mac. Reconnecting only reloads the page.':error.message),
   h('div',{class:'row'},button));
}
async function boot() {
  try {
    S.pub = await call('GET', '/api/public');
    if(S.pub.customer)return customerScreen(S.pub);
    moneyFmt = new Intl.NumberFormat(S.pub.business.locale || 'en-US', { style: 'currency', currency: S.pub.business.currency });
    S.me = (await call('GET', '/api/session')).me;
    if (S.me && !differentRole()) S.opts = await get('options');
  } catch (e) { clear($app).append(connectionPanel(e,()=>location.reload())); return; }
  render();
}

function differentRole() {
  const wanted = new URLSearchParams(location.search).get('role');
  return ['owner', 'cashier'].includes(wanted) && S.me.role !== wanted && S.pub.staff.some(s => s.role === wanted);
}

async function signOut({currentTarget: button}) {
  button.disabled = true;
  button.textContent = 'Signing out…';
  try {
    const result = await call('DELETE', '/api/session');
    if (!result.ok || (await call('GET', '/api/session')).me) throw new Error('Session still active');
    // Drop all cached views, forms and in-memory data before presenting the next role.
    location.reload();
  } catch {
    button.disabled = false;
    button.textContent = 'Sign out';
    toast('Could not confirm sign-out. Please try again before switching roles.', 'error');
  }
}

function render() {
  const quickDemo=S.pub.mode==='demo' && S.pub.demo && S.pub.business.type==='TCG booth';
  if (!S.me && S.pub.setup?.needed && !quickDemo) return renderPinSetup();
  if (!S.me) return renderLogin();
  if (differentRole()) {
    clear($app).append(h('div', { class: 'login-box' }, h('div', { class: 'card stack' },
      h('h1', {}, 'Switch roles'),
      h('p', {}, 'Sign out of the current session to continue with this link.'),
      h('button', { class: 'btn primary', onclick: signOut }, 'Sign out'))));
    return;
  }
  if (!S.view) S.view = S.me.role === 'owner' ? (S.pub.binderMode==='personal'?'binder':'dashboard') : 'pos';
  renderShell();
}

// ---------- login ----------
function renderLogin() {
  const p = S.pub;
  // ?role=owner or ?role=cashier: the owner link and the register link only show the right people.
  const wanted = new URLSearchParams(location.search).get('role');
  const roleFilter = (wanted === 'owner' || wanted === 'cashier') && p.staff.some((s) => s.role === wanted) ? wanted : null;
  const demo = p.demo, quick=demo && p.business.type==='TCG booth';
  const box = h('div', { class: 'login-box' },
    h('div', { class: 'hero' }, h('img', { src: '/icon.svg', width: 52, height: 52, alt: '' }), h('h1', {}, "CardShow Copilot"),
      h('p', {}, 'Track your collection, price trades and close the show.')),
    demo && !p.lockedDemo ? h('div', { class: 'card stack' },
      h('div', { class: 'row between wrap' }, h('h2', {}, 'Switch demo booth' ), h('span', { class: 'muted small' }, 'Three fictional booths with different trading rules.')),
      h('div', { class: 'presets' }, demo.presets.map((x) => h('button', { class: 'preset' + (x.active ? ' active' : ''), 'data-preset': x.id, onclick: () => switchDemo(x.id) },
        h('span', { class: 'em' }, x.icon), h('span', {}, h('b', {}, x.name), h('span', { class: 'muted small' }, x.tagline)))))) : null,
    h('div', { class: 'card stack' },
      h('div', { class: 'row between wrap' }, h('div', {}, h('h2', {}, p.business.name), h('div', { class: 'muted small' }, p.business.type + ' · ' + p.business.currency + (p.business.address ? ' · ' + p.business.address : ''))), h('span', { class: 'chip brand' }, demo ? 'Demo mode' : 'Live booth')),
      h('div', { class: 'muted small' }, quick ? 'Choose a demo role to enter the booth.' : roleFilter === 'owner' ? 'Owner sign-in: tap your name and enter your PIN.' : roleFilter === 'cashier' ? 'Helper sign-in: tap your name and enter your PIN.' : 'Who is working? Tap your name and enter your PIN.'),
      h('div', { class: 'people' }, p.staff.filter((s) => !roleFilter || s.role === roleFilter).map((s) => {
        const pin = demo?.pins.find((x) => x.staffId === s.id)?.pin;
        const noPin = !quick && s.pinSet === false;
        return h('button', { class: 'person' + (noPin ? ' no-pin' : ''), 'data-staff': s.id, disabled: noPin, title: noPin ? 'No PIN yet: the owner sets it in Settings → Team' : '', onclick: async()=>{if(!quick)return pinPrompt(s);try{await call('POST','/api/session',{staffId:s.id,demo:true});S.view=null;await boot()}catch(e){err(e)}} },
          h('div', { class: 'row' }, h('div', { class: 'avatar ' + s.role }, initials(s.name)), h('div', {}, h('b', {}, s.name), h('div', { class: 'muted small' }, s.role === 'owner' ? 'Owner' : 'Helper'))),
          pin ? h('span', { class: 'chip' }, 'Demo PIN ' + pin) : noPin ? h('span', { class: 'chip warn' }, 'No PIN yet — ask the owner') : null);
      }))));
  clear($app).append(h('div', { class: 'login' }, box));
}

// ---------- first visit: the owner chooses the PINs, right here in the browser ----------
// The PINs typed here go straight to this computer's shop server and are stored only as salted hashes. They never pass
// through an assistant, a chat or a file, and this screen disappears for good once the owner PIN is set.
function renderPinSetup() {
  const p = S.pub;
  const owner = p.staff.find((s) => s.role === 'owner');
  const cashiers = p.staff.filter((s) => s.role === 'cashier');
  const pinInput = (attrs) => h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: 8, pattern: '[0-9]*', placeholder: '4–8 digits', ...attrs });
  const ownerPin = pinInput({ id: 'setup-owner-pin', 'aria-label': 'Your owner PIN' });
  const ownerPin2 = pinInput({ id: 'setup-owner-pin2', 'aria-label': 'Repeat your owner PIN' });
  const cashierInputs = cashiers.map((c) => [c, pinInput({ 'data-cashier': c.id, 'aria-label': 'PIN for ' + c.name, placeholder: 'Optional · 4–8 digits' })]);
  const msg = h('div', { class: 'small', role: 'alert' });
  const btn = h('button', { class: 'btn primary', id: 'setup-save', type: 'submit' }, '🔒 Save PINs and open my shop');
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    msg.textContent = ''; msg.style.color = 'var(--bad)';
    const op = ownerPin.value.trim();
    if (!/^\d{4,8}$/.test(op)) return (msg.textContent = 'Your PIN must be 4 to 8 digits.');
    if (op !== ownerPin2.value.trim()) return (msg.textContent = 'The two owner PINs do not match.');
    const cashierPins = {};
    for (const [c, input] of cashierInputs) {
      const v = input.value.trim();
      if (!v) continue;
      if (!/^\d{4,8}$/.test(v)) return (msg.textContent = c.name + ': a PIN must be 4 to 8 digits.');
      if (v === op) return (msg.textContent = c.name + ' cannot use the owner PIN.');
      cashierPins[c.id] = v;
    }
    btn.disabled = true;
    try {
      const r = await call('POST', '/api/setup', { ownerPin: op, cashierPins });
      S.me = r.me; S.pub.setup = { needed: false };
      S.pub = await call('GET', '/api/public');
      S.opts = await get('options'); S.view = null;
      render();
      toast('PINs saved. Welcome to your shop, ' + owner.name.split(' ')[0] + '!');
    } catch (e) { msg.textContent = e.message + (e.details ? ' ' + e.details.map((d) => d.message).join(' · ') : ''); btn.disabled = false; if (e.code === 'setup_locked') { await boot(); } }
  } },
    h('div', { class: 'stack' }, h('h2', {}, 'Set your Owner PIN'), h('div', { class: 'muted small' }, owner.name + ', choose the PIN you will use to sign in, approve orders and price changes, and restore backups. Only you know it: your assistant never sees it and it is not saved in any file.'),
      h('div', { class: 'row wrap' }, field('Owner PIN', ownerPin), field('Repeat it', ownerPin2))),
    cashiers.length ? h('div', { class: 'stack' }, h('h2', {}, 'Helper PINs'), h('div', { class: 'muted small' }, 'Optional now. Tell each helper their PIN in person. You can set or reset them any time in Settings → Team.'),
      h('div', { class: 'row wrap' }, cashierInputs.map(([c, input]) => field(c.name, input)))) : null,
    msg, btn,
    h('div', { class: 'muted tiny' }, 'This setup runs once. As soon as your PIN is saved it locks for good; a forgotten owner PIN is reset from a terminal on this computer with: npm run reopen-pin-setup'));
  const box = h('div', { class: 'login-box' },
    h('div', { class: 'hero' }, h('img', { src: '/icon.svg', width: 52, height: 52, alt: '' }), h('h1', {}, 'Welcome to ' + p.business.name), h('p', {}, 'Your shop is ready. One last step before you open the register: choose the PINs.')),
    h('div', { class: 'card stack setup-card' }, form));
  clear($app).append(h('div', { class: 'login' }, box));
  ownerPin.focus();
}

async function switchDemo(id) {
  try {
    clear($app).append(h('div', { class: 'boot' }, 'Opening the demo booth…'));
    await call('POST', '/api/demo/switch', { preset: id });
    S.me = null; S.view = null; S.cart = []; S.pay = null; S.editCard=null; S.selectedTrade=null;
    await boot();
    toast('Now showing ' + S.pub.business.name);
  } catch (e) { err(e); boot(); }
}

function pinPrompt(staff) {
  let pin = '';
  const dots = h('div', { class: 'pin-dots' });
  const msg = h('div', { class: 'muted small', style: { textAlign: 'center' } }, 'Enter your PIN');
  const draw = () => { clear(dots); for (let i = 0; i < Math.max(4, pin.length); i++) dots.append(h('span', { class: i < pin.length ? 'on' : '' })); };
  const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 8, 'aria-label': 'PIN', style: { position: 'absolute', opacity: 0, width: '1px' }, oninput: (e) => { pin = e.target.value.replace(/\D/g, ''); draw(); if (pin.length >= 4) tryLogin(); } });
  let busy = false;
  const tryLogin = async () => {
    if (busy || pin.length < 4) return;
    busy = true;
    try {
      const r = await call('POST', '/api/session', { staffId: staff.id, pin });
      S.me = r.me; S.opts = await get('options'); S.view = null;
      close(); render();
      toast('Welcome, ' + staff.name.split(' ')[0]);
    } catch (e) { msg.textContent = e.message; msg.style.color = 'var(--bad)'; pin = ''; input.value = ''; draw(); }
    busy = false;
  };
  const press = (d) => { if (d === '⌫') pin = pin.slice(0, -1); else if (d === 'OK') return tryLogin(); else if (pin.length < 8) pin += d; input.value = pin; draw(); if (pin.length === 4 && d !== '⌫') tryLogin(); };
  const pad = h('div', { class: 'pinpad' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((d) => h('button', { onclick: () => press(d), 'data-key': d }, d)));
  draw();
  const close = modal('Hi, ' + staff.name.split(' ')[0], h('div', {}, input, dots, msg, pad));
}

// ---------- shell ----------
const OWNER_NAV = [['dashboard','◫','Dashboard'],['showcase','▦','Show Case'],['storeActivity','↻','Store activity'],['intake','＋','Add card (photo)'],['pos','▤','Booth POS'],['trade','⇄','Trade desk'],['shows','◩','Shows & P&L'],['shift','◷','My shift'],['suppliers','◇','Buys & suppliers'],['expenses','−','Expenses'],['approvals','✓','Approvals'],['ledger','◧','Business results'],['insights','↗','Margins & leaks'],['audit','≡','Audit log'],['settings','⚙','Settings & rules']];
const CASHIER_NAV = [['pos','▤','Booth POS'],['showcase','▦','Show Case'],['trade','⇄','Trade desk'],['shift','◷','My show shift'],['rules','≡','Booth rules']];

async function refreshBadge() {
  if (S.me?.role !== 'owner') return;
  try { S.badge = (await get('approvals')).length; const b = document.querySelector('[data-nav="approvals"] .badge'); if (b) { b.textContent = S.badge; b.style.display = S.badge ? '' : 'none'; } } catch {}
}

function renderShell() {
  clear(document.getElementById('toasts'));
  const owner = S.me.role === 'owner';
  const nav = [...(owner ? OWNER_NAV : CASHIER_NAV)];
  if(owner){
    if(S.pub.binderMode==='personal'){
      nav.length=0;
      nav.push(['approvals','✓','Approvals'],['settings','⚙','Settings']);
    }
    nav.unshift(['binder','▧','My Binder']);
  }
  if(S.pub.copilot||(S.pub.lockedDemo&&S.pub.business.name==='Kanto Vault Collectibles'))nav.splice(1,0,['copilot','✦','Copilot']);
  const content = h('div', { class: 'content', id: 'content' });
  const go = (v) => { S.view = v; renderShell(); };
  const top = h('div', { class: 'top' },
    h('div', { class: 'grow' }, h('div', { class: 'biz' }, S.pub.business.name), h('div', { class: 'muted small' }, S.pub.business.type + ' · ' + (S.pub.mode === 'demo' ? 'Demo' : new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })))),
    S.pub.demo && !S.pub.lockedDemo && owner ? select(S.pub.demo.presets.map((x) => [x.id, x.icon + ' ' + x.name]), S.pub.demo.active, { 'aria-label': 'Switch demo booth', style: { width: 'auto' }, id: 'demo-switch', onchange: (e) => switchDemo(e.target.value) }) : null,
    h('span', { class: 'chip ' + (owner ? 'brand' : 'info') }, (owner ? 'Owner · ' : 'Helper · ') + S.me.name),
    h('button', { class: 'btn', onclick: signOut }, 'Sign out'));
  let layout;
  if (owner) {
    layout = h('div', { class: 'shell' },
      h('nav', { class: 'side' }, h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), h('span', {}, "CardShow Copilot")),
        nav.map(([id, ic, label]) => h('button', { class: 'nav' + (S.view === id ? ' active' : ''), 'data-nav': id, onclick: () => go(id) }, h('span', {}, ic), label, id === 'approvals' ? h('span', { class: 'badge', style: { display: S.badge ? '' : 'none' } }, S.badge) : null)),
        h('div', { class: 'foot' }, 'Local inventory · Private workspace')),
      h('main', { class: 'main' }, top, content));
  } else {
    layout = h('div', { class: 'shell cashier' }, h('main', { class: 'main' }, top,
      h('div', { class: 'tabs' }, nav.map(([id, ic, label]) => h('button', { class: 'tab' + (S.view === id ? ' active' : ''), 'data-nav': id, onclick: () => go(id) }, ic + ' ' + label))), content));
  }
  clear($app).append(layout);
  content.before(h('div',{id:'checkout-recovery'}));
  recoverCheckout();
  const view = VIEWS[S.view] || VIEWS.register;
  content.append(h('div', { class: 'muted' }, 'Loading…'));
  Promise.resolve(view(content)).catch((e) => { clear(content).append(connectionPanel(e,()=>location.reload())); });
  refreshBadge();
}
const rerender = () => renderShell();

// ---------- views ----------
const VIEWS = {};

VIEWS.dashboard = async (el) => {
  const d = await get('dashboard');
  const t = d.today;
  const drawer = d.openShifts.reduce((a, s) => a + (s.expectedCashCents || 0), 0);
  const maxMethod = Math.max(1, ...t.byPaymentMethod.map((m) => m.totalCents));
  clear(el).append(
    pageHead('Good ' + (new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening') + ', ' + S.me.name.split(' ')[0], 'Here is how ' + d.business.name + ' is doing today.',
      h('button', { class: 'btn primary', onclick: () => { S.view = 'register'; rerender(); } }, '🧾 Open register')),
    h('div', { class: 'kpis' },
      kpi("Today's sales", money(t.sales.grossCents), t.sales.tickets + ' tickets · avg ' + money(t.sales.averageTicketCents)),
      kpi('Gross profit today', money(t.margin.grossCents), pctTxt(t.margin.marginPct) + ' margin'),
      kpi('Cash in drawers now', money(drawer), d.openShifts.length + ' open shift' + (d.openShifts.length === 1 ? '' : 's')),
      kpi('Waiting for you', String(d.pendingApprovals), 'approval request' + (d.pendingApprovals === 1 ? '' : 's'), d.pendingApprovals ? 'alert' : ''),
      kpi('Supplier notes overdue', money(d.payables.overdueCents), d.payables.overdueNotes + ' note(s) · ' + money(d.payables.outstandingCents) + ' owed in total', d.payables.overdueNotes ? 'danger' : ''),
      kpi('Money leaking (14 days)', money(d.estimatedLossCents), 'estimated from ' + d.leaks.length + ' finding(s)', d.estimatedLossCents ? 'alert' : '')),
    h('div', { class: 'grid cols-2', style: { marginTop: '18px' } },
      h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h2', {}, 'Where you are losing money'), h('button', { class: 'btn ghost small', onclick: () => { S.view = 'insights'; rerender(); } }, 'See all →')),
        d.leaks.length ? d.leaks.map(leakCard) : h('div', { class: 'empty' }, 'No leaks found. Nice work!')),
      h('div', { class: 'stack' },
        h('div', { class: 'card stack' }, h('h2', {}, 'Today by payment method'),
          t.byPaymentMethod.length ? t.byPaymentMethod.map((m) => h('div', { class: 'stack', style: { gap: '4px' } }, h('div', { class: 'row between small' }, h('span', {}, m.method), h('b', {}, money(m.totalCents))), h('div', { class: 'bar' }, h('i', { style: { width: (m.totalCents / maxMethod) * 100 + '%' } })))) : h('div', { class: 'muted' }, 'No sales yet today.')),
        h('div', { class: 'card stack' }, h('h2', {}, 'Open shifts'),
          d.openShifts.length ? table([{ label: 'Helper', key: 'cashier' }, { label: 'Since', render: (s) => time(s.openedAt) }, { label: 'Tickets', key: 'tickets', num: true }, { label: 'Expected cash', num: true, render: (s) => money(s.expectedCashCents) }, { label: '', render: (s) => s.status === 'pending_review' ? h('span', { class: 'chip warn' }, 'Waiting for you') : h('span', { class: 'chip good' }, 'Open') }], d.openShifts) : h('div', { class: 'muted' }, 'No open shifts.')),
        h('div', { class: 'card stack' }, h('h2', {}, 'Running low'),
          d.lowStock.length ? table([{ label: 'Product', key: 'name' }, { label: 'In stock', num: true, render: (p) => qty(p.stock) + ' ' + unitLabel(p.unit) }, { label: 'Days left', num: true, render: (p) => (p.daysOfCover ?? '—') }], d.lowStock) : h('div', { class: 'muted' }, 'Stock looks healthy.')))));
};

function leakCard(l) {
  return h('div', { class: 'leak ' + l.severity },
    h('div', { class: 'row between' }, h('b', {}, l.title), l.impactCents ? h('span', { class: 'amt' }, money(l.impactCents)) : sevChip(l.severity)),
    h('div', { class: 'small muted' }, l.detail), h('div', { class: 'small', style: { marginTop: '4px' } }, '👉 ' + l.action));
}

// ---------- register ----------
VIEWS.register = async (el) => {
  const [catalog, shift, customers] = await Promise.all([get('catalog'), get('my-shift'), get('customers')]);
  S.cache.catalog = catalog;
  const opts = S.opts;
  if (!S.pay) S.pay = opts.paymentMethods[0].id;
  clear(el);
  if (!shift.open) { el.append(openShiftPanel(shift)); return; }
  const grid = h('div', { class: 'products' });
  const drawGrid = () => {
    clear(grid);
    const q = S.search.toLowerCase();
    const items = catalog.filter((p) => (S.cat === 'all' || p.categoryId === S.cat) && (!q || p.name.toLowerCase().includes(q)));
    if (!items.length) grid.append(h('div', { class: 'empty' }, 'No products match.'));
    for (const p of items) grid.append(h('button', { class: 'product' + (p.outOfStock ? ' out' : ''), 'data-product': p.id, onclick: () => !p.outOfStock && addToCart(p) },
      h('div', { class: 'small muted' }, p.category), h('b', {}, p.name), h('div', { class: 'price' }, money(p.priceCents) + ' / ' + unitLabel(p.unit)),
      h('div', { class: 'tiny ' + (p.low ? '' : 'muted'), style: p.low ? { color: 'var(--warn)', fontWeight: 600 } : {} }, p.outOfStock ? 'Out of stock' : qty(p.stock) + ' ' + unitLabel(p.unit) + ' in stock' + (p.low ? ' · low' : ''))));
  };
  const cats = h('div', { class: 'cats' }, [['all', 'All']].concat(opts.categories.map((c) => [c.id, c.name])).map(([id, name]) => h('span', { class: 'chip' + (S.cat === id ? ' sel' : ''), onclick: (e) => { S.cat = id; cats.querySelectorAll('.chip').forEach((c) => c.classList.remove('sel')); e.target.classList.add('sel'); drawGrid(); } }, name)));
  const search = h('input', { placeholder: 'Search products…', value: S.search, oninput: (e) => { S.search = e.target.value; drawGrid(); } });
  const cart = h('div', { class: 'card cart stack' });
  const drawCart = () => drawCartPanel(cart, customers, drawCart);
  drawGrid(); drawCart();
  const salesBox = h('div', { class: 'card stack', style: { marginTop: '18px' } });
  el.append(pageHead('Register', 'Shift open since ' + time(shift.openedAt) + ' · ' + shift.tickets + ' tickets so far'),
    h('div', { class: 'pos' }, h('div', {}, h('div', { class: 'row', style: { marginBottom: '12px' } }, search), cats, grid, salesBox), cart));
  drawTodaySales(salesBox);
  function addToCart(p) {
    const units = p.sellUnits.length ? p.sellUnits : [p.unit];
    let unit = p.unit;
    const whole = ['piece', 'bunch', 'box', 'pack'].includes(unit);
    const input = h('input', { type: 'number', step: whole ? '1' : '0.01', min: '0', value: whole ? '1' : '', placeholder: 'Quantity', id: 'qty-input' });
    const preview = h('div', { class: 'total-line big' });
    const conv = { kg: 1000, g: 1, lb: 453.59237, liter: 1000, ml: 1 };
    const upd = () => { const q = Number(input.value) || 0; const base = unit === p.unit ? q : (q * (conv[unit] || 1)) / (conv[p.unit] || 1); preview.textContent = money(Math.round(base * p.priceCents)); };
    const unitSel = units.length > 1 ? select(units.map((u) => [u, unitLabel(u)]), unit, { onchange: (e) => { unit = e.target.value; upd(); } }) : null;
    const quick = whole ? [1, 2, 3, 6, 12] : unit === 'lb' ? [0.5, 1, 1.5, 2, 3] : [0.25, 0.5, 1, 1.5, 2];
    const add = () => { const q = Number(input.value); if (!(q > 0)) return toast('Enter a quantity', 'warn'); S.cart.push({ productId: p.id, name: p.name, qty: q, unit, priceCents: p.priceCents, baseUnit: p.unit, estCents: Math.round((unit === p.unit ? q : (q * (conv[unit] || 1)) / (conv[p.unit] || 1)) * p.priceCents) }); close(); drawCart(); };
    input.addEventListener('input', upd);
    input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
    upd();
    const close = modal(p.name, h('div', { class: 'stack' },
      h('div', { class: 'muted' }, money(p.priceCents) + ' per ' + unitLabel(p.unit) + ' · ' + qty(p.stock) + ' ' + unitLabel(p.unit) + ' in stock'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, input), unitSel),
      h('div', { class: 'row wrap' }, quick.map((q) => h('button', { class: 'btn', onclick: () => { input.value = q; upd(); } }, qty(q) + ' ' + unitLabel(unit)))),
      preview, h('button', { class: 'btn primary big block', id: 'add-to-cart', onclick: add }, 'Add to sale')));
  }
};

function drawCartPanel(cart, customers, redraw) {
  const opts = S.opts;
  clear(cart);
  const sub = S.cart.reduce((a, l) => a + l.estCents, 0);
  const disc = Math.round((sub * (Number(S.discount) || 0)) / 100);
  const total = sub - disc;
  const method = opts.paymentMethods.find((m) => m.id === S.pay) || opts.paymentMethods[0];
  const cashIn = h('input', { type: 'number', step: '0.01', placeholder: 'Cash received (optional)', id: 'cash-received' });
  const change = h('div', { class: 'muted small' });
  cashIn.addEventListener('input', () => { const c = toCents(cashIn.value); change.textContent = c >= total ? 'Change: ' + money(c - total) : ''; });
  cart.append(h('div', { class: 'row between' }, h('h2', {}, 'Current sale'), S.cart.length ? h('button', { class: 'btn ghost small', onclick: () => { S.cart = []; S.discount = 0; redraw(); } }, 'Clear') : null));
  if (!S.cart.length) cart.append(h('div', { class: 'empty' }, 'Tap a product to start a sale.'));
  S.cart.forEach((l, i) => cart.append(h('div', { class: 'cart-line' }, h('div', {}, h('b', {}, l.name), h('div', { class: 'muted small' }, qty(l.qty) + ' ' + unitLabel(l.unit) + ' × ' + money(l.priceCents) + '/' + unitLabel(l.baseUnit))), h('b', {}, money(l.estCents)), h('button', { class: 'btn ghost', 'aria-label': 'Remove', onclick: () => { S.cart.splice(i, 1); redraw(); } }, '✕'))));
  const maxDisc = S.me.role === 'owner' ? 100 : opts.cashierLimits.maxDiscountPct;
  cart.append(
    h('div', { class: 'row' }, h('span', { class: 'small grow' }, 'Discount %'), h('input', { type: 'number', min: 0, max: 100, step: 1, value: S.discount || '', style: { width: '90px' }, id: 'discount', onchange: (e) => { S.discount = Number(e.target.value) || 0; redraw(); } })),
    S.me.role !== 'owner' && S.discount > maxDisc ? h('div', { class: 'notice small' }, 'Above your ' + maxDisc + '% limit: the owner will be asked to approve.') : null,
    h('div', { class: 'total-line' }, h('span', {}, 'Subtotal'), h('span', {}, money(sub))),
    disc ? h('div', { class: 'total-line' }, h('span', {}, 'Discount'), h('span', {}, '−' + money(disc))) : null,
    h('div', { class: 'total-line big' }, h('span', {}, 'Total'), h('span', { id: 'cart-total' }, money(total))),
    h('div', { class: 'pay-methods' }, opts.paymentMethods.map((m) => h('button', { class: 'btn' + (m.id === S.pay ? ' sel' : ''), 'data-pay': m.id, onclick: () => { S.pay = m.id; redraw(); } }, m.label))),
    method.kind === 'cash' ? h('div', { class: 'stack', style: { gap: '4px' } }, cashIn, change) : null,
    method.kind === 'store_credit' ? h('div', { class: 'row' }, select([['', 'Choose customer…']].concat(customers.map((c) => [c.id, c.name + ' (owes ' + money(c.owedCents) + ')'])), S.customer, { onchange: (e) => (S.customer = e.target.value) }), h('button', { class: 'btn', onclick: () => newCustomer(customers, redraw) }, '+ New')) : null,
    h('button', { class: 'btn primary big block', id: 'charge', disabled: !S.cart.length, onclick: async (e) => {
      e.target.disabled = true;
      try {
        const body = { type: 'sale.create', lines: S.cart.map((l) => ({ productId: l.productId, qty: l.qty, unit: l.unit })), paymentMethod: method.id };
        if (S.discount) body.discountPct = Number(S.discount);
        const c = toCents(cashIn.value); if (method.kind === 'cash' && c > 0) body.cashReceivedCents = c;
        if (method.kind === 'store_credit') body.customerId = S.customer;
        const r = await cmd(body);
        S.cart = []; S.discount = 0;
        if (r.status === 'pending_approval') modal('Sent to the owner', h('div', { class: 'stack' }, h('div', { class: 'notice info' }, r.reason), h('div', {}, 'The sale will be recorded as soon as the owner approves it.')));
        else modal('Sale ' + r.result.number, h('div', { class: 'stack' }, h('div', { class: 'total-line big' }, h('span', {}, 'Total'), h('span', {}, money(r.result.totalCents))),
          r.result.changeCents !== null ? h('div', { class: 'total-line big', style: { color: 'var(--good)' } }, h('span', {}, 'Change'), h('span', { id: 'change-due' }, money(r.result.changeCents))) : null,
          h('div', { class: 'muted small' }, r.result.lines.map((l) => qty(l.qty) + ' ' + unitLabel(l.unit) + ' ' + l.name).join(' · '))));
        rerender();
      } catch (x) { err(x); e.target.disabled = false; }
    } }, 'Charge ' + money(total)));
}

function newCustomer(customers, redraw) {
  const name = h('input', { placeholder: 'Customer name' });
  const close = modal('New store-credit customer', h('div', { class: 'stack' }, field('Name', name), h('button', { class: 'btn primary', onclick: async () => {
    try { const r = await cmd({ type: 'customer.create', name: name.value }); customers.push({ id: r.result.customerId, name: r.result.name, owedCents: 0 }); S.customer = r.result.customerId; close(); redraw(); } catch (e) { err(e); }
  } }, 'Add customer')));
}

async function drawTodaySales(box) {
  const sales = await get('sales');
  clear(box).append(h('div', { class: 'row between' }, h('h2', {}, S.me.role === 'owner' ? "Today's sales" : 'My sales today'), h('span', { class: 'muted small' }, sales.length + ' tickets')),
    table([{ label: 'Ticket', render: (s) => h('span', {}, s.number, s.voided ? h('span', { class: 'chip bad', style: { marginLeft: '6px' } }, 'voided') : null) }, { label: 'Time', render: (s) => time(s.at) },
      { label: 'Items', render: (s) => h('span', { class: 'small' }, s.lines.map((l) => qty(l.qty) + ' ' + unitLabel(l.unit) + ' ' + l.name).join(', ')) }, { label: 'Paid', render: (s) => s.paymentMethod },
      { label: 'Total', num: true, render: (s) => money(s.totalCents) }, { label: '', render: (s) => s.voided ? '' : h('button', { class: 'btn small danger', onclick: () => voidSale(s) }, 'Void') }], sales.slice(0, 25), 'No sales yet today.'));
}

function voidSale(s) {
  const reason = h('input', { placeholder: 'Why? (e.g. wrong weight entered)' });
  const close = modal('Void ' + s.number + ' · ' + money(s.totalCents), h('div', { class: 'stack' }, S.me.role !== 'owner' ? h('div', { class: 'notice info small' }, 'Your shop rules decide whether this needs the owner. Stock goes back automatically.') : null, field('Reason', reason),
    h('button', { class: 'btn danger', onclick: async () => {
      try { const r = await cmd({ type: 'sale.void', saleId: s.id, reason: reason.value }); close(); toast(r.status === 'pending_approval' ? 'Void request sent to the owner' : 'Sale voided'); rerender(); } catch (e) { err(e); }
    } }, 'Void sale')));
}

function openShiftPanel(shift) {
  const fl = h('input', { type: 'number', step: '0.01', value: (S.opts.shift.startingFloatCents / 100).toFixed(2), id: 'float' });
  return h('div', { class: 'card stack', style: { maxWidth: '520px', margin: '30px auto' } },
    h('h1', {}, shift.status === 'pending_review' ? 'Your count is with the owner' : 'Open your shift'),
    shift.status === 'pending_review' ? h('div', { class: 'notice' }, 'Your last close is waiting for the owner. You can start selling again once it is reviewed.') :
    h('div', { class: 'stack' }, h('div', { class: 'muted' }, 'Count the starting cash in the drawer. The shop rule is ' + money(S.opts.shift.startingFloatCents) + '.'), field('Starting cash in drawer', fl),
      h('button', { class: 'btn primary big', id: 'open-shift', onclick: async () => { try { await cmd({ type: 'shift.open', floatCents: toCents(fl.value) }); toast('Shift open. Good selling!'); rerender(); } catch (e) { err(e); } } }, 'Open shift')));
}

// ---------- shift ----------
VIEWS.shift = async (el) => {
  const owner = S.me.role === 'owner';
  const [mine, list] = await Promise.all([get('my-shift'), owner ? get('shifts') : Promise.resolve(null)]);
  clear(el).append(pageHead(owner ? 'Show shifts' : 'My shift', S.opts.shift.blindCount ? 'Count the drawer before checking the expected amount.' : ''));
  const card = h('div', { class: 'card stack', style: { maxWidth: '640px' } });
  if (!mine.open && mine.status !== 'pending_review') card.append(openShiftPanel(mine));
  else if (mine.status === 'pending_review') card.append(h('h2', {}, 'Count submitted'), h('div', { class: 'notice' }, 'The owner is reviewing your close.'));
  else {
    const counted = h('input', { type: 'number', step: '0.01', placeholder: '0.00', id: 'counted' });
    const note = h('textarea', { rows: 2, placeholder: 'Only needed if the count does not match', id: 'close-note' });
    const noteWrap = h('div', { style: { display: 'none' } }, field('Note for the owner', note));
    card.append(h('div', { class: 'row between' }, h('h2', {}, 'Shift open since ' + time(mine.openedAt)), h('span', { class: 'chip good' }, 'Open')),
      h('dl', { class: 'kv' }, h('dt', {}, 'Starting cash'), h('dd', {}, money(mine.openingFloatCents)), h('dt', {}, 'Tickets'), h('dd', {}, mine.tickets), h('dt', {}, 'Voids'), h('dd', {}, mine.voids),
        mine.nonCash.flatMap((n) => [h('dt', {}, n.method), h('dd', {}, money(n.totalCents) + ' (' + n.tickets + ')')]),
        mine.expectedCashCents !== undefined ? [h('dt', {}, 'Expected cash'), h('dd', {}, money(mine.expectedCashCents))] : []),
      h('h3', {}, 'Close shift'), field('Cash counted in the drawer', counted, 'Count every bill and coin, including the starting cash.'), noteWrap,
      h('button', { class: 'btn primary big', id: 'close-shift', onclick: async () => {
        try {
          const r = await cmd({ type: 'shift.close', countedCents: toCents(counted.value), note: note.value || undefined });
          const res = r.result;
          modal(res.status === 'closed' ? 'Shift closed' : 'Sent for review', h('div', { class: 'stack' }, h('div', {}, res.message || (res.status === 'closed' ? 'Shift closed and locked.' : 'Waiting for the owner.')),
            res.expectedCents !== undefined ? h('dl', { class: 'kv' }, h('dt', {}, 'Counted'), h('dd', {}, money(res.countedCents)), h('dt', {}, 'Expected'), h('dd', {}, money(res.expectedCents)), h('dt', {}, 'Difference'), h('dd', { style: { color: res.discrepancyCents < 0 ? 'var(--bad)' : 'inherit' } }, signed(res.discrepancyCents))) : null));
          rerender();
        } catch (e) { if (e.code === 'recount_or_note') { noteWrap.style.display = ''; toast(e.message, 'warn'); } else err(e); }
      } }, 'Close shift'));
  }
  el.append(card);
  if (owner) el.append(h('div', { class: 'card stack', style: { marginTop: '18px' } }, h('h2', {}, 'Shift history'),
    table([{ label: 'Date', key: 'local_date' }, { label: 'Helper', key: 'cashier' }, { label: 'Tickets', key: 'tickets', num: true }, { label: 'Sales', num: true, render: (s) => money(s.salesCents) },
      { label: 'Expected', num: true, render: (s) => money(s.expected_now_cents) }, { label: 'Counted', num: true, render: (s) => (s.counted_cents === null ? '—' : money(s.counted_cents)) },
      { label: 'Difference', num: true, render: (s) => (s.discrepancy_cents === null ? '—' : h('b', { style: { color: s.discrepancy_cents < 0 ? 'var(--bad)' : s.discrepancy_cents > 0 ? 'var(--warn)' : 'var(--good)' } }, signed(s.discrepancy_cents))) },
      { label: 'Status', render: (s) => s.status === 'closed' ? h('span', { class: 'locked' }, '🔒 Closed · locked') : s.status === 'open' ? h('span', { class: 'chip good' }, 'Open') : h('span', { class: 'chip warn' }, 'Needs review') },
      { label: 'Note', render: (s) => h('span', { class: 'small muted' }, s.close_note || '') }], list)));
};

// ---------- inventory & waste ----------
function wasteForm(catalog, done) {
  const opts = S.opts;
  const prod = select(catalog.map((p) => [p.id, p.name + ' (' + qty(p.stock) + ' ' + unitLabel(p.unit) + ')']), catalog[0]?.id, { id: 'waste-product' });
  const unitBox = h('span');
  const q = h('input', { type: 'number', step: '0.01', placeholder: 'Quantity', id: 'waste-qty' });
  const reason = select(opts.wasteReasons.map((w) => [w.id, w.label]), opts.wasteReasons[0].id, { id: 'waste-reason' });
  const note = h('input', { placeholder: 'Optional note' });
  let unitSel;
  const drawUnit = () => { const p = catalog.find((x) => x.id === prod.value); unitSel = select((p?.sellUnits?.length ? p.sellUnits : [p?.unit]).map((u) => [u, unitLabel(u)]), p?.unit); clear(unitBox).append(unitSel); };
  prod.addEventListener('change', drawUnit); drawUnit();
  return h('div', { class: 'stack' }, field('Product', prod), h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Quantity', q)), field('Unit', unitBox)), field('Reason', reason), field('Note', note),
    S.me.role !== 'owner' ? h('div', { class: 'muted small' }, 'Waste worth more than ' + money(opts.cashierLimits.maxWasteCents) + ' goes to the owner for approval.') : null,
    h('button', { class: 'btn primary', id: 'log-waste', onclick: async () => {
      try { const r = await cmd({ type: 'waste.log', productId: prod.value, qty: Number(q.value), unit: unitSel.value, reason: reason.value, note: note.value || undefined }); toast(r.status === 'pending_approval' ? 'Sent to the owner for approval' : 'Waste logged'); done(); } catch (e) { err(e); }
    } }, 'Log waste'));
}

VIEWS.waste = async (el) => {
  const [catalog, log] = await Promise.all([get('catalog'), get('waste')]);
  clear(el).append(pageHead('Log waste', 'Spoiled, damaged or trimmed product. Logging it keeps stock right and shows where money goes.'),
    h('div', { class: 'grid cols-2' }, h('div', { class: 'card' }, wasteForm(catalog, rerender)),
      h('div', { class: 'card stack' }, h('h2', {}, 'Recent waste'), table([{ label: 'When', render: (w) => dateTime(w.at) }, { label: 'Product', key: 'product' }, { label: 'Qty', num: true, render: (w) => qty(w.qty) + ' ' + unitLabel(w.unit) }, { label: 'Reason', key: 'reason' }], log.slice(0, 20)))));
};

VIEWS.inventory = async (el) => {
  const [catalog, log, shr] = await Promise.all([get('catalog'), get('waste'), get('shrinkage', { days: 7 })]);
  const owner = S.me.role === 'owner';
  const byCat = {};
  for (const p of catalog) (byCat[p.category] ||= []).push(p);
  const value = catalog.reduce((a, p) => a + (p.stockValueCents || 0), 0);
  clear(el).append(pageHead('Inventory & waste', catalog.length + ' products · stock value ' + money(value) + ' at cost',
    h('button', { class: 'btn', onclick: () => { const c = modal('Log waste', wasteForm(catalog, () => { c(); rerender(); })); } }, '🗑️ Log waste'),
    owner ? h('button', { class: 'btn', onclick: () => stockCount(catalog) }, '⚖️ Stock count') : null,
    owner ? h('button', { class: 'btn primary', onclick: () => productForm() }, '+ Product') : null));
  el.append(h('div', { class: 'kpis', style: { marginBottom: '18px' } },
    kpi('Waste this week', money(shr.totalCents), shr.byReason[0] ? 'mostly ' + shr.byReason[0].reason.toLowerCase() : ''),
    ...shr.byCategory.filter((c) => c.wasteCents > 0).slice(0, 3).map((c) => kpi(c.category + ' shrink', pctTxt(c.shrinkPct), 'expected ' + c.expectedPct + '%', c.overExpected ? 'alert' : ''))));
  for (const [cat, items] of Object.entries(byCat)) {
    el.append(h('div', { class: 'card stack', style: { marginBottom: '14px' } }, h('h2', {}, cat),
      table([{ label: 'Product', render: (p) => h('span', {}, p.name, p.belowCost ? h('span', { class: 'chip bad', style: { marginLeft: '6px' } }, 'below cost') : null) },
        { label: 'In stock', num: true, render: (p) => h('b', { style: p.low || p.outOfStock ? { color: 'var(--warn)' } : {} }, qty(p.stock) + ' ' + unitLabel(p.unit)) },
        { label: 'Min', num: true, render: (p) => qty(p.minStock) }, { label: 'Days left', num: true, render: (p) => p.daysOfCover ?? '—' },
        { label: 'Cost', num: true, render: (p) => money(p.costCents) }, { label: 'Price', num: true, render: (p) => money(p.priceCents) },
        { label: 'Margin', num: true, render: (p) => h('span', { style: { color: p.marginPct < 15 ? 'var(--bad)' : 'inherit' } }, pctTxt(p.marginPct)) },
        { label: '', render: (p) => owner ? h('button', { class: 'btn small', onclick: () => priceChange(p) }, 'Price') : '' }], items)));
  }
  el.append(h('div', { class: 'card stack' }, h('h2', {}, 'Waste log (last 7 days)'),
    table([{ label: 'When', render: (w) => dateTime(w.at) }, { label: 'Product', key: 'product' }, { label: 'Qty', num: true, render: (w) => qty(w.qty) + ' ' + unitLabel(w.unit) }, { label: 'Reason', key: 'reason' }, { label: 'By', key: 'by' }, { label: 'Cost', num: true, render: (w) => money(w.costCents) }, { label: 'Note', render: (w) => h('span', { class: 'small muted' }, w.note || '') }], log.slice(0, 40))));
};

function priceChange(p) {
  const v = h('input', { type: 'number', step: '0.01', value: (p.priceCents / 100).toFixed(2) });
  const reason = h('input', { placeholder: 'Reason (optional)' });
  const info = h('div', { class: 'muted small' }, 'Cost ' + money(p.costCents) + ' per ' + unitLabel(p.unit));
  v.addEventListener('input', () => { const c = toCents(v.value); info.textContent = 'Cost ' + money(p.costCents) + ' · new margin ' + (c > 0 ? (((c - p.costCents) / c) * 100).toFixed(1) + '%' : '—'); });
  const close = modal('Change price · ' + p.name, h('div', { class: 'stack' }, field('New price per ' + unitLabel(p.unit), v), info, field('Reason', reason),
    h('button', { class: 'btn primary', onclick: async () => { try { await cmd({ type: 'price.change', productId: p.id, newPriceCents: toCents(v.value), reason: reason.value || undefined }); close(); toast('Price updated'); rerender(); } catch (e) { err(e); } } }, 'Save price')));
}

function stockCount(catalog) {
  const prod = select(catalog.map((p) => [p.id, p.name + ' (system: ' + qty(p.stock) + ' ' + unitLabel(p.unit) + ')']), catalog[0]?.id);
  const q = h('input', { type: 'number', step: '0.01', placeholder: 'Counted quantity' });
  const note = h('input', { placeholder: 'Note' });
  const close = modal('Physical stock count', h('div', { class: 'stack' }, h('div', { class: 'muted small' }, 'Weigh or count what is really on the shelf. The difference is recorded, never hidden.'), field('Product', prod), field('Counted (in the product unit)', q), field('Note', note),
    h('button', { class: 'btn primary', onclick: async () => { try { const r = await cmd({ type: 'stock.count', productId: prod.value, countedQty: Number(q.value), note: note.value || undefined }); close(); toast(r.summary); rerender(); } catch (e) { err(e); } } }, 'Record count')));
}

function productForm() {
  const opts = S.opts;
  const name = h('input'); const cat = select(opts.categories.map((c) => [c.id, c.name]), opts.categories[0].id);
  const unit = select(opts.units.map((u) => [u, unitLabel(u)]), opts.categories[0].defaultUnit);
  cat.addEventListener('change', () => { unit.value = opts.categories.find((c) => c.id === cat.value).defaultUnit; });
  const price = h('input', { type: 'number', step: '0.01' }); const cost = h('input', { type: 'number', step: '0.01' }); const min = h('input', { type: 'number', step: '0.1', value: '0' });
  const close = modal('New product', h('div', { class: 'stack' }, field('Name', name), h('div', { class: 'row' }, field('Category', cat), field('Sold by', unit)), h('div', { class: 'row' }, field('Price', price), field('Cost', cost), field('Minimum stock', min)),
    h('button', { class: 'btn primary', onclick: async () => { try { await cmd({ type: 'product.upsert', name: name.value, categoryId: cat.value, unit: unit.value, priceCents: toCents(price.value), costCents: toCents(cost.value || 0), minStock: Number(min.value) || 0 }); close(); toast('Product added'); rerender(); } catch (e) { err(e); } } }, 'Add product')));
}

// ---------- suppliers ----------
VIEWS.suppliers = async (el) => {
  const [pay, sup, reo, pos, catalog] = await Promise.all([get('payables'), get('suppliers'), get('reorder'), get('purchase-orders'), get('catalog')]);
  const statusChip = (s) => ({ overdue: h('span', { class: 'chip bad' }, 'Overdue'), due_soon: h('span', { class: 'chip warn' }, 'Due soon'), open: h('span', { class: 'chip' }, 'Open'), paid: h('span', { class: 'chip good' }, 'Paid') }[s]);
  clear(el).append(pageHead('Buys & suppliers', sup.length + ' suppliers', h('button', { class: 'btn primary', onclick: () => receiveForm(sup, catalog) }, 'Receive supplies')),
    h('div', { class: 'kpis', style: { marginBottom: '18px' } }, kpi('Owed to suppliers', money(pay.totals.outstandingCents), pay.open.length + ' open notes'), kpi('Overdue', money(pay.totals.overdueCents), pay.totals.overdueNotes + ' note(s)', pay.totals.overdueNotes ? 'danger' : ''), kpi('Due in the next 7 days', money(pay.totals.dueNext7Cents))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Open supplier notes'),
      table([{ label: 'Supplier', key: 'supplier' }, { label: 'Note #', key: 'noteNumber' }, { label: 'Received', key: 'receivedOn' }, { label: 'Due', render: (n) => n.dueDate + (n.status === 'overdue' ? ' (' + -n.daysToDue + 'd late)' : '') },
        { label: 'Total', num: true, render: (n) => money(n.totalCents) }, { label: 'Paid', num: true, render: (n) => money(n.paidCents) }, { label: 'Balance', num: true, render: (n) => h('b', {}, money(n.balanceCents)) },
        { label: 'Status', render: (n) => statusChip(n.status) }, { label: '', render: (n) => h('button', { class: 'btn small', onclick: () => payNote(n) }, 'Pay') }], pay.open, 'All notes are paid. 🎉')),
    h('div', { class: 'card stack', style: { marginTop: '18px' } }, h('div', { class: 'row between' }, h('h2', {}, 'Suggested orders'), h('span', { class: 'muted small' }, 'Based on the last 7 days of sales, stock on hand and delivery time · target ' + reo.targetDaysOfCover + ' days')),
      reo.suggestions.length ? reo.suggestions.map((g) => h('div', { class: 'card flat stack' }, h('div', { class: 'row between' }, h('div', {}, h('b', {}, g.supplier), h('div', { class: 'muted small' }, 'Delivers in ' + g.leadTimeDays + ' day(s) · ≈' + money(g.estTotalCents))),
        g.supplierId ? h('button', { class: 'btn', onclick: async () => { try { await cmd({ type: 'purchase.order', supplierId: g.supplierId, lines: g.lines.map((l) => ({ productId: l.productId, qty: l.suggestQty })), note: 'From suggested orders' }); toast('Purchase order created'); rerender(); } catch (e) { err(e); } } }, 'Create purchase order') : null),
        table([{ label: 'Product', key: 'name' }, { label: 'Stock', num: true, render: (l) => qty(l.stock) + ' ' + unitLabel(l.unit) }, { label: 'Sells / day', num: true, render: (l) => qty(l.velocityPerDay) }, { label: 'Days left', num: true, render: (l) => l.daysOfCover ?? '—' }, { label: 'Order', num: true, render: (l) => h('b', {}, qty(l.suggestQty) + ' ' + unitLabel(l.unit)) }, { label: 'Why', render: (l) => h('span', { class: 'small muted' }, l.reason) }], g.lines))) : h('div', { class: 'empty' }, 'Nothing to order right now.')),
    h('div', { class: 'card stack', style: { marginTop: '18px' } }, h('h2', {}, 'Purchase orders'),
      table([{ label: 'Date', render: (o) => dateTime(o.at) }, { label: 'Supplier', key: 'supplier' }, { label: 'Items', render: (o) => h('span', { class: 'small' }, o.lines.map((l) => qty(l.qty) + ' ' + unitLabel(l.unit) + ' ' + l.name).join(', ')) }, { label: 'Estimate', num: true, render: (o) => money(o.est_total_cents) }, { label: 'Status', render: (o) => h('span', { class: 'chip ' + (o.status === 'received' ? 'good' : '') }, o.status) }], pos, 'No purchase orders yet.')));
};

function payNote(n) {
  const amt = h('input', { type: 'number', step: '0.01', value: (n.balanceCents / 100).toFixed(2) });
  const methods = S.opts.paymentMethods.filter((m) => m.kind !== 'store_credit');
  const m = select(methods.map((x) => [x.id, x.label]), methods.find((x) => x.kind === 'transfer')?.id || methods[0].id);
  const close = modal('Pay ' + n.supplier + ' · note ' + n.noteNumber, h('div', { class: 'stack' }, h('div', { class: 'muted' }, 'Balance ' + money(n.balanceCents) + ' · due ' + n.dueDate), field('Amount', amt, 'Partial payments are fine.'), field('Paid with', m),
    h('button', { class: 'btn primary', onclick: async () => { try { const r = await cmd({ type: 'supplier.pay', purchaseId: n.id, amountCents: toCents(amt.value), method: m.value }); close(); toast(r.summary); rerender(); } catch (e) { err(e); } } }, 'Record payment')));
}

function receiveForm(sup, catalog) {
  const s = select(sup.map((x) => [x.id, x.name]), sup[0]?.id);
  const note = h('input', { placeholder: 'Number printed on the delivery note' });
  const lines = h('div', { class: 'stack' });
  const addLine = () => {
    const prods = catalog.filter((p) => !p.supplierId || p.supplierId === s.value);
    const p = select(prods.map((x) => [x.id, x.name + ' (' + unitLabel(x.unit) + ')']), prods[0]?.id);
    const q = h('input', { type: 'number', step: '0.01', placeholder: 'Qty' });
    const c = h('input', { type: 'number', step: '0.01', placeholder: 'Line total' });
    const row = h('div', { class: 'row' }, h('div', { class: 'grow' }, p), h('div', { style: { width: '110px' } }, q), h('div', { style: { width: '130px' } }, c), h('button', { class: 'btn ghost', onclick: () => row.remove() }, '✕'));
    row.read = () => ({ productId: p.value, qty: Number(q.value), lineTotalCents: toCents(c.value) });
    lines.append(row);
  };
  s.addEventListener('change', () => { clear(lines); addLine(); });
  addLine();
  const payNow = h('input', { type: 'checkbox' });
  const close = modal('Receive a delivery', h('div', { class: 'stack' }, h('div', { class: 'row' }, field('Supplier', s), field('Note number', note)), h('div', { class: 'muted small' }, 'Product · quantity · line total from the note'), lines,
    h('button', { class: 'btn ghost', onclick: addLine }, '+ Add line'), h('label', { class: 'row small' }, payNow, 'Paid in full now'),
    h('button', { class: 'btn primary', onclick: async () => {
      try {
        const ls = [...lines.children].map((r) => r.read());
        const body = { type: 'purchase.receive', supplierId: s.value, noteNumber: note.value, lines: ls };
        if (payNow.checked) body.paidNow = { amountCents: ls.reduce((a, l) => a + l.lineTotalCents, 0), method: S.opts.paymentMethods.find((m) => m.kind === 'transfer')?.id || 'cash' };
        const r = await cmd(body); close();
        toast(r.status === 'pending_approval' ? 'Sent to the owner' : r.summary);
        for (const w of r.result?.warnings || []) toast(w, 'warn');
        rerender();
      } catch (e) { err(e); }
    } }, 'Save delivery')), { wide: true });
}

// ---------- expenses ----------
VIEWS.expenses = async (el) => {
  const owner = S.me.role === 'owner';
  const list = owner ? await get('expenses') : [];
  const opts = S.opts;
  const cat = select(opts.expenseCategories.map((c) => [c.id, c.label]), opts.expenseCategories[0].id, { id: 'expense-category' });
  const desc = h('input', { placeholder: 'What was it for?', id: 'expense-desc' });
  const amt = h('input', { type: 'number', step: '0.01', id: 'expense-amount' });
  const methods = opts.paymentMethods.filter((m) => !['store_credit','trade'].includes(m.kind) && (owner || m.kind === 'cash'));
  const m = select(methods.map((x) => [x.id, x.label]), methods[0].id);
  const form = h('div', { class: 'card stack' }, h('h2', {}, 'Record an expense'), field('Category', cat), field('Description', desc), h('div', { class: 'row' }, field('Amount', amt), field('Paid with', m)),
    !owner ? h('div', { class: 'muted small' }, 'Cash from the register. Over ' + money(opts.cashierLimits.maxExpenseCents) + ' needs the owner\'s approval.') : null,
    h('button', { class: 'btn primary', id: 'save-expense', onclick: async () => { try { const r = await cmd({ type: 'expense.create', category: cat.value, description: desc.value, amountCents: toCents(amt.value), method: m.value }); toast(r.status === 'pending_approval' ? 'Sent to the owner for approval' : 'Expense saved'); rerender(); } catch (e) { err(e); } } }, 'Save expense'));
  clear(el).append(pageHead('Expenses', owner ? 'Last 14 days' : ''), h('div', { class: 'grid cols-2' }, form,
    owner ? h('div', { class: 'card stack' }, h('h2', {}, 'Recent expenses'), table([{ label: 'When', render: (e) => dateTime(e.at) }, { label: 'Category', key: 'category' }, { label: 'Description', key: 'description' }, { label: 'By', key: 'by' }, { label: 'Amount', num: true, render: (e) => money(e.amountCents) }, { label: '', render: (e) => (e.fromRegister ? h('span', { class: 'chip' }, 'register') : '') }], list.slice(0, 30))) : null));
};

// ---------- approvals ----------
VIEWS.approvals = async (el) => {
  const [pending, history] = await Promise.all([get('approvals'), get('approvals', { status: 'all' })]);
  const decided = history.filter((a) => a.status !== 'pending').slice(0, 25);
  const fmtVal = (k, v) => (/(Cents|_cents)$/.test(k) && typeof v === 'number' ? money(v) : /Pct$/.test(k) && typeof v === 'number' ? v + '%' : typeof v === 'object' && v !== null ? (Array.isArray(v) ? v.length + ' item(s)' : JSON.stringify(v)) : String(v));
  const preview = (p) => {
    if (!p || typeof p !== 'object') return null;
    const skip = new Set(['id','show_id','approval_id','created_at','quoted_by','quoted_role','shiftId', 'saleId', 'productId', 'customerId', 'purchaseOrderId', 'at', 'lines', 'approvalId', 'number']);
    const entries = Object.entries(p).filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined && typeof v !== 'object');
    return h('dl', { class: 'kv' }, entries.slice(0, 16).flatMap(([k, v]) => [h('dt', {}, k.replace(/(Cents|_cents)$/, '').replaceAll('_',' ').replace(/([A-Z])/g, ' $1').toLowerCase()), h('dd', {}, fmtVal(k, v))]),
      Array.isArray(p.lines) ? [h('dt', {}, 'items'), h('dd', {}, p.lines.map((l) => qty(l.qty) + ' ' + unitLabel(l.unit) + ' ' + l.name).join(', '))] : []);
  };
  clear(el).append(pageHead('Approvals', 'Requests above a limit, disputed cash counts, and anything an assistant prepared. Nothing happens until you decide.'));
  if (!pending.length) el.append(h('div', { class: 'card empty' }, 'Nothing waiting. ✅'));
  for (const a of pending) {
    const note = h('input', { placeholder: 'Note (optional)' });
    el.append(h('div', { class: 'card approval', style: { marginBottom: '12px' }, 'data-approval': a.id },
      h('div', { class: 'row between wrap' }, h('div', { class: 'row wrap' }, h('h2', {}, KIND_LABEL[a.kind] || a.kind), channelChip(a.channel)), h('span', { class: 'muted small' }, a.requested_by_name + ' (' + (a.requested_role==='cashier'?'helper':a.requested_role) + ') · ' + dateTime(a.created_at))),
      h('div', { class: 'notice' }, a.reason), h('div', { class: 'small' }, h('b', {}, 'Preview: '), a.preview?.summary || ''), preview(a.preview?.result),
      h('div', { class: 'row wrap' }, h('div', { class: 'grow' }, note),
        h('button', { class: 'btn danger', 'data-decision': 'reject', onclick: () => decide(a, 'reject', note.value) }, 'Reject'),
        h('button', { class: 'btn good', 'data-decision': 'approve', onclick: () => decide(a, 'approve', note.value) }, 'Approve'))));
  }
  el.append(h('div', { class: 'card stack', style: { marginTop: '18px' } }, h('h2', {}, 'Recently decided'),
    table([{ label: 'When', render: (a) => dateTime(a.decided_at) }, { label: 'Request', render: (a) => KIND_LABEL[a.kind] || a.kind }, { label: 'From', render: (a) => h('span', {}, a.requested_by_name + ' ', channelChip(a.channel)) }, { label: 'Summary', render: (a) => h('span', { class: 'small' }, a.preview?.summary || '') }, { label: 'Decision', render: (a) => h('span', { class: 'chip ' + (a.status === 'approved' ? 'good' : 'bad') }, a.status) }], decided)));
};
async function decide(a, decision, note) {
  const extra={};
  if(decision==='approve'&&a.kind==='card_intake_cost'){
    const cost=prompt('Buy cost ($)'),price=cost&&prompt('Sticker price ($)');
    if(!price)return;
    Object.assign(extra,{buyCostCents:toCents(cost),stickerPriceCents:toCents(price)});
  }
  try { await call('POST', '/api/approvals/' + a.id, { ...extra, decision, note: note || undefined }); toast(decision === 'approve' ? 'Approved and applied' : 'Rejected'); rerender(); } catch (e) { err(e); }
}

// ---------- insights ----------
VIEWS.insights = async (el) => {
  const [lk, m, shr, disc, slow] = await Promise.all([get('leaks'), get('margin', { days: 7 }), get('shrinkage', { days: 14 }), get('discrepancies', { days: 14 }), get('slow-movers')]);
  const maxShr = Math.max(1, ...shr.byCategory.map((c) => Math.max(c.shrinkPct, c.expectedPct)));
  clear(el).append(pageHead('Margins & leaks', 'Where the money is made, and where it slips away.'),
    h('div', { class: 'kpis', style: { marginBottom: '18px' } }, kpi('Gross margin (7 days)', pctTxt(m.totals.marginPct), money(m.totals.grossCents) + ' on ' + money(m.totals.revenueCents)), kpi('Estimated leaks (14 days)', money(lk.estimatedLossCents), lk.findings.length + ' finding(s)', lk.estimatedLossCents ? 'alert' : ''), kpi('Waste (14 days)', money(shr.totalCents)), kpi('Items priced below cost', String(lk.findings.filter((f) => f.kind === 'below_cost').length), 'now, at current cost', lk.findings.some((f) => f.kind === 'below_cost') ? 'danger' : '')),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Leak finder'), lk.findings.length ? lk.findings.map(leakCard) : h('div', { class: 'empty' }, 'No leaks found.')),
      h('div', { class: 'stack' },
        h('div', { class: 'card stack' }, h('h2', {}, 'Margin by category (7 days)'), table([{ label: 'Category', key: 'name' }, { label: 'Sales', num: true, render: (r) => money(r.revenueCents) }, { label: 'Profit', num: true, render: (r) => money(r.grossCents) }, { label: 'Margin', num: true, render: (r) => pctTxt(r.marginPct) }], m.byCategory)),
        h('div', { class: 'card stack' }, h('h2', {}, 'Waste vs. expected (14 days)'), shr.byCategory.map((c) => h('div', { class: 'stack', style: { gap: '4px' } }, h('div', { class: 'row between small' }, h('span', {}, c.category), h('span', {}, pctTxt(c.shrinkPct) + ' (expected ' + c.expectedPct + '%) · ' + money(c.wasteCents))), h('div', { class: 'bar ' + (c.overExpected ? 'bad' : '') }, h('i', { style: { width: (c.shrinkPct / maxShr) * 100 + '%' } }))))))),
    h('div', { class: 'grid cols-2', style: { marginTop: '18px' } },
      h('div', { class: 'card stack' }, h('h2', {}, 'Cash differences by cashier (14 days)'), table([{ label: 'Helper', key: 'cashier' }, { label: 'Shifts', key: 'shifts', num: true }, { label: 'Short', key: 'shortages', num: true }, { label: 'Net', num: true, render: (c) => h('b', { style: { color: c.netCents < 0 ? 'var(--bad)' : 'inherit' } }, signed(c.netCents)) }, { label: 'Worst', num: true, render: (c) => signed(c.worstCents) }], disc.byCashier)),
      h('div', { class: 'card stack' }, h('h2', {}, 'Slow movers'), table([{ label: 'Product', key: 'name' }, { label: 'Stock', num: true, render: (p) => qty(p.stock) + ' ' + unitLabel(p.unit) }, { label: 'Days of stock', num: true, render: (p) => p.daysOfCover ?? 'no sales' }, { label: 'Value', num: true, render: (p) => money(p.stockValueCents) }], slow.slice(0, 8), 'Everything is moving.'))),
    h('div', { class: 'card stack', style: { marginTop: '18px' } }, h('h2', {}, 'Margin by product (7 days)'), table([{ label: 'Product', key: 'name' }, { label: 'Sold', num: true, render: (r) => qty(r.qty) + ' ' + unitLabel(r.unit) }, { label: 'Sales', num: true, render: (r) => money(r.revenueCents) }, { label: 'Cost', num: true, render: (r) => money(r.cogsCents) }, { label: 'Profit', num: true, render: (r) => h('b', { style: { color: r.grossCents < 0 ? 'var(--bad)' : 'inherit' } }, money(r.grossCents)) }, { label: 'Margin', num: true, render: (r) => pctTxt(r.marginPct) }], m.byItem)));
};

// ---------- reports ----------
VIEWS.reports = async (el) => {
  const dateIn = h('input', { type: 'date', style: { width: 'auto' } });
  const box = h('div');
  const load = async () => {
    const [d, w] = await Promise.all([get('daily', dateIn.value ? { date: dateIn.value } : null), get('weekly', dateIn.value ? { date: dateIn.value } : null)]);
    if (!dateIn.value) dateIn.value = d.date;
    clear(box).append(
      h('div', { class: 'grid cols-2' },
        h('div', { class: 'card stack' }, h('h2', {}, 'Daily close · ' + d.date),
          h('dl', { class: 'kv' }, h('dt', {}, 'Tickets'), h('dd', {}, d.sales.tickets), h('dt', {}, 'Sales'), h('dd', {}, money(d.sales.grossCents)), h('dt', {}, 'Average ticket'), h('dd', {}, money(d.sales.averageTicketCents)), h('dt', {}, 'Discounts'), h('dd', {}, money(d.sales.discountsCents)), h('dt', {}, 'Voids'), h('dd', {}, d.sales.voids + ' (' + money(d.sales.voidedCents) + ')'),
            h('dt', {}, 'Gross profit'), h('dd', {}, money(d.margin.grossCents) + ' · ' + pctTxt(d.margin.marginPct)), h('dt', {}, 'Waste'), h('dd', {}, money(d.waste.costCents)), h('dt', {}, 'Expenses'), h('dd', {}, money(d.expenses.totalCents)), h('dt', {}, 'Profit after waste & expenses'), h('dd', {}, money(d.netAfterWasteAndExpensesCents)),
            h('dt', {}, 'Deliveries'), h('dd', {}, d.purchases.notes + ' note(s) · ' + money(d.purchases.totalCents)), h('dt', {}, 'Paid to suppliers'), h('dd', {}, money(d.purchases.paidToSuppliersCents))),
          h('h3', {}, 'By payment method'), table([{ label: 'Method', key: 'method' }, { label: 'Total', num: true, render: (r) => money(r.totalCents) }], d.byPaymentMethod),
          h('h3', {}, 'Shifts'), table([{ label: 'Helper', key: 'cashier' }, { label: 'Status', key: 'status' }, { label: 'Expected', num: true, render: (s) => money(s.expectedCents) }, { label: 'Counted', num: true, render: (s) => (s.countedCents === null ? '—' : money(s.countedCents)) }, { label: 'Diff', num: true, render: (s) => (s.discrepancyCents === null ? '—' : signed(s.discrepancyCents)) }], d.shifts)),
        h('div', { class: 'card stack' }, h('h2', {}, 'Week ' + w.from + ' → ' + w.to),
          table([{ label: 'Day', key: 'date' }, { label: 'Tickets', key: 'tickets', num: true }, { label: 'Sales', num: true, render: (r) => money(r.salesCents) }, { label: 'Profit', num: true, render: (r) => money(r.grossCents) }, { label: 'Waste', num: true, render: (r) => money(r.wasteCents) }, { label: 'Cash diff', num: true, render: (r) => signed(r.cashDiffCents) }], w.days),
          h('dl', { class: 'kv' }, h('dt', {}, 'Week sales'), h('dd', {}, money(w.totals.salesCents)), h('dt', {}, 'Week profit'), h('dd', {}, money(w.totals.grossCents) + ' · ' + pctTxt(w.totals.marginPct)), h('dt', {}, 'Best sellers'), h('dd', {}, w.topItems.map((i) => i.name).join(', ')), h('dt', {}, 'Lowest margin'), h('dd', {}, w.worstItems.map((i) => i.name + ' ' + pctTxt(i.marginPct)).join(', '))),
          h('h3', {}, 'Top leaks this week'), w.leaks.length ? w.leaks.map(leakCard) : h('div', { class: 'muted' }, 'None.'))));
  };
  dateIn.addEventListener('change', load);
  clear(el).append(pageHead('Reports', 'Daily close and weekly summary. Your OpenClaw assistant can send these to you automatically.', dateIn), box);
  await load();
};

// ---------- audit ----------
VIEWS.audit = async (el) => {
  const [rows, chain] = await Promise.all([get('audit', { limit: 150 }), get('audit-verify')]);
  clear(el).append(pageHead('Audit log', 'Every action, approved or blocked. Entries are hash-chained: nobody can edit or delete history without it showing.',
    h('span', { class: 'chip ' + (chain.ok ? 'good' : 'bad') }, chain.ok ? '✔ Chain verified · ' + chain.entries + ' entries' : '✖ Chain broken at #' + chain.brokenAtSeq)),
    h('div', { class: 'card' }, table([{ label: '#', key: 'seq', num: true }, { label: 'When', render: (r) => dateTime(r.at) }, { label: 'Who', render: (r) => h('span', {}, r.actor + ' ', h('span', { class: 'muted small' }, r.role)) }, { label: 'Channel', render: (r) => channelChip(r.channel) }, { label: 'Action', render: (r) => h('code', { class: 'small' }, r.action) },
      { label: 'Result', render: (r) => h('span', { class: 'chip ' + (r.outcome === 'denied' ? 'bad' : r.outcome === 'approved' ? 'brand' : 'good') }, r.outcome) }, { label: 'Summary', render: (r) => h('span', { class: 'small' }, r.summary) }], rows)));
};

// ---------- settings ----------
VIEWS.settings = async (el) => {
  const [rules, staff, tokens, profile, team] = await Promise.all([get('rules'), get('staff'), get('agent-tokens'), get('profile'), get('team')]);
  const who = select(staff.map((s) => [s.id, s.name + ' (' + s.role + ')']), staff.find((s) => s.role === 'cashier')?.id || staff[0].id);
  const restoreFile = h('input', { type: 'file', accept: 'application/json' });
  const restorePin = h('input', { type: 'password', inputmode: 'numeric', placeholder: 'Your PIN' });
  clear(el).append(pageHead('Settings & rules', 'Manage booth limits, helpers and local backups.'),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h2', {}, 'Operating rules'), h('span', { class: 'chip brand' }, profile.categories.length + ' categories · ' + profile.units.length + ' units')), renderMarkdown(rules.markdown)),
      h('div', { class: 'stack' },
        h('div', { class: 'card stack' }, h('h2', {}, 'OpenClaw access'),
          h('div', { class: 'muted small' }, 'Manage assistant access for the owner and table helpers.'),
          h('div', { class: 'row' }, h('div', { class: 'grow' }, who), h('button', { class: 'btn primary', onclick: async () => {
            try { const r = await call('POST', '/api/agent-tokens', { staffId: who.value }); modal('Assistant access for ' + r.name, h('div', { class: 'stack' }, h('div', { class: 'small' }, 'Paste this into the ' + r.role + ' assistant\'s OpenClaw config (SHOP_AGENT_TOKEN). It will not be shown again.'), h('div', { class: 'token-box' }, r.token))); rerender(); } catch (e) { err(e); }
          } }, 'Create access')),
          table([{ label: 'Assistant', key: 'label' }, { label: 'Role', key: 'role' }, { label: 'Created', render: (t) => dateTime(t.created_at) }, { label: '', render: (t) => (t.revoked_at ? h('span', { class: 'chip' }, 'revoked') : h('button', { class: 'btn small danger', onclick: async () => { try { await call('DELETE', '/api/agent-tokens/' + t.id); toast('Access revoked'); rerender(); } catch (e) { err(e); } } }, 'Revoke')) }], tokens)),
        h('div', { class: 'card stack' }, h('h2', {}, 'Backups'), h('div', { class: 'muted small' }, 'Download a full copy of your booth (owner only). Restoring keeps a copy of the current data first.'),
          h('a', { class: 'btn', href: '/api/backup', download: '' }, '⬇️ Download backup'),
          h('div', { class: 'row' }, restoreFile, restorePin), h('button', { class: 'btn danger', onclick: async () => {
            try { const f = restoreFile.files[0]; if (!f) return toast('Choose a backup file', 'warn'); const backup = JSON.parse(await f.text()); await call('POST', '/api/restore', { pin: restorePin.value, backup }); toast('Backup restored. Please sign in again.'); S.me = null; boot(); } catch (e) { err(e); }
          } }, 'Restore backup')),
        S.pub.demo ? h('div', { class: 'card stack' }, h('h2', {}, 'Demo businesses'), h('div', { class: 'presets' }, S.pub.demo.presets.map((x) => h('button', { class: 'preset' + (x.active ? ' active' : ''), onclick: () => switchDemo(x.id) }, h('span', { class: 'em' }, x.icon), h('span', {}, h('b', {}, x.name), h('span', { class: 'muted small' }, x.tagline)))))) : null,
        h('div', { class: 'card stack', id: 'team-card' }, h('h2', {}, 'Team'), h('div', { class: 'muted small' }, 'Set or reset a cashier PIN here and tell them in person. PINs are stored only as hashes and never shown again.'),
          table([{ label: 'Name', key: 'name' }, { label: 'Role', key: 'role' },
            { label: 'PIN', render: (r) => h('span', { class: 'chip ' + (r.pinSet ? 'good' : 'warn') }, r.pinSet ? 'Set' : 'Not set yet') },
            { label: '', render: (r) => (r.id === S.me.id || r.role !== 'owner') ? h('button', { class: 'btn small', 'data-set-pin': r.id, onclick: () => setPinDialog(r) }, r.id === S.me.id ? 'Change my PIN' : r.pinSet ? 'Reset PIN' : 'Set PIN') : null }], team)))));
};

function setPinDialog(person) {
  const self = person.id === S.me.id;
  const current = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: 8, placeholder: 'Your current PIN' });
  const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: 8, placeholder: '4–8 digits', id: 'new-staff-pin' });
  const pin2 = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: 8, placeholder: 'Repeat it', id: 'new-staff-pin2' });
  const save = h('button', { class: 'btn primary', id: 'save-staff-pin', onclick: async () => {
    if (!/^\d{4,8}$/.test(pin.value)) return toast('A PIN must be 4 to 8 digits', 'warn');
    if (pin.value !== pin2.value) return toast('The two PINs do not match', 'warn');
    try { await call('POST', '/api/staff/pin', { staffId: person.id, pin: pin.value, currentPin: self ? current.value : undefined }); close(); toast((self ? 'Your PIN' : person.name + '\'s PIN') + ' is saved'); S.pub = await call('GET', '/api/public'); render(); } catch (e) { err(e); }
  } }, 'Save PIN');
  const close = modal(self ? 'Change my PIN' : 'PIN for ' + person.name, h('div', { class: 'stack' }, self ? field('Current PIN', current) : null, field('New PIN', pin), field('Repeat it', pin2),
    h('div', { class: 'muted small' }, self ? 'You will use the new PIN from your next sign-in.' : 'Tell ' + person.name.split(' ')[0] + ' this PIN in person. It will not be shown again.'), save));
}

VIEWS.rules = async (el) => {
  const r = await get('rules');
  clear(el).append(pageHead('Shop rules', 'What the app expects from everyone. Ask the owner if something is unclear.'), h('div', { class: 'card', style: { maxWidth: '820px' } }, renderMarkdown(r.markdown)));
};

installBooth({S,VIEWS,h,clear,call,get,cmd,field,select,kpi,pageHead,money,signed,toCents,toast,modal,rerender,refreshBadge});
import {installBinder} from './binder.js';
installBinder({S,VIEWS,h,clear,get,cmd,field,money,rerender,toast,call,toCents});
boot();
