'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const EXT=path.resolve(process.env.MACINACOOKIE_EXTENSION||path.join(__dirname,'../extension'));
const tick=()=>new Promise(r=>setImmediate(r));
const data=(age=30,active=true)=>({consent:{active},settings:{maxAgeDays:age,intervalHours:24,autoEnabled:false,excludedDomains:[`keep${age}.test`]},
 stats:active?{total:age,eligible:0,protected:0,sites:1}:null,hasPermissions:active,scanAvailable:active});
async function dashboard(){
 const nodes=new Map(),pending=[],calls=[],events={};
 const make=()=>({hidden:false,disabled:false,value:'',checked:false,open:false,textContent:'',attrs:{},listeners:{},validity:{valid:true},
  classList:{toggle(){},remove(){}},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,f){this.listeners[k]=f;},
  append(){},replaceChildren(){},querySelectorAll(){return [];},reportValidity(){return true;},close(){this.open=false;}});
 const el=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 const document={body:el('body'),hidden:false,addEventListener(k,f){events[k]=f;},getElementById:el,
   createElement:make,createTextNode:t=>({textContent:t}),createDocumentFragment:make};
 vm.runInNewContext(fs.readFileSync(path.join(EXT,'dashboard.js'),'utf8'),{
  Intl,Date,setInterval(){},document,
  chrome:{storage:{onChanged:{addListener(){}}},runtime:{sendMessage:m=>{
   calls.push(structuredClone(m));return new Promise((resolve,reject)=>pending.push({message:m,resolve,reject}));}}}
 });
 const answer=async(type,value)=>{
  const p=pending.at(-1);assert.equal(p.message.type,type);p.resolve({ok:true,data:value});await tick();
 };
 await answer('GET_CONSENT',{active:true});await answer('GET_STATUS',data());
 return {el,pending,calls,answer,visible:()=>events.visibilitychange(),
  edit(age){el('max-age').value=String(age);el('max-age').listeners.input();},
  save:()=>el('settings-form').listeners.submit({preventDefault(){}})};
}
for(const failure of [false,true])test(`passive ${failure?'error':'success'} after completed SAVE cannot overwrite saved UI`,async()=>{
 const d=await dashboard();const old=d.visible(),request=d.pending.at(-1);
 d.edit(45);const save=d.save();assert.equal(d.pending.at(-1).message.type,'SAVE_SETTINGS');
 assert.equal(d.pending.at(-1).message.settings.maxAgeDays,45);
 await d.answer('SAVE_SETTINGS',data(45));await save;
 const feedback=d.el('feedback').textContent;
 assert.equal(d.el('max-age').value,'45');assert.equal(d.el('dirty-badge').hidden,true);
 if(failure)request.reject(Error('obsolete read failed'));else request.resolve({ok:true,data:data(30)});
 await old;
 assert.equal(d.el('max-age').value,'45');assert.equal(d.el('stat-total').textContent,'45');
 assert.equal(d.el('feedback').textContent,feedback,'stale error must not replace successful save');
 assert.equal(d.el('revoke-observation').hidden,false);
});
test('newer passive read wins when visible-page responses arrive out of order',async()=>{
 const d=await dashboard();const first=d.visible(),old=d.pending.at(-1);
 const second=d.visible();await d.answer('GET_STATUS',data(60));await second;
 old.resolve({ok:true,data:data(30)});await first;
 assert.equal(d.el('max-age').value,'60');assert.equal(d.el('stat-total').textContent,'60');
});
test('uncontested passive refresh still updates saved fields and statistics',async()=>{
 const d=await dashboard();const read=d.visible();await d.answer('GET_STATUS',data(60));await read;
 assert.equal(d.el('max-age').value,'60');assert.equal(d.el('stat-total').textContent,'60');
 assert.equal(d.el('dirty-badge').hidden,true);
});
test('passive refresh preserves unsaved fields while updating statistics',async()=>{
 const d=await dashboard();const read=d.visible();d.edit(45);
 await d.answer('GET_STATUS',data(60));await read;
 assert.equal(d.el('max-age').value,'45');assert.equal(d.el('stat-total').textContent,'60');
 assert.equal(d.el('dirty-badge').hidden,false);assert.equal(d.el('preview-button').disabled,true);
});
test('revocation stays reachable and its success is not overwritten by an obsolete read',async()=>{
 const d=await dashboard();const read=d.visible(),old=d.pending.at(-1);
 assert.equal(d.el('revoke-observation').hidden,false);assert.equal(d.el('revoke-observation').disabled,false);
 const revoke=d.el('revoke-observation').listeners.click();
 await d.answer('REVOKE_CONSENT',{active:false});
 await d.answer('GET_CONSENT',{active:false});await d.answer('GET_STATUS',data(30,false));await revoke;
 const feedback=d.el('feedback').textContent;assert.match(feedback,/Osservazione inattiva/);
 old.resolve({ok:true,data:data(60,true)});await read;
 assert.equal(d.el('feedback').textContent,feedback);
 assert.equal(d.el('revoke-observation').hidden,true);assert.equal(d.el('preview-button').disabled,true);
 assert(!d.calls.some(m=>['GRANT_CONSENT','DELETE_PREVIEW'].includes(m.type)));
});
test('current passive failure still reports its error',async()=>{
 const d=await dashboard();const read=d.visible();d.pending.at(-1).reject(Error('current visibility read failed'));await read;
 assert.equal(d.el('feedback').hidden,false);assert.equal(d.el('feedback').attrs.role,'alert');
 assert.equal(d.el('feedback').textContent,'current visibility read failed');
});
