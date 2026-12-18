'use strict';
// Installation opens only our packaged page. Updates and browser restarts stay quiet.
chrome.runtime.onInstalled.addListener(async details=>{
  if(details?.reason!=='install')return;
  try{
    await chrome.tabs.create({url:chrome.runtime.getURL('setup.html')+'#start'});
  }catch{
    // Managed browsers may refuse a tab. Manage files remains available in the popup.
  }
});
