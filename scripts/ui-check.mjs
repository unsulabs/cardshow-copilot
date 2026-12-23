import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';

const {values:o}=parseArgs({options:{url:{type:'string'},out:{type:'string'},exercise:{type:'boolean'}}});
const url=new URL(o.url);
assert.equal(url.hostname,'127.0.0.1');
const p=await (await fetch(url.origin+'/api/public')).json();
assert(p.mode==='demo' && p.demo.active==='kanto-vault-collectibles','Use the fictional Kanto booth only');
mkdirSync(o.out,{recursive:true});
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  userDataDir:mkdtempSync(join(tmpdir(),'booth-chrome-')),headless:true,args:['--lang=en-US','--disable-background-networking'],timeout:90000});
let pickerCaptured=false;
let page;
const errors=[];
const wait=selector=>page.waitForSelector(selector,{visible:true,timeout:25000});
const shot=async name=>{
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.evaluate(()=>Promise.all([...document.images].map(i=>{i.loading='eager';return i.decode()})));
 assert(!errors.length,'Browser error on '+name);
 await page.screenshot({path:join(o.out,name+'.png'),fullPage:true});
 console.log('PASS',name)
};
async function login(role){
 page=await (await browser.createBrowserContext()).newPage();
 page.on('pageerror',e=>errors.push(e.name));
 await page.setViewport({width:1440,height:1000});
 await page.goto(url.origin+'/?role='+role);
 await wait('[data-staff]');
 if(role==='owner'&&!pickerCaptured){await shot('ui-01-booth-picker');pickerCaptured=true}
 await page.click('[data-staff]');await wait('#content h1');
}
async function nav(view){
 await page.click('[data-nav="'+view+'"]');
 await wait('#content h1');
 await page.evaluate(()=>scrollTo(0,0))
}
async function click(text){
 assert(await page.evaluate(text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===text);if(b)b.click();return !!b},text),text);
}
const fill=(name,value)=>page.type('[name="'+name+'"]',value);
try{
 await login('owner');
 await shot('ui-02-owner-dashboard');
 for(const [v,f] of Object.entries({approvals:'03-approvals',insights:'04-margins',shift:'05-shift',suppliers:'06-buys',expenses:'07-expenses',audit:'08-audit',settings:'11-settings-team',showcase:'12-showcase-grid'})){
   await nav(v);await shot('ui-'+f);
 }
 await wait('.showpiece');
 const unified=await page.evaluate(()=>!!document.querySelector('[name=sourceFilter]'));
 if(unified){
   await click('Filters');await page.select('[name=sourceFilter]','pricecharting');
   assert.equal(await page.$$eval('.showpiece',xs=>xs.length),4);
   await page.click('.artframe[role=button]');await wait('.inspect');
   assert.match(await page.$eval('.inspect',x=>x.innerText),/PriceCharting/);
   await shot('ui-12b-graded-reference');await page.click('[aria-label=Close]');
 }
 await nav('intake');
 await (await page.$('[name=photo]')).uploadFile(resolve('presets/photos/art-1.svg'));
 await page.waitForFunction(()=>document.querySelector('[name=name]').value==='Charizard ex',{timeout:25000});
 await fill('cost','170');await fill('price','260');await fill('comp','275');await fill('slot','Case A · slot 3');
 await shot('ui-13-photo-intake');
 if(o.exercise){
   await click('Add to Show Case');await wait('.showpiece img[src^="/api/photos/"]');await page.reload();await wait('h1');await nav('showcase');await wait('.showpiece img[src^="/api/photos/"]');
   await page.waitForFunction(()=>[...document.querySelectorAll('.showpiece')].some(c=>c.innerText.includes('Case A · slot 3')&&c.querySelector('img[src^="/api/photos/"]')));
   await shot('ui-13b-saved-photo');
 }
 await nav('trade');await click('+ Add incoming card');
 if(unified){
   await page.select('.tradecard:nth-child(1) [name=referenceId]','raw-513721');
   await page.select('.tradecard:nth-child(2) [name=referenceId]','raw-590027');
   assert.equal(await page.$eval('.tradecard:nth-child(2) [name=value]',x=>x.value),'209.25');
 }else for(const [index,name,value] of [[1,'Lunar Arc','180'],[2,'Ember Wing','80']]){
   for(const [key,val] of Object.entries({name,value,setName:'Solstice'}))await page.type('.tradecard:nth-child('+index+') [name='+key+']',val)
 }
 await page.evaluate(()=>[...document.querySelectorAll('.offer')].find(x=>x.textContent.includes('Charizard ex')&&x.textContent.includes('slot 4')).click());
 await page.$eval('[name=cashIn]',x=>x.value='');await fill('cashIn','20');await click('Evaluate trade');await wait('.COUNTER');
 assert.match(await page.$eval('.COUNTER',x=>x.innerText),/45\.00/);
 await shot('ui-14-trade-desk-counter');await click('Apply counter & requote');await wait('.TAKE');
 await click('Review in Booth POS');await wait('[name=mode]');
 assert.equal(await page.$eval('[name=mode]',x=>x.value),'Mixed');
 await shot('ui-15-booth-pos-hybrid');
 if(o.exercise){
   await click('Complete mixed trade');
   await page.waitForFunction(()=>document.querySelector('#content').innerText.includes('Receipt · T-'),{timeout:8500});
   await shot('ui-15b-mixed-receipt');
 }
 await nav('shows');await wait('.numbers');await shot('ui-16-show-pnl');
 await login('cashier');await shot('ui-09-helper-pos');
 for(const [v,f] of Object.entries({shift:'10-helper-shift',rules:'18-helper-rules',trade:'19-helper-trade',showcase:'17-helper-showcase-no-cost'})){
   await nav(v);assert(!/cost|margin|profit/i.test(await page.$eval('#content',e=>e.innerText)));
   await shot('ui-'+f);
 }
 await page.setViewport({width:390,height:844});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile overflow');
 await shot('ui-20-mobile-showcase');
 if(o.exercise){
   await nav('pos');await wait('.offer');await page.click('.offer');await click('Complete sale');
   await page.waitForFunction(()=>document.querySelector('#content').innerText.includes('Receipt · S-'),{timeout:25000});
   await shot('ui-21-sale-receipt');
   await login('owner');
   for(const [id,slug] of [['binder-boosters-weekend','binder'],['midwest-slab-exchange','slabs'],[p.demo.active,'kanto']]){
     await page.select('#demo-switch',id);await wait('[data-staff]');await page.click('[data-staff]');await wait('#content h1');
     await nav('showcase');await wait('.showpiece');await shot('ui-22-'+slug);
   }
 }
} catch(e) {
 console.error(e.message,errors);
 if(page)console.error(await page.evaluate(()=>[document.querySelector('#content h1')?.textContent,document.querySelector('#content>.notice,.toast')?.textContent].join(' ')));
 process.exitCode=1;
}finally{await browser.close()}
