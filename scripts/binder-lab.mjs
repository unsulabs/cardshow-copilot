import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
import {createAgentServer,createHumanServer} from '../server/http.mjs';
import {checkDisk} from '../server/storage.mjs';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
const dataDir='/Volumes/CardShow/evidence/binder-37-84/demo';
checkDisk(dataDir);
const file=dataDir+'/shop.db';
const profile=loadPreset('kanto-vault-collectibles');
profile.business.name='Juniper Card Club';
profile.products=[];
profile.staff=[{id:'lee',role:'owner',name:'Lee'},{id:'sky',role:'cashier',name:'Sky'}];
const fresh=!existsSync(file);
const shop=fresh?Shop.create(file,profile):Shop.open(file);
if(fresh){shop.setMeta('fixture','juniper');shop.setMeta('pin_setup','locked')}
if(shop.meta('fixture')!=='juniper'||shop.profile.business.name!==profile.business.name)throw Error('Wrong fixture');
process.env.CARDSHOW_COPILOT_PROFILE=dataDir;
const blocked=()=>{throw Error('Fixed demo')};
const manager={dataDir,fixture:true,shop,demo:true,mode:'demo',preset:'juniper',generation:0,
 credentials:()=>null,presets:()=>[],switchDemo:blocked,resetDemo:blocked,checkDisk:()=>checkDisk(dataDir)};
const ui=createHumanServer({manager,publicDir:resolve('public')}),api=createAgentServer({manager});
ui.listen(4329,'127.0.0.1');api.listen(4330,'127.0.0.1');
process.on('SIGTERM',()=>ui.close(()=>api.close(()=>shop.close())));
