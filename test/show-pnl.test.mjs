import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {pnl} from '../server/shows.mjs';
test('Show drawer, purchases, credited inventory and realized net reconcile',()=>{
 const {s,run,add,quote,a,show}=booth(),id=add(10000,{fromDrawer:true});
 run('trade.complete',{tradeId:quote(id,{incomingCashCents:2500}).result.id});
 let p=pnl(s);assert.equal(p.net,3800);assert.equal(p.inventoryAdded,13500);assert.equal(p.expected,p.opening-3500);
 run('shift.close',{countedCents:6500});run('shift.close',{countedCents:10000},a);
 run('show.close',{showId:show});assert.equal(pnl(s).difference,0);assert.equal(pnl(s).show.status,'closed');
 run('show.open',{name:'Next'});assert.equal(pnl(s).net,0);assert.equal(pnl(s,show).net,3800);
});
test('Underpriced graded card creates a show leak',()=>{
 const {s,run,add}=booth(),id=add(8000,{grading:'graded',grader:'CGC',grade:'9',condition:null});
 run('sale.create',{lines:[{productId:id,qty:1}],paymentMethod:'cash'});assert.equal(pnl(s).leaks.length,1);
});
test('Card expenses reduce show profit but only cash expenses affect the drawer',()=>{
 const {s,run}=booth(),start=pnl(s);
 const expense=method=>run('expense.create',{method,amountCents:800,category:'supplies',description:'Sleeves'});
 expense('card');expense('cash');assert.throws(()=>expense('trade'));
 const p=pnl(s);assert.equal(p.expected,start.expected-800);assert.equal(p.net,start.net-1600);
 assert.equal(p.cashExpenses,800);assert.equal(p.expenses,1600);s.close();
});
