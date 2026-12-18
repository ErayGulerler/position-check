'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const supported=typeof window.showSaveFilePicker==='function';
  const windows=/^Win/.test(navigator.platform);
  const useHelper=()=>!!current?.localHelper||!!current?.cloudHelper||(!supported&&windows&&!current?.localReady&&!current?.cloudReady);
  const cloudOnly=location.hash==='#cloud';
  let current,busy=false;
  const notice=(text,good=false)=>{
    el('status').textContent=text;
    el('status').className=good?'good':'';
  };
  if(cloudOnly){
    el('title').textContent='Set up cloud sync';
    el('lead').textContent='Choose one new file in a private synced folder. No Drive password or account-wide access is needed.';
    el('local').hidden=true;
  }
  function render(s){
    if(!['local','cloud'].includes(s?.mode)||!Number.isSafeInteger(s.revision))throw Error('state');
    current=s;
    el('helper').hidden=!useHelper();
    el('extensionId').textContent=chrome.runtime.id;
    el('badge').textContent=s.mode==='cloud'?'CLOUD MODE':'LOCAL MODE';
    for(const kind of ['local','cloud']){
      const linked=s[kind+'Ready'],active=linked&&s.mode===kind;
      el(kind).classList.toggle('active',active);
      el(kind+'Tag').textContent=active?'Selected':linked?'Linked · inactive':'Not linked';
      el(kind+'New').disabled=busy||(!supported&&!useHelper())||linked;
      el(kind+'New').textContent=useHelper()?'Connect '+kind+' file via helper':'Choose new '+kind+' file';
      el(kind+'New').hidden=linked;
      el(kind+'Grant').hidden=!linked;
      el(kind+'Grant').disabled=busy||!linked;
      el(kind+'Forget').hidden=!linked;
      el(kind+'Forget').disabled=busy||!linked;
    }
  }
  async function refresh(){
    render(await chrome.runtime.sendMessage({type:'state'}));
    if(!supported&&!useHelper())notice('This browser does not offer a file picker for automatic updates. Keep using local checks or set up the extension in a compatible desktop browser.');
    else if(current.reason)notice(current.reason);
  }
  async function change(event,kind,operation){
    if(!event.isTrusted||busy||!current||event.currentTarget.disabled)return;
    busy=true;
    const revision=current.revision;
    render(current);
    try{
      if(operation==='forget'){
        render(await chrome.runtime.sendMessage({type:'forget',target:kind,revision}));
        notice('File disconnected. Previously saved files have not been deleted.',true);
        return;
      }
      if(useHelper()){
        if(!await chrome.permissions.request({permissions:['nativeMessaging']})){
          notice('Permission declined. No file was connected.');return;
        }
        const reply=await chrome.runtime.sendMessage({type:'helper',target:kind,revision,activate:cloudOnly});
        if(!reply?.mode){
          if(!current.localHelper&&!current.cloudHelper)
            await chrome.permissions.remove({permissions:['nativeMessaging']}).catch(()=>{});
          notice('Could not link the helper. Check the extension ID, selected folder and file in Windows setup.');return;
        }
        render(reply);
        notice(reply.reason||'Permission confirmed. Check the selected mode above. You can close this tab.',!reply.reason);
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
      if(file.name!==FILE_NAME){notice('Keep the name Position-Check.json. The file was not linked.');return;}
      if(operation==='new'&&(await file.getFile()).size!==0){
        notice('Use an empty, dedicated file. The file was not linked.');return;
      }
      const id=crypto.randomUUID();
      const reauthorizeOnly=operation==='grant'&&!cloudOnly;
      await FileSettings.stage({id,target:kind,handle:file,revision,at:Date.now(),reauthorizeOnly});
      const next=await chrome.runtime.sendMessage({type:'link',target:kind,id,revision});
      render(next);
      if(next.mode!==kind){notice('Permission renewed. Your selected mode has not changed.',true);return;}
      notice((kind==='cloud'?'Cloud folder selected. Check your drive app for upload status.':'Local file selected. Cloud writes are off.')+
        ' '+(next.reason||'Verified file updated. You can close this tab.'),!next.reason);
    }catch(error){
      if(error.name==='AbortError')notice('Cancelled. Your settings are unchanged.');
      else{
        try{await refresh();}catch{}
        notice('Could not confirm file settings. Check the browser permission, filename and selected mode. Local and cloud files must be separate.');
      }
    }finally{
      busy=false;
      render(current);
    }
  }
  for(const kind of ['local','cloud']){
    for(const op of ['New','Grant','Forget'])el(kind+op).onclick=e=>change(e,kind,op.toLowerCase());
  }
  refresh().catch(()=>notice('Settings are unavailable. Reload the extension and try again.'));
})();
