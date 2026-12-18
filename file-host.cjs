'use strict';
// Optional Windows native messaging host. One request per invocation.
// Only the installer chooses paths. No credentials, web APIs or diagnostic logs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const configFile = path.join(__dirname,'host-config.json');
const filename = 'Position-Check.json';
const limit = 524288;
const hash = data=>crypto.createHash('sha256').update(data).digest('hex');
const decode = bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const normalized = name=>process.platform==='win32'?name.toLowerCase():name;
const exact = (obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
function check(ok){if(!ok)throw Error();}

function location(name){
  check(typeof name==='string' && path.isAbsolute(name) && path.normalize(name)===name &&
    path.basename(name)===filename && !/[\x00-\x1f]/.test(name) && !name.startsWith('//'));
  if(process.platform==='win32'){
    check(/^[A-Za-z]:\\[^:]+$/.test(name));
    for(const part of name.slice(3).split('\\')){
      check(!/[ .]$|[<>|"?*]|^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part));
    }
  }
  return normalized(name);
}
function folder(name){
  const dir=path.dirname(name);
  check(path.relative(dir,fs.realpathSync.native(dir))==='' && fs.lstatSync(dir).isDirectory());
  return dir;
}
// Read one regular, unlinked file through a checked descriptor. Reject partial reads.
function read(name,optional=false){
  const stat=fs.lstatSync(name,{throwIfNoEntry:false});
  if(!stat && optional)return null;
  const same=s=>s.isFile() && s.nlink===1 && s.size>0 && s.size<=limit &&
    s.dev===stat.dev && s.ino===stat.ino && s.size===stat.size && s.mtimeMs===stat.mtimeMs;
  check(same(stat) && path.relative(name,fs.realpathSync.native(name))==='');
  const fd=fs.openSync(name,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try{
    check(same(fs.fstatSync(fd)));
    const bytes=Buffer.alloc(stat.size);
    check(fs.readSync(fd,bytes,0,bytes.length,0)===bytes.length &&
          same(fs.fstatSync(fd)) && same(fs.lstatSync(name)));
    return bytes;
  }finally{fs.closeSync(fd);}
}
function destination(target){
  check(target==='local'||target==='cloud');
  folder(configFile);
  const c=JSON.parse(decode(read(configFile)));
  check(exact(c,['extensionId','local','cloud']) && typeof c.extensionId==='string' &&
    /^[a-p]{32}$/.test(c.extensionId) && process.argv[2]==='chrome-extension://'+c.extensionId+'/');
  const file=c[target], other=c[target==='cloud'?'local':'cloud'];
  const canonical=location(file);
  check(other===null || location(other)!==canonical);
  folder(file);
  return {file,identity:hash(canonical)};
}
function row(p,cfd){
  return exact(p,cfd?['ticker','quantity','direction']:['ticker','quantity']) &&
    typeof p.ticker==='string' && /^[A-Z0-9][A-Z0-9./_-]{0,24}(:CFD)?$/.test(p.ticker) &&
    p.ticker.endsWith(':CFD')===cfd && (!cfd||['Buy','Sell'].includes(p.direction)) &&
    typeof p.quantity==='string' && /^\d{1,15}(\.\d{1,18})?$/.test(p.quantity) && /[1-9]/.test(p.quantity);
}
function snapshot(text,fresh){
  check(typeof text==='string' && Buffer.byteLength(text)<=limit);
  const data=JSON.parse(text);
  check(exact(data,['schema','observed_at','brokerage','cfds']) && data.schema===2);
  const {observed_at,brokerage,cfds}=data;
  check(typeof observed_at==='string' && observed_at.length===24 &&
    new Date(observed_at).toISOString()===observed_at);
  const age=Date.now()-Date.parse(observed_at);
  check(age>=0 && (!fresh||age<60000));
  check(Array.isArray(brokerage) && brokerage.length>0 && brokerage.length<=2000 &&
    brokerage.every(p=>row(p,false)) && new Set(brokerage.map(p=>p.ticker)).size===brokerage.length);
  check(Array.isArray(cfds) && cfds.length<=2000 && cfds.every(p=>row(p,true)));
  // Prevent hidden duplicate fields and unrelated text from reaching disk.
  if(fresh)check(text===JSON.stringify(data,null,2)+'\n'||text===JSON.stringify(data)+'\n');
  return Date.parse(observed_at);
}
function inspect(file){
  const bytes=read(file,true);
  const time=bytes?snapshot(decode(bytes),false):0;
  return {time,exists:!!bytes,digest:hash(bytes||'')};
}
function createNew(temp,file){
  try{fs.linkSync(temp,file);return true;}
  catch(error){
    if(!['EPERM','EACCES','ENOTSUP','ENOSYS','EINVAL','EXDEV'].includes(error.code))throw error;
  }
  // Some sync folders cannot hard-link. Reserve the name exclusively, then
  // atomically replace our empty marker. Readers reject the empty marker.
  const fd=fs.openSync(file,'wx',0o600);
  let marker;
  try{marker=fs.fstatSync(fd,{bigint:true});}finally{fs.closeSync(fd);}
  const ours=()=>{
    const now=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
    return now?.isFile() && now.nlink===1n && now.size===0n &&
      now.dev===marker.dev && now.ino===marker.ino && now.birthtimeNs===marker.birthtimeNs;
  };
  try{
    check(ours());
    fs.renameSync(temp,file);
    return false;
  }catch(error){
    if(ours())fs.unlinkSync(file);
    throw error;
  }
}
function save(request,file){
  const {target,text,identity,previous}=request;
  const observed=snapshot(text,true);
  const before=inspect(file);
  check(before.digest===previous && before.time<=observed);
  const temp=path.join(path.dirname(file),'.position-check-'+crypto.randomUUID()+'.tmp');
  let remove=false;
  try{
    const fd=fs.openSync(temp,'wx',0o600);
    remove=true;
    try{fs.writeFileSync(fd,text,'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    check(destination(target).identity===identity && inspect(file).digest===previous);
    if(before.exists){
      fs.renameSync(temp,file);
      remove=false;
    }else remove=createNew(temp,file);
  }finally{if(remove)fs.unlinkSync(temp);}
  return {ok:true,digest:hash(text)};
}
function run(request){
  const probe=request?.op==='probe';
  check((probe||request?.op==='save') &&
    exact(request,probe?['op','target']:['op','target','identity','previous','text']));
  const {file,identity}=destination(request.target);
  if(probe){
    const {digest,exists}=inspect(file);
    return {ok:true,digest,exists,identity};
  }
  check(request.identity===identity && typeof request.previous==='string' && /^[a-f0-9]{64}$/.test(request.previous));
  // Serialize writers launched from this installation. Never break an existing lock.
  const lock=path.join(__dirname,'.position-check.lock');
  const fd=fs.openSync(lock,'wx',0o600);
  try{return save(request,file);}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
async function receive(){
  const chunks=[];
  let length=0,expected=0;
  for await(const part of process.stdin){
    chunks.push(part);length+=part.length;
    if(!expected&&length>=4){
      expected=Buffer.concat(chunks).readUInt32LE(0)+4;
      check(expected>4 && expected<=2*limit+4);
    }
    if(expected&&length>=expected){
      check(length===expected);
      return JSON.parse(decode(Buffer.concat(chunks).subarray(4)));
    }
  }
  throw Error();
}
function respond(answer){
  const body=Buffer.from(JSON.stringify(answer));
  const prefix=Buffer.alloc(4);
  prefix.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([prefix,body]));
}
process.stdout.on('error',()=>process.exit(1));
receive().then(run).then(respond,()=>respond({ok:false}));
