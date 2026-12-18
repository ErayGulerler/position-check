'use strict';
// The popup never caches portfolio data or stores its own version of the switch.
(() => {
  const toggle = document.getElementById('cloudSwitch');
  const manage = document.getElementById('manageFiles');
  const name = document.getElementById('modeName');
  const status = document.getElementById('fileStatus');
  function report(message, warning = false) {
    status.textContent = message;
    status.dataset.warning = String(warning);
  }
  function render(state) {
    if (!state || !['cloud','local'].includes(state.mode) ||
        typeof state.localReady !== 'boolean' || typeof state.cloudReady !== 'boolean') {
      throw Error('Mode unavailable');
    }
    const cloud = state.mode === 'cloud';
    const linked = cloud ? state.cloudReady : state.localReady;
    toggle.setAttribute('aria-checked', String(cloud));
    toggle.disabled = false;
    name.textContent = cloud ? 'Cloud mode' :
      linked ? 'Local mode · Local file linked' : 'Local mode · No file writes';

    const last = linked && typeof state.lastWrite === 'string' ? Date.parse(state.lastWrite) : NaN;
    const stale = Number.isFinite(last) && Date.now() - last > 20 * 60 * 1000;
    const hint = typeof state.reason === 'string' ? state.reason : '';
    const lines = [];
    if (hint) lines.push(hint);
    if (Number.isFinite(last)) {
      const stamp = new Date(last).toLocaleString(undefined, {dateStyle:'short', timeStyle:'short'});
      lines.push((stale ? 'Outdated · Last file write ' : 'Last file write ') + stamp + '.');
    } else if (linked && !hint) {
      lines.push('Waiting for the first verified file write.');
    }
    if (cloud) {
      if (!linked && !hint) lines.push('Paused. Reconnect your file in Manage files.');
      lines.push('Check your drive app for upload status.');
    } else if (!state.cloudReady && !hint && !linked) {
      lines.push('To sync, choose a private Google Drive or OneDrive folder during setup.');
    }
    report(lines.join(' '), Boolean(stale || hint || (cloud && !linked)));
  }
  async function setup(cloud) {
    try {
      const page = chrome.runtime.getURL('setup.html');
      await chrome.tabs.create({url:page + (cloud ? '#cloud' : '')});
    } catch {
      report('Could not open file settings. Reopen Position Check to try again.', true);
    }
  }
  async function readMode() {
    try {
      render(await chrome.runtime.sendMessage({type:'state'}));
    } catch {
      name.textContent = 'Mode unknown';
      toggle.disabled = true;
      report('Could not verify sync settings. Reopen Position Check to check the current mode.', true);
    }
  }
  toggle.onclick = async event => {
    if (!event.isTrusted || toggle.disabled) return;
    toggle.disabled = true;
    const enabled = toggle.getAttribute('aria-checked') !== 'true';
    report(enabled ? 'Checking the cloud file…' : 'Stopping cloud writes…');
    try {
      const state = await chrome.runtime.sendMessage({type:'cloud', enabled});
      render(state);
      if (enabled && state.needsSetup && state.mode !== 'cloud') await setup(true);
    } catch {
      // The write may have succeeded even if its reply was lost.
      await readMode();
    }
  };
  manage.onclick = event => event.isTrusted && setup(false);
  return readMode();
})();
