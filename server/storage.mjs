import {statSync,statfsSync,realpathSync} from 'node:fs';
import {ShopError} from './errors.mjs';
export function checkDisk(dir,{uid=process.getuid(),free,device}={}){
 const root='/Volumes/CardShow';
 try{
  const stat=statSync(dir),space=statfsSync(dir);
  if(!dir.startsWith(root+'/')||realpathSync(dir)!==dir||!stat.isDirectory()||stat.uid!==uid||
    stat.dev!==statSync(root).dev||stat.dev===statSync('/').dev||device!==undefined&&stat.dev!==device)throw Error();
  if((free??space.bavail*space.bsize)<256*1024**2)throw new ShopError(507,'low_space','Low disk space. Free space on the external drive before saving.');
  return {ok:true,device:stat.dev};
 }catch(e){
  if(e instanceof ShopError)throw e;
  throw new ShopError(503,'drive','Check the CardShow drive, folder and account. No fallback database.');
 }
}
