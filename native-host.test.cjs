'use strict';
// Windows integration tests for the GUI executable's native-message entry.
// Builds a disposable host beside a fictional config. No browser, registry or install.
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const id='c'.repeat(32);
const origin='chrome-extension://'+id+'/';
const probe={op:'probe',target:'local'};
const bad={ok:false};
const data=()=>({schema:2,observed_at:new Date().toISOString(),
  brokerage:[{ticker:'DEMO',quantity:String(5.25)}],
  cfds:[{ticker:'EXAMPLE:CFD',quantity:String(2),direction:'Sell'}]});
const pretty=v=>JSON.stringify(v,null,2)+'\n';
const frame=str=>{
  const body=Buffer.from(str);
  const header=Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header,body]);
};

test('Windows native messaging host', {skip:process.platform!=='win32'}, async t=>{
  const base=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(base,'position-check-native-'));
  t.after(()=>{
    assert.equal(path.dirname(root),base);
    assert.match(path.basename(root),/^position-check-native-[a-z\d]+$/i);
    assert(fs.lstatSync(root).isDirectory());
    fs.rmSync(root,{recursive:true});
  });
  const file=folder=>{
    const dir=path.join(root,folder);
    fs.mkdirSync(dir);
    return path.join(dir,'Position-Check.json');
  };
  const local=file('local file');
  const cloud=file('cloud');
  const config=path.join(root,'host-config.json');
  const set=overrides=>fs.writeFileSync(config,JSON.stringify({extensionId:id,local,cloud,...overrides},null,2));
  const host=path.join(root,'writer.exe');
  const wrapper=path.join(root,'Main.cs');
  const csc=['Framework64','Framework'].map(arch=>
    path.join(process.env.SystemRoot,'Microsoft.NET',arch,'v4.0.30319','csc.exe')).find(p=>fs.existsSync(p));
  fs.writeFileSync(wrapper,[
    'class Entry { static int Main(string[] args) {',
    '  if(args.Length == 1 && args[0] == "--test-reader"){',
    '    try { var b=System.Text.Encoding.UTF8.GetBytes(NativeHost.ReadLocalSnapshot());',
    '      System.Console.OpenStandardOutput().Write(b,0,b.Length); return 0; }',
    '    catch {return 1;} }',
    '  return NativeHost.Run(args);',
    '} }'
  ].join('\n'));
  const built=spawnSync(csc,['/nologo','/noconfig','/r:System.dll','/r:System.Core.dll',
    '/warnaserror+','/target:winexe','/optimize+',
    '/out:'+host,wrapper,path.join(__dirname,'NativeHost.cs')],{windowsHide:true,encoding:'utf8'});
  assert.equal(built.status,0,built.stdout+''+built.stderr+' '+built.error);
  const run=(argv,input)=>spawnSync(host,argv,{input,cwd:path.dirname(cloud),windowsHide:true,timeout:6000});
  const readLocal=()=>run(['--test-reader'],Buffer.alloc(0));
  const invoke=(msg=probe,sender=origin,more=['--parent-window=0'])=>{
    const p=run([sender,...more],Buffer.isBuffer(msg)?msg:frame(JSON.stringify(msg)));
    assert.equal(p.status,0,String(p.error));
    assert.equal(p.stderr.length,0);
    assert.equal(p.stdout.readUInt32LE(0),p.stdout.length-4);
    return JSON.parse(p.stdout.subarray(4).toString('utf8'));
  };
  const save=(dest,target='local',text=pretty(data()))=>({
    op:'save',target,identity:dest.identity,previous:dest.digest,text
  });
  const reset=()=>{
    set();
    for (const f of [local,cloud]) if(fs.existsSync(f))fs.unlinkSync(f);
  };
  await t.test('fresh save, identical probe and atomic replacement for both modes',()=>{
    reset();
    assert.equal(readLocal().status,1);
    const dest=invoke();
    assert.deepEqual(dest,{ok:true,digest:hash(''),exists:false,identity:hash(local.toLowerCase())});
    const alt=invoke({...probe,target:'cloud'},origin,[]);
    assert.deepEqual(alt,{ok:true,digest:hash(''),exists:false,identity:hash(cloud.toLowerCase())});
    assert.deepEqual(invoke(save(dest,'cloud')),bad);
    const first=save(dest);
    assert.deepEqual(invoke(first),{ok:true,digest:hash(first.text)});
    assert.equal(fs.readFileSync(local,'utf8'),first.text);
    assert.equal(readLocal().stdout.toString(),first.text);
    assert.deepEqual(invoke(first),bad);
    const before=invoke();
    assert.deepEqual(before,{...dest,exists:true,digest:hash(first.text)});
    const v=data();
    v.brokerage[0].quantity=String(7.5);
    v.cfds=[];
    const next=save(before,'local',JSON.stringify(v)+'\n');
    assert.deepEqual(invoke(next),{ok:true,digest:hash(next.text)});
    const other=save(alt,'cloud');
    assert.deepEqual(invoke(other),{ok:true,digest:hash(other.text)});
    assert.equal(readLocal().stdout.toString(),next.text);
    assert.equal(fs.readFileSync(cloud,'utf8'),other.text);
    for(const f of [local,cloud])assert.deepEqual(fs.readdirSync(path.dirname(f)),[path.basename(f)]);
    assert.equal(fs.existsSync(path.join(root,'.position-check.lock')),false);
  });
  await t.test('caller, disabled destination, duplicate fields and framing',()=>{
    reset();
    const dest=invoke();
    for(const v of [origin.slice(0,-1),origin+'other','chrome-extension://'+('b'.repeat(32))+'/'])
      assert.deepEqual(invoke(probe,v),bad);
    assert.deepEqual(invoke(probe,origin,['--other']),bad);
    for(const msg of [Buffer.alloc(0),Buffer.alloc(4,255),frame('{}').subarray(0,5),
      Buffer.from([1,0,0,0,255]),{op:'write',target:'local'},{...probe,path:cloud},
      {...probe,target:'../other'},{...save(dest),identity:hash('wrong')},
      frame('{"op":"save","op":"probe","target":"local"}'),frame(JSON.stringify(probe)+'x')])
      assert.deepEqual(invoke(msg),bad);
    for(const invalid of [{local:null},{local:cloud},{local:'Position-Check.json'},
      {local:path.join(path.dirname(local),'other.json')},{extensionId:'other'},{extra:null}]){
      set(invalid);
      assert.deepEqual(invoke(),bad);
    }
    set({local:cloud,cloud:null});
    assert.deepEqual(invoke(save(dest)),bad);
    assert.deepEqual(invoke({...probe,target:'cloud'}),bad);
    assert(!fs.existsSync(local)&&!fs.existsSync(cloud));
    set({local:null});
    const alt=invoke({...probe,target:'cloud'});
    assert(alt.ok);
    assert(invoke(save(alt,'cloud')).ok);
    assert.equal(readLocal().status,1,'desktop reader must never follow the cloud destination');
  });
  await t.test('invalid, stale, future or noncanonical payloads are refused',()=>{
    reset();
    const d=invoke();
    for(const edit of [
      v=>v.schema=1,v=>v.account='extra',v=>v.observed_at='bad',
      v=>v.observed_at=new Date(Date.now()-61000).toISOString(),
      v=>v.observed_at=new Date(Date.now()+20000).toISOString(),
      v=>v.brokerage=[],v=>v.brokerage.push(v.brokerage[0]),v=>v.brokerage[0].quantity=1,
      v=>v.brokerage[0].quantity='0.00',v=>v.brokerage[0].ticker='ABC:CFD',
      v=>v.brokerage[0].value='100',v=>v.cfds[0].direction='invalid',
      v=>v.cfds[0].ticker='ABC',v=>delete v.cfds
    ]){
      const value=data();edit(value);
      assert.deepEqual(invoke(save(d,'local',pretty(value))),bad);
    }
    const plain=pretty(data());
    for(const text of [plain.trim(),'{',plain.replace('{','{"schema":1,'),
      plain.replace('DEMO','D\\u0045MO'),' '.repeat(524289)])
      assert.deepEqual(invoke(save(d,'local',text)),bad);
    assert(!fs.existsSync(local));
  });
  await t.test('busy, externally modified, occupied and redirected paths',()=>{
    reset();
    const absent=invoke();
    const lock=path.join(root,'.position-check.lock');
    fs.writeFileSync(lock,'busy');
    assert.deepEqual(invoke(save(absent)),bad);
    assert.equal(fs.readFileSync(lock,'utf8'),'busy');
    fs.unlinkSync(lock);
    for(const text of ['', 'unrelated', 'x'.repeat(524289)]){
      fs.writeFileSync(local,text);
      assert.deepEqual(invoke(),bad);
      assert.equal(readLocal().status,1);
      assert.deepEqual(invoke({...save(absent),previous:hash(text)}),bad);
      assert.equal(fs.readFileSync(local,'utf8'),text);
    }
    const old=pretty({...data(),observed_at:new Date(Date.now()-1300000).toISOString()});
    fs.writeFileSync(local,old);
    const before=invoke();
    assert(before.ok&&before.exists);
    assert.equal(readLocal().stdout.toString(),old);
    const changed=pretty(data());
    fs.writeFileSync(local,changed);
    assert.deepEqual(invoke(save(before)),bad);
    try{
      fs.linkSync(local,cloud);
      assert.deepEqual(invoke(),bad);
      assert.equal(readLocal().status,1);
      fs.unlinkSync(cloud);
    }catch(error){
      if(!['EPERM','ENOTSUP','EACCES'].includes(error.code))throw error;
      t.diagnostic('Hard links unavailable on this volume.');
    }
    const alias=path.join(root,'junction');
    try{
      fs.symlinkSync(path.dirname(local),alias,'junction');
      set({local:path.join(alias,'Position-Check.json')});
      assert.deepEqual(invoke(),bad);
      assert.equal(readLocal().status,1);
    }catch(error){
      if(!['EPERM','ENOTSUP','EACCES'].includes(error.code))throw error;
      t.diagnostic('Junctions unavailable on this volume.');
    }finally{if(fs.lstatSync(alias,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(alias);}
    assert.equal(fs.readFileSync(local,'utf8'),changed);
  });
});
