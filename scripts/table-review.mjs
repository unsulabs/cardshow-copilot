// The host supplies a role-bound read function. A message cannot choose a route.
export function summarize(cards, trades, report) {
  const available = cards.filter(c=>c.status==='in_stock' && c.availability==='available').length;
  const counters = trades.filter(q=>q.status==='quoted' && q.decision==='COUNTER' && !q.stale).length;
  const open = report?.show?.status==='open';
  return {available,counters,sales:open?report.saleCount:null,net:open?report.net:null,
    drawer:open?report.expected:null};
}

export async function tableReview(read) {
  const cards=await read('cards');
  const quotes=await read('trades');
  const report=await read('shows/pnl');
  return summarize(cards,quotes,report);
}
