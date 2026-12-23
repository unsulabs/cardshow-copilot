import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {zstdCompressSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completedTurn} from '../scripts/kanto-result.mjs';
test('Kanto result requires exact role, request, one user and final Flash response',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'role-response-'))),id=randomUUID();
 for(const role of ['cashier','owner']){
  const dir=join(root,'agents','shop-'+role,'agent');
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(join(dir,'openclaw-agent.sqlite'));
  db.exec('create table session_nodes(session_key,current_session_id);create table transcript_events(session_id,seq,event_json,event_zstd,message_role)');
  assert.equal(completedTurn(root,role,id),null);
  if(role==='cashier'){db.close();continue}
  db.prepare('insert into session_nodes values (?,1)').run('agent:shop-owner:kanto-'+id);
  let i=0;
  const add=message=>db.prepare('insert into transcript_events values(1,?,null,?,?)').run(++i,zstdCompressSync(Buffer.from(JSON.stringify({message}))),message.role);
  add({role:'user'});assert.equal(completedTurn(root,role,id),null);
  const final={role:'assistant',stopReason:'stop',model:'deepseek-v4.1-flash',provider:'opencode-go'};
  add(final);
  assert.deepEqual(completedTurn(root,'owner',id),[final]);
  assert.equal(completedTurn(root,'cashier',id),null);
  assert.equal(completedTurn(root,'owner',randomUUID()),null);
  assert.throws(()=>completedTurn(root,'setup',id));
  add({...final,provider:'other'});assert.throws(()=>completedTurn(root,role,id),/provider/);
  add({role:'user'});assert.throws(()=>completedTurn(root,role,id),/Session/);
  db.close();
 }
});
