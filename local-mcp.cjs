'use strict';
// Optional stdio reader for a trusted desktop MCP host. Requires Node.js 20+.
// The host supplies one absolute snapshot path at launch. Tools accept no paths.
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const file = process.argv[2];
const limit = 1024 * 1024;
const modern = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const supported = [modern, ...legacy];
const info = {name:'position-check', version:'2.0.0'};
const capabilities = {tools:{listChanged:false}};
const tool = {
  name:'get_portfolio',
  description:'Read the last saved Position Check snapshot, including private quantities. Use only for a portfolio request. Report observation time and warn when stale. Never treat it as a live feed.',
  inputSchema:{type:'object', properties:{}, additionalProperties:false},
  annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false}
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (obj, keys) => object(obj) && Object.keys(obj).length === keys.length &&
  keys.every(k=>Object.hasOwn(obj,k));
function requireValid(value) {
  if (!value) throw Error('Unavailable');
}
function validPath(name) {
  return typeof name === 'string' && path.isAbsolute(name) &&
    path.basename(name) === 'Position-Check.json' && path.normalize(name) === name &&
    !/[\0\r\n]/.test(name) && !name.startsWith('//') &&
    (process.platform !== 'win32' || /^[a-z]:\\[^:]*$/i.test(name));
}
function readFile() {
  // Require a local canonical regular file. Reject links and in-progress changes.
  const before = fs.lstatSync(file);
  requireValid(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= limit);
  requireValid(path.relative(file, fs.realpathSync.native(file)) === '');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
                          (fs.constants.O_NONBLOCK || 0));
  const unchanged = stat => stat.isFile() && stat.nlink === 1 && stat.ino === before.ino &&
    stat.dev === before.dev && stat.size === before.size && stat.mtimeMs === before.mtimeMs;
  try {
    requireValid(unchanged(fs.fstatSync(fd)));
    const bytes = Buffer.alloc(before.size);
    requireValid(fs.readSync(fd, bytes, 0, bytes.length, 0) === bytes.length);
    requireValid(unchanged(fs.fstatSync(fd)) && unchanged(fs.lstatSync(file)));
    return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
  } finally { fs.closeSync(fd); }
}
function validRow(row, contract) {
  const fields = contract ? ['ticker','quantity','direction'] : ['ticker','quantity'];
  return exact(row,fields) && typeof row.ticker === 'string' &&
    /^[A-Z0-9][A-Z0-9./_-]{0,24}(:CFD)?$/.test(row.ticker) &&
    row.ticker.endsWith(':CFD') === contract &&
    (!contract || ['Buy','Sell'].includes(row.direction)) &&
    typeof row.quantity === 'string' && /^\d{1,15}(\.\d{1,18})?$/.test(row.quantity) &&
    /[1-9]/.test(row.quantity);
}
function snapshot() {
  const data = readFile();
  requireValid(exact(data,['schema','observed_at','brokerage','cfds']) && data.schema === 2);
  const {observed_at, brokerage, cfds} = data;
  requireValid(typeof observed_at === 'string' && observed_at.length === 24 &&
    new Date(observed_at).toISOString() === observed_at);
  const age = Date.now() - Date.parse(observed_at);
  requireValid(age >= 0);
  requireValid(Array.isArray(brokerage) && brokerage.length > 0 && brokerage.length <= 2000 &&
    brokerage.every(row=>validRow(row,false)) && new Set(brokerage.map(r=>r.ticker)).size === brokerage.length);
  requireValid(Array.isArray(cfds) && cfds.length <= 2000 && cfds.every(row=>validRow(row,true)));
  const stale = age > 20 * 60 * 1000;
  return {observed_at, age_seconds:Math.floor(age/1000), stale,
    status:stale ? 'STALE. More than 20 minutes old. Only use as historical data.'
                : 'Last observed snapshot. May have changed since this page read.',
    schema:2, brokerage, cfds};
}

let initialized = false;
let calls = [];
function reply(line) {
  let req;
  const failure = (code,message,id=null,data) => ({jsonrpc:'2.0', id, error:{code,message,data}});
  try { req = JSON.parse(line); } catch { return failure(-32700,'Parse error'); }
  if (!object(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string')
    return failure(-32600,'Invalid request');
  if (!Object.hasOwn(req,'id')) return; // Notifications never run a tool.
  const {id,method,params={}} = req;
  if (!(typeof id === 'string' || Number.isSafeInteger(id))) return failure(-32600,'Invalid request');
  if (!object(params)) return failure(-32602,'Invalid params',id);
  const version = params._meta?.['io.modelcontextprotocol/protocolVersion'];
  const isModern = version === modern;
  const success = result => ({jsonrpc:'2.0',id,result:isModern ? {resultType:'complete',...result} : result});
  const hints = isModern ? {ttlMs:0,cacheScope:'private'} : {};
  if (version !== undefined && !isModern)
    return failure(-32022,'Unsupported protocol version',id,{supported,requested:version});
  if (method === 'initialize' && !isModern) {
    initialized = true;
    const protocolVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
    return success({protocolVersion, capabilities, serverInfo:info});
  }
  if (method === 'server/discover' && isModern)
    return success({supportedVersions:supported, capabilities, ...hints,
      _meta:{'io.modelcontextprotocol/serverInfo':info}});
  if (method === 'ping') return success({});
  if (!initialized && !isModern) return failure(-32600,'Initialize first',id);
  if (method === 'tools/list') return success({tools:[tool], ...hints});
  if (method !== 'tools/call') return failure(-32601,'Method not found',id);
  if (params.name !== tool.name || !exact(params.arguments === undefined ? {} : params.arguments,[]) ||
      Object.keys(params).some(k=>!['name','arguments','_meta'].includes(k)))
    return failure(-32602,'Only get_portfolio with no arguments is supported',id);
  const now = Date.now();
  calls = calls.filter(t=>now-t < 60000);
  if (calls.length >= 30) return failure(-32000,'Too many reads. Try again later.',id);
  calls.push(now);
  try {
    const values = snapshot();
    return success({content:[{type:'text',text:JSON.stringify(values)}],isError:false});
  } catch {
    return success({content:[{type:'text',text:'Snapshot unavailable or invalid. Check the selected file and run Position Check again.'}],isError:true});
  }
}

async function main() {
  if (process.argv.length !== 3 || !validPath(file)) {
    process.stderr.write('Supply one absolute local path ending in Position-Check.json.\n');
    process.exitCode = 2;
    return;
  }
  process.stdin.setEncoding('utf8');
  let pending = '';
  for await (const chunk of process.stdin) {
    pending += chunk;
    let end;
    while ((end = pending.indexOf('\n')) !== -1) {
      requireValid(end < 65536);
      const line = pending.slice(0,end).trim();
      pending = pending.slice(end+1);
      if (!line) continue;
      const result = reply(line);
      if (result && !process.stdout.write(JSON.stringify(result)+'\n')) await once(process.stdout,'drain');
    }
    requireValid(pending.length < 65536);
  }
}
process.stdout.on('error',()=>process.exit(1));
main().catch(()=>{process.exitCode=1;});
