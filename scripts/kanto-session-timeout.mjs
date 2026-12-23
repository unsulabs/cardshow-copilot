// Process-local compatibility for the verified OpenClaw build on the external HDD.
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {appendFileSync} from 'node:fs';
const {PK,U,RUN,OPENCLAW_STATE_DIR}=process.env;
if(PK!=='/Volumes/CardShow/tools/openclaw/lib/node_modules/openclaw'||U!==RUN+'/unified'||U!==OPENCLAW_STATE_DIR)throw Error('Kanto only');
const file=pathToFileURL(PK+'/dist/session-transcript-worker-runtime-CDYHmhN5.mjs').href;
registerHooks({load(url,ctx,next){
 const mod=next(url,ctx);
 if(url!==file)return mod;
 const source=Buffer.from(mod.source).toString();
 const site='const runRequest=async(o,s,c,l,u,{timeoutMs:d=6e4,pointRead:f,diagnosticOperation:p}={})';
 if(createHash('sha256').update(source).digest('hex')!=='3966da2b1b554d2d950cb7e71c0d2785de7796439d6471549fc51a5f4fd3d985'||source.split(site).length!==2)
    throw Error('Unexpected session runtime');
 appendFileSync(U+'/session-window.log',new Date().toISOString()+' session worker default 60s -> 240s\n');
 return {...mod,source:source.replace(site,site.replace('6e4','24e4'))};
}});
