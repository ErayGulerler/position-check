'use strict';
importScripts('file-store.js');
importScripts('welcome.js');
const HOME='https://invest.revolut.com/home';
const POPUP=chrome.runtime.getURL('popup.html');
const SETUP=chrome.runtime.getURL('setup.html');
const ALARM='position-check-file';
const HELPER='com.positioncheck.file';
const NATIVE={permissions:['nativeMessaging']};
const sourceNotice='Keep exactly one unlocked Invest Home tab open. Check that the tables are complete.';
const permissionNotice='File access paused. Open Manage files to reconnect.';
const writeNotice='Update paused. Check the file and its permissions in Manage files.';
const roles=['local','cloud'];
let queue=Promise.resolve(), revisionGuard=0;
function serial(work){
  const next=queue.then(work,work);
  queue=next.catch(()=>{});
  return next;
}
function state(config,extra={}){
  const target=config[config.mode];
  return {mode:config.mode,cloudReady:!!config.cloud,localReady:!!config.local,
    lastWrite:target?.lastWrite||null,reason:target?.reason||null,
    localHelper:!!config.local?.handle?.native,cloudHelper:!!config.cloud?.handle?.native,
    revision:config.revision,...extra};
}
function cleanSnapshot(reply){
  if(reply?.status!=='verified' || typeof reply.at!=='string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(reply.at) ||
      !(Date.parse(reply.at)<=Date.now() && Date.now()-Date.parse(reply.at)<30000) ||
      reply.positions?.observed_at!==reply.at)throw Error('observation');
  function rows(list,count,cfd){
    if(!Array.isArray(list)||list.length!==count||list.length>2000||(!cfd&&!list.length))throw Error('count');
    return list.map(p=>{
      if(typeof p?.ticker!=='string'||!/^[A-Z0-9][A-Z0-9./_-]{0,24}(:CFD)?$/.test(p.ticker)||
          p.ticker.endsWith(':CFD')!==cfd || typeof p.quantity!=='string' ||
          !/^\d{1,15}(\.\d{1,18})?$/.test(p.quantity)||!(Number(p.quantity)>0)||
          (cfd&&!['Buy','Sell'].includes(p.direction)))throw Error('data');
      return {ticker:p.ticker,quantity:p.quantity,...(cfd?{direction:p.direction}:{})};
    });
  }
  const brokerage=rows(reply.positions.brokerage,reply.brokerage,false);
  const cfds=rows(reply.positions.cfds,reply.cfds,true);
  if(new Set(brokerage.map(p=>p.ticker)).size!==brokerage.length)throw Error('duplicate');
  return {schema:2,observed_at:reply.at,brokerage,cfds};
}
async function homeTab(){
  const tabs=await chrome.tabs.query({url:HOME});
  const t=tabs[0];
  if(tabs.length!==1||t.url!==HOME||t.pendingUrl||t.discarded||t.incognito||!Number.isInteger(t.id))
    throw Error('source');
  return t.id;
}
async function digest(input){
  const bytes=typeof input==='string'?new TextEncoder().encode(input):input;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    b=>b.toString(16).padStart(2,'0')).join('');
}
async function probe(target){
  if(!roles.includes(target)||!await chrome.permissions.contains(NATIVE))throw Error('disabled');
  const result=await chrome.runtime.sendNativeMessage(HELPER,{op:'probe',target});
  const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
  if(result?.ok!==true||!hex(result.identity)||!hex(result.digest))throw Error('helper');
  return result;
}
async function fileDigest(handle){
  if(handle?.native){
    const found=await probe(handle.target);
    if(found.identity!==handle.identity)throw Error('new destination');
    return found.digest;
  }
  const f=await handle.getFile();
  if(f.size>524288)throw Error('file');
  return digest(await f.arrayBuffer());
}
async function granted(handle){
  if(handle?.native)return roles.includes(handle.target)&&await chrome.permissions.contains(NATIVE);
  return handle?.kind==='file'&&handle.name===FILE_NAME&&
    await handle.queryPermission({mode:'readwrite'})==='granted';
}
async function ensureAlarm(config){
  if(!config[config.mode]){await chrome.alarms.clear(ALARM);return;}
  if(!await chrome.alarms.get(ALARM))
    await chrome.alarms.create(ALARM,{delayInMinutes:15,periodInMinutes:15});
}
async function updateFile(config,token){
  const target=config[config.mode];
  if(!target||token!==revisionGuard)return state(config);
  let stream,notice=permissionNotice;
  try{
    if(!await granted(target.handle))throw Error('permission');
    notice=sourceNotice;
    const id=await homeTab();
    const result=await chrome.tabs.sendMessage(id,{kind:'file'},{frameId:0});
    const snapshot=cleanSnapshot(result);
    const text=JSON.stringify(snapshot,null,2)+'\n';
    if(text.length>524288)throw Error('size');
    const hash=await digest(text);
    notice=writeNotice;
    if(await fileDigest(target.handle)!==target.digest){
      notice='File changed outside Position Check. Reconnect it or choose a new file.';
      throw Error('changed');
    }
    if(token!==revisionGuard)return state(config);
    if(!target.handle.native){
      stream=await target.handle.createWritable({mode:'exclusive'});
      await stream.write(text);
    }
    notice=sourceNotice;
    if(await homeTab()!==id)throw Error('tab changed');
    // Re-check the source after IO to avoid committing a stale, paused or locked view.
    const final=cleanSnapshot(await chrome.tabs.sendMessage(id,{kind:'file'},{frameId:0}));
    if(JSON.stringify({...final,observed_at:snapshot.observed_at})!==JSON.stringify(snapshot))
      throw Error('changed holdings');
    notice=writeNotice;
    if(stream && await fileDigest(target.handle)!==target.digest)throw Error('concurrent edit');
    if(token!==revisionGuard){if(stream)await stream.abort();return state(config);}
    if(stream)await stream.close();
    else{
      if(target.handle.target!==config.mode)throw Error('wrong mode');
      const saved=await chrome.runtime.sendNativeMessage(HELPER,{
        op:'save',target:config.mode,identity:target.handle.identity,previous:target.digest,text
      });
      if(saved?.ok!==true||saved.digest!==hash)throw Error('helper');
    }
    target.digest=hash;
    target.lastWrite=snapshot.observed_at;
    target.reason=null;
  }catch{
    if(stream)try{await stream.abort();}catch{}
    target.reason=notice;
  }
  await FileSettings.save(config);
  return state(config);
}
async function activate(config,token){
  config.revision++;
  await FileSettings.save(config);
  await ensureAlarm(config);
  return updateFile(config,token);
}
async function handle(message,token){
  const config=await FileSettings.load();
  if(message.type==='ready'||message.type==='tick')return updateFile(config,token);
  if(message.type==='state'){
    const f=config[config.mode];
    if(f && !await granted(f.handle).catch(()=>false))return state(config,{reason:permissionNotice});
    return state(config);
  }
  if(message.type==='cloud'){
    if(typeof message.enabled!=='boolean')throw Error('flag');
    if(!message.enabled){
      config.mode='local';
      await FileSettings.discard();
      return activate(config,token);
    }
    if(!config.cloud || !await granted(config.cloud.handle).catch(()=>false))
      return state(config,{needsSetup:true});
    config.mode='cloud';
    return activate(config,token);
  }
  const kind=message.target;
  if(!roles.includes(kind)||message.revision!==config.revision||token!==revisionGuard)
    throw Error('expired');
  if(message.type==='forget'){
    const native=config[kind]?.handle?.native;
    delete config[kind];
    if(kind===config.mode)config.mode='local';
    await FileSettings.discard();
    const result=await activate(config,token);
    if(native&&!roles.some(k=>config[k]?.handle?.native))await chrome.permissions.remove(NATIVE).catch(()=>{});
    return result;
  }
  if(message.type==='helper'){
    const other=config[kind==='cloud'?'local':'cloud']?.handle;
    if(other && !other.native)throw Error('mixed');
    const found=await probe(kind);
    if(found.identity===other?.identity||token!==revisionGuard)throw Error('invalid');
    const old=config[kind];
    if(old && (!old.handle.native||old.handle.identity!==found.identity||old.digest!==found.digest))
      throw Error('changed');
    config[kind]={handle:{native:true,target:kind,identity:found.identity},
      digest:found.digest,lastWrite:old?.lastWrite||null};
    if(!old||message.activate===true)config.mode=kind;
    return activate(config,token);
  }
  if(message.type==='link'){
    const item=await FileSettings.candidate();
    await FileSettings.discard();
    if(!item||item.target!==kind||item.id!==message.id||item.revision!==config.revision||
       !(Math.abs(Date.now()-item.at)<60000)||!await granted(item.handle))throw Error('setup');
    const other=config[kind==='cloud'?'local':'cloud']?.handle;
    if(other && (other.native||await item.handle.isSameEntry(other)))throw Error('same');
    const hash=await fileDigest(item.handle);
    if(hash!==await digest('')){
      const old=config[kind];
      if(!old||!await old.handle.isSameEntry(item.handle)||old.digest!==hash)throw Error('occupied');
    }
    if(token!==revisionGuard)throw Error('cancelled');
    config[kind]={handle:item.handle,digest:hash,lastWrite:config[kind]?.lastWrite||null};
    if(!item.reauthorizeOnly)config.mode=kind;
    return activate(config,token);
  }
  throw Error('type');
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id||typeof message?.type!=='string')return;
  const popup=sender.url===POPUP&&!sender.tab;
  const setup=[SETUP,SETUP+'#cloud',SETUP+'#local',SETUP+'#start'].includes(sender.url)&&
    (sender.frameId===0||sender.frameId===undefined);
  const source=sender.url===HOME&&sender.tab?.url===HOME&&sender.frameId===0;
  if(!((popup&&['state','cloud'].includes(message.type))||
       (setup&&['state','link','helper','forget'].includes(message.type))||
       (source&&message.type==='ready')))return;
  if(['cloud','link','helper','forget'].includes(message.type))revisionGuard++;
  const token=revisionGuard;
  serial(()=>handle(message,token)).then(result=>reply(source?{ok:true}:result),()=>reply({error:true}));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm=>{
  if(alarm.name!==ALARM)return;
  const token=revisionGuard;
  serial(()=>handle({type:'tick'},token));
});
function restore(){
  serial(async()=>{
    await FileSettings.discard();
    await ensureAlarm(await FileSettings.load());
  });
}
chrome.runtime.onStartup.addListener(restore);
chrome.runtime.onInstalled.addListener(restore);
