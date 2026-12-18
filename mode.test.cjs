'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const source = fs.readFileSync(path.join(__dirname,'mode.js'),'utf8');
const markup = fs.readFileSync(path.join(__dirname,'popup.html'),'utf8');
const base = {mode:'local', localReady:false, cloudReady:false, lastWrite:null, reason:null};
const active = {...base, mode:'cloud', cloudReady:true};
const click = {isTrusted:true};

async function open(...responses) {
  const messages = [], tabs = [], elements = {};
  const getElementById = id => elements[id] ??= {
    dataset:{}, disabled:true,
    setAttribute(key,value){this[key]=value;},
    getAttribute(key){return this[key];}
  };
  const chrome = {
    runtime:{
      async sendMessage(message){
        messages.push({...message});
        const reply = responses.shift();
        if (reply instanceof Error) throw reply;
        return reply;
      },
      getURL:file=>'chrome-extension://fixture/'+file
    },
    tabs:{create:async request=>tabs.push(request.url)}
  };
  await vm.runInNewContext(source,{document:{getElementById},chrome});
  const {cloudSwitch:button, manageFiles:manage, modeName:name, fileStatus:status} = elements;
  return {button, manage, name, status, messages, tabs, checked:()=>button['aria-checked']};
}

test('one switch starts disabled until local mode is confirmed, with no writes', async()=>{
  assert.equal((markup.match(/role="switch"/g)||[]).length,1);
  assert.match(markup,/id="cloudSwitch"[^>]+aria-checked="false"[^>]+disabled>\s+Sync portfolio to a cloud folder/);
  const ui = await open(base);
  assert.equal(ui.checked(),'false');
  assert.match(ui.name.textContent,/No file writes/);
  await ui.button.onclick({isTrusted:false});
  assert.deepEqual(ui.messages,[{type:'state'}]);
  assert.equal(ui.tabs.length,0);
});
test('first opt-in opens dedicated setup without enabling an unconfirmed file', async()=>{
  const ui = await open(base,{...base, needsSetup:true});
  await ui.button.onclick(click);
  assert.equal(ui.checked(),'false');
  assert.deepEqual(ui.messages[1],{type:'cloud', enabled:true});
  await ui.manage.onclick(click);
  assert.deepEqual(ui.tabs,['chrome-extension://fixture/setup.html#cloud','chrome-extension://fixture/setup.html']);
});
test('uses worker state, guards duplicate clicks and resumes a linked local file',async()=>{
  let resolve;
  const pending = new Promise(done=>{resolve=done;});
  const ui = await open(base,pending,{...base,localReady:true,cloudReady:true});
  const switching = ui.button.onclick(click);
  await ui.button.onclick(click);
  assert.equal(ui.messages.length,2);
  assert.equal(ui.checked(),'false');
  resolve(active);
  await switching;
  assert.equal(ui.checked(),'true');
  assert.match(ui.status.textContent,/Waiting/);
  await ui.button.onclick(click);
  assert.deepEqual(ui.messages[2],{type:'cloud', enabled:false});
  assert.equal(ui.checked(),'false');
  assert.match(ui.name.textContent,/Local file linked/);
  assert.equal(ui.tabs.length,0);
});
test('an old write and a paused connection are distinct from an upload receipt',async()=>{
  const ui = await open({...active,lastWrite:new Date(Date.now()-21*60000).toISOString(),reason:'Paused.'});
  assert.match(ui.status.textContent,/Paused.*Outdated.*Last file write.*upload status/);
  assert.equal(ui.status.dataset.warning,'true');
  assert.equal(ui.checked(),'true');
});
test('a lost confirmation triggers a read and malformed replies fail closed',async()=>{
  const ui = await open(active,new Error('unavailable'),active);
  await ui.button.onclick(click);
  assert.equal(ui.checked(),'true');
  assert.deepEqual(ui.messages,[{type:'state'},{type:'cloud',enabled:false},{type:'state'}]);
  const invalid = await open({mode:'cloud'});
  assert.equal(invalid.button.disabled,true);
  assert.match(invalid.name.textContent,/unknown/);
});
