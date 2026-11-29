'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const EXT=path.resolve(process.env.MACINACOOKIE_EXTENSION||path.join(__dirname,'../extension'));
const tick=()=>new Promise(r=>setImmediate(r));
function dashboard(){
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
   calls.push(m.type);return new Promise((resolve,reject)=>pending.push({type:m.type,resolve,reject}));}}}
 });
 return {el,pending,calls};
}
const status=active=>({consent:{active},settings:{maxAgeDays:30,intervalHours:24,autoEnabled:false,excludedDomains:[]},stats:null,hasPermissions:active,scanAvailable:active});
for(const stage of ['GET_CONSENT','GET_STATUS'])test(`initial ${stage} failure can be retried without reload or consent mutation`,async()=>{
 const d=dashboard();
 if(stage==='GET_STATUS'){d.pending[0].resolve({ok:true,data:{active:true}});await tick();}
 d.pending.at(-1).reject(Error('temporary read failure'));await tick();
 const retry=d.el('retry-status');
 assert.equal(typeof retry.listeners.click,'function','page needs an actionable local recovery control');
 assert.equal(retry.hidden,false);assert.equal(retry.disabled,false);
 assert.equal(d.el('feedback').attrs.role,'alert');
 const attempt=retry.listeners.click();
 assert.equal(retry.disabled,true);assert.equal(d.el('stats').attrs['aria-busy'],'true');
 const count=d.pending.length;retry.listeners.click();assert.equal(d.pending.length,count,'duplicate recovery suppressed');
 assert.equal(d.pending.at(-1).type,'GET_CONSENT');
 d.pending.at(-1).resolve({ok:true,data:{active:false}});await tick();
 d.pending.at(-1).resolve({ok:true,data:status(false)});await attempt;
 assert.equal(retry.hidden,true);assert.equal(d.el('feedback').hidden,true);
 assert.equal(d.el('activate-observation').hidden,false);
 assert.equal(d.el('preview-button').disabled,true);
 assert(d.calls.every(x=>['GET_CONSENT','GET_STATUS'].includes(x)),d.calls);
});
test('a failed retry stays available and later active recovery restores controls',async()=>{
 const d=dashboard();d.pending[0].reject(Error('first failure'));await tick();
 const retry=d.el('retry-status');assert.equal(typeof retry.listeners.click,'function');
 const failed=retry.listeners.click();d.pending.at(-1).resolve({ok:false,error:'still unavailable'});await failed;
 assert.equal(retry.hidden,false);assert.equal(retry.disabled,false);
 const recovered=retry.listeners.click();d.pending.at(-1).resolve({ok:true,data:{active:true}});await tick();
 d.pending.at(-1).resolve({ok:true,data:status(true)});await recovered;
 assert.equal(retry.hidden,true);assert.equal(d.el('preview-button').disabled,false);
 assert.equal(d.el('revoke-observation').hidden,false);assert.equal(d.el('auto-enabled').checked,false);
 assert(d.calls.every(x=>['GET_CONSENT','GET_STATUS'].includes(x)));
});
test('retry does not discard unsaved rules after a partial active startup',async()=>{
 const d=dashboard();d.pending[0].resolve({ok:true,data:{active:true}});await tick();
 d.pending.at(-1).reject(Error('scan unavailable'));await tick();
 d.el('excluded-domains').value='keep.example.test';d.el('excluded-domains').listeners.input();
 const attempt=d.el('retry-status').listeners.click();
 d.pending.at(-1).resolve({ok:true,data:{active:true}});await tick();
 d.pending.at(-1).resolve({ok:true,data:status(true)});await attempt;
 assert.equal(d.el('excluded-domains').value,'keep.example.test');
 assert.equal(d.el('dirty-badge').hidden,false);assert.equal(d.el('save-settings').disabled,false);
 assert.equal(d.el('preview-button').disabled,true,'unsaved edits still block preview');
});
