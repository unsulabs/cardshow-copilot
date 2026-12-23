import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proofProduct } from '../scripts/proof-stock.mjs';

const sleeves = { id: 'sleeves', categoryId: 'accessories', unit: 'pack', stock: 2 };
const card = { id: 'card_1', unit: 'piece', stock: 1 };
test('Proof prefers two remaining packs over a single card', () => {
  assert.equal(proofProduct([card, sleeves]), 'sleeves');
});
test('Proof can sell the last unit and ignores sold-out packs', () => {
  assert.equal(proofProduct([{ ...sleeves, stock: 0 }, card]), 'card_1');
  assert.equal(proofProduct([{ ...sleeves, stock: 1 }]), 'sleeves');
});
test('Proof stops before checkout on invalid inventory', () => {
  for (const input of [null, [], [{stock: 3}], [{...card, stock: 0}], [{...card, outOfStock:true}],
    [{...card, id: "bad'id"}], [{...card, stock: 0.5}]]) assert.throws(() => proofProduct(input), /Cannot verify sale/);
});
