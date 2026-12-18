'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'welcome.js'),'utf8');

test('only a new install opens the packaged welcome page, with no network or access requests',async()=>{
  const tabs=[];
  let handler;
  const chrome={
    runtime:{onInstalled:{addListener:fn=>{handler=fn;}},getURL:p=>'chrome-extension://fixture/'+p},
    tabs:{create:async request=>tabs.push(request.url)}
  };
  vm.runInNewContext(source,{chrome});
  assert.equal(typeof handler,'function');
  for(const reason of ['update','chrome_update','shared_module_update','',undefined])await handler({reason});
  assert.deepEqual(tabs,[]);
  await handler({reason:'install'});
  assert.deepEqual(tabs,['chrome-extension://fixture/setup.html#start']);
  chrome.tabs.create=async()=>{throw Error('blocked');};
  await assert.doesNotReject(handler({reason:'install'}));
});
