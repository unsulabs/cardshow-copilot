// Optional read-only module cache for the external HDD rehearsal. No package files are changed.
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const {PK,RUN}=process.env;
if(PK!=='/Volumes/CardShow/tools/openclaw/lib/node_modules/openclaw'||!/^\/Volumes\/CardShow\/evidence\/mobile-[a-zA-Z0-9]+$/.test(RUN))throw Error('External rehearsal only');
const pkg=join(PK,'node_modules/typebox');
const root=pathToFileURL(pkg+'/').href;
const bytes=readFileSync(join(RUN,'typebox-cache.json'));
if(createHash('sha256').update(bytes).digest('hex')!=='e365fe015cbee60562d40416c5471ac43dc436a5f376eab2b7ffb7730bef42be'
 ||JSON.parse(readFileSync(join(pkg,'package.json'))).version!=='1.4.5')throw Error('TypeBox cache mismatch');
const modules=JSON.parse(bytes);
registerHooks({
 resolve(spec,context,next){
   if(context.parentURL?.startsWith(root)&&/^\.\.?\//.test(spec)){
     const url=new URL(spec,context.parentURL).href;
     if(url.startsWith(root)&&Object.hasOwn(modules,url.slice(root.length)))return {url,shortCircuit:true,format:'module'};
   }
   return next(spec,context);
 },
 load(url,context,next){
   if(url.startsWith(root)&&Object.hasOwn(modules,url.slice(root.length)))
     return {shortCircuit:true,format:'module',source:modules[url.slice(root.length)]};
   return next(url,context);
 }
});
