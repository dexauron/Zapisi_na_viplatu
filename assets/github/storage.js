// Ключ обёртки сессии не извлекается из IndexedDB; в localStorage только шифротекст.
(function(root){
'use strict';
class Storage{
 constructor(store){this.store=store;this.opened=null;}
 async db(){
  if(!this.opened)this.opened=new Promise((resolve,reject)=>{const r=indexedDB.open('sverka-github-'+this.store,1);r.onupgradeneeded=()=>{r.result.createObjectStore('keys');r.result.createObjectStore('ciphertext');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  return this.opened;
 }
 async get(table,id){const db=await this.db();return new Promise((resolve,reject)=>{const r=db.transaction(table,'readonly').objectStore(table).get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
 async put(table,id,value){const db=await this.db();return new Promise((resolve,reject)=>{const t=db.transaction(table,'readwrite');t.objectStore(table).put(value,id);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}
 async remove(table,id){const db=await this.db();return new Promise((resolve,reject)=>{const t=db.transaction(table,'readwrite');t.objectStore(table).delete(id);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);});}
 async sealSession(profile){
  const P=root.SverkaGitProtocol,id=profile.id;
  let key=await this.get('keys',id);
  if(!key){key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await this.put('keys',id,key);}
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
