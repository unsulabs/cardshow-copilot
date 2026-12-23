import {readFileSync,realpathSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join,dirname} from 'node:path';
import {references} from './market.mjs';

// sips produces top-down BGR/BGRA. Discard alpha, never infer grade or condition.
export function pixels(buf) {
  const at=buf.readUInt32LE(10),step=buf.readUInt16LE(28)/8;
  if(buf.toString('ascii',0,2)!=='BM'||buf.readInt32LE(18)!==24||buf.readInt32LE(22)!==-32||
    ![3,4].includes(step)||buf.length<at+768*step)throw Error('Invalid thumbnail');
  return Array.from({length:2304},(_,i)=>buf[at+Math.floor(i/3)*step+i%3]);
}

export function nearest(image,entries) {
  if(image.length!==2304||entries.length<2)return null;
  const ranked=entries.filter(e=>e.vector.length===image.length).map(({id,vector})=>({
    id,error:image.reduce((n,x,i)=>n+Math.abs(x-vector[i]),0)/image.length
  })).sort((a,b)=>a.error-b.error);
  if(ranked.length<2||ranked[0].error>14||ranked[1].error-ranked[0].error<12)return null;
  return ranked[0].id;
}

// Only enabled for a local demo with a prepared, non-secret reference index.
const cache=new Map();
export function visualMatch(shop,file) {
 if(shop.meta('binder_vectors')){
  try{
   const dest=join(dirname(file.path),randomUUID()+'.bmp');
   execFileSync('/usr/bin/sips',['-z','32','24','-s','format','bmp',file.path,'--out',dest],{stdio:'ignore',timeout:15000});
   const id=nearest(pixels(readFileSync(dest)),JSON.parse(shop.meta('binder_vectors')));
   const ref=JSON.parse(shop.meta('binder_v1')).catalog.find(x=>x.id===id);
   if(ref)return {visualCandidate:{...ref,method:'Local catalog',conditionVerified:false}};
  }catch{}
  return {};
 }
  const dir=process.env.CARDSHOW_VISUAL_DIR;
  try {
    const home=process.env.CARDSHOW_HOME,root=process.env.RUN;
    if(!home||!dir||realpathSync(dir)!==dir||realpathSync(shop.file)!==shop.file)return {};
    const rehearsal=process.env.CARDSHOW_REHEARSAL==='1'&&root?.startsWith(home+'/evidence/mobile-')&&
      ['walking','repeat','stage'].some(name=>dir===root+'/'+name+'/visual'&&shop.file===root+'/'+name+'/demo/kanto-vault-collectibles.db');
    if(!rehearsal&&!(dir.startsWith(home+'/data/demo/')&&shop.file.startsWith(join(dir,'../demo')+'/')))return {};
    const refs=references(shop).filter(r=>r.grading==='raw');
    const key=dir+':'+file.attachmentId;
    if(!cache.has(key)){
      const entries=JSON.parse(readFileSync(join(dir,'vectors.json'),'utf8'));
      const dest=join(dir,randomUUID()+'.bmp');
      execFileSync('/usr/bin/sips',['-z','32','24','-s','format','bmp',file.path,'--out',dest],
        {stdio:'ignore',timeout:10000});
      const id=nearest(pixels(readFileSync(dest)),entries);
      if(cache.size>=100)cache.clear();
      cache.set(key,id);
    }
    const ref=refs.find(r=>r.id===cache.get(key));
    if(ref)return {visualCandidate:{referenceId:ref.id,name:ref.name,setName:ref.setName,cardNumber:ref.cardNumber,method:'local catalog image comparison',conditionVerified:false}};
  }catch{/* A failed comparison must never prevent manual input. */}
  return {};
}
