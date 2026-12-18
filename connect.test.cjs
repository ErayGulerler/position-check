'use strict';
// No network, accounts, browser or dependencies. Mock editor and tab APIs only.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'connect.js'), 'utf8');
const api = vm.createContext({});
vm.runInContext(source, api);
const chat = 'https://chatgpt.com/';
const claude = 'https://claude.ai/new';
const gemini = 'https://gemini.google.com/app';
const draft = 'Example only\n<em>plain text</em>';
for (const [provider, urls] of [
  ['ChatGPT', [chat, chat+'c/x-14']],
  ['Claude', [claude, 'https://claude.ai/chat/a_bc-1']],
  ['Gemini', [gemini, gemini+'/abc123']]
]) for (const url of urls) assert.equal(api.providerFor(url), provider);
for (const url of [null, {}, 'http://chatgpt.com/', 'https://chatgpt.com.evil.example/',
  'https://chatgpt.com'+'@evil.example/', 'https://chatgpt.com:9999/', chat+'?q=x', chat+'#a',
  chat+'c/../', chat+'c/a%2Fb', chat+'g/xyz', claude+'/a', gemini+'s', gemini+'/a/b']) {
  assert.equal(api.providerFor(url), null);
}
assert(!/\.click\(|\.submit\(|requestSubmit|clipboard|fetch\(|postMessage|\.storage|console\.|innerHTML|KeyboardEvent/.test(source));

function fixture(url=chat, textarea=false) {
  const calls = [], events = [], queries = [];
  let writes = 0;
  class Area {
    get value() { return this.raw ?? ''; }
    set value(v) { writes++; this.raw = v; }
    matches(q) { return q === ':disabled' && this.disabled; }
  }
  const el = Object.assign(textarea ? new Area() : {}, {
    isConnected:true, checkVisibility:()=>true, closest:()=>null,
    isContentEditable:!textarea, textContent:'', childElementCount:0, maxLength:-1,
    contains:target=>target===el, getBoundingClientRect:()=>({left:1,top:2,width:200,height:45}),
    focus() { state.document.activeElement=el; },
    dispatchEvent(evt) { events.push(evt.type); }
  });
  const state = {
    tab:{id:4,url}, nodes:[el], id:'top-document', el, calls, events, queries,
    get writes(){ return writes; }, location:{href:url}, window:{},
    document:{
      visibilityState:'visible', elementFromPoint:()=>el,
      execCommand(cmd,ui,text){assert.equal(cmd,'insertText');assert.equal(ui,false);writes++;el.innerText=text;events.push('input');return true;},
      querySelectorAll:selector=>{queries.push(selector); return state.nodes;}
    }
  };
  state.window.top = state.window;
  state.window.getSelection=()=>({anchorNode:el,focusNode:el});
  const page = vm.createContext({
    window:state.window, location:state.location, document:state.document, HTMLTextAreaElement:Area,
    InputEvent:class {constructor(type){this.type=type;}}, setTimeout:fn=>fn()
  });
  api.chrome = {
    tabs:{query:async q=>q.active && q.currentWindow ? [state.tab] : []},
    scripting:{executeScript:async ({world,target,func,args})=>{
      calls.push({world,target,args});
      if (target.documentIds && target.documentIds[0] !== state.id) throw Error('document changed');
      const injected = vm.runInContext('('+func.toString()+')',page);
      const result = await injected(...args);
      const response = {result, frameId:0, documentId:state.id};
      if (calls.length === 1) state.afterPreflight?.(response);
      return [response];
    }}
  };
  state.run = (text=draft)=>api.insertDraft(4, url, text);
  return state;
}

async function tests() {
  for (const [url, textarea, selector] of [[chat,false,'#prompt-textarea'],[chat,true,'textarea#prompt-textarea'],
    [claude,false,'chat-input'],[gemini,false,'rich-textarea'],[chat,false,'Ask ChatGPT'],[gemini,false,'Ask Gemini']]) {
    const f=fixture(url,textarea);
    assert.equal(await f.run(),true);
    assert.equal(f.writes,1);
    assert.deepEqual(f.events,['input']);
    assert.equal(textarea ? f.el.value : f.el.innerText,draft);
    assert(f.queries.every(q=>q.includes(selector)));
    assert.deepEqual(JSON.parse(JSON.stringify(f.calls.map(c=>c.target))),
      [{tabId:4,frameIds:[0]},{tabId:4,documentIds:['top-document']}]);
    assert(f.calls.every(c=>c.world==='ISOLATED'));
    assert.equal(f.calls[0].args.length,2);
    assert.equal(f.calls[1].args[2],draft);
  }
  for (const alter of [
    f=>f.tab.id++, f=>f.tab.pendingUrl=gemini, f=>f.tab.url=claude, f=>f.location.href=gemini,
    f=>f.nodes=[], f=>f.nodes.push(f.el), f=>f.el.textContent='existing draft',
    f=>f.el.firstElementChild={matches:()=>false}, f=>f.el.checkVisibility=()=>false,
    f=>f.document.elementFromPoint=()=>null, f=>f.el.isContentEditable=false,
    f=>f.window.top={}, f=>f.document.visibilityState='hidden', f=>f.document.prerendering=true
  ]) {
    const f=fixture(); alter(f);
    assert.equal(await f.run(),false); assert.equal(f.writes,0); assert(f.calls.length<2);
  }
  for (const setup of [{raw:'draft'},{disabled:true},{readOnly:true},{maxLength:2}]) {
    const f=fixture(chat,true); Object.assign(f.el,setup);
    assert.equal(await f.run(),false); assert.equal(f.writes,0);
  }
  for (const change of [
    (f,r)=>r.documentId=null, (f,r)=>r.frameId=1, f=>f.tab.id++, f=>f.tab.url=claude,
    f=>f.id='new-document', f=>f.location.href=chat+'c/different',
    f=>f.nodes.push(f.el), f=>f.el.textContent='draft typed during check',
    f=>f.window.getSelection=()=>({anchorNode:null,focusNode:null}),
    f=>f.el.focus=()=>{f.document.activeElement=f.el;f.el.textContent='existing';},
    f=>f.document.visibilityState='hidden'
  ]) {
    const f=fixture(); f.afterPreflight=r=>change(f,r);
    assert.equal(await f.run(),false); assert.equal(f.writes,0);
  }
  const wrong=fixture('https://unrelated.example/');
  assert.equal(await wrong.run(),false); assert.equal(wrong.calls.length,0);
  const empty=fixture();
  assert.equal(await empty.run('  '),false); assert.equal(empty.calls.length,0);
  console.log('PASS: mock composer insertion, document binding, draft preservation and navigation checks.');
}
tests().catch(err=>{console.error(err); process.exitCode=1;});
