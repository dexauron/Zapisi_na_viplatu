// Зашифрованные рабочая копия и очередь устройства. Сети и бизнес-операций нет.
(function(root){
'use strict';
const FORMAT='sverka.local-records.v1',DB='sverka-private-records';
const changed=()=>new Error('Учётная запись изменилась. Откройте страницу заново.');
function create({project,currentOwner,legacy,storage=root.localStorage,indexedDB=root.indexedDB,crypto=root.crypto||(typeof require==='function'?require('node:crypto').webcrypto:null),normalizeCopy=value=>value}={}){
 if(!project||typeof currentOwner!=='function'||typeof legacy!=='function')throw new Error('Не настроено местное хранилище');
 let opened;const keys=new Map(),works=new Map(),warnings=new Set();
 const scope=owner=>JSON.stringify([project,owner]);
 const id=(slot,owner)=>JSON.stringify([project,owner,slot]);
 const check=owner=>{if(!owner||currentOwner()!==owner)throw changed();};
 const valid=(slot,value,owner)=>slot==='copy'?value?.me?.user_id===owner&&(!value.project||value.project===project):Array.isArray(value);
 const clean=(slot,value)=>slot==='copy'?normalizeCopy(value,project):value;
 function db(){
  if(!opened)opened=new Promise((resolve,reject)=>{
   if(!indexedDB||!crypto?.subtle){reject(new Error('Защищённое хранилище устройства недоступно'));return;}
   const r=indexedDB.open(DB,1);
   r.onupgradeneeded=()=>{r.result.createObjectStore('keys');r.result.createObjectStore('items');};
   r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();opened=null;};resolve(r.result);};r.onerror=()=>reject(r.error);
  }).catch(error=>{opened=null;throw error;});
  return opened;
 }
 async function get(table,name){const d=await db();return new Promise((resolve,reject)=>{const r=d.transaction(table,'readonly').objectStore(table).get(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
 const sameEnvelope=(a,b)=>!a&&!b||a&&b&&a.format===b.format&&a.iv?.length===b.iv?.length&&a.iv.every((n,i)=>n===b.iv[i]);
 async function put(table,name,value,{add=false,expected}={}){
  const d=await db();return new Promise((resolve,reject)=>{
   const t=d.transaction(table,'readwrite'),s=t.objectStore(table);let conflict=false;
   const save=()=>{if(value===undefined)s.delete(name);else if(add)s.add(value,name);else s.put(value,name);};
   if(expected){const r=s.get(name);r.onsuccess=()=>{if(!sameEnvelope(r.result,expected.value)){conflict=true;t.abort();}else save();};}else save();
   t.oncomplete=resolve;t.onerror=t.onabort=()=>reject(conflict?Object.assign(new Error('Местные сведения изменились в другой вкладке. Повторите действие.'),{code:'LOCAL_COPY_CHANGED'}):t.error||new Error('Не удалось сохранить копию'));
  });
 }
 function deviceKey(owner){
  const own=scope(owner);
  if(!keys.has(own))keys.set(own,(async()=>{
   let key=await get('keys',own);
   if(!key){key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    try{await put('keys',own,key,{add:true});}catch(error){const existing=await get('keys',own);if(!existing)throw error;key=existing;}}
   return key;
  })().catch(error=>{keys.delete(own);throw error;}));
  return keys.get(own);
 }
 const context=(slot,owner)=>new TextEncoder().encode(JSON.stringify([FORMAT,project,owner,slot]));
 function serialize(slot,owner,run){
  const name=id(slot,owner),before=works.get(name)||Promise.resolve();
  const work=before.catch(()=>{}).then(()=>root.navigator?.locks?.request?root.navigator.locks.request('sverka-private-records:'+name,run):run());
  works.set(name,work);work.finally(()=>{if(works.get(name)===work)works.delete(name);}).catch(()=>{});return work;
 }
 function legacyValue(slot,owner){
  const name=legacy(slot,owner),raw=name?storage.getItem(name):null;
  if(!raw)return null;let value;
  try{value=JSON.parse(raw);}catch{return {name,raw,error:new Error('Сохранённые сведения повреждены. Не очищайте данные сайта.')};}
  return valid(slot,value,owner)?{name,raw,value}:null;
 }
 function forgetLegacy(slot,owner){
  const old=legacyValue(slot,owner);if(!old||old.error)return;
  if(storage.getItem(old.name)===old.raw)storage.removeItem(old.name);
 }
 async function write(slot,owner,value){
  check(owner);if(!['copy','queue','review'].includes(slot)||!valid(slot,value,owner))throw new Error('Неверные сведения для сохранения');
  // Снимок делается до ожидания: следующие изменения не изменяют уже начатую копию.
  const bytes=new TextEncoder().encode(JSON.stringify(clean(slot,value))),old=legacyValue(slot,owner);
  if(old?.error&&slot!=='copy')throw old.error;
  return serialize(slot,owner,()=>persist(slot,owner,bytes,old));
 }
 async function persist(slot,owner,bytes,old,expected){
   check(owner);const key=await deviceKey(owner),iv=crypto.getRandomValues(new Uint8Array(12));check(owner);
   const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(slot,owner)},key,bytes);check(owner);
   await put('items',id(slot,owner),{format:FORMAT,iv,data},{expected});check(owner);
   warnings.delete(id(slot,owner));if(old?.error)warnings.add(id(slot,owner));
   // Исходник удаляется лишь после успешной транзакции и только если он не изменился.
   if(old&&!old.error&&storage.getItem(old.name)===old.raw)try{storage.removeItem(old.name);}catch{warnings.add(id(slot,owner));}
 }
 async function read(slot,owner){
  check(owner);
  // Чтение и перенос — одна операция между вкладками. Иначе поздний перенос
  // старого снимка может затереть уже сохранённую новую команду.
  return serialize(slot,owner,()=>readLocked(slot,owner));
 }
 async function readLocked(slot,owner,attempt=0){
  check(owner);
  const old=legacyValue(slot,owner);let envelope;
  try{envelope=await get('items',id(slot,owner));}catch(error){if(!old?.value)throw error;}
  check(owner);let value=null;
  if(envelope){
   if(envelope.format!==FORMAT)throw new Error('Неверный формат местной копии');
   const key=await deviceKey(owner),bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:envelope.iv,additionalData:context(slot,owner)},key,envelope.data);check(owner);
   value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!valid(slot,value,owner))throw new Error('Неверная местная копия');
  }
  if(old){
   if(old.error){warnings.add(id(slot,owner));if(!value)throw old.error;check(owner);return clean(slot,value);}
   if(slot==='copy')value=!value||!value.savedAt||old.value.savedAt&&old.value.savedAt>=value.savedAt?old.value:value;
   else{const seen=new Set(),merged=[];for(const row of [...old.value,...(value||[])]){const k=JSON.stringify(row);if(!seen.has(k)){seen.add(k);merged.push(row);}}value=merged;}
   // Сравнение и запись в одной транзакции защищают перенос и без Web Locks.
   try{const bytes=new TextEncoder().encode(JSON.stringify(clean(slot,value)));await persist(slot,owner,bytes,old,{value:envelope});}
   catch(error){check(owner);if(error.code==='LOCAL_COPY_CHANGED'){if(attempt<3)return readLocked(slot,owner,attempt+1);throw error;}warnings.add(id(slot,owner));}
  }
  check(owner);return value?clean(slot,value):null;
 }
 async function remove(slot,owner){
  if(!owner)return;
  return serialize(slot,owner,async()=>{await put('items',id(slot,owner),undefined);forgetLegacy(slot,owner);warnings.delete(id(slot,owner));});
 }
 return {read,write,remove,warning:owner=>['copy','queue','review'].some(slot=>warnings.has(id(slot,owner)))};
}
const api={create,FORMAT,DB};if(typeof module==='object'&&module.exports)module.exports=api;else root.LocalCopyRepository=api;
})(typeof window==='object'?window:globalThis);
