'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync(require('node:path').join(__dirname,name),'utf8');
const source=read('setup.js'),markup=read('setup.html');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const home='https://invest.revolut.com/home';
const empty={mode:'local',revision:0,localReady:false,cloudReady:false,localHelper:false,cloudHelper:false};
async function open({picker=false,platform='Win32',allow=true,name='Position-Check.json',size=0,cancel=false,
  hash='#cloud',initial=empty,tabs=[],badHelper=false,copyFails=false,reason=null}={}){
  const events=[],ids={},handlers={},requests=[];
  let state={...initial};
  for(const [tag,id] of markup.matchAll(/<[^<>]+\bid="([^"]+)"[^<>]*>/g)){
    assert(!ids[id],'Duplicate id '+id);
    ids[id]={disabled:/\bdisabled\b/.test(tag),hidden:/\bhidden\b/.test(tag),classList:{toggle(){}},focus(){}};
  }
  const getElementById=id=>{assert(ids[id],'Missing element '+id);return ids[id];};
  const chrome={
    permissions:{
      request:async q=>{assert.equal(q.permissions.join(' '),'nativeMessaging');events.push('permission');return allow;},
      remove:async()=>events.push('revoke')
    },
    tabs:{
      query:async filter=>{events.push('query');assert.equal(filter.url,home);return tabs;},
      create:async args=>{assert.equal(args.url,home);events.push('create');},
      update:async(id,args)=>{assert.equal(id,3);assert.equal(args.active,true);events.push('select');}
    },
    windows:{update:async(id,args)=>{assert.equal(id,5);assert.equal(args.focused,true);events.push('focus');}},
    runtime:{id:'fixture',sendMessage:async m=>{
      events.push(m.type);
      requests.push(m);
      if(m.type==='state')return state;
      if(m.type==='helper'&&badHelper)return {error:true};
      if(m.type==='forget')return state={...empty,revision:state.revision+1};
      const mode=m.target;
      return state={...state,mode,revision:state.revision+1,[mode+'Ready']:true,[mode+'Helper']:m.type==='helper',
        lastWrite:reason?null:new Date().toISOString(),reason};
    }}
  };
  const page={document:{getElementById},location:{hash},
    navigator:{platform,clipboard:{writeText:async id=>{if(copyFails)throw Error();events.push('copy '+id);}}},
    chrome,FILE_NAME:'Position-Check.json',crypto:{randomUUID:()=> 'fake'},FileSettings:{stage:async()=>events.push('stage')},
    window:{addEventListener:(k,fn)=>{handlers[k]=fn;},close:()=>events.push('close')}};
  if(picker)page.window.showSaveFilePicker=async()=>{
    events.push('picker');
    if(cancel)throw Object.assign(Error(),{name:'AbortError'});
    return {name,getFile:async()=>({size})};
  };
  vm.runInNewContext(source,page);await flush();
  const click=(id,isTrusted=true)=>ids[id].onclick({currentTarget:ids[id],isTrusted});
  return {events,ids,requests,click,choose:(isTrusted=true)=>click('cloudNew',isTrusted),
    async refocus(next){state=next;handlers.focus();await flush();}};
}
test('first file requires direct confirmation and only the selected destination',async()=>{
  const t=await open({picker:true});
  await t.choose(false);assert.deepEqual(t.events,['state']);
  assert(t.ids.local.hidden && t.ids.helper.hidden && !t.ids.pickerTip.hidden);
  await t.click('localNew');assert.deepEqual(t.events,['state']);
  await t.choose();
  assert.deepEqual(t.events,['state','picker','stage','link']);
  assert.equal(t.ids.badge.textContent,'CLOUD MODE');
  assert.match(t.ids.last.textContent,/observation.*drive app/);
  assert.match(t.ids.status.textContent,/Cloud file linked/);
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
  assert(other.ids.cloudNew.disabled && !other.ids.unsupported.hidden && other.ids.files.hidden);
  assert.deepEqual(other.events,['state']);
});
test('welcome can be skipped without visiting a website, saving a file or prompting',async()=>{
  const t=await open({hash:'#start'});
  assert(!t.ids.welcome.hidden&&t.ids.files.hidden);
  await t.click('openInvest',false);await t.click('configure',false);await t.click('skip',false);
  await t.click('localNew');await t.choose();await t.click('copyId');
  assert.deepEqual(t.events,['state']);
  await t.click('skip');assert.deepEqual(t.events,['state','close']);
  const other=await open({hash:'#start',platform:'MacIntel'});
  assert(other.ids.optional.hidden&&!other.ids.unsupported.hidden&&!other.ids.welcome.hidden);
});
test('Invest button uses the existing Home tab, opens one if absent, stops at ambiguity',async()=>{
  for(const [tabs,expected] of [[[],['create']],[[{url:home,id:3,windowId:5}],['select','focus']],
    [[{url:home},{url:home}],[]],[[{url:home,pendingUrl:'other'}],[]]]){
    const t=await open({hash:'#start',tabs});await t.click('openInvest');
    assert.deepEqual(t.events,['state','query',...expected]);
  }
});
test('first-run local setup uses just the desired path and reports a verified observation',async()=>{
  for(const picker of [false,true]){
    const t=await open({hash:'#start',picker});
    await t.click('configure');assert(!t.ids.files.hidden&&t.ids.welcome.hidden);
    assert.deepEqual(t.events,['state']);assert.equal(t.ids.helper.hidden,picker);
    assert.equal(t.ids.helper.open,!picker);
    await t.click('localNew');
    assert.deepEqual(t.events,picker?['state','picker','stage','link']:['state','permission','helper']);
    assert.equal(t.requests.at(-1).target,'local');
    assert.equal(t.ids.badge.textContent,'LOCAL MODE');
    assert.match(t.ids.status.textContent,/Cloud updates are off/);
    assert.match(t.ids.last.textContent,/Last saved observation/);
    assert(!t.ids.helper.open);
    await t.click('localForget');assert(t.ids.last.hidden&&!t.ids.localNew.disabled);
  }
});
test('manual pairing copies only the ID on a trusted click and handles blocked clipboard',async()=>{
  const t=await open();await t.click('copyId',false);assert.deepEqual(t.events,['state']);
  await t.click('copyId');assert.deepEqual(t.events,['state','copy fixture']);
  const denied=await open({copyFails:true});await denied.click('copyId');
  assert.match(denied.ids.copyMessage.textContent,/manually/);
});
test('helper link failure revokes unused permission and explains the next step',async()=>{
  const t=await open({badHelper:true});await t.choose();
  assert.deepEqual(t.events,['state','permission','helper','state','revoke']);
  assert.match(t.ids.status.textContent,/Position-Check-Setup.exe/);
  assert(!t.ids.cloudNew.disabled&&t.ids.last.hidden);
  const old=await open({badHelper:true,initial:{...empty,localReady:true,localHelper:true}});
  await old.choose();assert(!old.events.includes('revoke'));
});
test('no file success for paused updates and stale state is refreshed on focus',async()=>{
  const t=await open({reason:'Home locked.'});await t.choose();
  assert.match(t.ids.status.textContent,/Home locked/);assert.match(t.ids.last.textContent,/Waiting/);
  assert.equal(t.ids.status.className,'');
  await t.refocus({...empty,localReady:true,lastWrite:new Date(Date.now()-21*60000).toISOString()});
  assert.match(t.ids.last.textContent,/Outdated/);
  await t.refocus({error:true});assert(t.ids.files.hidden);
  assert.equal(t.ids.badge.textContent,'SETTINGS UNAVAILABLE');
});
