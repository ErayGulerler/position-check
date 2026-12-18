'use strict';
// Run with node offline.test.cjs. All files and clipboard events below are synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

// HTML parsers normalize CRLF before checking hashes.
const html = fs.readFileSync(path.join(__dirname, 'Position-Check.html'), 'utf8').replace(/\r\n?/g, '\n');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const context = vm.createContext({});
vm.runInContext(code, context);
const parse = text => JSON.parse(JSON.stringify(context.parseHoldings(text)));

test('offline page contains only the approved inline script and style', () => {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/i)[1];
  const directives = policy.split(';').map(d => d.trim());
  for (const directive of ['default-src', 'connect-src', 'base-uri', 'form-action']) {
    assert(directives.includes(directive + " 'none'"));
  }
  for (const tag of ['script', 'style']) {
    assert.equal(html.match(new RegExp('<' + tag + '\\b', 'gi')).length, 1);
    const source = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    const hash = createHash('sha256').update(source).digest('base64');
    assert(directives.includes(tag + "-src 'sha256-" + hash + "'"), tag + ' hash mismatch');
  }
  assert.doesNotMatch(html, /\s(?:src|href|action|on\w+)\s*=/i);
  assert.doesNotMatch(code, /\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|readText)\b/);
});

test('UTF-8 BOM, semicolons, quoted fields and directions normalize to a minimal result', () => {
  const csv = '\ufeffSymbol;Shares;Name;Side\r\nbrk.b;0001.20;"x;""ok""";long\r\nFD-X;.01;other;\r\n';
  assert.deepEqual(parse(csv), {positions: [
    {ticker: 'BRK.B', quantity: '1.20', direction: 'Buy'},
    {ticker: 'FD-X', quantity: '0.01'}
  ]});
  const sides = parse('ticker,quantity,direction\nTEST,1,BUY\nTEST,2,short').positions;
  assert.deepEqual(sides.map(p => p.direction), ['Buy', 'Sell']);
});

test('decimal boundaries retain every digit and discarded fields never enter the result', () => {
  const tiny = '0.' + '0'.repeat(17) + '1';
  const big = '9'.repeat(15) + '.' + '7'.repeat(18);
  const csv = 'ticker,quantity,Name\nABC,' + tiny + ',"extra\n""quotes"""\nXYZ,' + big + ',"=1+1"\n';
  assert.deepEqual(parse(csv), {positions: [
    {ticker: 'ABC', quantity: tiny}, {ticker: 'XYZ', quantity: big}
  ]});
});

test('invalid headers, malformed records, duplicate lots and excessive input are rejected', () => {
  for (const input of [
    '', '\ufeff', 'ticker,quantity', 'ticker,quantity\nBA,"1', 'ticker,quantity\nBA,"1"extra',
    'ticker,quantity\nBA,2,3', 'ticker,quantity\nAB,1\nAB,2', 'ticker,symbol,quantity\nA,A,2',
    'Ticker,Quantity,Date\nA,1,1', 'Ticker,Shares,Order ID\nA,2,1',
    'ticker,quantity,side\nA,1,buy\nA,2,long', 'ticker,quantity,side\nA,1,\nA,2,Sell',
    'ticker,quantity,side\nA,1,Hold'
  ]) assert.throws(() => parse(input));
  assert.throws(() => parse('x'.repeat(1024 * 1024 + 1)), /1 MiB/);
  assert.throws(() => parse('\u03b1'.repeat(524289)), /1 MiB/);
  assert.throws(() => parse('ticker,quantity\n' + 'X,1\n'.repeat(5001)), /5,000/);
  assert.throws(() => parse('ticker,quantity,name\nX,1,' + 'x'.repeat(4097)), /4,096/);
});

