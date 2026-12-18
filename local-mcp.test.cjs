'use strict';
// Run with node local-mcp.test.cjs. No files are created, updated or removed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const reader = path.join(__dirname,'local-mcp.cjs');
const code = fs.readFileSync(reader,'utf8');
// This synthetic path cannot contain a snapshot. Its parent is this source file.
const file = path.join(__filename,'Position-Check.json');
const req = (id, method, params={})=>({jsonrpc:'2.0',id,method,params});
const init = req(0,'initialize',{protocolVersion:'2025-11-25'});
const call = req(2,'tools/call',{name:'get_portfolio',arguments:{}});
const lines = items=>items.map(item=>typeof item === 'string'?item:JSON.stringify(item)).join('\n')+'\n';
const parse = str=>str.trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));
const run = (args,items=[])=>spawnSync(process.execPath,[reader,...args],
  {input:lines(items),encoding:'utf8',timeout:5000,windowsHide:true});

test('real stdio handshake, notifications, discovery, missing file and invalid requests',()=>{
  const info = {'io.modelcontextprotocol/protocolVersion':'2026-07-28',
    'io.modelcontextprotocol/clientInfo':{name:'fixture',version:'1'},
    'io.modelcontextprotocol/clientCapabilities':{}};
  const p = run([file], [call,init,req(undefined,'notifications/initialized'),req(1,'tools/list'),call,
    req(3,'tools/call',{name:'get_portfolio',arguments:{path:'other'}}),
    req(4,'tools/call',{name:'another_tool'}),req(5,'resources/read'),'{',req(6,'ping')]);
  assert.equal(p.status,0);
  assert.equal(p.stderr,'');
  assert(!p.stdout.includes('local-mcp.test.cjs'));
  const r = parse(p.stdout);
  assert.equal(r.length,9);
  assert.equal(r[0].error.code,-32600);
  assert.equal(r[1].result.protocolVersion,'2025-11-25');
  const [tool] = r[2].result.tools;
  assert.equal(r[2].result.tools.length,1);
  assert.equal(tool.name,'get_portfolio');
  assert.equal(tool.inputSchema.additionalProperties,false);
  assert.equal(tool.annotations.readOnlyHint,true);
  assert.equal(r[3].result.isError,true);
  assert.deepEqual(r.slice(4,8).map(x=>x.error.code),[-32602,-32602,-32601,-32700]);
  assert.deepEqual(r[8].result,{});
  const m = run([file],[req(1,'server/discover',{_meta:info}),req(2,'tools/list',{_meta:info}),
    req(3,'tools/call',{name:'get_portfolio',_meta:info})]);
  const responses = parse(m.stdout);
  assert(responses[0].result.supportedVersions.includes('2026-07-28'));
  assert.equal(responses[1].result.tools[0].name,tool.name);
  assert.equal(responses[2].result.isError,true);
});

test('explicit absolute filename is mandatory',()=>{
  for(const args of [[],['Position-Check.json'],[__filename],[file,'unexpected']]){
    const p = run(args);
    assert.equal(p.status,2);
    assert.equal(p.stdout,'');
    assert(!p.stderr.includes(__filename));
  }
});

const now = Date.now();
const example = {schema:2, observed_at:new Date(now-3000).toISOString(),
  brokerage:[{ticker:'ABC',quantity:'1.25'}],
  cfds:[{ticker:'DEMO:CFD',quantity:'1',direction:'Buy'}]};
// Execute the same stdio loop against an in-memory file that can change per call.
async function sample(scenarios){
  let state, bytes, output = '', closes = 0, opens = 0;
  const stat = ()=>({isFile:()=>!state.link, nlink:state.links??1, size:state.size??bytes.length,
    ino:1, dev:1, mtimeMs:1});
  const fake = {
    constants:fs.constants,
    lstatSync:name=>{assert.equal(name,file);return stat();},
    realpathSync:{native:()=>state.redirect?'alternate':file},
    openSync:(name,flags)=>{
      assert.equal(name,file);
      assert.equal(flags & (fs.constants.O_APPEND|fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_TRUNC),0);
      opens++;return 9;
    },
    fstatSync:()=>({...stat(),ino:state.changed?2:1}),
    readSync:(fd,buf)=>bytes.copy(buf),
    closeSync:()=>{closes++;}
  };
  async function* input(){
    yield lines([init]);
    for (const step of scenarios) {
      state = step;
      bytes = step.bytes??Buffer.from(JSON.stringify(step.data??example));
      yield lines([call]);
    }
  }
  const stdin = input();
  stdin.setEncoding=()=>{};
  const processMock = {argv:['node',reader,file],platform:process.platform,stdin,
    stdout:{on(){},write:s=>{output+=s;return true;}}};
  await vm.runInNewContext(code,{require:name=>name==='node:fs'?fake:require(name),
    process:processMock,Buffer,TextDecoder,Date:class extends Date{static now(){return now;}}});
  assert.equal(processMock.exitCode,undefined);
  assert.equal(opens,closes);
  const all = parse(output).slice(1);
  assert.equal(all.length,scenarios.length);
  return all.map(x=>x.result);
}
test('re-reads each request and labels snapshots beyond 20 minutes stale',async()=>{
  const old = {...example,observed_at:new Date(now-1200001).toISOString(),cfds:[]};
  const [first,second,absent] = await sample([{}, {data:old}, {link:true}]);
  const fresh = JSON.parse(first.content[0].text);
  assert.equal(fresh.age_seconds,3);
  assert.equal(fresh.stale,false);
  assert.deepEqual(fresh.brokerage,example.brokerage);
  assert.deepEqual(fresh.cfds,example.cfds);
  const stale = JSON.parse(second.content[0].text);
  assert(stale.stale && stale.status.includes('STALE'));
  assert.deepEqual(stale.cfds,[]);
  assert(absent.isError && !absent.content[0].text.includes('ABC'));
});
test('refuses links, oversized, changed, incomplete and unexpected data without echoing any fields',async()=>{
  const invalid = [{link:true},{links:2},{changed:true},{redirect:true},{size:2**21},
    {bytes:Buffer.from('{')},{bytes:Buffer.from([255])}];
  for(const edit of [
    v=>v.schema=1,v=>v.account='private',v=>v.observed_at='bad',v=>v.observed_at=new Date(now+10000).toISOString(),
    v=>v.brokerage=[],v=>v.brokerage.push(v.brokerage[0]),v=>v.brokerage[0].quantity=1,
    v=>v.brokerage[0].quantity='0.00',v=>v.brokerage[0].ticker='ABC:CFD',v=>v.brokerage[0].note='private',
    v=>v.cfds[0].ticker='ABC',v=>v.cfds[0].direction='Open',v=>v.cfds[0].ticker='<script>:CFD',
    v=>delete v.cfds[0].quantity,v=>delete v.cfds
  ]){const data=structuredClone(example);edit(data);invalid.push({data});}
  const responses = await sample(invalid);
  assert(responses.every(x=>x.isError && !/private|ABC|DEMO|\.json/.test(x.content[0].text)));
});
