'use strict';
// Exercise the real worker and settings module. All handles, tabs, storage and
// alarms are in memory. No real files are touched besides reading source code.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const home='https://invest.revolut.com/home';
const url=f=>'chrome-extension://fixture/'+f;
const popup={id:'fixture',url:url('popup.html')};
const setup={id:'fixture',url:url('setup.html#cloud'),frameId:0,tab:{id:9}};
const source={id:'fixture',url:home,frameId:0,tab:{id:1,url:home}};
const alarm='position-check-file';
const sample=()=>{
  const at=new Date().toISOString();
  return {status:'verified',at,brokerage:1,cfds:1,positions:{observed_at:at,
    brokerage:[{ticker:'DEMO',quantity:'1.25'}],
    cfds:[{ticker:'ABC:CFD',direction:'Sell',quantity:'3'}]}};
};
function memoryFile(){
  const record={text:'',permission:'granted',opens:0,commits:0,aborts:0};
  const handle={
    kind:'file',name:'Position-Check.json',
    queryPermission:async q=>q.mode==='readwrite'?record.permission:'denied',
    isSameEntry:async other=>other===handle,
    getFile:async()=>{
      const bytes=new TextEncoder().encode(record.text);
      return {size:bytes.length,arrayBuffer:async()=>bytes.buffer};
    },
    createWritable:async options=>{
      assert.equal(options?.mode,'exclusive');
      record.opens++;
      let staged;
      return {
        write:async text=>{staged=text;await record.onWrite?.();},
        abort:async()=>{record.aborts++;staged=undefined;},
        close:async()=>{
          if(record.failClose)throw Error('private file details');
          record.commits++;
          record.text=staged;
        }
      };
    }
  };
  return Object.assign(record,{handle});
}
// Model structured-clone boundaries while retaining handle identity.
function clone(value){
  if(!value||typeof value!=='object'||value.kind==='file')return value;
  if(Array.isArray(value))return value.map(clone);
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clone(v)]));
}
function harness(){
  const db=new Map(),alarms=new Map(),events={};
  const h={db,alarms,events,tabs:[{id:1,url:home}],reads:0,queries:0,response:sample};
  const event=name=>({addListener:fn=>{events[name]=fn;}});
  const chrome={
    runtime:{id:'fixture',getURL:url,onMessage:event('receive'),onInstalled:event('install'),onStartup:event('start')},
    alarms:{onAlarm:event('alarm'),clear:async name=>alarms.delete(name),
      get:async name=>alarms.get(name),create:async(name,options)=>alarms.set(name,clone(options))},
    tabs:{
      query:async filter=>{h.queries++;assert.equal(filter.url,home);return clone(h.tabs);},
      sendMessage:async(id,message,options)=>{
        assert.equal(id,1);assert.equal(message.kind,'file');assert.equal(options.frameId,0);
        return h.response(++h.reads);
      }
    }
  };
  h.chrome=chrome;
  const indexedDB={open:()=>{
    const request={result:{
      createObjectStore(){},
      transaction(){
        const tx={objectStore:()=>({
          get:k=>({result:clone(db.get(k))}),
          put:(v,k)=>{db.set(k,clone(v));return {result:k};},
          delete:k=>({result:db.delete(k)})
        })};
        queueMicrotask(()=>tx.oncomplete());
        return tx;
      }
    }};
    queueMicrotask(()=>{request.onupgradeneeded();request.onsuccess();});
    return request;
  }};
  h.restart=()=>{
    const context=vm.createContext({chrome,indexedDB,TextEncoder,crypto:webcrypto,
      importScripts:name=>{
        assert.ok(['file-store.js','welcome.js'].includes(name));
        vm.runInContext(read(name),context);
      }});
    vm.runInContext(read('sync.js'),context);
    h.settings=vm.runInContext('FileSettings',context);
  };
  h.restart();
  h.send=(message,sender=popup)=>new Promise(resolve=>{
    const result=events.receive(message,sender,v=>resolve(clone(v)));
    if(result!==true)resolve(undefined);
  });
  h.state=()=>h.send({type:'state'});
  h.tick=(name=alarm)=>{events.alarm({name});return h.state();};
  h.switchTo=enabled=>h.send({type:'cloud',enabled});
  h.link=async(file,target='cloud',edit={})=>{
    const {revision}=await h.state();
    const candidate={target,id:'candidate',at:Date.now(),revision,handle:file.handle,...edit};
    await h.settings.stage(candidate);
    return h.send({type:'link',target,id:'candidate',revision},setup);
  };
  h.forget=async target=>h.send({type:'forget',target,revision:(await h.state()).revision},setup);
  return h;
}

