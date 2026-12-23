import test from 'node:test';
import assert from 'node:assert/strict';
import {pixels,nearest} from '../server/visual-match.mjs';
const vector=v=>Array.from({length:2304},(_,i)=>v+i%17);
const refs=[{id:'a',vector:vector(20)},{id:'b',vector:vector(60)}];
test('Visual lookup accepts a close match and rejects unknown and ambiguous photos',()=>{
  assert.equal(nearest(vector(64),refs),'b');
  assert.equal(nearest(vector(137),refs),null);
  assert.equal(nearest(vector(23),[...refs,{id:'c',vector:vector(24)}]),null);
  assert.equal(nearest(vector(20),refs.slice(0,1)),null);
});
test('Invalid or incomplete thumbnails cannot identify a card',()=>{
  assert.throws(()=>pixels(Buffer.alloc(54)));
  assert.equal(nearest([],refs),null);
});
