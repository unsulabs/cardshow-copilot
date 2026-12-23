// Two HTTP doors onto the same shop:
//  - the human door (loopback only): the web app, PIN sessions, approvals, backups;
//  - the agent door: bearer-token API for OpenClaw assistants, with separate owner and cashier routes.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve, extname, join, sep } from 'node:path';
import { ShopError, fail } from './errors.mjs';
import {attachments} from './attachments.mjs';
import {references} from './market.mjs';
import {inventory,upload} from './cards.mjs';
import {history,rules as tradeRules} from './trades.mjs';
import {shows,pnl} from './shows.mjs';
import {daily} from './activity.mjs';
import {manifest} from './manifest.mjs';
import {watch} from './watch.mjs';
import {binderView} from './binder.mjs';
import {returnOptions} from './returns.mjs';
import {relay,profileSocket,photoDraft} from './copilot.mjs';
import {gatewayState} from './gateway-state.mjs';
import {storeReview} from './store-review.mjs';
import {phoneAction} from './phone-files.mjs';
import {archive} from './archive.mjs';
import {closeGuide,ledger} from './ledger.mjs';
import {displayItems,buyerTerms} from './customer.mjs';
import {sealed} from './sealed.mjs';
import * as A from './analytics.mjs';

const MAX_BODY = 20_000_000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers });
  res.end(JSON.stringify(body));
}
function sendError(res, e) {
  if (e instanceof ShopError) return send(res, e.status, { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } });
  console.error('[shopkeepers-copilot] unexpected error:', e);
  return send(res, 500, { error: { code: 'internal', message: 'Something went wrong. Nothing was saved.' } });
}
async function readJson(req) {
  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) throw new ShopError(415, 'json_required', 'Send JSON (Content-Type: application/json)');
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw new ShopError(413, 'too_large', 'Request is too large (20 MB max)'); chunks.push(c); }
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch { throw fail.bad('Body must be a JSON object'); }
}
const num = (v, d) => (v === null || v === undefined || v === '' ? d : Math.max(1, Math.min(365, Number(v) || d)));

