'use strict';
// Synthetic native-message round trips. No installed config or real holdings.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const id='a'.repeat(32);
const origin='chrome-extension://'+id+'/';
const probe={op:'probe',target:'local'};
const bad={ok:false};
const encode=v=>JSON.stringify(v,null,2)+'\n';
const data=()=>({schema:2,observed_at:new Date().toISOString(),
  brokerage:[{ticker:'DEMO',quantity:'1.25'}],
  cfds:[{ticker:'ABC:CFD',direction:'Buy',quantity:'2'}]});
function frame(object){
  const body=Buffer.from(JSON.stringify(object));
  const header=Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header,body]);
}
function fixture(t){
  const base=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(base,'position-check-test-'));
  t.after(()=>{
    // Only the fresh synthetic directory can be removed.
    assert.equal(path.dirname(root),base);
    assert.match(path.basename(root),/^position-check-test-[\da-z]+$/i);
    assert(fs.lstatSync(root).isDirectory());
    fs.rmSync(root,{recursive:true});
  });
  const host=path.join(root,'file-host.cjs');
  fs.copyFileSync(path.join(__dirname,'file-host.cjs'),host);
  const dir=name=>{const folder=path.join(root,name);fs.mkdirSync(folder);return folder;};
  const local=path.join(dir('local'),'Position-Check.json');
  const cloud=path.join(dir('cloud'),'Position-Check.json');
  const config=path.join(root,'host-config.json');
  const setup=overrides=>fs.writeFileSync(config,JSON.stringify({extensionId:id,local,cloud,...overrides}));
  setup();
  function invoke(message=probe,sender=origin){
    const p=spawnSync(process.execPath,[host,sender,'--parent-window=0'],{
      input:Buffer.isBuffer(message)?message:frame(message),cwd:path.dirname(local),
      windowsHide:true,timeout:6000});
    assert.equal(p.status,0);
    assert.equal(p.stderr.length,0);
    assert.equal(p.stdout.readUInt32LE(0),p.stdout.length-4);
    return JSON.parse(p.stdout.subarray(4).toString('utf8'));
  }
  const save=(dest,target='local',text=encode(data()))=>({
    op:'save',target,identity:dest.identity,previous:dest.digest,text
  });
  return {root,host,local,cloud,config,invoke,setup,save};
}

test('only the configured destination accepts a fresh file, then an exact replacement',t=>{
  const {local,cloud,invoke,save,root}=fixture(t);
  const dest=invoke();
  assert.deepEqual(dest,{ok:true,digest:hash(''),exists:false,
    identity:hash(process.platform==='win32'?local.toLowerCase():local)});
  const alternate=invoke({...probe,target:'cloud'});
  assert(alternate.ok && alternate.identity!==dest.identity);
  assert.deepEqual(invoke(save(dest,'cloud')),bad);
  const first=save(dest);
  const result=invoke(first);
  assert.deepEqual(result,{ok:true,digest:hash(first.text)});
  assert.equal(fs.readFileSync(local,'utf8'),first.text);
  assert.deepEqual(invoke(first),bad);
  const fresh=invoke();
  assert.deepEqual(fresh,{...dest,exists:true,digest:result.digest});
  const changed=save(fresh,'local',encode({...data(),cfds:[]}));
  assert.deepEqual(invoke(changed),{ok:true,digest:hash(changed.text)});
  assert.equal(fs.readFileSync(local,'utf8'),changed.text);
  assert.equal(fs.existsSync(cloud),false);
  assert.deepEqual(fs.readdirSync(path.dirname(local)),['Position-Check.json']);
  assert.equal(fs.existsSync(path.join(root,'.position-check.lock')),false);
});

test('malformed frames, untrusted callers, extra fields and changed config fail closed',t=>{
  const {local,cloud,invoke,config,setup,save}=fixture(t);
  const dest=invoke();
  for(const sender of [origin.slice(0,-1),origin+'other','chrome-extension://'+'b'.repeat(32)+'/'])
    assert.deepEqual(invoke(probe,sender),bad);
  for(const message of [Buffer.alloc(0),Buffer.alloc(4,255),frame(probe).subarray(0,8),
    Buffer.from([1,0,0,0,255]),{op:'write',target:'local'},{...probe,path:cloud},
    {...probe,target:'../other'},{...save(dest),path:local},{...save(dest),identity:hash('other')}])
    assert.deepEqual(invoke(message),bad);
  for(const invalid of [{local:null},{local:cloud},{local:'Position-Check.json'},
    {local:path.join(path.dirname(local),'other.json')},{extensionId:'other'},{extra:true}]){
    setup(invalid);
    assert.deepEqual(invoke(),bad);
  }
  setup({local:cloud,cloud:null});
  assert.deepEqual(invoke(save(dest)),bad);
  fs.renameSync(config,path.join(path.dirname(local),'host-config.json'));
  assert.deepEqual(invoke(),bad);
  assert(!fs.existsSync(local)&&!fs.existsSync(cloud));
});

