import {createHash} from 'node:crypto';
import {join,dirname} from 'node:path';
import {mkdirSync,readFileSync,writeFileSync,realpathSync,statSync,chmodSync} from 'node:fs';
import {Shop} from './shop.mjs';
import {destination} from './ledger.mjs';
import {fail} from './errors.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const write=(f,data)=>writeFileSync(f,data,{flag:'wx',mode:0o600});
function read(file){
 if(realpathSync(file)!==file||!statSync(file).isFile())throw fail.bad('Unexpected archive path');
 return readFileSync(file);
}
function originals(from,to,rows){
 mkdirSync(join(to,'photos'),{mode:0o700});
 for(const r of rows){
  if(!/^[a-zA-Z0-9_-]+\.(jpeg|jpg|png|svg)$/i.test(r.file_path))throw fail.bad('Invalid photo path');
  const data=read(join(from,'photos',r.file_path));
  if(hash(data)!==r.sha256||data.length!==r.bytes)throw fail.bad('Photo integrity check failed');
  write(join(to,'photos',r.file_path),data);
 }
}
export function archive(s,a){
 if(a.role!=='owner'||a.channel!=='ui')throw fail.forbidden('Private backup');
 const dir=destination('archive'),backup=s.backup(a),data=JSON.stringify(backup);
 originals(dirname(s.file),dir,backup.tables.card_photos);
 write(join(dir,'tables.json'),data);
 write(join(dir,'manifest.json'),JSON.stringify({version:1,tables:hash(data),photos:backup.tables.card_photos.map(r=>r.sha256)}));
 return {dir,restored:recover(dir),photos:backup.tables.card_photos.length};
}
export function recover(dir){
 const manifest=JSON.parse(read(join(dir,'manifest.json'))),bytes=read(join(dir,'tables.json'));
 if(manifest.version!==1||hash(bytes)!==manifest.tables)throw fail.bad('Invalid archive integrity');
 const backup=JSON.parse(bytes),rows=backup.tables.card_photos;
 if(JSON.stringify(rows.map(r=>r.sha256))!==JSON.stringify(manifest.photos))throw fail.bad('Photo manifest mismatch');
 const target=destination('recovery'),file=join(target,'recovered.db');
 originals(dir,target,rows);
 const shop=Shop.restoreInto(file,backup);
 try{
  chmodSync(file,0o600);
  if((statSync(target).mode&63)||(statSync(file).mode&63)||!shop.verifyAudit().ok||shop.get('PRAGMA integrity_check').integrity_check!=='ok'||shop.get('PRAGMA foreign_key_check'))throw fail.bad('Invalid recovery');
 }finally{shop.close()}
 return file;
}
