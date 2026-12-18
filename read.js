'use strict';
// The isolated world belongs to this top-frame document only.
(() => {
  const HOME = 'https://invest.revolut.com/home';
  const INTERVAL = 15 * 60 * 1000;
  const POPUP = chrome.runtime.getURL('popup.html');
  const WORKER = chrome.runtime.getURL('sync.js');
  if (window !== window.top || location.href !== HOME) return;
  let timer, paused = false, unloaded = false, status = 'loading', lastAutomatic;
  const normal = text => String(text || '').replace(/[\u200b-\u200d\ufeff]/g,'').trim().replace(/\s+/g,' ');
  function visible(el) {
    if (!el || el.closest('[hidden], [inert], [aria-hidden="true"], [aria-busy="true"]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0) return false;
    return !el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  }
  function readRows(table) {
    const rows = [...table.querySelectorAll('tr')];
    const expected = table.getAttribute('aria-rowcount');
    if (!rows.length || rows.length > 2001 || (expected !== null && Number(expected) !== rows.length))
      throw Error('partial grid');
    const indexed = rows.some(r=>r.hasAttribute('aria-rowindex'));
    const offset = rows[0].hasAttribute('aria-rowindex') ? 1 : 0;
    return rows.map((row,i)=>{
      const index = row.getAttribute('aria-rowindex');
      if (!visible(row) || row.getAttribute('aria-expanded') === 'false' ||
          Number(row.getAttribute('aria-level')) > 1 ||
          (indexed && (i || offset) && index !== String(i+offset))) throw Error('incomplete row');
      return [...row.querySelectorAll('th,td')].map(c=>normal(c.innerText).replace(/ Sort (ascending|descending)/i,''));
    });
  }
  function readView(){
    if (unloaded || location.href !== HOME || document.prerendering ||
        document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"], input[type="password"], input[autocomplete="one-time-code"]'))
      throw Error('unavailable');
    const tables = [...document.querySelectorAll('table')].filter(visible);
    const solo = tables.length===2 && document.querySelectorAll('table').length===2 &&
      ![...document.querySelectorAll('span')].some(s=>s.innerText==='CFDs');
    if (!solo && (tables.length !== 4 || tables[3].getAttribute('role') !== 'treegrid' ||
        tables[3].getAttribute('aria-label') !== 'All CFD positions')) throw Error('layout');
    const labels = [...document.querySelectorAll('span')].filter(visible);
    const label = word => {
      const found = labels.filter(e => e.innerText === word);
      if (found.length !== 1) throw Error('ambiguous account label');
      return found[0];
    };
    const sum = word => label(word).parentElement.innerText.split('\n')[1] || '';
    const total = label('All accounts').parentElement.parentElement.parentElement.parentElement.innerText.split('\n')[0] || '';
    return {brokerage:sum('Brokerage account'), cfds:solo?null:sum('CFDs'), total, tables:tables.map(readRows)};
  }
  function clear(reason) {
    clearTimeout(timer);
    timer = undefined;
    status = reason;
    lastAutomatic = undefined;
  }
  // Only fresh reads go to the popup or the extension's opt-in file writer.
  function sample(kind='automatic', retries=8) {
    if (paused || unloaded || location.href !== HOME || (kind === 'show' && document.hidden)) {
      clear(paused?'paused':'unavailable');
      return {status};
    }
    try {
      const s = check(readView(), new Date().toISOString());
      if (kind === 'automatic' || kind === 'refresh' || !timer) {
        clearTimeout(timer);
        timer = setTimeout(()=>sample(), INTERVAL);
        if (kind === 'automatic') lastAutomatic = s.observed_at;
      }
      status = 'verified';
      const result = {status, at:s.observed_at, lastAutomatic,
                      brokerage:s.brokerage.positions.length, cfds:s.cfds.positions.length};
      if (kind === 'show' || kind === 'draft' || kind === 'file') {
        const small = p => ({ticker:p.ticker,quantity:p.quantity,...(p.direction?{direction:p.direction}:{})});
        result.positions = {observed_at:s.observed_at, brokerage:s.brokerage.positions.map(small),
                            cfds:s.cfds.positions.map(small)};
      }
      if (kind==='refresh' || (kind==='automatic' && !announced)) {
        announced=true;
        chrome.runtime.sendMessage?.({type:'ready'}).catch(()=>{});
      }
      return result;
    } catch {
      clear(retries?'loading':'unavailable');
      if (retries) timer = setTimeout(()=>sample('automatic',retries-1),2000);
      return {status};
    }
  }
  let announced=false;
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id===chrome.runtime.id && sender.url===WORKER && !sender.tab && message?.kind==='file') {
      reply(sample('file',0));
      return;
    }
    if (sender.id !== chrome.runtime.id || sender.url !== POPUP || sender.tab ||
        !['status','refresh','pause','show','draft'].includes(message?.kind)) return;
    if (message.kind === 'pause') { paused = true; clear('paused'); }
    if (message.kind === 'refresh') { paused = false; return void reply(sample('refresh')); }
    if (status !== 'verified') return void reply({status});
    reply(sample(message.kind,0));
  });
  window.addEventListener('pagehide',()=>{unloaded=true;clear('unavailable');});
  window.addEventListener('pageshow',e=>{if(e.persisted){unloaded=false;if(!paused)sample();}});
  window.addEventListener('popstate',()=>{if(location.href!==HOME)clear('unavailable');});
  sample();
})();
