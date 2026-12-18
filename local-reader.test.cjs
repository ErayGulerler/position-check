'use strict';
// Windows integration test. Everything, including host-config.json, is built
// in a fresh temporary directory. No installation or registration takes place.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const compiler = path.join(process.env.SystemRoot || 'C:\\Windows',
  'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const modern = {'io.modelcontextprotocol/protocolVersion':'2026-07-28'};
const request = (id, method, params={})=>({jsonrpc:'2.0', id, method, params});
const init = request(0, 'initialize', {protocolVersion:'2025-11-25'});
const call = request(1, 'tools/call', {name:'get_portfolio', arguments:{}});
const line = obj=>(typeof obj==='string' ? obj : JSON.stringify(obj))+'\n';
const fixture = (quantity, age=1000)=>({
  schema:2, observed_at:new Date(Date.now()-age).toISOString(),
  brokerage:[{ticker:'SAMPLE', quantity}], cfds:[]
});

test('Windows desktop MCP reader', {skip: process.platform!=='win32' || !fs.existsSync(compiler)}, async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'position-reader-'));
  t.after(()=>fs.rmSync(dir, {recursive:true, force:true, maxRetries:3}));
  const exe = path.join(dir,'reader.exe');
  const source = path.join(dir,'Main.cs');
  fs.writeFileSync(source, 'class TestMain { public static int Main() { return LocalReader.Run(); } }');
  const build = spawnSync(compiler, ['/nologo','/target:winexe','/out:'+exe,source,
    path.join(__dirname,'LocalReader.cs'),path.join(__dirname,'NativeHost.cs')],
    {cwd:dir, encoding:'utf8', windowsHide:true});
  assert.equal(build.status,0,build.stdout+build.stderr);
  const local = path.join(dir,'local','Position-Check.json');
  const cloud = path.join(dir,'cloud','Position-Check.json');
  for (const p of [local,cloud]) fs.mkdirSync(path.dirname(p));
  fs.writeFileSync(path.join(dir,'host-config.json'), JSON.stringify({extensionId:'b'.repeat(32), local, cloud}));
  fs.writeFileSync(cloud, line(fixture('123')));
  const run = items=>{
    const r=spawnSync(exe, [], {cwd:dir, encoding:'utf8', windowsHide:true,
      input:items.map(line).join(''), timeout:5000});
    assert.equal(r.status,0,r.stderr);
    assert.equal(r.stderr,'');
    assert(!r.stdout.includes('Position-Check.json'));
    return r.stdout.split('\n').filter(Boolean).map(s=>JSON.parse(s));
  };
  await t.test('legacy handshake, notifications and one read-only argument-free tool',()=>{
    const responses = run([call,init,request(undefined,'notifications/initialized'),
      request('list','tools/list'),call,request(4,'ping')]);
    assert.equal(responses.length,5);
    assert.equal(responses[0].error.code,-32600);
    assert.equal(responses[1].result.protocolVersion,'2025-11-25');
    const tools=responses[2].result.tools;
    assert.equal(tools.length,1);
    assert.equal(tools[0].name,'get_portfolio');
    assert.equal(tools[0].inputSchema.additionalProperties,false);
    assert.equal(tools[0].annotations.readOnlyHint,true);
    assert.equal(responses[3].result.isError,true); // No fallback to cloud.
    assert.deepEqual(responses[4].result,{});
  });
  await t.test('modern discovery and calls use private, non-cacheable results',()=>{
    fs.writeFileSync(local, line(fixture('2.25')));
    const responses = run([request('x','server/discover',{_meta:modern}),
      request(2,'tools/list',{_meta:modern}),
      request(3,'tools/call',{name:'get_portfolio',_meta:modern}),
      request(4,'ping',{_meta:{'io.modelcontextprotocol/protocolVersion':'unknown'}})]);
    for (const r of responses.slice(0,3)) {
      assert.equal(r.result.resultType,'complete');
      assert.equal(r.result.ttlMs,0);
      assert.equal(r.result.cacheScope,'private');
    }
    assert(responses[0].result.supportedVersions.includes('2026-07-28'));
    assert.equal(responses[1].result.tools[0].name,'get_portfolio');
    assert.equal(JSON.parse(responses[2].result.content[0].text).brokerage[0].quantity,'2.25');
    assert.equal(responses[3].error.code,-32022);
  });
  await t.test('same client reads fresh, stale, malformed and changed local files', {timeout:10000}, async t=>{
    const proc=spawn(exe,[],{cwd:dir,windowsHide:true});
    t.after(()=>{if(proc.exitCode===null)proc.kill();});
    const replies=createInterface({input:proc.stdout});
    const send=async q=>{
      const read=once(replies,'line');
      proc.stdin.write(line(q));
      const [s]=await read;
      return JSON.parse(s).result;
    };
    await send(init);
    for (const [qty,age] of [['1.2',100],['4.1',1300000],['9.2',999]]) {
      fs.writeFileSync(local, JSON.stringify(fixture(qty,age),null,2)+'\n');
      const answer=await send(call);
      assert.equal(answer.isError,false);
      const value=JSON.parse(answer.content[0].text);
      assert.equal(value.brokerage[0].quantity,qty);
      assert.equal(value.stale,age>1200000);
      assert.equal(value.status.includes('STALE'),value.stale);
      assert(value.age_seconds>=Math.floor(age/1000));
    }
    fs.writeFileSync(local, line({...fixture('2'), secret:'not-for-output'}));
    const bad=await send(call);
    assert.equal(bad.isError,true);
    assert(!JSON.stringify(bad).includes('not-for-output'));
    const exited=once(proc,'exit');
    proc.stdin.end();
    assert.equal((await exited)[0],0);
  });
  await t.test('rejects injection, path arguments, unexpected keys, duplicate arguments and oversize inputs',()=>{
    const tag='id"☀\n\\';
    const fail=run([init, request(tag,'ping'),request(1,'tools/call',{name:'get_portfolio',arguments:{path:'cloud'}}),
      request(2,'tools/call',{name:'get_portfolio',file:'other'}),request(3,'tools/call',{name:'trade'}),
      request(4,'something/else'), '{','{"jsonrpc":"2.0","id":9,"method":"ping","method":"tools/call"}',
      '['.repeat(800)+']'.repeat(800), request(6,'tools/call',{name:'get_portfolio',arguments:{'__type':'SerializedType'}}),
      request(7,'ping')]);
    assert.equal(fail[1].id,tag);
    assert.deepEqual(fail.slice(2,-1).map(r=>r.error.code),[-32602,-32602,-32602,-32601,-32700,-32700,-32700,-32602]);
    assert.deepEqual(fail.at(-1).result,{});
    const over=spawnSync(exe,[],{cwd:dir,input:' '.repeat(65536)+line(call),encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(over.status,1);
    assert.equal(over.stdout,'');
  });
  await t.test('rejects invalid UTF-8, surrogate, misleading IDs and escaped argument keys',()=>{
    const invalid=Buffer.from([255,10]);
    const input=Buffer.concat([invalid,Buffer.from([init,request('\uD800','ping'),request(null,'ping'),
      request(1.5,'ping'),request(Number.MAX_SAFE_INTEGER+1,'ping'),
      '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_portfolio","arguments":{"\\u005f_type":"x"}}}',
      request('ok\u2028\u2600','ping')].map(line).join(''))]);
    const result=spawnSync(exe,[],{cwd:dir,input,timeout:5000,windowsHide:true,encoding:'utf8'});
    assert.equal(result.status,0);
    const r=result.stdout.split('\n').filter(Boolean).map(s=>JSON.parse(s));
    assert.equal(r[0].error.code,-32700);
    assert.deepEqual(r.slice(2,-1).map(reply=>reply.error.code),[-32700,-32600,-32600,-32600,-32602]);
    assert.equal(r.at(-1).id,'ok\u2028\u2600');
  });
  await t.test('notifications never consume the read budget, then throttle at 30',()=>{
    fs.writeFileSync(local,line(fixture('5.35')));
    const rows=run([init,...Array(32).fill({...call,id:undefined}),...Array(31).fill(call)]);
    assert.equal(rows.length,32);
    assert(rows.slice(1,-1).every(r=>!r.result.isError));
    assert.equal(rows.at(-1).error.code,-32000);
  });
});
