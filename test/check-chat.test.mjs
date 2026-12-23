import {checkChat} from '../scripts/check-chat.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const reply={role:'assistant',provider:'opencode-go',model:'deepseek-v4.1-flash',stopReason:'stop'};
const err={role:'toolResult',toolName:'exec',isError:true,content:'Forbidden'};
test('Empty answers cannot pass',()=>assert.ok(checkChat([reply],' ')));
test('Answered tool failures remain failures',()=>assert.ok(checkChat([err,reply],'Done')));
test('Only expected refusals can proceed to audit',()=>{
  assert.equal(checkChat([err,reply],'Denied',true),null);
  assert.ok(checkChat([{...err,content:'Timeout'},reply],'Denied',true));
});
