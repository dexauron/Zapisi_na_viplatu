// Вход в личный набор. Пароль и расшифрованные ключи живут только в памяти страницы.
// Выдача и привязка пакета к существующей учётке выполняются отдельным доверенным этапом.
(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const P=node?require('./protocol.js'):root.SverkaGitProtocol;
const V=node?require('./vault.js'):root.SverkaGitVault;
const Reader=(node?require('./reader.js'):root.SverkaGitReader).Reader;
const clone=x=>JSON.parse(JSON.stringify(x));
async function loginPath(store,login){
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||typeof login!=='string'||!login.trim()||login.length>254)throw P.error('INVALID_LOGIN');
 const hash=await P.hash({purpose:'sverka-login-v1',store,login:login.trim().toLowerCase()});
 return 'data/v1/access/'+hash.replaceAll('+','-').replaceAll('/','_').replaceAll('=','')+'.enc';
}
class Session{
 constructor({store,head,read,now=()=>Date.now(),lifetimeMs=15*60*1000}){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||typeof head!=='function'||typeof read!=='function'||!Number.isSafeInteger(lifetimeMs)||lifetimeMs<60000||lifetimeMs>30*60*1000)throw P.error('INVALID_SESSION_CONFIG');
  this.store=store;this.head=head;this.read=read;this.now=now;this.lifetimeMs=lifetimeMs;
  this.current=null;this.generation=0;this.listeners=new Set();
 }
 onChange(listener){if(typeof listener!=='function')throw P.error('INVALID_SESSION_CONFIG');this.listeners.add(listener);return ()=>this.listeners.delete(listener);}
 emit(event){for(const listener of this.listeners){try{listener(event,this.info());}catch{}}}
 info(){const c=this.current;if(!c||this.now()>=c.expiresAt)return null;return {user:{id:c.profile.id},expiresAt:c.expiresAt,epoch:c.profile.epoch};}
 signOut(){const old=this.current;this.generation++;this.current=null;old?.reader.close();if(old)this.emit('SIGNED_OUT');}
 async signIn(login,password){
  this.signOut();const generation=this.generation;let reader;
  try{
   const path=await loginPath(this.store,login),head=await this.head();
   if(!/^[a-f0-9]{40}$/.test(head))throw P.error('INVALID_HEAD');
   const envelope=await this.read(path,head);
   const profile=await V.unlock(envelope,password,{store:this.store,actor:envelope?.audience??envelope?.actor,epoch:envelope?.revision??envelope?.epoch});
   if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   // Пакет и начальный набор читаются из одного принятого коммита.
   reader=new Reader({store:this.store,profile,head:async()=>head,read:this.read});
   const view=await reader.refresh();reader.head=this.head;
   if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   if(!view.bootstrap)throw P.error('ACCESS_DENIED');
   this.current={profile,reader,bootstrap:view.bootstrap,expiresAt:this.now()+this.lifetimeMs};
   this.emit('SIGNED_IN');if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   return {...this.info(),bootstrap:clone(view.bootstrap)};
  }catch(e){reader?.close();throw e;}
 }
 require(){
  if(!this.current)throw P.error('SESSION_REQUIRED');
  if(this.now()>=this.current.expiresAt){this.signOut();throw P.error('SESSION_EXPIRED');}
  return this.current;
 }
 async refresh(){
  const c=this.require(),generation=this.generation;
  try{
   const view=await c.reader.refresh();
   if(generation!==this.generation||c!==this.current)throw P.error('SESSION_CHANGED');
   this.require();c.bootstrap=view.bootstrap;return clone(view.bootstrap);
  }catch(e){if(generation===this.generation)this.signOut();throw e;}
 }
 async table(name){
  const c=this.require(),generation=this.generation;await this.refresh();
  const rows=await c.reader.table(name);
  if(generation!==this.generation||c!==this.current)throw P.error('SESSION_CHANGED');
  this.require();return rows;
 }
}
const api={Session,loginPath};
if(node)module.exports=api;else root.SverkaGitSession=api;
})(typeof window==='object'?window:globalThis);
