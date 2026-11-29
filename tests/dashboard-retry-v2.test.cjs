'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const EXT=path.resolve(process.env.MACINACOOKIE_EXTENSION||path.join(__dirname,'../extension'));
const tick=()=>new Promise(r=>setImmediate(r));
function dashboard(bridge){
 const nodes=new Map(),pending=[],calls=[];
 const make=()=>({hidden:false,disabled:false,value:'',checked:false,open:false,textContent:'',attrs:{},listeners:{},
  classList:{toggle(){},remove(){}},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,f){this.listeners[k]=f;},
  append(){},replaceChildren(){},querySelectorAll(){return [];},close(){this.open=false;}});
 const el=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 const html=fs.readFileSync(path.join(EXT,'dashboard.html'),'utf8');
 for(const m of html.matchAll(/<[^>]+id="([^"]+)"[^>]*>/g))el(m[1]).hidden=/\shidden(?:\s|>)/.test(m[0]);
 vm.runInNewContext(fs.readFileSync(path.join(EXT,'dashboard.js'),'utf8'),{
  Intl,Date,setInterval(){},document:{body:el('body'),hidden:false,addEventListener(){},getElementById:el,
   createElement:make,createTextNode:t=>({textContent:t}),createDocumentFragment:make},
  chrome:{storage:{onChanged:{addListener(){}}},runtime:{sendMessage:m=>{
   calls.push(m.type);if(bridge)return bridge(m);return new Promise((resolve,reject)=>pending.push({type:m.type,resolve,reject}));}}}
 });
 return {el,pending,calls};
}
const status=active=>({consent:{active},settings:{maxAgeDays:30,intervalHours:24,autoEnabled:false,excludedDomains:[]},stats:null,hasPermissions:active,scanAvailable:active});
const {webcrypto}=require('node:crypto');
const {createApp}=require(path.join(EXT,'background.js'));
const GATE='macinacookieConsent';
const STATE='macinacookieState';
const clone=x=>structuredClone(x);
const event=()=>({listeners:[],addListener(fn){this.listeners.push(fn)},emit(...values){for(const fn of this.listeners)fn(...values)}});
const valid=(autoAuthorized=false)=>({version:1,accepted:true,autoAuthorized});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
function fixture(initial={},hooks={}){
 const local=clone(initial),session={},calls=[];
 const cookie={storeId:'0',domain:'fixture.test',path:'/',name:'login',value:'SYNTHETIC-ONLY',secure:true,httpOnly:true,session:false,hostOnly:true,sameSite:'lax',expirationDate:9999999999};
 const area=(data,label)=>({get:async key=>{calls.push(label+'.get:'+key);if(hooks.read)await hooks.read(key);return {[key]:clone(data[key])};},set:async value=>{calls.push(label+'.set:'+Object.keys(value));if(hooks.write)await hooks.write(value);Object.assign(data,clone(value));},remove:async key=>{calls.push(label+'.remove:'+key);if(hooks.sessionRemove)await hooks.sessionRemove();delete data[key];}});
 const api={storage:{onChanged:event(),local:area(local,'local'),session:area(session,'session')},runtime:{id:'fixture',getURL:p=>'chrome-extension://fixture/'+p,getPlatformInfo:async()=>({os:'linux'}),onStartup:event(),onInstalled:event(),onMessage:event()},permissions:{contains:async()=>true,onAdded:event(),onRemoved:event()},alarms:{clear:async()=>{calls.push('alarm.clear')},create:async()=>{calls.push('alarm.create')},onAlarm:event()},cookies:{getAll:async()=>{calls.push('cookies.getAll');if(hooks.scan)await hooks.scan();return [clone(cookie)];},get:async()=>{calls.push('cookies.get');if(hooks.get)await hooks.get();return clone(cookie);},remove:async details=>{calls.push('cookies.remove');if(hooks.remove)await hooks.remove();return details;},onChanged:event()}};
 const crypto={subtle:{digest:async(...args)=>{calls.push('hash');if(hooks.hash)await hooks.hash();return webcrypto.subtle.digest(...args);}},randomUUID:()=>webcrypto.randomUUID()};
 const app=createApp(api,{crypto,now:()=>1700000000000});
 const sender={id:'fixture',url:api.runtime.getURL('dashboard.html')};
 const request=(type,extra={})=>app.request({type,...extra},sender);
 return {local,session,calls,api,app,request,cookie,sender};
}

