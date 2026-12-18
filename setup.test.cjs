'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'setup.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function open({picker=false,platform='Win32',allow=true,name='Position-Check.json',size=0,cancel=false}={}){
  const events=[],ids={};
  const getElementById=id=>ids[id]??={disabled:false,classList:{toggle(){}}};
  const chrome={
    permissions:{request:async()=>{events.push('permission');return allow;},remove:async()=>{}},
    runtime:{id:'fixture',sendMessage:async m=>{
      events.push(m.type);
      return {revision:0,mode:m.type==='state'?'local':'cloud',cloudReady:m.type!=='state',localReady:false};
    }}
  };
  const page={document:{getElementById},location:{hash:'#cloud'},navigator:{platform},chrome,FILE_NAME:'Position-Check.json',
    crypto:{randomUUID:()=> 'fake'},FileSettings:{stage:async()=>events.push('stage')},window:{}};
  if(picker)page.window.showSaveFilePicker=async()=>{
    events.push('picker');
    if(cancel)throw Object.assign(Error(),{name:'AbortError'});
    return {name,getFile:async()=>({size})};
  };
  vm.runInNewContext(source,page);await flush();
  return {events,ids,choose:(isTrusted=true)=>ids.cloudNew.onclick({currentTarget:ids.cloudNew,isTrusted})};
}
test('first file requires direct confirmation and only the selected destination',async()=>{
  const t=await open({picker:true});
  await t.choose(false);assert.deepEqual(t.events,['state']);
  assert(t.ids.local.hidden && t.ids.helper.hidden);
  await t.choose();
  assert.deepEqual(t.events,['state','picker','stage','link']);
  assert.equal(t.ids.badge.textContent,'CLOUD MODE');
});
test('wrong filename, nonempty file or cancellation never activates cloud',async()=>{
  for(const opts of [{cancel:true},{name:'Other.json'},{size:25}]){
    const t=await open({...opts,picker:true});await t.choose();
    assert.deepEqual(t.events,['state','picker']);assert.equal(t.ids.badge.textContent,'LOCAL MODE');
  }
});
test('Windows fallback requires permission, non-Windows without picker stays local',async()=>{
  const t=await open({allow:false});assert(!t.ids.helper.hidden);
  assert.deepEqual(t.events,['state']);await t.choose();assert.deepEqual(t.events,['state','permission']);
  const ok=await open();await ok.choose();assert.deepEqual(ok.events,['state','permission','helper']);
  const other=await open({platform:'Linux'});await other.choose();
  assert(other.ids.cloudNew.disabled);assert.deepEqual(other.events,['state']);
});
