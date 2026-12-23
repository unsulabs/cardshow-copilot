import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,utimesSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {booth,raw} from './booth.mjs';
import {attachments} from '../server/attachments.mjs';
import {inventory} from '../server/cards.mjs';

test('Only the owner assistant may claim a fresh photo once, without revealing paths',t=>{
 const root=mkdtempSync(join(tmpdir(),'oc-photo-'));

 const home=process.env.CARDSHOW_HOME,previous=process.env.CARDSHOW_OWNER_STATE_DIR;
 process.env.CARDSHOW_HOME=root;process.env.CARDSHOW_OWNER_STATE_DIR=join(root,'owner');
 t.after(()=>{for(const [key,x] of [['CARDSHOW_HOME',home],['CARDSHOW_OWNER_STATE_DIR',previous]])if(x===undefined)delete process.env[key];else process.env[key]=x});
 const dir=join(root,'owner/media/inbound');mkdirSync(dir,{recursive:true});
 const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 writeFileSync(join(dir,'fresh.png'),data);writeFileSync(join(dir,'old.png'),data);
 symlinkSync(join(dir,'fresh.png'),join(dir,'link.png'));utimesSync(join(dir,'old.png'),0,0);
 const {s,o,a,run}=booth();s.file=join(root,'shop.db');
 const agent={...o,channel:'agent'};
 assert.throws(()=>attachments(s,{...a,channel:'agent'}));
 const available=attachments(s,agent);assert.equal(available.length,1);assert(!JSON.stringify(available).includes('fresh.png'));
 const c={...raw,attachmentId:available[0].attachmentId,buyCostCents:500,stickerPriceCents:950,commandId:'photo-intake-01'};
 assert.throws(()=>run('card.intake',{...c,attachmentId:'../old.png'},agent));
 run('card.intake',c,agent);assert(run('card.intake',c,agent).replayed);
 assert.throws(()=>run('card.intake',{...c,commandId:'photo-intake-02'},agent));
 assert.equal(attachments(s,agent).length,0);assert.match(inventory(s,a)[0].photo_path,/^\/api\/photos\//);s.close();
});