async function flush(){for(let i=0;i<12;i++)await tick();}
const seed=()=>({[GATE]:valid(),[STATE]:{version:1,settings:{maxAgeDays:30,intervalHours:24,autoEnabled:false,excludedDomains:['protected.test']},records:{},trackingSince:1700000000000,nextRunAt:null,lastRun:null}});
test('v2 real dashboard bridge exposes gate error and explicitly rereads valid persisted proof',async()=>{
 let fail=true;const f=fixture(seed(),{read:async key=>{if(key===GATE&&fail)throw Error('gate read failed');}});
 f.api.permissions.contains=async()=>false;await f.app.ready;
 const before=clone(f.local);
 const d=dashboard(m=>f.request(m.type,m));await flush();
 assert.equal(d.el('retry-status').hidden,false,'actual warning response must expose retry');
 assert.equal(d.el('preview-button').disabled,true);
 assert.deepEqual(f.calls,['local.get:'+GATE]);
 fail=false;await d.el('retry-status').listeners.click();await flush();
 assert.equal((await f.request('GET_CONSENT')).data.active,true);
 assert.equal(d.el('retry-status').hidden,true);
 assert.equal(d.el('revoke-observation').hidden,false);
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,2,'explicit retry must reread gate');
 assert.deepEqual(f.local,before,'no grant/settings write');
 assert(!f.calls.some(c=>c.includes('.set:')||c.startsWith('cookies.')||c==='hash'||c==='alarm.create'));
});
test('v2 ongoing gate failure stays inactive/retryable without any sensitive operations',async()=>{
 const f=fixture(seed(),{read:async key=>{if(key===GATE)throw Error('still failed');}});await f.app.ready;
 const d=dashboard(m=>f.request(m.type,m));await flush();
 await d.el('retry-status').listeners.click();await flush();
 assert.equal(d.el('retry-status').hidden,false);assert.equal(d.el('preview-button').disabled,true);
 assert.equal((await f.request('GET_CONSENT')).data.active,false);
 assert.deepEqual(f.calls,['local.get:'+GATE,'local.get:'+GATE]);
});
test('v2 revoked or malformed durable proof never implicitly grants observation',async()=>{
 for(const proof of [undefined,{version:1,accepted:false,autoAuthorized:false},{...valid(),extra:true}]){
  let fail=true;const f=fixture({[GATE]:proof},{read:async()=>{if(fail)throw Error('gate failed');}});await f.app.ready;
  fail=false;await f.request('GET_CONSENT',{retry:true});
  assert.equal((await f.request('GET_CONSENT')).data.active,false);
  assert.deepEqual(f.calls,['local.get:'+GATE,'local.get:'+GATE]);
 }
});
test('v2 revocation during retry invalidates stale accepted proof and preserves inactive UI',async()=>{
 let fail=true;const entered=deferred(),release=deferred();
 const f=fixture(seed(),{read:async key=>{if(key!==GATE)return;if(fail)throw Error('first');entered.resolve();await release.promise;}});await f.app.ready;
 const d=dashboard(m=>f.request(m.type,m));await flush();fail=false;
 const retry=d.el('retry-status').listeners.click();await flush();
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,2,'retry must dispatch the second read');await entered.promise;
 // Keep the synthetic read result accepted=true to exercise the revision fence,
 // not merely a later snapshot containing accepted=false.
 f.api.storage.onChanged.emit({[GATE]:{newValue:{version:1,accepted:false,autoAuthorized:false}}},'local');
 release.resolve();await retry;await flush();
 assert.equal((await f.request('GET_CONSENT')).data.active,false);
 assert.equal(d.el('preview-button').disabled,true);
 assert(!f.calls.some(c=>c.includes('.set:')||c.startsWith('cookies.')||c==='hash'));
});
test('v2 dirty active-to-inactive retry keeps edits but disables all active controls',async()=>{
 const d=dashboard();d.pending[0].resolve({ok:true,data:{active:true}});await tick();
 d.pending.at(-1).reject(Error('partial failure'));await tick();
 d.el('excluded-domains').value='keep.example.test';d.el('excluded-domains').listeners.input();
 const retry=d.el('retry-status').listeners.click();
 d.pending.at(-1).resolve({ok:true,data:{active:false}});await tick();
 d.pending.at(-1).resolve({ok:true,data:status(false)});await retry;
 assert.equal(d.el('excluded-domains').value,'keep.example.test');assert.equal(d.el('dirty-badge').hidden,false);
 for(const id of ['excluded-domains','save-settings','preview-button','delete-button'])assert.equal(d.el(id).disabled,true,id);
 assert(d.calls.every(x=>['GET_CONSENT','GET_STATUS'].includes(x)));
});

