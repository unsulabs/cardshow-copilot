import {realpathSync,statSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {PRESETS} from '../server/demo.mjs';

export function guard({dir,demo,app,agent,preset}){
 const root=process.env.CARDSHOW_HOME;
 const safe=p=>/^[1-9]\d{3,4}$/.test(p)&&+p<=65535&&![4174,4175].includes(+p);
 if(!demo||!(root==='/Volumes/CardShow')||!Object.hasOwn(PRESETS,preset)||
    !safe(app)||!safe(agent)||+app===+agent) throw Error('Specify an isolated demo, preset and two dedicated ports');
 if(typeof dir!=='string'||!dir.startsWith(root+'/evidence/mobile-')||
    !/^mobile-[a-zA-Z0-9]+\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(dir.slice(root.length+10))||
    realpathSync(dir)!==dir||statSync(root).dev===statSync('/').dev||statSync(dir).dev!==statSync(root).dev)
   throw Error('Expected external rehearsal directory');
 for(const p of [join(dir,'demo'),join(dir,'demo','active.json'),join(dir,'demo',preset+'.db')])
   if(existsSync(p)&&realpathSync(p)!==p)throw Error('Unexpected demo alias');
 const active=join(dir,'demo','active.json');
 if(existsSync(active)&&JSON.parse(readFileSync(active)).preset!==preset)throw Error('Unexpected demo identity');
 return dir;
}
