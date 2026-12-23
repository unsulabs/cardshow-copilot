// Who may do what. Every command passes through decide() before it runs.
// Results: allow, approval (goes to the owner's Pending Approvals queue) or deny.
import { estimateSaleTotal, customerBalance, estimateWasteCost, findSale } from './commands.mjs';

export const INTERNAL = new Set(['shift.confirm', 'shift.reopen','trade.approve','card.accept']);

export function decide(shop, actor, cmd) {
  const L = shop.profile.limits;
  const money = shop.money;
  const owner = actor.role === 'owner';
  const cashier = actor.role === 'cashier';
  const agent = actor.channel === 'agent';
  const allow = { effect: 'allow' };
  const deny = (reason) => ({ effect: 'deny', reason });
  const approval = (reason) => ({ effect: 'approval', reason });
  if (!owner && !cashier) return deny('Unknown role');
  if (INTERNAL.has(cmd.type)) return deny('This action only happens through an owner decision');

  switch (cmd.type) {
    case 'binder.change':
      if(!owner)return deny('Owner only');
      if(!agent)return allow;
      if(!['tags','move','folder','advise','swap'].includes(cmd.op))return deny('Use the owner app');
      return ['advise','swap'].includes(cmd.op)?allow:approval('Confirm binder organization');
    case 'report.export':case 'day.close':case 'fee.pay':case 'sale.return':return owner&&!agent?allow:deny('Owner only');
    case 'trade.release':return !agent?allow:deny('Release in the booth app');
    case 'sealed.open':case 'intake.draft':case 'lot.buy':case 'lot.pay':case 'lot.resolve':case 'sealed.buy':
    case 'watch.add':case 'watch.stop':case 'manifest.pack':case 'manifest.arrive':case 'manifest.return':
    case 'stock.access':case 'context.set':return owner&&!agent?allow:deny('Owner only');
    case 'trade.quote': case 'trade.propose': case 'card.suggest': return allow;
    case 'trade.complete': return !agent?allow:cashier?deny('Only the owner can propose settlement'):approval('Review this trade settlement in the booth app');
    case 'card.intake': case 'show.open':
      if(!owner)return deny('Owner only');
      return agent&&(cmd.fromDrawer||cmd.tableFeeCents)?approval('Confirm drawer spending or table fees'):allow;
    case 'card.update': case 'card.reprice': case 'trade.rules': case 'show.close':
      return !owner?deny('Owner only'):agent?approval('Confirm this change in the booth app'):allow;
    case 'shift.open':
    case 'shift.close':
    case 'customer.create':
    case 'customer.payment':
      return allow;

    case 'sale.create': {
      const pct = Number(cmd.discountPct || 0);
      if (cashier && pct > L.cashierMaxDiscountPct) return approval('A ' + pct + '% discount is above the cashier limit of ' + L.cashierMaxDiscountPct + '%');
      const method = shop.profile.paymentMethods.find((m) => m.id === cmd.paymentMethod);
      if (method?.kind === 'store_credit' && cmd.customerId) {
        const customer = shop.get('SELECT * FROM customers WHERE id = ?', cmd.customerId);
        if (customer) {
          const total = estimateSaleTotal(shop, cmd);
          const balance = customerBalance(shop, customer.id);
          if (balance + total > customer.credit_limit_cents) return approval(customer.name + ' would owe ' + money(balance + total) + ', above their credit limit of ' + money(customer.credit_limit_cents));
        }
      }
      return allow;
    }

    case 'sale.void': {
      if (owner) return allow;
      if (!L.cashierCanVoid) return approval('Cashiers need the owner\'s approval to void a sale');
      const sale = findSale(shop, cmd.saleId);
      if (sale && sale.total_cents > L.cashierVoidMaxCents) return approval('Voiding ' + money(sale.total_cents) + ' is above the cashier limit of ' + money(L.cashierVoidMaxCents));
      return allow;
    }

    case 'waste.log': {
      if (owner) return allow;
      const cost = estimateWasteCost(shop, cmd);
      if (cost > L.cashierMaxWasteCents) return approval('Waste worth ' + money(cost) + ' is above the cashier limit of ' + money(L.cashierMaxWasteCents));
      return allow;
    }

    case 'expense.create': {
      if (owner) return allow;
      if (Number.isInteger(cmd.amountCents) && cmd.amountCents > L.cashierMaxExpenseCents) return approval('An expense of ' + money(cmd.amountCents) + ' is above the cashier limit of ' + money(L.cashierMaxExpenseCents));
      return allow;
    }

    case 'purchase.receive':
      if (owner) return agent && cmd.paidNow ? approval('Supplier payments prepared by an assistant need the owner\'s confirmation') : allow;
      if (!L.cashierCanReceivePurchases) return deny('Cashiers cannot receive supplier deliveries in this shop');
      if (cmd.paidNow) return deny('Only the owner can pay suppliers');
      return allow;

    case 'supplier.pay':
      if (cashier) return deny('Only the owner can pay suppliers');
      return agent ? approval('Supplier payments prepared by an assistant need the owner\'s confirmation') : allow;

    case 'price.change':
      if (cashier) return deny('Only the owner can change prices');
      return agent ? approval('Price changes prepared by an assistant need the owner\'s confirmation') : allow;

    case 'product.upsert':
      if (cashier) return deny('Only the owner can change the catalog');
      return agent ? approval('Catalog changes prepared by an assistant need the owner\'s confirmation') : allow;

    case 'purchase.order':
      if (cashier) return deny('Only the owner can place purchase orders');
      return agent ? approval('Purchase orders prepared by an assistant need the owner\'s confirmation') : allow;

    case 'stock.count':
      if (cashier) return deny('Only the owner can adjust stock after a count');
      return agent ? approval('Stock adjustments prepared by an assistant need the owner\'s confirmation') : allow;

    case 'settings.update':
      if (cashier) return deny('Only the owner can change the shop rules');
      return agent ? approval('Rule changes prepared by an assistant need the owner\'s confirmation') : allow;

    default:
      return deny('Unknown action');
  }
}
