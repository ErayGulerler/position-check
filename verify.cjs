// Release guard. Run from this repository after staging and before publishing.
'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
process.chdir(__dirname);
const list=['.gitignore','README.md','SECURITY.md','manifest.json','check.js','snapshot.cjs','test.cjs','demo.html','demo.js','popup.html','popup.js','popup.css','read.js','verify.cjs','Position-Check.html','offline.test.cjs','icon.png','connect.js','connect.test.cjs'];
list.push('mode.js','mode.test.cjs','setup.html','setup.css','setup.js','setup.test.cjs',
 'file-store.js','sync.js','sync.test.cjs','local-mcp.cjs','local-mcp.test.cjs');
list.push('file-host.cjs','file-host.test.cjs','Setup-File-Helper.ps1','SETUP.md');
list.push('welcome.js','welcome.test.cjs','WindowsSetup.cs','LocalReader.cs','NativeHost.cs',
 'windows-setup.test.cjs','native-host.test.cjs','local-reader.test.cjs','build-windows.py','START-HERE.txt');
const gate=text=>{
 const deny=[/[\w.+-]+@[\w-]+\.[\w.-]+/,/[a-z]:[\\/]users[\\/]/i,/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/,/["']quantity["']\s*:\s*["']\d/,/\b(?:Bearer\s+|sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]+)/i,/\b\d{1,3}\.\d{6,}\b/,/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/];
 assert(!deny.some(p=>p.test(text)),'Possible private data. Do not publish until reviewed.');
};
for(const name of list){
 assert(fs.lstatSync(name).isFile());
 gate(fs.readFileSync(name,'utf8'));
}
if(fs.existsSync('.git')){
 const tracked=cp.execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
 assert.deepEqual(tracked.sort(),list.slice().sort(),'Review staged paths');
 for(const name of tracked)gate(cp.execFileSync('git',['show',':'+name],{encoding:'utf8'}));
}
console.log('PASS: expected files only. No known sensitive patterns. Manual review still required.');
