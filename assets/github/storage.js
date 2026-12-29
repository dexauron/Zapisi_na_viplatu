// Ключ обёртки сессии не извлекается из IndexedDB; в localStorage только шифротекст.
(function(root){
'use strict';
class Storage{
 constructor(store,{cacheTimeout=750}={}){this.store=store;this.opened=null;this.cacheTimeout=cacheTimeout;this.cacheRetryAt=0;}
 async db(){
  if(!this.opened){const work=new Promise((resolve,reject)=>{const r=indexedDB.open('sverka-github-'+this.store,1);r.onupgradeneeded=()=>{r.result.createObjectStore('keys');r.result.createObjectStore('ciphertext');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});this.opened=work;work.catch(()=>{if(this.opened===work)this.opened=null;});}
  return this.opened;
 }
 // Только повторно скачиваемый шифротекст может уступить сети при зависании
 // IndexedDB. Ключи, очередь и рабочая копия не получают этот послабляющий режим.
 async cacheWork(table,run){
  if(table!=='ciphertext')return run(()=>true);
  if(Date.now()<this.cacheRetryAt)return undefined;
  let active=true,timer;
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{active=false;this.cacheRetryAt=Date.now()+30000;resolve(undefined);},this.cacheTimeout);});
  try{return await Promise.race([Promise.resolve().then(()=>run(()=>active)),deadline]);}
  finally{active=false;clearTimeout(timer);}
 }
 async get(table,id){return this.cacheWork(table,async active=>{const db=await this.db();if(!active())return undefined;return new Promise((resolve,reject)=>{const r=db.transaction(table,'readonly').objectStore(table).get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});});}
 async put(table,id,value){return this.cacheWork(table,async active=>{const db=await this.db();if(!active())return undefined;return new Promise((resolve,reject)=>{const t=db.transaction(table,'readwrite');t.objectStore(table).put(value,id);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});});}
 // Параллельные вкладки не должны заменить ключ, которым другая вкладка
 // уже зашифровала сохранённый вход. Выбор ключа — одна readwrite-транзакция.
 async sessionKey(id){
  const existing=await this.get('keys',id);if(existing)return existing;
  const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),db=await this.db();
  return new Promise((resolve,reject)=>{
   const t=db.transaction('keys','readwrite'),keys=t.objectStore('keys'),r=keys.get(id);let selected;
   r.onsuccess=()=>{selected=r.result;if(!selected){selected=candidate;keys.add(selected,id);}};
   t.oncomplete=()=>resolve(selected);t.onabort=()=>reject(t.error);t.onerror=()=>reject(t.error);
  });
 }
 async remove(table,id){const db=await this.db();return new Promise((resolve,reject)=>{const t=db.transaction(table,'readwrite');t.objectStore(table).delete(id);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);});}
 async sealSession(profile){
  const P=root.SverkaGitProtocol,id=profile.id;
  const key=await this.sessionKey(id);
  const iv=crypto.getRandomValues(new Uint8Array(12)),context={store:this.store,purpose:'session',actor:id};
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(P.canonical(context))},key,new TextEncoder().encode(P.canonical(profile)));
  return {actor:id,iv:P.b64(iv),data:P.b64(data)};
 }
 async openSession(envelope){
  const P=root.SverkaGitProtocol,key=await this.get('keys',envelope?.actor);if(!key)throw P.error('SESSION_REQUIRED');
  const context={store:this.store,purpose:'session',actor:envelope.actor};
  const value=await crypto.subtle.decrypt({name:'AES-GCM',iv:P.un64(envelope.iv,12),additionalData:new TextEncoder().encode(P.canonical(context))},key,P.un64(envelope.data,32768));
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(value));
 }
}
root.SverkaGitStorage={Storage};
})(typeof window==='object'?window:globalThis);