test('only the exact first-run route can use the welcome screen',async()=>{
  const h=harness();
  const start={...setup,url:url('setup.html#start')};
  assert.equal((await h.send({type:'state'},start)).mode,'local');
  for(const other of [{...start,frameId:2},{...start,url:start.url+'?x'},{...start,id:'different'}])
    assert.equal(await h.send({type:'state'},other),undefined);
  assert.equal(h.queries,0);
});
test('default local mode writes nothing and never queries Invest without a file',async()=>{
  const h=harness();
  h.events.install();h.events.start();
  const initial=await h.tick();
  assert.equal(initial.mode,'local');
  assert.equal(initial.localReady,false);
  assert.equal(initial.cloudReady,false);
  assert.equal(initial.lastWrite,null);
  assert.equal((await h.switchTo(true)).needsSetup,true);
  assert.deepEqual(await h.send({type:'ready'},source),{ok:true});
  assert.equal(h.queries,0);
  assert.equal(h.db.size,0);
  assert.equal(h.alarms.size,0);
});

test('only approved extension contexts can change modes or link files',async()=>{
  const h=harness();
  for(const sender of [source,setup,{...popup,id:'unknown'},{...popup,tab:{}},
    {...popup,url:url('popup.html#other')},{...popup,url:'https://example.org/'}]){
    assert.equal(await h.send({type:'cloud',enabled:true},sender),undefined);
  }
  for(const sender of [source,popup,{...setup,frameId:1},{...setup,url:url('setup.html?cloud')}]){
    for(const type of ['link','forget'])assert.equal(await h.send({type,target:'cloud',revision:0},sender),undefined);
  }
  for(const sender of [popup,setup,{...source,frameId:1},{...source,tab:{}},{...source,url:home+'#other'}])
    assert.equal(await h.send({type:'ready'},sender),undefined);
  assert.equal(await h.send({type:'tick'}),undefined);
  assert.deepEqual(await h.switchTo('yes'),{error:true});
  assert.equal(h.db.size,0);
});

test('setup rejects expired, mismatched, occupied, denied or reused destinations',async()=>{
  for(const edit of [{id:'different'},{target:'local'},{revision:1},{at:Date.now()-62000}]){
    const h=harness(),f=memoryFile();
    assert.deepEqual(await h.link(f,'cloud',edit),{error:true});
    assert.equal(h.db.size,0);assert.equal(f.opens,0);
  }
  for(const edit of [f=>f.handle.name='different.json',f=>f.permission='prompt',
    f=>f.text='unrelated',f=>f.text='a'.repeat(524289)]){
    const h=harness(),f=memoryFile();edit(f);
    assert.deepEqual(await h.link(f),{error:true});
    assert.equal(f.opens,0);assert.equal(h.queries,0);
  }
  const h=harness(),f=memoryFile();
  assert.equal((await h.link(f,'local')).mode,'local');
  assert.deepEqual(await h.link(f,'cloud'),{error:true});
  assert.equal((await h.state()).cloudReady,false);
  assert.deepEqual(await h.send({type:'forget',target:'local',revision:0},setup),{error:true});
  assert.equal((await h.state()).localReady,true);
});

