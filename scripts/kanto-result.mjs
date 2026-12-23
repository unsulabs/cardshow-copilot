import {DatabaseSync} from 'node:sqlite';
import {zstdDecompressSync} from 'node:zlib';
import {realpathSync} from 'node:fs';
import {join} from 'node:path';

// This private demo operator only reads the exact turn it dispatched. No history API for clients.
export function completedTurn(root,role,id){
 const agent=role==='cashier'?'shop-cashier':role==='owner'?'shop-owner':null;
 if(!agent||!/^[a-f0-9-]{36}$/.test(id))throw Error('Role mismatch');
 const file=join(root,'agents',agent,'agent','openclaw-agent.sqlite');
 if(realpathSync(file)!==file)throw Error('Session mismatch');
 const db=new DatabaseSync(file,{readOnly:true,timeout:1000});
 try{
  const rows=db.prepare(`SELECT t.event_json,t.event_zstd FROM transcript_events t
   JOIN session_nodes s ON s.current_session_id=t.session_id
   WHERE s.session_key=? AND t.message_role IS NOT NULL ORDER BY t.seq LIMIT 80`).all('agent:'+agent+':kanto-'+id);
  const messages=rows.map(r=>JSON.parse(r.event_json||zstdDecompressSync(r.event_zstd).toString()).message);
  if(!messages.length)return null;
  if(messages[0]?.role!=='user'||messages.slice(1).some(m=>m?.role==='user'))throw Error('Session mismatch');
  const last=messages.at(-1);
  if(last?.role!=='assistant'||last.stopReason!=='stop')return null;
  if(last.provider!=='opencode-go'||last.model!=='deepseek-v4.1-flash')throw Error('Unverified provider response');
  return messages.slice(1);
 }finally{db.close()}
}
