'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const supported=typeof window.showSaveFilePicker==='function';
  const windows=/^Win/.test(navigator.platform);
  const cloudOnly=location.hash==='#cloud';
  const firstRun=location.hash==='#start';
  const home='https://invest.revolut.com/home';
  let current,busy=false,gettingStarted=firstRun;
  const useHelper=()=>!!current?.localHelper||!!current?.cloudHelper||(!supported&&windows&&!current?.localReady&&!current?.cloudReady);
  function notice(text,good=false,focus=false){
    el('status').textContent=text;
    el('status').className=good?'good':'';
    if(focus)el('status').focus();
  }
  function heading(){
    const label=gettingStarted?'Get started':'File settings';
    document.title='Position Check · '+label;
    el('pageName').textContent=label;
    el('welcome').hidden=!gettingStarted;
    el('local').hidden=cloudOnly;
    if(gettingStarted){
      el('title').textContent='Start with a local check';
      el('lead').textContent='Checks run in memory by default. You can use Position Check without creating a file.';
    }else if(cloudOnly){
      el('title').textContent='Set up cloud sync';
      el('lead').textContent='Choose one new file in a private synced folder. No drive password is needed.';
    }else{
      el('title').textContent='Choose where to keep your portfolio';
      el('lead').textContent='Local checks and AI drafts work without a file. Link one for automatic updates.';
    }
  }
  function lastWrite(s){
    const last=el('last');
    last.hidden=!s[s.mode+'Ready'];
    if(last.hidden)return;
    const time=typeof s.lastWrite==='string'?Date.parse(s.lastWrite):NaN;
    const valid=Number.isFinite(time)&&time<=Date.now();
    const stale=valid&&Date.now()-time>20*60*1000;
    const stamp=valid?new Date(time).toLocaleString(undefined,{dateStyle:'short',timeStyle:'medium'}):'';
    last.textContent=(valid?(stale?'Outdated. ':'')+'Last saved observation '+stamp+'.':
      'Waiting for the first verified file write.')+(s.mode==='cloud'?' Confirm upload in your drive app.':'');
    last.className=stale||!valid||s.reason?'warning':'';
  }
  function render(s){
    if(!['local','cloud'].includes(s?.mode)||!Number.isSafeInteger(s.revision)||
       typeof s.localReady!=='boolean'||typeof s.cloudReady!=='boolean')throw Error('state');
    const changed=!current||current.revision!==s.revision;
    current=s;
    const native=useHelper(),available=supported||native,linkedAny=s.localReady||s.cloudReady;
    el('optional').hidden=!available;
    el('configure').disabled=busy||!available;
    el('unsupported').hidden=available;
    el('files').hidden=gettingStarted||(!available&&!linkedAny);
    el('helper').hidden=!native;
    if(changed)el('helper').open=native&&(!linkedAny||(cloudOnly&&!s.cloudReady));
    el('pickerTip').hidden=!supported||native;
    el('extensionId').textContent=chrome.runtime.id;
    el('badge').textContent=s.mode==='cloud'?'CLOUD MODE':'LOCAL MODE';
    lastWrite(s);
    for(const kind of ['local','cloud']){
      const linked=s[kind+'Ready'],active=linked&&s.mode===kind;
      el(kind).classList.toggle('active',active);
      el(kind+'Tag').textContent=active?'Selected':linked?'Linked · inactive':'Not linked';
      const next=el(kind+'New'),grant=el(kind+'Grant'),forget=el(kind+'Forget');
      next.disabled=busy||!available||linked;
      next.textContent=native?'Connect '+kind+' file via helper':'Choose new '+kind+' file';
      next.hidden=linked;
      grant.textContent=native?'Reconnect '+kind+' file':'Reauthorize file';
      grant.hidden=forget.hidden=!linked;
      grant.disabled=busy||!available||!linked;
      forget.disabled=busy||!linked;
    }
  }
  async function refresh(){
    const state=await chrome.runtime.sendMessage({type:'state'});
    if(busy)return;
    render(state);
    notice(current.reason||'');
  }
  function unavailable(){
    // A lost response must not leave the previous mode looking current.
    current=null;
    el('badge').textContent='SETTINGS UNAVAILABLE';
    el('files').hidden=el('optional').hidden=true;
    notice('Could not confirm file settings. Reload this tab and check the active mode.');
  }
  function connected(state,kind){
    render(state);
    if(state.mode!==kind){
      notice('Permission renewed. Your selected mode has not changed.',true,true);
      return;
    }
    const selected=kind==='cloud'?'Cloud file linked.':'Local file linked. Cloud updates are off.';
    notice(selected+' '+(state.reason||'Check the last saved observation below.'),!state.reason,true);
  }
  async function linkHelper(kind,revision){
    const permission={permissions:['nativeMessaging']};
    if(!await chrome.permissions.request(permission)){
      notice('Permission declined. No new file was connected.',false,true);return;
    }
    const reply=await chrome.runtime.sendMessage({type:'helper',target:kind,revision,activate:cloudOnly});
    if(!reply?.mode){
      // A second tab may have linked a file while the prompt was open.
      const state=await chrome.runtime.sendMessage({type:'state'});
      render(state);
      el('helper').open=true;
      if(!state.localHelper&&!state.cloudHelper)
        await chrome.permissions.remove(permission).catch(()=>{});
      notice('Could not connect. In Position-Check-Setup.exe, check the extension ID and the '+kind+
        ' destination. Confirm setup, then try again here.',false,true);
      return;
    }
    connected(reply,kind);
  }
  async function change(event,kind,operation){
    if(!event.isTrusted||busy||!current||event.currentTarget.disabled||gettingStarted||
       (kind==='local'&&cloudOnly))return;
    busy=true;
    const revision=current.revision;
    render(current);
    try{
      if(operation==='forget'){
        render(await chrome.runtime.sendMessage({type:'forget',target:kind,revision}));
        notice('File disconnected. Previously saved files remain in place.'+(current.reason?' '+current.reason:''),!current.reason,true);
        return;
      }
      if(useHelper()){
        await linkHelper(kind,revision);
        return;
      }
      let file;
      if(operation==='new'){
        file=await window.showSaveFilePicker({id:'position-check-'+kind,suggestedName:FILE_NAME,
          types:[{description:'Portfolio snapshot',accept:{'application/json':['.json']}}],
          excludeAcceptAllOption:true});
      }else{
        const saved=await FileSettings.load();
        if(saved.revision!==revision||!saved[kind])throw Error('changed');
        file=saved[kind].handle;
        if(await file.requestPermission({mode:'readwrite'})!=='granted')throw Error('access');
      }
      if(file.name!==FILE_NAME){notice('Keep the name Position-Check.json. The file was not linked.',false,true);return;}
      if(operation==='new'&&(await file.getFile()).size!==0){
        notice('Use an empty, dedicated file. The file was not linked.',false,true);return;
      }
      const id=crypto.randomUUID();
      const reauthorizeOnly=operation==='grant'&&!cloudOnly;
      await FileSettings.stage({id,target:kind,handle:file,revision,at:Date.now(),reauthorizeOnly});
      const next=await chrome.runtime.sendMessage({type:'link',target:kind,id,revision});
      connected(next,kind);
    }catch(error){
      if(error.name==='AbortError')notice('Cancelled. Your settings are unchanged.',false,true);
      else{
        try{
          render(await chrome.runtime.sendMessage({type:'state'}));
          notice('Could not confirm file settings. Check the browser permission, filename and selected mode. Local and cloud files must be separate.',false,true);
        }catch{unavailable();}
      }
    }finally{
      busy=false;
      if(current)render(current);
    }
  }
  heading();
  for(const kind of ['local','cloud']){
    for(const op of ['New','Grant','Forget'])el(kind+op).onclick=e=>change(e,kind,op.toLowerCase());
  }
  el('configure').onclick=event=>{
    if(!event.isTrusted||!current||busy||event.currentTarget.disabled)return;
    gettingStarted=false;
    heading();
    render(current);
    el('title').focus();
  };
  el('skip').onclick=event=>{
    if(!event.isTrusted||!gettingStarted)return;
    notice('You can close this tab and use Position Check from the Extensions menu.',true);
    window.close();
  };
  el('openInvest').onclick=async event=>{
    if(!event.isTrusted||!gettingStarted||event.currentTarget.disabled)return;
    el('openInvest').disabled=true;
    try{
      const tabs=await chrome.tabs.query({url:home});
      if(!tabs.length)await chrome.tabs.create({url:home});
      else if(tabs.length===1&&tabs[0].url===home&&!tabs[0].pendingUrl&&!tabs[0].incognito){
        await chrome.tabs.update(tabs[0].id,{active:true});
        await chrome.windows.update(tabs[0].windowId,{focused:true});
      }else notice('Keep one Invest Home tab open. Reload it to start your first check.',false,true);
    }catch{notice('Open Invest Home in this browser, then reload it once.',false,true);}
    finally{el('openInvest').disabled=false;}
  };
  el('copyId').onclick=async event=>{
    if(!event.isTrusted||!current||!useHelper()||gettingStarted)return;
    try{
      await navigator.clipboard.writeText(chrome.runtime.id);
      el('copyMessage').textContent='Extension ID copied.';
    }catch{el('copyMessage').textContent='Select the ID above and copy it manually.';}
  };
  window.addEventListener('focus',()=>{if(!busy)refresh().catch(unavailable);});
  refresh().catch(unavailable);
})();
