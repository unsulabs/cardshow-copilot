import {createHash} from 'node:crypto';
import {readdirSync,realpathSync,lstatSync,openSync,constants,readFileSync,fstatSync,closeSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fail} from './errors.mjs';
import {upload,intake} from './cards.mjs';
import {visualMatch} from './visual-match.mjs';

// The API never accepts a path or returns a filename. Only the owner's fresh inbound media is eligible.
function available(s,a){
 if(a.role!=='owner'||a.channel!=='agent')throw fail.forbidden('Owner assistant only');
 const state=process.env.CARDSHOW_OWNER_STATE_DIR;
 if(!state||!process.env.CARDSHOW_HOME)return [];
 const dir=resolve(state,'media/inbound');
 if(!existsSync(dir))return [];
 if(realpathSync(dir)!==dir||!dir.startsWith(realpathSync(process.env.CARDSHOW_HOME)+'/'))throw fail.forbidden('Invalid media directory');
 const used=JSON.parse(s.meta('claimed_photos')||'{}');
 return readdirSync(dir,{withFileTypes:true}).flatMap(d=>{
   if(!d.isFile()||!/^.+\.(jpe?g|png)$/i.test(d.name))return [];
   const path=join(dir,d.name),stat=lstatSync(path,{throwIfNoEntry:false});
   if(!stat?.isFile()||stat.nlink!==1||stat.size>8*1024*1024||stat.size===0||Math.abs(Date.now()-stat.mtimeMs)>900000)return [];
   const attachmentId=createHash('sha256').update([d.name,stat.ino,stat.size,stat.mtimeMs].join('|')).digest('hex').slice(0,24);
   if(used[attachmentId])return [];
   return [{attachmentId,receivedAt:new Date(stat.mtimeMs).toISOString(),bytes:stat.size,path,ino:stat.ino}];
 }).sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)).slice(0,10);
}
export const attachments=(s,a)=>available(s,a).map(({path,ino,...info})=>({...info,...visualMatch(s,{...info,path})}));
export function intakeFromChat(s,a,c,ctx){
 if(!c.attachmentId)return intake(s,a,c);
 if(c.photoId||!c.commandId&&!ctx.approved)throw fail.bad('Use a unique commandId with one attachment');
 const file=available(s,a).find(x=>x.attachmentId===c.attachmentId);
 if(!file)throw fail.conflict('Missing, expired or previously used attachment. Attach the photo again.');
 if(ctx.approved?.dry)return intake(s,a,c);
 const fd=openSync(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);
 let image;
 try{
  const st=fstatSync(fd);
  if(!st.isFile()||st.ino!==file.ino||st.size!==file.bytes||st.nlink!==1||new Date(st.mtimeMs).toISOString()!==file.receivedAt)throw fail.conflict('Attachment changed');
  image=readFileSync(fd);
 }finally{closeSync(fd)}
 const photo=upload(s,a,{data:image.toString('base64')});
 const out=intake(s,a,{...c,photoId:photo.id});
 const claimed=JSON.parse(s.meta('claimed_photos')||'{}');
 s.setMeta('claimed_photos',JSON.stringify({...claimed,[file.attachmentId]:photo.id}));
 return out;
}