test('unsupported symbols, formula prefixes and invalid quantities fail', () => {
  for (const ticker of [
    '=X', '-X', '+X', '@X', 'X=0', 'X\n', '/Y', 'X..Y', 'A\\B', '\u00df', '$SPX',
    'X:TEST', 'A'.repeat(26), '\0', '<script>', '\tCMD'
  ]) assert.throws(() => parse('ticker,quantity\n"' + ticker + '",1'));
  for (const quantity of [
    '=1', '+1', '-1', '1e3', '1.2.3', '1,000', '-0', '0', '0.00', '1.', '', '1 2',
    '0.' + '0'.repeat(18) + '1', '1'.repeat(16)
  ]) assert.throws(() => parse('ticker,quantity\nA,"' + quantity + '"'));
});

// Exercise the page's actual event handlers without browser, disk or clipboard access.
class Element {
  events = {};
  children = [];
  classList = {remove() {}, toggle() {}};
  addEventListener(name, fn) { this.events[name] = fn; }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  focus() {}
  select() {}
  setSelectionRange(start, end) { this.range = [start, end]; }
}

function page() {
  const ui = {};
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
    assert(!ui[id], 'Duplicate id ' + id);
    ui[id] = new Element();
  }
  const document = new Element(), window = new Element(), navigator = {};
  document.getElementById = id => ui[id];
  document.createDocumentFragment = document.createElement = () => new Element();
  vm.runInNewContext(code, {document, window, navigator, TextDecoder});
  const click = id => ui[id].events.click();
  const choose = files => ui.file.events.change({target: {files}});
  const load = body => choose([{name: 'input.csv', size: body.length, arrayBuffer: async () => Buffer.from(body)}]);
  return {ui, window, navigator, click, choose, load};
}

test('copy is explicit and the selection fallback exposes exactly the preview', async () => {
  const {ui, navigator, click, load} = page();
  const writes = [];
  navigator.clipboard = {writeText: async text => writes.push(text)};
  click('example');
  assert.equal(JSON.parse(ui.output.value).positions.length, 3);
  assert.equal(writes.length, 0);
  click('clear');
  await load('Ticker,Shares,Name\nTEST,1,Discarded');
  assert.equal(writes.length, 0);
  await click('copy');
  assert.deepEqual(writes, [ui.output.value]);
  assert.deepEqual(JSON.parse(writes[0]), {positions: [{ticker: 'TEST', quantity: '1'}]});
  delete navigator.clipboard;
  await click('copy');
  assert.equal(ui.preview.open, true);
  assert.deepEqual(ui.output.range, [0, ui.output.value.length]);
  assert.equal(writes.length, 1);
});

test('errors and page resets erase prior results without reading oversized files', async () => {
  const {ui, window, click, choose, load} = page();
  function cleared() {
    assert.equal(ui.output.value, '');
    assert.equal(ui.positions.children.length, 0);
    assert.equal(ui.review.hidden, true);
    assert.equal(ui.preview.open, false);
  }
  click('example');
  await load('Ticker,Shares\nTEST,0');
  cleared();
  assert(ui.message.textContent);
  click('example');
  let read = false;
  await choose([{name: 'large.csv', size: 1024 * 1024 + 1, arrayBuffer() { read = true; }}]);
  assert.equal(read, false);
  cleared();
  click('example');
  await load(Buffer.from([0xff, 0xfe]));
  cleared();
  click('example');
  click('clear');
  cleared();
  click('example');
  window.events.pagehide();
  cleared();
});

test('late reads and clipboard completions cannot restore old data or status', async () => {
  const {ui, navigator, click, load} = page();
  const first = load('Ticker,Shares\nTEST,1');
  click('cancel');
  await first;
  assert.equal(ui.output.value, '');
  const second = load('Ticker,Shares\nTEST,1');
  click('example');
  const current = ui.output.value;
  await second;
  assert.equal(ui.output.value, current);
  let finish;
  navigator.clipboard = {writeText: () => new Promise(resolve => { finish = resolve; })};
  const pending = click('copy');
  click('clear');
  finish();
  await pending;
  assert.equal(ui['copy-status'].textContent, '');
  assert.equal(ui.output.value, '');
  assert.equal(ui.copy.disabled, false);
});
