'use strict';
// File handles are structured-cloneable in IndexedDB. They are never sent to pages.
const FILE_NAME='Position-Check.json';
const FileSettings=(()=>{
  let connection;
  function database(){
    if(!connection)connection=new Promise((resolve,reject)=>{
      const req=indexedDB.open('position-check-files',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('settings');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
    return connection;
  }
  async function access(key,operation,value){
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('settings',operation==='get'?'readonly':'readwrite');
      const table=tx.objectStore('settings');
      const req=operation==='put'?table.put(value,key):table[operation](key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  return {
    load:async()=>await access('config','get')||{mode:'local',revision:0},
    save:config=>access('config','put',config),
    stage:item=>access('candidate','put',item),
    candidate:()=>access('candidate','get'),
    discard:()=>access('candidate','delete')
  };
})();
