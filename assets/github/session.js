// Вход в личный набор. Пароль и расшифрованные ключи живут только в памяти страницы.
// Выдача и привязка пакета к существующей учётке выполняются отдельным доверенным этапом.
(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const P=node?require('./protocol.js'):root.SverkaGitProtocol;
const V=node?require('./vault.js'):root.SverkaGitVault;
const A=node?require('./access.js'):root.SverkaGitAccess;
const Reader=(node?require('./reader.js'):root.SverkaGitReader).Reader;
const clone=x=>JSON.parse(JSON.stringify(x));
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function isTemporaryReadError(error){
 return error?.code==='READ_UNAVAILABLE'||['AbortError','TimeoutError','NetworkError'].includes(error?.name)||/^GITHUB_(401|403|408|429|5\d\d)$/.test(error?.code||'')||
  !error?.code&&/Failed to fetch|Load failed|network|fetch failed|aborted|timed?\s?out/i.test(error?.message||'');
}
function identity(view){
 // Совместимость прежних наборов сотрудников. ID ключа не используется как user.id.
 const value=view.identity??(view.bootstrap?.me?{kind:'staff',user:{id:view.bootstrap.me.user_id}}:null);
 if(value&&['link','shared'].includes(value.kind)&&value.user===null)return {kind:value.kind,user:null};
 if(!value||!['staff','rep'].includes(value.kind)||!UUID.test(value.user?.id||''))throw P.error('INVALID_SESSION_IDENTITY');
 if(value.kind==='staff'&&(view.bootstrap?.me?.user_id!==value.user.id||view.bootstrap.me.active!==true))throw P.error('ACCESS_DENIED');
 if(value.user.email!==undefined&&value.user.email!==null&&(typeof value.user.email!=='string'||value.user.email.length>254))throw P.error('INVALID_SESSION_IDENTITY');
 return {kind:value.kind,user:{id:value.user.id,...(value.user.email?{email:value.user.email}:{})}};
}
async function loginPath(store,login){
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||typeof login!=='string'||!login.trim()||login.length>254)throw P.error('INVALID_LOGIN');
 const hash=await P.hash({purpose:'sverka-login-v1',store,login:login.trim().toLowerCase()});
 return 'data/v1/access/'+hash.replaceAll('+','-').replaceAll('/','_').replaceAll('=','')+'.enc';
}
class Session{
 constructor({store,head,read,cache,now=()=>Date.now(),lifetimeMs=15*60*1000}){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||typeof head!=='function'||typeof read!=='function'||lifetimeMs!==null&&(!Number.isSafeInteger(lifetimeMs)||lifetimeMs<60000||lifetimeMs>30*60*1000))throw P.error('INVALID_SESSION_CONFIG');
  this.store=store;this.head=head;this.read=read;this.cache=cache;this.now=now;this.lifetimeMs=lifetimeMs;
  this.current=null;this.generation=0;this.listeners=new Set();
 }
 onChange(listener){if(typeof listener!=='function')throw P.error('INVALID_SESSION_CONFIG');this.listeners.add(listener);return ()=>this.listeners.delete(listener);}
 emit(event){for(const listener of this.listeners){try{listener(event,this.info());}catch{}}}
 deadline(){return this.lifetimeMs===null?null:this.now()+this.lifetimeMs;}
 info(){const c=this.current;if(!c||c.expiresAt!==null&&this.now()>=c.expiresAt)return null;return {user:clone(c.identity.user),actor:c.profile.id,expiresAt:c.expiresAt,epoch:c.profile.epoch};}
 signOut({notify=true}={}){const old=this.current;this.generation++;this.current=null;old?.reader.close();if(old&&notify)this.emit('SIGNED_OUT');}
 async signIn(login,password){
  this.signOut();const generation=this.generation;let reader;
  try{
   const path=await loginPath(this.store,login),head=await this.head({force:true});
   if(!/^[a-f0-9]{40}$/.test(head))throw P.error('INVALID_HEAD');
   let envelope;try{envelope=await this.read(path,head);}catch(e){if(e.code==='GITHUB_404')throw P.error('LOGIN_NOT_FOUND');throw e;}
   const unlock=envelope?.format===A?.FORMAT?A.unlock:V.unlock;
   const profile=await unlock(envelope,password,{store:this.store,actor:envelope?.audience??envelope?.actor,epoch:envelope?.revision??envelope?.epoch});
   if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   // Пакет и начальный набор читаются из одного принятого коммита.
   reader=new Reader({store:this.store,profile,head:async()=>head,read:this.read,cache:this.cache});
   const view=await reader.refresh();reader.head=this.head;
   if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   if(!view.bootstrap)throw P.error('ACCESS_DENIED');
   this.current={profile,reader,identity:identity(view),bootstrap:view.bootstrap,expiresAt:this.deadline(),work:Promise.resolve()};
   this.emit('SIGNED_IN');if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   return {...this.info(),bootstrap:clone(view.bootstrap)};
  }catch(e){reader?.close();throw e;}
 }
 async resume(profile,{head=null}={}){
  this.signOut();const generation=this.generation;
  const pinned=head||await this.head();
  const reader=new Reader({store:this.store,profile,head:async()=>pinned,read:this.read,cache:this.cache});
  try{
   const view=await reader.refresh();reader.head=this.head;
   if(generation!==this.generation)throw P.error('SESSION_CHANGED');
   if(!view.bootstrap)throw P.error('ACCESS_DENIED');
   this.current={profile,reader,identity:identity(view),bootstrap:view.bootstrap,expiresAt:this.deadline(),work:Promise.resolve()};
   this.emit('SIGNED_IN');return {...this.info(),bootstrap:clone(view.bootstrap)};
  }catch(e){reader.close();throw e;}
 }
 async access(kind,secret){
  const generation=this.generation;
  const path=await A.path(this.store,kind,secret),head=await this.head(),envelope=await this.read(path,head);
  const password=kind==='refresh'?await P.hash({purpose:'sverka-refresh-v1',token:secret}):secret;
  const profile=await V.unlock(envelope,password,{store:this.store,actor:envelope?.audience,epoch:envelope?.revision});
  if(generation!==this.generation)throw P.error('SESSION_CHANGED');
  return this.resume(profile,{head});
 }
 require(){
  if(!this.current)throw P.error('SESSION_REQUIRED');
  if(this.current.expiresAt!==null&&this.now()>=this.current.expiresAt){this.signOut();throw P.error('SESSION_EXPIRED');}
  return this.current;
 }
 // Чтение одного набора завершается до следующего refresh. Очередь принадлежит
 // конкретной сессии: зависший старый запрос не блокирует новую учётную запись.
 readWork(run){
  const c=this.require(),generation=this.generation;
  const check=()=>{if(generation!==this.generation||c!==this.current)throw P.error('SESSION_CHANGED');this.require();};
  const next=c.work.then(async()=>{check();const value=await run(c);check();return value;});
  c.work=next.catch(()=>{});return next;
 }
 async refreshCurrent(c){
  try{
   const view=await c.reader.refresh();
   if(c!==this.current)throw P.error('SESSION_CHANGED');this.require();
   const nextIdentity=identity(view);
   if(nextIdentity.user?.id!==c.identity.user?.id||nextIdentity.kind!==c.identity.kind)throw P.error('SESSION_IDENTITY_CHANGED');
   c.identity=nextIdentity;c.bootstrap=view.bootstrap;c.expiresAt=this.deadline();return view;
  }catch(e){this.readFailed(c,e);throw e;}
 }
 readFailed(c,error){
  if(c!==this.current)return;
  // Сеть не отзывает учётку. Данные снова доступны только после свежей проверки.
  if(isTemporaryReadError(error))c.reader.close();else this.signOut();
 }
 async refresh(){return this.readWork(async c=>clone((await this.refreshCurrent(c)).bootstrap));}
 async snapshot(names=[],{raw=false,availableOnly=false}={}){
  if(!Array.isArray(names)||names.length>20||new Set(names).size!==names.length||names.some(n=>typeof n!=='string'||!/^[a-z_][a-z0-9_]{0,62}$/.test(n)))throw P.error('INVALID_TABLES');
  return this.readWork(async c=>{
   const view=await this.refreshCurrent(c);
   try{
    // Состав разрешённых таблиц проверяется внутри той же очереди, что и refresh.
    // Выбор до входа в очередь мог увидеть reader.current=null при другом refresh.
    const selected=availableOnly?names.filter(name=>Object.hasOwn(c.reader.current.view.tables,name)):names;
    const entries=await Promise.all(selected.map(async name=>[name,await c.reader.table(name,{raw})]));
    const versions=Object.fromEntries(selected.map(name=>[name,P.canonical(c.reader.current.view.tables[name].map(id=>c.reader.current.view.chunks[id]))]));
    return {head:view.head,revision:view.revision,identity:clone(c.identity),bootstrap:clone(view.bootstrap),versions,tables:Object.fromEntries(entries)};
   }catch(e){this.readFailed(c,e);throw e;}
  });
 }
 async table(name){return (await this.snapshot([name])).tables[name];}

}
const api={Session,loginPath,isTemporaryReadError};
if(node)module.exports=api;else root.SverkaGitSession=api;
})(typeof window==='object'?window:globalThis);
