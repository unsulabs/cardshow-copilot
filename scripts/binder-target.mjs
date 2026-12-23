import {realpathSync,statSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
export function target(dir){
 if(typeof dir!=='string'||!/^\/Volumes\/CardShow\/(?:data\/binder-[a-z0-9-]{2,46}|evidence\/binder-37-84\/demo)$/.test(dir)||realpathSync(dir)!==dir)throw Error('Select a private binder or the isolated demo');
 const db=join(dir,'shop.db');
 if(realpathSync(db)!==db||!statSync(db).isFile())throw Error('Check database');
 return db;
}
export function bind(dir,db,group,port){
 const path=target(dir);
 if(!/^binder-[a-z0-9]{3,15}$/.test(group)||!/^43\d\d$/.test(port))throw Error('Check routing');
 const team=db.staffList();
 if(!team.length||new Set(team.map(p=>p.role)).size!==team.length)throw Error('Choose one account per role');
 const binding={group,port,dir,ino:statSync(path).ino,team,business:db.profile.business.name};
 writeFileSync(join(dir,'routing.json'),JSON.stringify(binding),{mode:0o600,flag:'wx'});
}
export function loadBinding(dir){
 const db=target(dir),path=join(dir,'routing.json');
 if(realpathSync(path)!==path||statSync(path).mode&63||statSync(path).uid!==process.getuid())throw Error('Private operator binding required');
 const data=JSON.parse(readFileSync(path,'utf8'));
 if(data.dir!==dir||data.ino!==statSync(db).ino||!/^binder-[a-z0-9]{3,15}$/.test(data.group))throw Error('Reprovision after restore');
 return data;
}