/** Everything a signed-in person (or assistant) can read, by name and role. */
export function readView(manager, actor, name, q) {
  const shop = manager.shop;
  const owner = actor.role === 'owner';
  const shared = {
    'table-stock':()=>{
      const m=manifest(shop);
      return m?Object.fromEntries(m.lines.filter(x=>!shop.get('SELECT 1 FROM personal_stock WHERE product_id=?',x.product_id)).map(x=>[x.product_id,m.status==='arrived'?x.expected:0])):null;
    },
    sealed:()=>sealed(shop,actor),
    'checkout-status':()=>shop.intentStatus(actor,q.get('id')||''),
    market:()=>references(shop),
    cards:()=>inventory(shop,actor,q),
    trades:()=>history(shop,actor),
    'booth-rules':()=>{const r=tradeRules(shop);return owner?r:{tradeCreditPct:r.tradeCreditPct,helperCapCents:r.helperCapCents};},
    catalog: () => A.catalog(shop, actor.role),
    categories: () => A.categories(shop),
    'my-shift': () => A.myShift(shop, actor),
    sales: () => A.sales(shop, actor, { date: q.get('date') || undefined }),
    waste: () => A.wasteLog(shop, actor, { days: num(q.get('days'), 7) }),
    customers: () => A.customers(shop),
    rules: () => ({ markdown: !owner && shop.profile.trade ? 'Trade credit '+tradeRules(shop).tradeCreditPct+'%. Owner approval above '+shop.money(tradeRules(shop).helperCapCents)+'.' : shop.operatingRules }),
    options: () => publicOptions(shop),
    me: () => ({ id: actor.id, name: actor.name, role: actor.role, channel: actor.channel, business: shop.profile.business.name }),
  };
  const ownerOnly = {
    binder:()=>binderView(shop,actor),
    'store-review':()=>storeReview(shop,actor),
    manifest:()=>manifest(shop),
    watch:()=>watch(shop),
    returns:()=>returnOptions(shop),
    'close-guide':()=>closeGuide(shop),ledger:()=>ledger(shop,q),
    'daily-activity':()=>daily(shop),
    'intake-draft':()=>JSON.parse(shop.meta('intake_draft_'+actor.id)||'null'),
    'purchase-lots':()=>shop.all('SELECT * FROM purchase_lots ORDER BY rowid DESC'),
    'chat-photos':()=>attachments(shop,actor),
    'cards-cost':()=>inventory(shop,actor,q),
    shows:()=>shows(shop),
    'show-pnl':()=>pnl(shop,q.get('show')),
    dashboard: () => A.dashboard(shop),
    shifts: () => A.shifts(shop, { limit: num(q.get('limit'), 60) }),
    expenses: () => A.expenses(shop, { days: num(q.get('days'), 14) }),
    payables: () => A.payables(shop),
    purchases: () => A.purchases(shop, { days: num(q.get('days'), 30) }),
    'purchase-orders': () => A.purchaseOrders(shop),
    suppliers: () => A.suppliers(shop),
    approvals: () => shop.approvals({ status: q.get('status') || 'pending' }),
    margin: () => A.margin(shop, { days: num(q.get('days'), 7) }),
    shrinkage: () => A.shrinkage(shop, { days: num(q.get('days'), 14) }),
    discrepancies: () => A.discrepancies(shop, { days: num(q.get('days'), 14) }),
    leaks: () => {const x=A.leaks(shop,{days:num(q.get('days'),14)});return shop.profile.trade?{...x,booth:pnl(shop,q.get('show'))?.leaks||[]}:x;},
    'slow-movers': () => A.slowMovers(shop),
    reorder: () => A.reorder(shop),
    'low-stock': () => A.lowStock(shop),
    daily: () => A.dailyReport(shop, q.get('date') || undefined),
    weekly: () => A.weeklyReport(shop, q.get('date') || undefined),
    audit: () => A.auditLog(shop, { limit: num(q.get('limit'), 100), before: q.get('before') ? Number(q.get('before')) : undefined }),
    'audit-verify': () => shop.verifyAudit(),
    profile: () => shop.profile,
    'agent-tokens': () => shop.agentTokens(),
    staff: () => shop.staffList(),
  };
  if (name === 'team') {
    // Who still needs a PIN (booleans only). The shop app shows it in Settings → Team; no assistant route reads it.
    if (!owner || actor.channel !== 'ui') { shop.audit(actor, 'read.team', 'Blocked: only the owner, in the app, can see PIN status', {}, 'denied'); throw fail.forbidden('Only the owner can see the team PIN status'); }
    return shop.team();
  }
  if (shared[name]) return shared[name]();
  if (ownerOnly[name]) {
    if (!owner) { shop.audit(actor, 'read.' + name, 'Blocked: cashiers cannot read ' + name, {}, 'denied'); throw fail.forbidden('Only the owner can see ' + name.replace(/-/g, ' ')); }
    return ownerOnly[name]();
  }
  throw fail.notFound('Unknown view "' + name + '"');
}

export function publicOptions(shop) {
  const p = shop.profile;
  return {
    business: p.business, units: p.units, categories: A.categories(shop), paymentMethods: p.paymentMethods, wasteReasons: p.wasteReasons, expenseCategories: p.expenseCategories,
    shift: { startingFloatCents: p.shift.startingFloatCents, blindCount: p.shift.blindCount },
    cashierLimits: { maxDiscountPct: p.limits.cashierMaxDiscountPct, maxExpenseCents: p.limits.cashierMaxExpenseCents, canVoid: p.limits.cashierCanVoid, voidMaxCents: p.limits.cashierVoidMaxCents, maxWasteCents: p.limits.cashierMaxWasteCents },
  };
}

