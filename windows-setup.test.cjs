'use strict';
// A separate test executable injects an in-memory registry. Never invokes the
// Windows installer entry point or reads a live user configuration.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const hash=(data,enc)=>require('node:crypto').createHash('sha256').update(data,enc).digest('hex');
const source=String.raw`
using System;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using System.Drawing;
internal static class Bundle {
 public static readonly string[] Names={"manifest.json"};
 public static readonly string[] Hashes={"REPLACE_HASH"};
}
class Stub:Registration {
 public string value;
 public string Read(){return value;}
 public void Add(string path){ if(value!=null)throw new IOException();value=path; }
 public void Remove(string path){ if(value!=path)throw new IOException();value=null; }
}
class Verify {
 static void Check(bool success){if(!success)throw new Exception("Test failed");}
 static void Refuses(Action f){try{f();}catch(IOException){return;}throw new Exception("Expected rejection");}
 static void Layout(Pairing p,string file) {
  using(var w=new SetupForm(p)){
   foreach(Control c in w.Controls){
    Check(c.Left>=0 && c.Top>=0 && c.Right<=w.ClientSize.Width && c.Bottom<=w.ClientSize.Height);
   }
   using(var b=new Bitmap(w.ClientSize.Width,w.ClientSize.Height)){
    using(var g=Graphics.FromImage(b)){g.Clear(Color.White);}
    foreach(Control c in w.Controls){
     c.DrawToBitmap(b,c.Bounds);
     foreach(Control child in c.Controls)child.DrawToBitmap(b,new Rectangle(c.Left+child.Left,c.Top+child.Top,child.Width,child.Height));
    }
    b.Save(file,System.Drawing.Imaging.ImageFormat.Png);
   }
  }
 }
 [STAThread]
 static int Main(string[] args){
  if(args.Length>0) return Program.Main(args);
  var d=AppDomain.CurrentDomain.BaseDirectory;
  var ext=Path.Combine(d,"extension");
  var reg=new Stub();
  var p=new Pairing(d,reg);
  string id=Pairing.BundledId(ext);
  Check(Pairing.IsId(id) && !Pairing.IsId(id+"x") && !Pairing.IsId(id.ToUpperInvariant()));
  string f=Path.Combine(ext,"manifest.json");
  var bytes=File.ReadAllBytes(f);
  File.AppendAllText(f,"x");
  Refuses(delegate {Pairing.BundledId(ext);});
  File.WriteAllBytes(f,bytes);
  Refuses(delegate { Pairing.SafePath(@"\\example\unsafe",true); });
  Check(!p.Registered);
  if(Environment.GetEnvironmentVariable("PC_RENDER_FIXTURE")=="1") Layout(p,Path.Combine(d,"first.png"));
  string cloud=Path.Combine(d,"synced");
  Directory.CreateDirectory(cloud);
  var taken=Path.Combine(cloud,"Position-Check.json");
  File.WriteAllText(taken,"occupied");
  Refuses(delegate {p.Install(id,cloud,null);});
  Check(File.ReadAllText(taken)=="occupied" && reg.value==null);
  File.Delete(taken);
  Refuses(delegate {p.Install("bad",p.DefaultFolder,null);});
  p.Install(id,p.DefaultFolder,null);
  Check(reg.value!=null && p.Registered && p.Id==id && p.Cloud==null && !File.Exists(p.Local));
  Refuses(delegate {p.Install(id,p.DefaultFolder,null);});
  Refuses(delegate {p.AddCloud(p.DefaultFolder);});
  if(Environment.GetEnvironmentVariable("PC_RENDER_FIXTURE")=="1") Layout(p,Path.Combine(d,"done.png"));
  var second=new Pairing(d,reg);
  second.Load();
  Check(second.Host==p.Host && second.Local==p.Local && second.Id==id && second.Cloud==null);
  second.AddCloud(cloud);
  Check(second.Cloud==taken && !File.Exists(taken));
  Refuses(delegate {second.AddCloud(cloud);});
  var original=reg.value;
  reg.value="unknown";
  Refuses(delegate {second.Remove();});
  Refuses(delegate {new Pairing(d,reg).Load();});
  reg.value=original;
  Console.WriteLine(second.ClientConfig());
  Console.WriteLine(original);
  second.Remove();
  Check(!second.Registered && reg.value==null);
  return 0;
 }
}
`;
test('simulated per-user setup, pairing, file updates, readback and removal',{skip:process.platform!=='win32'},t=>{
 const base=fs.realpathSync.native(os.tmpdir());
 const dir=fs.mkdtempSync(path.join(base,'pc-install-test-'));
 t.after(()=>{
   assert.equal(path.dirname(dir),base);
   assert.match(path.basename(dir),/^pc-install-test-\w{6}$/);
   assert.ok(fs.lstatSync(dir).isDirectory());
   fs.rmSync(dir,{recursive:true});
 });
 const ext=path.join(dir,'extension');
 fs.mkdirSync(ext);
 const bytes=fs.readFileSync(path.join(__dirname,'manifest.json'));
 fs.writeFileSync(path.join(ext,'manifest.json'),bytes);
 const testSource=path.join(dir,'Stub.cs');
 fs.writeFileSync(testSource,source.replace('REPLACE_HASH',hash(bytes)));
 const csc=['Framework64','Framework'].map(arch=>path.join(process.env.SystemRoot,'Microsoft.NET',arch,'v4.0.30319','csc.exe')).find(f=>fs.existsSync(f));
 const host=path.join(dir,'test.exe');
 const build=spawnSync(csc,['/nologo','/noconfig','/codepage:65001','/main:Verify','/warnaserror+',
  '/r:System.dll','/r:System.Core.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/out:'+host,testSource,
  ...['WindowsSetup.cs','NativeHost.cs','LocalReader.cs'].map(f=>path.join(__dirname,f))],{windowsHide:true,encoding:'utf8'});
 assert.equal(build.status,0,build.stdout+build.stderr);
 const run=spawnSync(host,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:15000});
 assert.equal(run.status,0,run.stderr);
 if(process.env.PC_RENDER_FIXTURE==='1'){
   for(const name of ['first.png','done.png'])fs.copyFileSync(path.join(dir,name),path.join(base,'position-check-'+name),fs.constants.COPYFILE_EXCL);
 }
 const [config,manifest]=run.stdout.trim().split(/\r?\n/);
 const item=JSON.parse(config).mcpServers['position-check'];
 const m=JSON.parse(fs.readFileSync(manifest,'utf8'));
 const id=hash(ext,'utf16le').slice(0,32).replace(/./g,x=>String.fromCharCode(97+parseInt(x,16)));
 const origin='chrome-extension://'+id+'/';
 assert.deepEqual(m.allowed_origins,[origin]);
 assert.equal(m.path,item.command);
 assert.deepEqual(item.args,['--mcp']);
 const file=JSON.parse(fs.readFileSync(path.join(path.dirname(m.path),'host-config.json'),'utf8'));
 assert.equal(file.extensionId,id);
 assert.notEqual(file.local,file.cloud);
 const invoke=msg=>{
  const data=Buffer.from(JSON.stringify(msg));
  const size=Buffer.alloc(4);size.writeUInt32LE(data.length);
  const a=spawnSync(m.path,[origin,'--parent-window=0'],{input:Buffer.concat([size,data]),windowsHide:true,timeout:6000});
  assert.equal(a.status,0);
  assert.equal(a.stdout.readUInt32LE(0),a.stdout.length-4);
  return JSON.parse(a.stdout.subarray(4).toString());
 };
 const read=()=>{
  const requests=[{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}},
    {jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'get_portfolio',arguments:{}}}];
  const a=spawnSync(item.command,item.args,{input:requests.map(q=>JSON.stringify(q)).join('\n')+'\n',encoding:'utf8',windowsHide:true,timeout:6000});
  assert.equal(a.status,0);
  return JSON.parse(a.stdout.trim().split('\n').pop()).result;
 };
 assert.equal(read().isError,true);
 for(const [target,quantity] of [['local','1'],['local','2'],['cloud','3']]){
  const p=invoke({op:'probe',target});
  assert.equal(p.ok,true);
  const text=JSON.stringify({schema:2,observed_at:new Date().toISOString(),brokerage:[{ticker:'DEMO',quantity}],cfds:[]},null,2)+'\n';
  assert.deepEqual(invoke({op:'save',target,identity:p.identity,previous:p.digest,text}),{ok:true,digest:hash(text)});
  const reply=read();
  assert.equal(reply.isError,false);
  assert.equal(JSON.parse(reply.content[0].text).brokerage[0].quantity,target==='local'?quantity:'2');
 }
});
