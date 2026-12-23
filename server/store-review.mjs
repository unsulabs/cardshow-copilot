import {fail} from './errors.mjs';

// Project the same committed records used by checkout. Never expose raw command payloads.
export function storeReview(s,actor){
 if(actor.role!=='owner'||actor.channel!=='ui')throw fail.forbidden('Owner desktop only');
 const stock=s.get(`WITH balance AS (
   SELECT m.product_id, SUM(m.qty) qty FROM stock_moves m GROUP BY m.product_id HAVING SUM(m.qty)>0
 ) SELECT
   coalesce(sum(CASE WHEN u.kind='sealed' THEN b.qty ELSE 0 END),0) sealed,
   coalesce(sum(CASE WHEN u.kind!='sealed' THEN b.qty ELSE 0 END),0) cards,
   coalesce(sum(p.price_cents*b.qty),0) sticker
 FROM balance b JOIN products p ON p.id=b.product_id JOIN catalog_units u ON u.product_id=b.product_id
 WHERE p.active=1 AND p.id NOT IN (SELECT product_id FROM personal_stock)`);
 const entries=s.all(`SELECT seq,at,actor_name,channel,action,outcome,summary FROM audit_log
    WHERE channel IN ('ui','agent') AND outcome IN ('ok','approved')
    AND action IN ('card.intake','card.update','card.reprice','sealed.buy','sealed.open','lot.buy','lot.pay',
      'sale.create','sale.return','sale.void','trade.quote','trade.complete','trade.propose','trade.approve',
      'approval.requested','approval.approved','approval.rejected','phone.return','expense.create','waste.log',
      'purchase.receive','show.open','show.close','shift.open','shift.close','day.close','stock.access')
    ORDER BY seq DESC LIMIT 30`);
 return {...stock,entries,revision:s.get('SELECT coalesce(max(seq),0) n FROM audit_log').n};
}
