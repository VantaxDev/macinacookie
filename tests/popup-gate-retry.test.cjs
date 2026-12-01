'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const EXT=path.resolve(process.env.MACINACOOKIE_EXTENSION||path.join(__dirname,'../extension'));
const {createApp}=require(path.join(EXT,'background.js'));
const GATE='macinacookieConsent';
const accepted=()=>({version:1,accepted:true,autoAuthorized:true});
const tick=()=>new Promise(r=>setImmediate(r));
async function flush(){for(let i=0;i<8;i++)await tick();}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function popup(options={}){
 const {failures=1,readHook,responseHook}=options;
 const proof=Object.hasOwn(options,"proof")?options.proof:accepted();
 const calls=[],messages=[],local={[GATE]:structuredClone(proof)},session={};let remaining=failures;
 const event=()=>({listeners:[],addListener(f){this.listeners.push(f);},emit(...v){for(const f of this.listeners)f(...v);}});
 const area=(data,name)=>({get:async key=>{
  calls.push(name+'.get:'+key);if(key===GATE&&remaining>0){remaining--;throw Error('gate temporarily unavailable');}
  const value=structuredClone(data[key]);if(readHook)await readHook(key);return {[key]:value};
 },set:async values=>{calls.push(name+'.set:'+Object.keys(values));Object.assign(data,structuredClone(values));},remove:async key=>{calls.push(name+'.remove:'+key);delete data[key];}});
 const changed=event();
 const api={storage:{local:area(local,'local'),session:area(session,'session'),onChanged:changed},
  runtime:{id:'fixture',getURL:x=>'chrome-extension://fixture/'+x,getPlatformInfo:async()=>({os:'linux'}),onMessage:event(),onStartup:event(),onInstalled:event()},
  permissions:{contains:async()=>true,onAdded:event(),onRemoved:event()},
  cookies:{onChanged:event(),getAll:async()=>{calls.push('cookies.getAll');return [];},get:async()=>{throw Error('not needed');},remove:async()=>{calls.push('cookies.remove');throw Error('forbidden');}},
  alarms:{onAlarm:event(),clear:async()=>{calls.push('alarm.clear');},create:async()=>{calls.push('alarm.create');}}};
 const app=createApp(api,{crypto:webcrypto,now:()=>1700000000000});await app.ready;
 const nodes=new Map();
 const make=()=>{const classes=new Set();return {hidden:false,disabled:false,textContent:'',attrs:{},listeners:{},
  classList:{remove(c){classes.delete(c);},toggle(c,on){if(on)classes.add(c);else classes.delete(c);},contains:c=>classes.has(c)},
  setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,f){this.listeners[k]=f;},
  replaceChildren(...v){this.textContent='';this.append(...v);},append(...v){this.textContent+=v.map(n=>typeof n==='string'?n:n.textContent).join('');}};};
 const el=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 for(const m of fs.readFileSync(path.join(EXT,'popup.html'),'utf8').matchAll(/<[^>]+id="([^"]+)"[^>]*>/g))el(m[1]).hidden=/\shidden(?:\s|>)/.test(m[0]);
 const sender={id:api.runtime.id,url:api.runtime.getURL('popup.html')};
 vm.runInNewContext(fs.readFileSync(path.join(EXT,'popup.js'),'utf8'),{
  Intl,Date,document:{getElementById:el,createElement:make,createTextNode:x=>({textContent:x})},window:{close(){}},
  chrome:{runtime:{sendMessage:async m=>{messages.push(structuredClone(m));const result=await app.request(m,sender);if(responseHook)await responseHook(m,result);return result;}},storage:{onChanged:changed}}
 });await flush();
 return {el,calls,messages,local,app,retry:()=>el('popup-retry').listeners.click(),
  revoke(){local[GATE]={version:1,accepted:false,autoAuthorized:false};changed.emit({[GATE]:{newValue:structuredClone(local[GATE])}},'local');}};
}
function noDeletion(f){
 assert(!f.calls.includes('alarm.create'));assert(!f.calls.includes('cookies.remove'));
 assert(!f.calls.some(c=>c==='local.set:'+GATE));
}
test('real popup retry restores persisted observation in manual-only mode',async()=>{
 const f=await popup();assert.equal(f.el('popup-retry').hidden,false);
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,1);
 await f.retry();await flush();
 assert.equal(f.el('popup-mode').textContent,'Modalità manuale');assert.equal(f.el('popup-retry').hidden,true);
 assert(f.messages.some(m=>m.type==='GET_CONSENT'&&m.retry===true));
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,2);
 assert.deepEqual(f.local[GATE],accepted());noDeletion(f);
});
test('missing, malformed and rejected proofs stay inactive after retry',async()=>{
 for(const proof of [undefined,null,{...accepted(),extra:true},{version:1,accepted:false,autoAuthorized:false}]){
  const f=await popup({proof});assert.equal(f.el('popup-retry').hidden,false);await f.retry();await flush();
  assert.equal(f.el('popup-mode').textContent,'Osservazione inattiva');
  assert.equal((await f.app.request({type:'GET_CONSENT'},{id:'fixture',url:'chrome-extension://fixture/popup.html'})).data.active,false);
  assert.deepEqual(f.local[GATE],proof);assert(!f.calls.some(c=>c.startsWith('cookies.')));noDeletion(f);
 }
});
test('repeated storage failure keeps recovery visible without cookie observation',async()=>{
 const f=await popup({failures:Infinity});await f.retry();await flush();await f.retry();await flush();
 assert.equal(f.el('popup-retry').hidden,false);assert.equal(f.el('popup-mode').textContent,'Osservazione inattiva');
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,3);
 assert(!f.calls.some(c=>c.startsWith('cookies.')));noDeletion(f);
});
test('revocation while gate read is pending prevents a stale follow-up status',async()=>{
 const entered=deferred(),release=deferred();const f=await popup({readHook:async key=>{if(key===GATE){entered.resolve();await release.promise;}}});
 const retry=f.retry();await flush();assert(f.messages.some(m=>m.type==='GET_CONSENT'&&m.retry===true),'manual retry must reach gate before waiting on held response');await entered.promise;f.revoke();await flush();
 const statuses=f.messages.filter(m=>m.type==='GET_STATUS').length;
 release.resolve();await retry;await flush();
 assert.equal(f.el('popup-mode').textContent,'Osservazione inattiva');
 assert.equal(f.messages.filter(m=>m.type==='GET_STATUS').length,statuses,'obsolete recovery must stop before another status dispatch');
 assert(!f.calls.some(c=>c.startsWith('cookies.')));noDeletion(f);
});
test('late active status cannot overwrite newer revoked popup state',async()=>{
 const entered=deferred(),release=deferred();const f=await popup({responseHook:async(m,r)=>{
  if(m.type==='GET_STATUS'&&r.data?.consent?.active){entered.resolve();await release.promise;}
 }});
 const retry=f.retry();await flush();assert(f.messages.some(m=>m.type==='GET_CONSENT'&&m.retry===true),'manual retry must reach gate before waiting on held response');await entered.promise;f.revoke();await flush();
 assert.equal(f.el('popup-mode').textContent,'Osservazione inattiva');
 release.resolve();await retry;await flush();
 assert.equal(f.el('popup-mode').textContent,'Osservazione inattiva');assert.equal(f.el('popup-total').textContent,'—');
 assert.equal(f.el('popup-mode').classList.contains('is-active'),false);noDeletion(f);
});