// ---------------- human door ----------------
const SETUP_PROBE = Object.freeze({ id: 'unknown', name: 'Not the shop app', role: 'unknown', channel: 'http' });
export function createHumanServer({ manager, publicDir }) {
  const sessions = new Map();
  const root = resolve(publicDir);
  const server = createServer(async (req, res) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress)) return send(res, 403, { error: { code: 'local_only', message: 'The shop app only accepts connections from this computer' } });
      const port = String(server.address().port);
      const okOrigin = (v) => { try { const u = new URL(v); return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && u.port === port && !u.username; } catch { return false; } };
      if (!okOrigin('http://' + req.headers.host + '/')) return send(res, 403, { error: { code: 'bad_host', message: 'Host not allowed' } });
      if (req.method !== 'GET' && req.method !== 'HEAD' && (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && !okOrigin(req.headers.origin)))) return send(res, 403, { error: { code: 'bad_origin', message: 'Origin not allowed' } });
      const url = new URL(req.url, 'http://' + req.headers.host);
      const path = url.pathname;
      if (!path.startsWith('/api/')) return serveStatic(res, root, path, req.method);
      manager.checkDisk?.();
      const shop = manager.shop;
      const cookie = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x.length === 2));
      const session = sessions.get(cookie.sc_session);
      const actor = session && session.generation === manager.generation && session.expires > Date.now() ? session.actor : null;
      const need = (role) => {
        if (!actor) throw new ShopError(401, 'signed_out', 'Please sign in');
        if (role && actor.role !== role) throw fail.forbidden('Only the owner can do this');
        return actor;
      };

      if(session?.customer){
        if(req.method==='DELETE'&&path==='/api/session'){
          sessions.delete(cookie.sc_session);
          return send(res,200,{ok:true},{'Set-Cookie':'sc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
        }
        if(session.expires<Date.now()||manager.generation!==session.generation)throw fail.forbidden('This display has expired');
        if(req.method==='GET'&&path==='/api/public')return send(res,200,{customer:true,currency:shop.profile.business.currency,terms:session.terms,items:displayItems(shop)});
        if(req.method==='GET'&&path.startsWith('/api/photos/')&&displayItems(shop).some(x=>x.image===path)){
          const photo=shop.get('SELECT mime,image_data FROM card_photos WHERE id=?',path.slice(12));
          if(photo){
            res.writeHead(200,{'Content-Type':photo.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
            return res.end(Buffer.from(photo.image_data,'base64'));
          }
        }
        throw fail.forbidden('Customer display only');
      }
      if(req.method==='POST'&&path==='/api/customer'){
        const who=need(),id=url.searchParams.get('trade');
        if(id)session.terms=buyerTerms(shop,who,id);
        session.customer=true;session.actor=null;
        return send(res,200,{ok:true});
      }
      if(req.method==='POST'&&path==='/api/photos'){
        const owner=need('owner'),body=await readJson(req);
        if(manager.shop!==shop)throw fail.conflict('Booth changed');
        return send(res,200,upload(shop,owner,body));
      }
      if(req.method==='GET'&&path.startsWith('/api/photos/')){
        const user=need();
        const photo=shop.get('SELECT mime,image_data,card_id FROM card_photos WHERE id=?',path.slice(12));
        if(user.role!=='owner'&&shop.get('SELECT 1 FROM personal_stock WHERE product_id=? OR product_id IN (SELECT product_id FROM sealed_photos WHERE photo_id=?)',photo?.card_id??null,path.slice(12)))throw fail.notFound('Photo unavailable');
        if(!photo||(!photo.card_id&&user.role!=='owner'&&!shop.get('SELECT 1 FROM sealed_photos WHERE photo_id=?',path.slice(12))))throw fail.notFound('Photo unavailable');
        res.writeHead(200,{'Content-Type':photo.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
        return res.end(Buffer.from(photo.image_data,'base64'));
      }
      if (req.method === 'GET' && path === '/api/health') return send(res, 200, { ok: true, app: 'cardshow-copilot', mode: manager.mode, shop: shop.profile.business.name });
      if (req.method === 'GET' && path === '/api/public') {
        const creds = manager.credentials();
        return send(res, 200, {
          copilot:Boolean(profileSocket(manager)),
          binderMode:shop.meta('binder_mode')||'business',
          mode: manager.mode, lockedDemo:Boolean(manager.rehearsalPreset||manager.fixture), business: shop.profile.business, staff: shop.team(), setup: { needed: shop.pinSetupState().needed },
          demo: manager.demo ? { active: manager.preset, presets: manager.presets(), pins: creds ? Object.entries(creds.pins).map(([id, p]) => ({ staffId: id, ...p })) : [] } : null,
        });
      }
      if (req.method === 'POST' && path === '/api/session') {
        const body = await readJson(req);
        const demoStaff=manager.demo && shop.profile.trade && body.demo===true && shop.staffList().find(x=>x.id===body.staffId);
        const who = demoStaff || shop.verifyPin(String(body.staffId || ''), String(body.pin || ''));
        const token = randomBytes(24).toString('base64url');
        const a = { ...who, channel: 'ui' };
        sessions.set(token, { actor: a, generation: manager.generation, expires: Date.now() + 12 * 3600_000 });
        shop.audit(a, 'session.login', who.name + ' signed in to the app');
        return send(res, 200, { me: a }, { 'Set-Cookie': 'sc_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200' });
      }
      if (req.method === 'GET' && path === '/api/session') return send(res, 200, { me: actor });
      // ---- first-visit PIN setup: the owner chooses their PIN in the browser; it never passes through an assistant or a file ----
      if (req.method === 'GET' && path === '/api/setup') return send(res, 200, shop.pinSetupState());
      if (req.method === 'POST' && path === '/api/setup') {
        // Only the shop app page itself (a same-origin browser request) may complete setup, never a script or an assistant.
        if (req.headers['sec-fetch-site'] !== 'same-origin') {
          shop.audit(SETUP_PROBE, 'pin_setup.blocked', 'Blocked: PIN setup was attempted outside the shop app in a browser', {}, 'denied');
          return send(res, 403, { error: { code: 'browser_only', message: 'PINs are chosen by the owner in the shop app, in a browser on this computer.' } });
        }
        const body = await readJson(req);
        const who = shop.completePinSetup({ ownerPin: body.ownerPin, cashierPins: body.cashierPins || {} });
        sessions.clear();
        const token = randomBytes(24).toString('base64url');
        const a = { ...who, channel: 'ui' };
        sessions.set(token, { actor: a, generation: manager.generation, expires: Date.now() + 12 * 3600_000 });
        shop.audit(a, 'session.login', who.name + ' signed in to the app (first visit)');
        return send(res, 200, { me: a, setup: { needed: false } }, { 'Set-Cookie': 'sc_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200' });
      }
      if (req.method === 'POST' && path === '/api/staff/pin') {
        const body = await readJson(req);
        return send(res, 200, shop.setStaffPin(need('owner'), String(body.staffId || ''), body.pin === undefined ? undefined : String(body.pin), { currentPin: body.currentPin }));
      }
      if (req.method === 'DELETE' && path === '/api/session') { sessions.delete(cookie.sc_session); return send(res, 200, { ok: true }, { 'Set-Cookie': 'sc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); }
      if (req.method === 'POST' && path === '/api/demo/switch') {
        if(manager.rehearsalPreset)throw fail.forbidden('Locked rehearsal');
        const body = await readJson(req);
        const out = manager.switchDemo(String(body.preset || ''), { reset: Boolean(body.reset) });
        sessions.clear();
        return send(res, 200, out, { 'Set-Cookie': 'sc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }
      if(path==='/api/copilot'&&(req.method==='POST'||req.method==='GET')){
        const who=need();
        if(url.search)throw fail.forbidden('Role and session are assigned by CardShow');
        const body=req.method==='POST'?await readJson(req):null;
        if(manager.shop!==shop||need()!==who)throw fail.conflict('Session changed');
        if(body?.photo&&profileSocket(manager))return send(res,200,{draft:photoDraft(manager,who,body)});
        const response=await relay(manager,who,body);
        if(manager.shop!==shop)throw fail.conflict('Shop changed');
        return send(res,200,response);
      }
      if(req.method==='GET'&&path==='/api/gateway-state'){
        need('owner');
        const states=await gatewayState(fetch,2500,manager.rehearsalPreset==='kanto-vault-collectibles'&&process.env.CARDSHOW_OWNER_STATE_DIR?.endsWith('/unified'));
        if(manager.shop!==shop)throw fail.conflict('Shop changed');
        return send(res,200,states);
      }
      if (req.method === 'GET' && path.startsWith('/api/data/')) return send(res, 200, readView(manager, need(), path.slice('/api/data/'.length), url.searchParams));
      if(path==='/api/checkout' && req.method==='GET')return send(res,200,{draft:shop.pendingIntent(need())});
      if(path==='/api/checkout' && req.method==='POST'){
        const who=need(),body=await readJson(req);
        if(manager.shop!==shop)throw fail.conflict('Shop changed');
        return send(res,200,body.action==='stage'?shop.stageIntent(who,body.command):shop.finishIntent(who,body.id,body.action));
      }
      if (req.method === 'POST' && path === '/api/command'){
        const who=need(),body=await readJson(req);
        if(manager.shop!==shop)throw fail.conflict('Shop changed');
        return send(res,200,shop.execute(who,body));
      }
      if (req.method === 'POST' && path === '/api/preview') return send(res, 200, shop.preview(need(), await readJson(req)));
      const ap = path.match(/^\/api\/approvals\/([A-Za-z0-9_]+)$/);
      if (req.method === 'POST' && ap) { const body = await readJson(req); return send(res, 200, shop.decideApproval(need('owner'), ap[1], body.decision, body.note, body)); }
      if (req.method === 'POST' && path === '/api/agent-tokens') { const body = await readJson(req); return send(res, 200, shop.issueAgentToken(need('owner'), String(body.staffId || ''), body.label)); }
      const tok = path.match(/^\/api\/agent-tokens\/([A-Za-z0-9_]+)$/);
      if (req.method === 'DELETE' && tok) return send(res, 200, shop.revokeAgentToken(need('owner'), tok[1]));
      if(req.method==='POST'&&path==='/api/phone'){
        const a=need('owner'),body=await readJson(req);
        if(manager.shop!==shop)throw fail.conflict('Booth changed');
        return send(res,200,phoneAction(shop,a,body));
      }
      if(req.method==='POST'&&path==='/api/archive')return send(res,200,archive(shop,need('owner')));
      if (req.method === 'GET' && path === '/api/backup') {
        const body = shop.backup(need('owner'));
        return send(res, 200, body, { 'Content-Disposition': 'attachment; filename="' + shop.profile.business.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase() + '-' + shop.today() + '.json"' });
      }
      if (req.method === 'POST' && path === '/api/restore') {
        const a = need('owner');
        const body = await readJson(req);
        shop.verifyPin(a.id, String(body.pin || ''));
        const out = manager.restore(body.backup);
        sessions.clear();
        manager.shop.audit(a, 'backup.restored', 'Backup restored by ' + a.name, { previousCopy: out.previousCopy });
        return send(res, 200, out, { 'Set-Cookie': 'sc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }
      return send(res, 404, { error: { code: 'not_found', message: 'No such route' } });
    } catch (e) { return sendError(res, e); }
  });
  return server;
}

async function serveStatic(res, root, pathname, method) {
  if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: { code: 'method', message: 'Method not allowed' } });
  let p;
  try { p = decodeURIComponent(pathname); } catch { return send(res, 400, { error: { code: 'bad_path', message: 'Bad path' } }); }
  if (p.split('/').some((x) => x.startsWith('.'))) return send(res, 404, { error: { code: 'not_found', message: 'Not found' } });
  const variant=/^\/cards\/(binder|slab)\/(art-(\d+))\.svg$/.exec(p);
  if(variant)p='/cards/'+variant[2]+'.svg';
  let file = resolve(join(root, p === '/' ? 'index.html' : p));
  if (!file.startsWith(root + sep) && file !== root) return send(res, 404, { error: { code: 'not_found', message: 'Not found' } });
  let data;
  try { data = await readFile(file); } catch { file = join(root, 'index.html'); data = await readFile(file); }
  if(variant&&extname(file)==='.svg'){
    const slab=variant[1]==='slab';
    data=data.toString().replace(/(font-size="14">)[^<]+/,'$1'+(slab?'PSA 10':'NM'))
      .replace(/•  [^<]+/,'•  '+(slab?'EX-'+(899+Number(variant[3])):'RAW'));
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'" });
  res.end(method === 'HEAD' ? undefined : data);
}

// ---------------- agent door ----------------
// Paths are split by role and by verb so an OpenShell policy can allow exactly these and nothing else.
const CASHIER_READS = { me: 'me', catalog: 'catalog', shift: 'my-shift', sales: 'sales', customers: 'customers', rules: 'rules', options: 'options' };
const CASHIER_WRITES = {
  sales: 'sale.create', 'sales/void-request': 'sale.void', expenses: 'expense.create', 'shift/open': 'shift.open',
  'shift/close-proposal': 'shift.close', customers: 'customer.create',
};
const OWNER_READS = {
  me: 'me', dashboard: 'dashboard', catalog: 'catalog', shift: 'my-shift', shifts: 'shifts', sales: 'sales', waste: 'waste', expenses: 'expenses', payables: 'payables', purchases: 'purchases',
  'purchase-orders': 'purchase-orders', suppliers: 'suppliers', customers: 'customers', approvals: 'approvals', audit: 'audit', 'audit/verify': 'audit-verify', rules: 'rules', options: 'options', profile: 'profile',
  'analytics/margin': 'margin', 'analytics/shrinkage': 'shrinkage', 'analytics/discrepancies': 'discrepancies', 'analytics/leaks': 'leaks', 'analytics/slow-movers': 'slow-movers',
  'analytics/low-stock': 'low-stock', reorder: 'reorder', 'reports/daily': 'daily', 'reports/weekly': 'weekly',
};
const OWNER_WRITES = {
  purchases: 'purchase.receive', waste: 'waste.log', expenses: 'expense.create', sales: 'sale.create', 'sales/void': 'sale.void', customers: 'customer.create', 'customer-payments': 'customer.payment',
  'shift/open': 'shift.open', 'shift/close-proposal': 'shift.close',
  'proposals/price-change': 'price.change', 'proposals/supplier-payment': 'supplier.pay', 'proposals/purchase-order': 'purchase.order',
  'proposals/stock-count': 'stock.count', 'proposals/product': 'product.upsert', 'proposals/settings': 'settings.update',
};
Object.assign(CASHIER_READS,{market:'market',cards:'cards',trades:'trades'});
Object.assign(CASHIER_WRITES,{'trades/quote':'trade.quote','trades/propose':'trade.propose','cards/intake-proposal':'card.suggest'});
Object.assign(OWNER_READS,{market:'market','cards/attachments':'chat-photos',cards:'cards','cards/cost':'cards-cost',trades:'trades',shows:'shows','shows/pnl':'show-pnl'});
Object.assign(OWNER_WRITES,{'cards/intake':'card.intake','trades/quote':'trade.quote','trades/complete':'trade.complete','proposals/card-update':'card.update','proposals/trade-rules':'trade.rules','shows/open':'show.open','shows/close-proposal':'show.close'});
OWNER_READS['checkout-status']=CASHIER_READS['checkout-status']='checkout-status';
OWNER_READS.binder='binder';
OWNER_WRITES.binder='binder.change';
export const AGENT_ROUTES = { cashier: { reads: CASHIER_READS, writes: CASHIER_WRITES }, owner: { reads: OWNER_READS, writes: OWNER_WRITES } };

export function createAgentServer({ manager }) {
  const hits = new Map();
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://agent.local');
      manager.checkDisk?.();
      const expected=req.headers['x-cardshow-demo'];
      const matches=()=> (!manager.rehearsalPreset || expected===manager.rehearsalPreset) &&
        (expected===undefined || (manager.demo && manager.preset===expected));
      const mismatch=()=>send(res,409,{error:{code:'wrong_demo',message:'Check demo destination'}});
      if(!matches())return mismatch();
      if (req.method === 'GET' && url.pathname === '/api/agent/health') return send(res, 200, { ok: true, app: 'cardshow-copilot', door: 'agent',...(manager.rehearsalPreset?{lockedDemo:true,preset:manager.rehearsalPreset}:{}) });
      const m = url.pathname.match(/^\/api\/agent\/(owner|cashier)\/([a-z0-9/-]+)$/);
      if (!m) return send(res, 404, { error: { code: 'not_found', message: 'No such route. Agent routes live under /api/agent/owner/... and /api/agent/cashier/...' } });
      const [, routeRole, rest] = m;
      const auth = req.headers.authorization || '';
      const actor = manager.shop.agentActor(auth.startsWith('Bearer ') ? auth.slice(7).trim() : '');
      if (!actor) return send(res, 401, { error: { code: 'bad_token', message: 'Missing, wrong or revoked assistant token' } }, { 'WWW-Authenticate': 'Bearer' });
      const now = Date.now();
      const h = (hits.get(actor.tokenId) || []).filter((x) => now - x < 60_000);
      h.push(now); hits.set(actor.tokenId, h);
      if (h.length > 240) return send(res, 429, { error: { code: 'rate_limited', message: 'Too many requests, slow down' } });
      if (actor.role !== routeRole) {
        manager.shop.audit(actor, 'agent.route', 'Blocked: ' + actor.role + ' assistant tried ' + req.method + ' ' + url.pathname, {}, 'denied');
        return send(res, 403, { error: { code: 'wrong_role', message: 'This is a ' + actor.role + ' assistant. ' + routeRole + ' routes are not available to it.' } });
      }
      const routes = !manager.shop.profile.trade && routeRole==='cashier'
        ? {reads:{...CASHIER_READS,waste:'waste'},writes:{...CASHIER_WRITES,waste:'waste.log','customer-payments':'customer.payment'}}
        : AGENT_ROUTES[routeRole];
      if (req.method === 'GET' && routes.reads[rest]) return send(res, 200, readView(manager, actor, routes.reads[rest], url.searchParams));
      if (req.method === 'POST' && rest === 'preview') { const body = await readJson(req); return send(res, 200, manager.shop.preview(actor, body)); }
      if (req.method === 'POST' && routes.writes[rest]) {
        const body = await readJson(req);
        if(!matches())return mismatch();
        return send(res, 200, manager.shop.execute(actor, { ...body, type: routes.writes[rest] }));
      }
      manager.shop.audit(actor, 'agent.route', 'Blocked: no such ' + routeRole + ' route ' + req.method + ' ' + url.pathname, {}, 'denied');
      return send(res, 404, { error: { code: 'not_found', message: 'Not available to assistants. Approvals, backups, restores and deletions only happen in the shop app.' } });
    } catch (e) { return sendError(res, e); }
  });
}