test('mode persists, alarm is restored and only the active file receives minimal snapshots',async()=>{
  const h=harness(),local=memoryFile(),cloud=memoryFile();
  h.response=()=>{
    const value=sample();
    value.positions.account='ignored';
    value.positions.brokerage[0].name='ignored';
    return value;
  };
  await h.link(local,'local');
  const linked=await h.link(cloud);
  assert.equal(linked.mode,'cloud');assert.equal(linked.reason,null);
  assert.deepEqual(JSON.parse(cloud.text),{schema:2,...sample().positions,observed_at:linked.lastWrite});
  assert.deepEqual(h.alarms.get(alarm),{delayInMinutes:15,periodInMinutes:15});
  assert.equal(local.commits,1);assert.equal(cloud.commits,1);
  h.alarms.clear();h.restart();h.events.start();
  assert.equal((await h.state()).mode,'cloud');
  assert.equal(h.alarms.get(alarm).periodInMinutes,15);
  await h.tick('unrelated');assert.equal(cloud.commits,1);
  await h.tick();assert.equal(cloud.commits,2);
  await h.send({type:'ready'},source);assert.equal(cloud.commits,3);
  assert.equal((await h.switchTo(false)).mode,'local');
  await h.tick();assert.equal(local.commits,3);assert.equal(cloud.commits,3);
  assert.equal((await h.switchTo(true)).mode,'cloud');assert.equal(cloud.commits,4);
  assert.equal((await h.forget('cloud')).cloudReady,false);
  assert(!h.db.get('config').cloud);
  assert.equal((await h.forget('local')).lastWrite,null);
  assert(!h.db.get('config').local);
  assert.equal(h.alarms.size,0);
  assert.equal((await h.switchTo(true)).needsSetup,true);
  assert.equal(cloud.commits,4);
});

test('renewing access alone cannot reactivate a disabled cloud file',async()=>{
  const h=harness(),f=memoryFile();
  await h.link(f);
  await h.switchTo(false);
  const restored=await h.link(f,'cloud',{reauthorizeOnly:true});
  assert.equal(restored.mode,'local');
  assert.equal(restored.cloudReady,true);
  await h.tick();assert.equal(f.commits,1);
});

test('permission loss, file tampering and write errors preserve the last good file',async()=>{
  const h=harness(),f=memoryFile();
  const initial=await h.link(f);
  f.permission='denied';
  assert.match((await h.tick()).reason,/access/i);
  assert.equal((await h.switchTo(true)).needsSetup,true);
  assert.equal(f.commits,1);
  f.permission='granted';f.failClose=true;
  const failure=await h.tick();
  assert(failure.reason&&!failure.reason.includes('private file details'));
  assert.equal(failure.lastWrite,initial.lastWrite);
  assert.equal(f.aborts,1);
  f.text='edited externally';f.failClose=false;
  assert.match((await h.tick()).reason,/changed/i);
  assert.equal(f.text,'edited externally');assert.equal(f.commits,1);
});

test('ambiguous, locked, discarded and unexpected tabs prevent updates',async()=>{
  for(const tabs of [[],[source.tab,source.tab],[{id:1,url:home+'?x'}], [{url:home}],
    [{...source.tab,pendingUrl:home}],[{...source.tab,discarded:true}],[{...source.tab,incognito:true}]]){
    const h=harness(),f=memoryFile();
    h.tabs=tabs;
    assert((await h.link(f)).reason);
    assert.equal(f.opens,0);assert.equal(h.reads,0);
  }
  const h=harness(),f=memoryFile();
  f.onWrite=()=>{h.tabs=[{id:2,url:home}];};
  assert((await h.link(f)).reason);
  assert.equal(f.commits,0);assert.equal(f.aborts,1);
});

