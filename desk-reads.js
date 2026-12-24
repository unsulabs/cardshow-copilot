// The host supplies a role-bound read function. A message cannot choose a route.
function summarize(cards, trades, report) {
  const available = cards.filter(c=>c.status==='in_stock' && c.availability==='available').length;
  const counters = trades.filter(q=>q.status==='quoted' && q.decision==='COUNTER' && !q.stale).length;
  const open = report?.show?.status==='open';
  return {available,counters,sales:open?report.saleCount:null,net:open?report.net:null,
    drawer:open?report.expected:null};
}

async function tableReview(read) {
  const cards=await read('cards');
  const quotes=await read('trades');
  const report=await read('shows/pnl');
  return summarize(cards,quotes,report);
}
// Deterministic lookups, scoped to one relay. Only IDs survive between turns.
function deskReads(currency, clock = Date.now) {
  const recent = new Map();
  const money = cents => Number.isSafeInteger(cents) ? currency+' '+(cents/100).toFixed(2) : 'unknown';
  return async function lookup({role, actorId, message}, read) {
    if (!actorId || !['owner','cashier'].includes(role)) throw Error('Unknown desk actor');
    const key = JSON.stringify([role,actorId]);
    const last = recent.get(key);
    recent.delete(key);
    const text = message.trim();
    if (/^(?:review (?:my |the )?table|table summary)[?]?$/i.test(text)) {
      if (role !== "owner") return "Table review requires the owner.";
      const v = await tableReview(read);
      const stock = v.available+" available single"+(v.available===1?"":"s")+" · "+v.counters+" active counter"+(v.counters===1?"":"s")+" in recent quotes";
      if (v.sales === null) return stock+" · No open show.";
      return stock+" · Show sales: "+v.sales+" · Net: "+money(v.net)+" · Expected cash: "+money(v.drawer);
    }
    if (/^(show (me )?(the )?(show )?(results|p&l)|how did the show do)\??$/i.test(text)) {
      if (role !== 'owner') return 'Show results require the owner.';
      const p = await read('shows/pnl');
      return 'Sales: '+p.saleCount+' · Net: '+money(p.net)+' · Expected cash: '+money(p.expected);
    }
    const quote = /^explain (T-[0-9]{6})[?]?$/i.exec(text);
    if (quote) {
      if (role !== 'owner') return 'Ask the owner to review this quote.';
      const q = (await read('trades')).find(t=>t.number===quote[1].toUpperCase());
      if (!q || q.stale || q.status!=='quoted' || q.decision!=='COUNTER' || q.outgoing_cash_cents)
        return 'Check the current offer in Trade desk.';
      const extra = q.suggested_counter_cash_cents;
      return 'Credit '+money(q.incoming_credit_cents)+' · Offered cash '+money(q.incoming_cash_cents)+
        ' · Ask for '+money(extra)+' more · Total cash '+money(q.incoming_cash_cents+extra);
    }
    const query = /^(?:find|look up|do we have) (.{1,80}?)\??$/i.exec(text);
    const cost = /^(?:what did it cost|its cost)\??$/i.test(text);
    const price = /^(?:what is its price|its price|how much is it)\??$/i.test(text);
    if (!query && !cost && !price) return null;
    if (cost && role !== 'owner') return 'Purchase cost requires the owner.';
    if (!query && (!last || clock()-last.at >= 120000)) return 'Find a card by name first.';
    const cards = await read(cost ? 'cards/cost' : 'cards');
    const matches = cards.filter(c => c.status === 'in_stock' && c.availability === 'available' &&
      (query ? c.name.toLowerCase() === query[1].trim().toLowerCase() : c.id === last.id));
    if (!matches.length) return 'No available copy. Check Show Case.';
    if (matches.length > 1) return matches.length+' available copies. Select the exact copy in Show Case.';
    const card = matches[0];
    recent.set(key,{id:card.id,at:clock()});
    return cost ? 'Purchase cost: '+money(card.buy_cost_cents) : 'One available copy · Asking price: '+money(card.sticker_price_cents);
  };
}
