import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeExec,adaptExec} from '../scripts/cardshow-exec.mjs';
test('Simple commands retain identity',()=>{const a={command:'cardctl get me'};assert.equal(normalizeExec(a),a)});
test('Aliases keep sandbox and original command untouched',()=>{
  const a=Object.freeze({command:'cardctl get me',host:'sandbox',timeout:30,cwd:'/sandbox/workspace'});
  assert.deepEqual(normalizeExec(a),{host:'sandbox',command:a.command,timeoutSeconds:30,workdir:a.cwd});
});
test('Conflicting parameters are rejected',()=>{
  for (const x of [{timeout:2,timeoutSeconds:1},{cwd:'a',workdir:'b'}])assert.throws(()=>normalizeExec(x),/Conflicting/);
});
test('Invalid aliases are rejected',()=>{
  for (const x of [{timeout:0},{timeout:'4'},{timeout:601},{cwd:'\0'},{cwd:''}])assert.throws(()=>normalizeExec(x),/Invalid/);
});
test('Unknown OpenClaw builds are rejected',()=>assert.throws(()=>adaptExec(''),/Unrecognized/));