test('stale or invalid readings never replace a good snapshot',async()=>{
  const h=harness(),f=memoryFile();
  const first=await h.link(f);
  for(const edit of [
    v=>v.status='paused',v=>v.status='unavailable',v=>v.at=v.positions.observed_at=new Date(Date.now()-60000).toISOString(),
    v=>v.at=v.positions.observed_at=new Date(Date.now()+15000).toISOString(),
    v=>v.positions.observed_at='bad',v=>v.brokerage=5,v=>v.cfds=0,
    v=>v.positions.brokerage[0].quantity='0',v=>v.positions.brokerage[0].ticker='abc',
    v=>v.positions.brokerage[0].ticker='ABC:CFD',v=>v.positions.cfds[0].ticker='ABC',
    v=>v.positions.cfds[0].direction='invalid',v=>v.positions.cfds[0].quantity='1e3',
    v=>{v.brokerage=2;v.positions.brokerage.push(v.positions.brokerage[0]);}
  ]){
    h.response=()=>{const v=sample();edit(v);return v;};
    const state=await h.tick();
    assert(state.reason);assert.equal(state.lastWrite,first.lastWrite);
    assert.equal(f.opens,1);
  }
  h.response=()=>{throw Error('lost tab');};
  assert((await h.tick()).reason);assert.equal(f.commits,1);
});

test('a session lock or holdings change during a write aborts before close',async()=>{
  for(const change of [v=>v.status='paused',v=>v.positions.cfds[0].quantity='5']){
    const h=harness(),f=memoryFile();
    h.response=n=>{const v=sample();if(n===2)change(v);return v;};
    assert((await h.link(f)).reason);
    assert.equal(f.commits,0);assert.equal(f.aborts,1);
  }
});

test('an outside edit during a write is preserved',async()=>{
  const h=harness(),f=memoryFile();
  await h.link(f);
  f.onWrite=()=>{f.text='changed outside the extension';};
  assert((await h.tick()).reason);
  assert.equal(f.text,'changed outside the extension');
  assert.equal(f.commits,1);assert.equal(f.aborts,1);
});

test('switching off during a write cancels that attempt and queued cloud ticks',async()=>{
  const h=harness(),f=memoryFile();
  await h.link(f);
  let release,started;
  const active=new Promise(resolve=>{started=resolve;});
  f.onWrite=()=>new Promise(resolve=>{release=resolve;started();});
  h.events.alarm({name:alarm});
  await active;
  h.events.alarm({name:alarm});
  const disabled=h.switchTo(false);
  release();
  assert.equal((await disabled).mode,'local');
  assert.equal(f.commits,1);assert.equal(f.aborts,1);
  assert.equal(h.alarms.size,0);
  h.restart();h.events.start();await h.tick();
  assert.equal((await h.state()).mode,'local');assert.equal(f.commits,1);
});
test('Windows helper requires explicit link, stable identity, permission and an active mode',async()=>{
  const h=harness(), {createHash}=require('node:crypto');
  let allowed=false,identity='a'.repeat(64),count=0,previous='';
  const digest=str=>createHash('sha256').update(str).digest('hex');
  h.chrome.permissions={contains:async()=>allowed,remove:async()=>{allowed=false;}};
  h.chrome.runtime.sendNativeMessage=async(name,m)=>{
    assert.equal(name,'com.positioncheck.file');assert.equal(m.target,'cloud');
    if(m.op==='probe')return {ok:true,exists:!!previous,digest:digest(previous),identity};
    assert.equal(m.op,'save');assert.equal(m.previous,digest(previous));assert.equal(m.identity,identity);
    assert.equal(JSON.parse(m.text).schema,2);previous=m.text;count++;
    return {ok:true,digest:digest(previous)};
  };
  const link={type:'helper',target:'cloud',revision:0,activate:true};
  assert.equal(await h.send(link,source),undefined);
  assert.equal((await h.send(link,setup)).error,true);
  allowed=true;assert.equal((await h.send(link,setup)).mode,'cloud');assert.equal(count,1);
  await h.tick();assert.equal(count,2);
  await h.switchTo(false);await h.tick();assert.equal(count,2);
  await h.switchTo(true);assert.equal(count,3);
  identity='b'.repeat(64);await h.tick();assert.equal(count,3);
  allowed=false;await h.tick();assert.equal(count,3);
});
