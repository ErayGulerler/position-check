// Run with Node 20+ from the command line. No browser, network or credentials used.
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const check=require('./check.js');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const manifest=JSON.parse(read('manifest.json'));
assert.equal(manifest.incognito,'not_allowed');
assert.equal(manifest.commands,undefined,'Do not bind a shortcut that conflicts with the browser');
assert.deepEqual(manifest.permissions,['activeTab','scripting','alarms']);
assert.deepEqual(manifest.background,{service_worker:'sync.js'});
assert.deepEqual(manifest.host_permissions,['https://invest.revolut.com/*']);
assert.deepEqual(manifest.optional_permissions,['nativeMessaging']);
for(const key of ['externally_connectable','web_accessible_resources','optional_host_permissions','update_url'])assert(!Object.hasOwn(manifest,key));
assert.equal(manifest.content_scripts.length,1);
const [spec]=manifest.content_scripts;
const HOME='https://invest.revolut.com/home';
assert.deepEqual(spec.matches,[HOME]);
assert.deepEqual(spec.js,['check.js','read.js']);
assert(!spec.all_frames && spec.world==='ISOLATED');
for(const f of [...spec.js,'popup.js','connect.js']){
 const code=read(f);new vm.Script(code);
 assert(!/fetch\s*\(|XMLHttpRequest|document\.cookie|localStorage|sessionStorage|chrome\.storage|\.click\s*\(|WebSocket|sendBeacon|innerHTML|postMessage|eval\s*\(|\.clipboard\.(?!writeText\b)|\.downloads|\.cookies|\.scripting\.(?!executeScript\b)|\.tabs\.(create|update|remove|reload)/.test(code));
}
const fixture={total:'$102.02',brokerage:'$100.03',cfds:'$1.99',tables:[
 [['Cash','Total','Available to invest',''],['Cash balance','$0.03','$0.03','']],
 [['Asset','Type','Quantity','Avg price','Current price','Value','Unrealized P&L','Day change','Allocation','Actions'],
 ['Test A','EQUITY','1.125 TEST','€50.00','€55.00','$70.00','$6.00 9.38%','0.00%','70%',''],
 ['Test B','ADR','1 TWO','$40.00','$30.00','$30.00','-$10.00 25%','0.00%','30%','']],
 [['Cash','Total','Available to invest',''],['Cash balance','$0','$0','']],
 [['Asset','Direction','Quantity','Open price','Current price','Exposure','Margin','Unrealized P&L','Allocation','Actions'],
 ['Test B CFD','Buy','1 TWO:CFD','$30.00','$30.00','$30.00','$6.00','$0 0%','–','']]
]};
const good=check(fixture,'fixture');
// Run the actual content script against a synthetic representation of the visible DOM.
const visible={getBoundingClientRect:()=>({height:12,width:40}),closest:()=>null,checkVisibility:()=>true};
function simulate(input=fixture,url=HOME){
 const events={},timers=new Map();
 let listen,id=0,dialog=false;
 const flags={};

const labels=['Brokerage account','CFDs','All accounts'].map((innerText,i)=>{
  let parent={get innerText(){return (i===2?'':innerText+'\n')+[input.brokerage,input.cfds,input.total][i]}};
  if(i===2){for(let j=0;j<3;j++)parent={parentElement:parent};}

  return {...visible,innerText,parentElement:parent};
});

 const tables=input.tables.map((t,i)=>({...visible,
   closest:()=>i===3&&flags.busy,
   checkVisibility:()=>!(i===3&&flags.hidden),
   getAttribute:k=>i===3?({role:'treegrid','aria-label':'All CFD positions','aria-rowcount':flags.count})[k]??null:null,
   querySelectorAll:()=>t.map((r,j)=>({...visible,
     hasAttribute:k=>k==='aria-rowindex'&&j>0,
     getAttribute:k=>j===0?null:({'aria-rowindex':i===3&&flags.index||String(j),
       'aria-expanded':i===3?flags.expanded??'true':null, 'aria-level':i===3?flags.level:null})[k]??null,
     querySelectorAll:()=>r.map(c=>({innerText:c+(j===0&&c==='Quantity'?' Sort ascending':'')}))}))}));
 const window={addEventListener:(k,fn)=>{events[k]=fn}};window.top=window;
 const sender={url:'chrome-extension://fixture/popup.html',id:'fixture'};
 const page={window,location:{href:url},chrome:{runtime:{getURL:file=>'chrome-extension://fixture/'+file,onMessage:{addListener:fn=>{listen=fn}},id:'fixture'}},
   document:{documentElement:{},addEventListener:window.addEventListener,querySelector:q=>q.startsWith('table')?tables[3]:dialog,querySelectorAll:tag=>tag==='span'?labels.filter((_,i)=>input.cfds!==null||i!==1):tables},

   setTimeout:(fn,ms)=>{timers.set(++id,{fn,ms});return id},clearTimeout:key=>timers.delete(key)};
 vm.runInNewContext(spec.js.map(read).join('\n'),page);
 return {send:(kind,extra={})=>{let response;listen?.({kind},{...sender,...extra},x=>{response=JSON.parse(JSON.stringify(x))});return response},
   timers,events,flags,go:href=>{page.location.href=href;events.popstate()},lock:()=>{dialog=true},
   tick:ms=>{const [key,x]=[...timers][0];assert.equal(x.ms,ms);timers.delete(key);x.fn()}};
}
const view=simulate();
const fileSender={url:'chrome-extension://fixture/sync.js'};
assert.equal(view.send('file'),undefined);
assert.equal(view.send('file',{...fileSender,tab:{id:99}}),undefined);
assert.equal(view.send('file',{...fileSender,id:'outside'}),undefined);
assert.equal(view.send('file',fileSender).positions.brokerage.length,2);
const stopped=simulate();
stopped.send('pause');assert.equal(stopped.send('file',fileSender).status,'paused');
const locked=simulate();
locked.lock();assert(!locked.send('file',fileSender).positions);
const solo=structuredClone(fixture);solo.tables.length=2;solo.total=solo.brokerage;solo.cfds=null;
assert.equal(simulate(solo).send('show').cfds,0);
assert(!simulate({...solo,cfds:'$0'}).send('show').positions);
assert(!simulate({...solo,total:'$300.00'}).send('show').positions);
assert.equal(view.send('status').brokerage,2);
assert.equal(view.send('status').cfds,1);
assert(!view.send('status').positions);
assert.deepEqual(view.send('show').positions.brokerage[0],{ticker:'TEST',quantity:'1.125'});
assert.deepEqual(view.send('show').positions.cfds[0],{ticker:'TWO:CFD',quantity:'1',direction:'Buy'});
for(const extra of [{id:'another'},{url:HOME},{url:'chrome-extension://fixture/other.html'},{tab:{id:5}}]){
 assert.equal(view.send('show',extra),undefined);
}
for(const address of [HOME+'?account=2',HOME+'#prompt','https://invest.revolut.com/trade','https://sso.revolut.com/home','https://invest.revolut.com.example.com/home','http://invest.revolut.com/home']){
 assert.equal(simulate(fixture,address).send('show'),undefined);
}
view.tick(900000);
assert.equal(view.send('status').status,'verified');
assert.equal(view.send('pause').status,'paused');
assert(!view.send('show').positions && !view.timers.size);
assert.equal(view.send('refresh').status,'verified');
view.lock();assert(!view.send('show').positions && !view.timers.size);
const leave=simulate();leave.go(HOME+'/other');assert(!leave.send('show').positions && !leave.timers.size);
const gone=simulate();gone.events.pagehide();assert(!gone.send('show').positions && !gone.timers.size);
const missing=structuredClone(fixture);missing.tables[1].pop();const delayed=simulate(missing);
for(let i=0;i<8;i++)delayed.tick(2000);
assert(!delayed.send('show').positions && !delayed.timers.size);
const changed=structuredClone(fixture);const app=simulate(changed);changed.tables[1][1][2]='3.75 TEST';
assert.equal(app.send('show').positions.brokerage[0].quantity,'3.75');
changed.tables[1][1][5]='$0';app.tick(900000);assert(!app.send('show').positions);
for(const flag of [{hidden:true},{busy:true},{count:'-1'},{count:'5'},{index:'2'},{expanded:'false'},{level:'2'}]){
 const a=simulate();Object.assign(a.flags,flag);assert.equal(a.send('show').status,'unavailable');
}
const switched=structuredClone(fixture), switchPage=simulate(switched);
switched.tables[1].pop();assert.deepEqual(switchPage.send('show'),{status:'unavailable'});
const badTotals=structuredClone(fixture), mismatch=simulate(badTotals);
badTotals.total='$999.00';assert.deepEqual(mismatch.send('status'),{status:'unavailable'});
assert(!simulate(badTotals).send('show').positions);
const res=simulate();res.events.pagehide();res.events.pageshow({persisted:true});
assert.equal(res.send('status').status,'verified');
assert.equal(res.send('other'),undefined);
// Demo is tested without any browser session or financial accounts.
const elements={};
const make=()=>({style:{},append(){},replaceChildren(){}});
const demo=vm.createContext({document:{getElementById:id=>elements[id]??=make(),createElement:make,querySelectorAll:()=>[]}});
vm.runInContext(read('check.js')+'\n'+read('demo.js'),demo);
for(const [mode,expected] of [['valid','$10,000.00'],['partial','\u2014'],['expired','\u2014'],['update','$10,120.00']]){
 vm.runInContext("run('"+mode+"')",demo);
 assert.equal(elements.total.textContent,expected);
 assert.equal(elements.state.className,['valid','update'].includes(mode)?'':'warn');
}
assert.equal(good.brokerage.positions[0].quantity,'1.125');
assert.equal(good.brokerage.positions[0].current_price,'€55.00');
assert.equal(good.cfds.positions[0].exposure_usd,30);
assert.equal(good.total_usd,102.02);
for(const mutate of [
 v=>v.tables[1][1][4]='Loading... 10 s',v=>v.tables.pop(),v=>v.tables[1].pop(),v=>v.tables[3].pop(),v=>v.tables[1][2][2]='1 TEST',
 v=>v.tables[1][1][5]='',v=>v.tables[1][1][4]='–',v=>v.tables[1][1][2]='empty',
 v=>v.tables[3][1][5]='---',v=>v.cfds='',v=>v.total='$200.00',v=>v.total='€102.02',
 v=>v.tables[1][0][2]='Quantity changed',v=>v.tables[2][1][1]='pending']){
 const bad=structuredClone(fixture);mutate(bad);assert.throws(()=>check(bad,'fixture'));
}

for (const value of ['1,3 TEST','1 test', '1 <script>', '0 TEST','1 TEST&LEAK','9.0 BAD:USD']){
 const x=structuredClone(fixture);x.tables[1][1][2]=value;assert.throws(()=>check(x,'fixture'));
}
async function exercisePopup(){
 const page=simulate(),ui={},handlers={},jobs=new Map();
 let late=null, copied;
 const tabs={query:async q=>{assert(q.active&&q.currentWindow);return [{id:12,url:HOME}]},
  sendMessage:async (id,msg,opts)=>{
   assert.equal(id,12);assert.equal(opts.frameId,0);
   const reply=page.send(msg.kind);
   if(late&&msg.kind==='show')await late;
   return reply;
  }};
 const popup={URL,navigator:{clipboard:{writeText:async v=>{copied=v}}},document:{addEventListener:(k,fn)=>handlers[k]=fn,getElementById:id=>ui[id]??={}},window:{addEventListener:(k,fn)=>handlers[k]=fn},
  chrome:{tabs},setTimeout:(fn,ms)=>{jobs.set(ms,fn);return ms},clearTimeout:ms=>jobs.delete(ms)};
 await vm.runInNewContext(read('connect.js')+'\n'+read('popup.js'),popup);
 assert.equal(ui.state.textContent,'Account totals matched');
 assert(ui.data.hidden&&!ui.data.value);
 await ui.show.onclick();assert.equal(JSON.parse(ui.data.value).brokerage[0].ticker,'TEST');
 assert.equal(copied,undefined);await ui.copy.onclick();assert.equal(copied,ui.data.value);
 await jobs.get(1000)();assert(!ui.data.hidden);
 jobs.get(15000)();assert(ui.data.hidden&&!ui.data.value);
 let release;
 late=new Promise(resolve=>{release=resolve});
 const pending=ui.show.onclick();await ui.pause.onclick();release();await pending;
 assert(ui.data.hidden&&!ui.data.value&&ui.counts.hidden);
 assert.equal(ui.state.textContent,'Paused on this page');
 await ui.refresh.onclick();await ui.show.onclick();handlers.pagehide();
 assert(ui.data.hidden&&!ui.data.value&&!jobs.size);
 await ui.refresh.onclick();await ui.show.onclick();handlers.blur();assert(!ui.data.value);
 await ui.show.onclick();page.lock();await jobs.get(1000)();assert(ui.data.hidden&&!ui.data.value&&ui.counts.hidden);
 tabs.sendMessage=async()=>({status:'verified',at:'invalid',brokerage:-1,positions:{ticker:'MALFORMED'}});
 await ui.show.onclick();assert(ui.data.hidden&&ui.counts.hidden);
 tabs.sendMessage=async()=>{throw Error('wrong tab')};
 await ui.refresh.onclick();assert(ui.controls.hidden&&ui.counts.hidden);
}
async function exerciseConnection(options={}){
 const input=structuredClone(fixture),page=simulate(input),ui={},calls=[],messages=[];
 const tab={id:99,url:options.url||'https://chatgpt.com/'};
 const source={id:4,url:HOME};
 let sources=options.multiple?[source,source]:[source];
 const tabs={
   query:async q=>q.active?[tab]:q.url===HOME?sources:[],
   sendMessage:async (id,{kind},{frameId})=>{
     assert.equal(id,4);assert.equal(frameId,0);messages.push(kind);
     const r=page.send(kind);
     if(kind==='draft'&&options.malformed)r.positions.brokerage[0].ticker='unexpected text';
     return r;
   }
 };
 const popup={document:{getElementById:id=>ui[id]??={},addEventListener(){}},
      window:{addEventListener(){}},chrome:{tabs},clearTimeout(){},setTimeout(){}};
 const boot=read('connect.js')+'\n'+read('popup.js').replace(/start\(\);\s*$/,'');
 vm.runInNewContext(boot,popup);
 popup.insertDraft=async(...args)=>{calls.push(args);return true;};
 await popup.start();
 assert(!calls.length&&!messages.includes('draft'));
 if(options.multiple||options.url){assert(!ui.insert?.onclick&&!messages.length);return;}
 await ui.insert.onclick({isTrusted:false});assert(!calls.length&&!messages.includes('draft'));
 if(options.changed)sources=[{...source,id:5}];
 if(options.lock)page.lock();
 ui.sizes.checked=!!options.sizes;
 await ui.insert.onclick({isTrusted:true});
 if(options.changed||options.lock||options.malformed){assert(!calls.length);return;}
 assert.equal(calls.length,1);
 const [id,url,text]=calls[0];
 assert.equal(id,tab.id);assert.equal(url,tab.url);
 assert(!/Test A|Test B|\$|observed_at|total_usd|balance|price_usd/.test(text));
 const data=JSON.parse(text.split('\n')[1]);
 assert.deepEqual(data.brokerage[0],options.sizes?{ticker:'TEST',quantity:'1.125'}:{ticker:'TEST'});
 assert.equal(data.cfds[0].direction,'Buy');
 await ui.insert.onclick({isTrusted:true});assert.equal(calls.length,1);
}
async function main(){
 await exercisePopup();
 for(const opts of [{},{sizes:true},{multiple:true},{changed:true},{lock:true},{malformed:true},{url:'https://chatgpt.com.example.org/'}])
   await exerciseConnection(opts);
 console.log('PASS: permissions, origin, sender, lock, pause, timing, partial loads, parser, demo, popup and AI disclosure controls.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
