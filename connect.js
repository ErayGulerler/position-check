'use strict';

// Match the entire, canonical browser URL. No redirects, parameters or fragments.
function providerFor(url) {
  if (typeof url !== 'string') return null;
  if (/^https:\/\/chatgpt\.com\/(?:c\/[A-Za-z0-9_-]{1,128})?$/.test(url)) return 'ChatGPT';
  if (/^https:\/\/claude\.ai\/(?:new|chat\/[A-Za-z0-9_-]{1,128})$/.test(url)) return 'Claude';
  if (/^https:\/\/gemini\.google\.com\/app(?:\/[A-Za-z0-9_-]{1,128})?$/.test(url)) return 'Gemini';
  return null;
}

// Chrome serializes this function into the isolated world. The first call
// checks the empty editor without passing any portfolio data to the tab.
async function checkComposer(url, provider, text) {
  const ready = () => window === window.top && location.href === url &&
    document.visibilityState === 'visible' && !document.prerendering;
  if (!ready()) return false;
  const selector = {
    ChatGPT: 'div#prompt-textarea[contenteditable="true"], textarea#prompt-textarea, form div.ProseMirror[role="textbox"][aria-label="Ask ChatGPT"][contenteditable="true"]',
    Claude: 'div[data-testid="chat-input"][contenteditable="true"], div.tiptap.ProseMirror[aria-label="Write your prompt to Claude"][contenteditable="true"]',
    Gemini: 'rich-textarea div.ql-editor[contenteditable="true"], form div[data-lexical-editor][role="textbox"][aria-label="Ask Gemini"][contenteditable="true"]'
  }[provider];
  if (!selector) return false;
  const visible = el => el.isConnected && !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
    el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true});
  const candidates = [...document.querySelectorAll(selector)].filter(visible);
  if (candidates.length !== 1) return false;
  const el = candidates[0];
  if (el.closest('[aria-disabled="true"],[aria-readonly="true"],[aria-busy="true"]')) return false;
  const {left, top, width, height} = el.getBoundingClientRect();
  if (width <= 0 || height <= 0 || !el.contains(document.elementFromPoint(left + width/2, top + height/2))) return false;
  const textarea = el instanceof HTMLTextAreaElement;
  if (textarea) {
    if (el.matches(':disabled') || el.readOnly || el.value !== '') return false;
    if (text !== undefined && el.maxLength >= 0 && text.length > el.maxLength) return false;
  } else {
    // Permit only an empty editor, a placeholder BR or a single empty paragraph.
    if (!el.isContentEditable || el.parentElement?.isContentEditable || el.textContent !== '') return false;
    if (el.childElementCount > 1) return false;
    const first = el.firstElementChild;
    if (first && !first.matches('br,p')) return false;
    if (first?.childElementCount && (first.childElementCount !== 1 || !first.firstElementChild.matches('br'))) return false;
  }
  if (text === undefined) return true;
  if (!ready()) return false;
  if (textarea) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertText'}));
  } else {
    // Let the editor process a single native text edit, including its undo history.
    // No synthetic Enter, HTML injection, fallback write or submit.
    el.focus({preventScroll:true});
    if (!ready() || document.activeElement!==el || !visible(el) || el.textContent!=='') return false;
    const selection = window.getSelection();
    if (!selection || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) return false;
    if (!document.execCommand('insertText',false,text)) return false;
  }
  // Give the editor one turn to reconcile its own state. Never retry a write.
  await new Promise(resolve => setTimeout(resolve, 50));
  return ready() && visible(el) && (textarea ? el.value : el.innerText).replace(/\s+/g,' ').trim() === text.replace(/\s+/g,' ').trim();
}

async function insertDraft(tabId, expectedUrl, plainText) {
  const provider = providerFor(expectedUrl);
  if (!provider || !Number.isSafeInteger(tabId) || tabId < 0 ||
      typeof plainText !== 'string' || !plainText.trim() || plainText.length > 524288) return false;
  async function stillActive() {
    const tabs = await chrome.tabs.query({currentWindow:true, active:true});
    return tabs.length === 1 && tabs[0].id === tabId && tabs[0].url === expectedUrl && !tabs[0].pendingUrl;
  }
  async function run(target, args) {
    const results = await chrome.scripting.executeScript({
      target:{tabId, ...target}, world:'ISOLATED', func:checkComposer, args
    });
    const r = results[0];
    if (results.length !== 1 || r?.frameId !== 0 || r.result !== true ||
        typeof r.documentId !== 'string' || !r.documentId) return null;
    return r.documentId;
  }
  try {
    if (!await stillActive()) return false;
    const id = await run({frameIds:[0]}, [expectedUrl, provider]);
    if (!id || !await stillActive()) return false;
    return await run({documentIds:[id]}, [expectedUrl, provider, plainText]) === id;
  } catch {
    return false;
  }
}