test('v2 recovery never inherits stored automatic deletion authorization',async()=>{
 let fail=true;const initial=seed();initial[GATE]=valid(true);initial[STATE].settings.autoEnabled=true;
 initial[STATE].nextRunAt=1;
 const f=fixture(initial,{read:async key=>{if(key===GATE&&fail)throw Error('failed');}});
 f.api.permissions.contains=async()=>false;await f.app.ready;fail=false;
 await f.request('GET_CONSENT',{retry:true});
 const result=await f.request('GET_STATUS');assert.equal(result.ok,true);assert.equal(result.data.consent.active,true);
 assert.equal(result.data.settings.autoEnabled,false);
 assert(!f.calls.some(c=>c.startsWith('cookies.')||c.includes('.set:')||c==='alarm.create'));
 assert.deepEqual(f.local,initial);
});

test('v2 explicit revoke invalidates queued retry before its read dispatch',async()=>{
 const f=fixture(seed(),{read:async key=>{if(key===GATE)throw Error('failed');}});await f.app.ready;
 const retry=f.request('GET_CONSENT',{retry:true});const revoke=f.request('REVOKE_CONSENT');
 await retry;assert.equal((await revoke).ok,true);
 assert.equal((await f.request('GET_CONSENT')).data.active,false);
 assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,1);
 assert.equal(f.local[GATE].accepted,false);
});
test('v2 untrusted retry cannot reread a failed gate',async()=>{
 const f=fixture(seed(),{read:async()=>{throw Error('failed');}});await f.app.ready;
 const result=await f.app.request({type:'GET_CONSENT',retry:true},{...f.sender,id:'foreign'});
 assert.equal(result.ok,false);assert.deepEqual(f.calls,['local.get:'+GATE]);
});
test('v2 retry cannot clear an unsaved revocation warning or restore its old proof',async()=>{
 const f=fixture(seed(),{read:async key=>{if(key===GATE)throw Error('read failed');},write:async()=>{throw Error('write failed');}});
 await f.app.ready;assert.equal((await f.request('REVOKE_CONSENT')).ok,false);
 const before=(await f.request('GET_CONSENT')).data;
 assert.equal(before.active,false);assert.match(before.warning,/Disattivazione non salvata/);
 const after=(await f.request('GET_CONSENT',{retry:true})).data;
 assert.deepEqual(after,before);assert.equal(f.calls.filter(c=>c==='local.get:'+GATE).length,1);
 assert.equal(f.local[GATE].accepted,true,'failed write is not falsely claimed persisted');
 assert(!f.calls.some(c=>c.startsWith('cookies.')));
});