test('invalid input, old observations, duplicate symbols and hidden payloads are refused',t=>{
  const {local,invoke,save}=fixture(t);
  const dest=invoke();
  for(const edit of [
    v=>v.schema=1,v=>v.account='ignored',v=>v.observed_at='bad',
    v=>v.observed_at=new Date(Date.now()-61000).toISOString(),
    v=>v.observed_at=new Date(Date.now()+20000).toISOString(),
    v=>v.brokerage=[],v=>v.brokerage.push(v.brokerage[0]),
    v=>v.brokerage[0].quantity=1,v=>v.brokerage[0].quantity='0.00',
    v=>v.brokerage[0].ticker='ABC:CFD',v=>v.brokerage[0].value='100',
    v=>v.cfds[0].direction='invalid',v=>v.cfds[0].ticker='ABC',v=>delete v.cfds
  ]){
    const value=data();edit(value);
    assert.deepEqual(invoke(save(dest,'local',encode(value))),bad);
  }
  const valid=encode(data());
  for(const text of [valid.trim(),'{',valid.replace('{','{"schema":1,'),' '.repeat(524289)]){
    assert.deepEqual(invoke(save(dest,'local',text)),bad);
  }
  assert.equal(fs.existsSync(local),false);
});

test('occupied, externally changed, linked or locked destinations are protected',t=>{
  const {root,local,cloud,invoke,save,setup}=fixture(t);
  const absent=invoke();
  const lock=path.join(root,'.position-check.lock');
  fs.writeFileSync(lock,'busy');
  assert.deepEqual(invoke(save(absent)),bad);
  fs.unlinkSync(lock);
  for(const text of ['', 'unrelated', 'x'.repeat(524289)]){
    fs.writeFileSync(local,text);
    assert.deepEqual(invoke(),bad);
    assert.deepEqual(invoke({...save(absent),previous:hash(text)}),bad);
    assert.equal(fs.readFileSync(local,'utf8'),text);
  }
  const old=encode({...data(),observed_at:new Date(Date.now()-70000).toISOString()});
  fs.writeFileSync(local,old);
  const dest=invoke();assert(dest.ok && dest.exists);
  const external=encode(data());
  fs.writeFileSync(local,external);
  assert.deepEqual(invoke(save(dest)),bad);
  assert.equal(fs.readFileSync(local,'utf8'),external);
  try{
    fs.linkSync(local,cloud);
    assert.deepEqual(invoke(),bad);
    fs.unlinkSync(cloud);
  }catch(error){
    if(!['EPERM','ENOTSUP','EACCES'].includes(error.code))throw error;
    t.diagnostic('Hard links unavailable on this volume. Testing link policy with the simulated filesystem.');
  }
  const alias=path.join(root,'junction');
  try{
    fs.symlinkSync(path.dirname(local),alias,process.platform==='win32'?'junction':'dir');
    setup({local:path.join(alias,'Position-Check.json')});
    assert.deepEqual(invoke(),bad);
  }catch(error){
    if(!['EPERM','ENOTSUP','EACCES'].includes(error.code))throw error;
    t.diagnostic('Directory links unavailable. Testing link policy with the simulated filesystem.');
  }finally{if(fs.lstatSync(alias,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(alias);}
  assert.equal(fs.readFileSync(local,'utf8'),external);
});

test('link policies fail before opening redirected or multiply-linked files',()=>{
  const code=fs.readFileSync(path.join(__dirname,'file-host.cjs'),'utf8');
  const core=code.slice(0,code.indexOf('async function receive()'));
  let attempts=0;
  const file=path.join(__dirname,'Position-Check.json');
  for(const kind of ['hard link','file symlink','directory junction']){
    const fake={
      lstatSync:()=>({isFile:()=>kind!=='file symlink',isDirectory:()=>true,
        nlink:kind==='hard link'?2:1,size:8}),
      realpathSync:{native:name=>kind==='directory junction'?path.dirname(__dirname):name},
      openSync:()=>{attempts++;throw Error('unexpected read');}
    };
    const checkFile=require('node:vm').runInNewContext(core+'\nname=>{folder(name);read(name);}',{
      require:name=>name==='node:fs'?fake:require(name),__dirname,process
    });
    assert.throws(()=>checkFile(file));
  }
  assert.equal(attempts,0);
});
