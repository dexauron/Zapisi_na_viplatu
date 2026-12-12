// Только чтение сохранённой копии и своей очереди. Сетевых запросов нет.
(function(root){
'use strict';
const parse=text=>{try{return JSON.parse(text||'null');}catch{return null;}};
function keys(config){
 const ref=String(config.SUPABASE_URL||'').replace(/^https:\/\//,'').split('.')[0];
 const auth=config.GITHUB_PREVIEW?'sverka-github-preview:'+config.GITHUB_STORE:ref?'sb-'+ref+'-auth-token':'sverka-github-session:'+config.GITHUB_STORE;
 return {auth,cache:config.GITHUB_PREVIEW?'sverka-cache-preview:'+config.GITHUB_STORE:'sverka-cache'};
}
function create({config,storage=root.localStorage,openProfile}={}){
 const key=keys(config);
 const L=typeof module==='object'&&module.exports?require('./local-copy.js'):root.LocalCopyRepository;
 const local=L?.create({project:key.auth,storage,currentOwner:()=>parse(storage.getItem(key.auth))?.user?.id||null,
  legacy:(slot,owner)=>slot==='copy'?key.cache:'sverka-queue:'+key.auth+':'+owner+(slot==='review'?':payout-review':'')});
 return {async read(){
  const authText=storage.getItem(key.auth),auth=parse(authText);
  if(!local)throw new Error('Не загружена защита местной копии. Обновите страницу.');
  const saved=auth?.user?.id?await local.read('copy',auth.user.id):null;
  if(!auth?.user?.id||!saved||saved.me?.user_id!==auth.user.id||saved.me.active!==true||saved.project&&saved.project!==key.auth||!['admin','employee'].includes(saved.me.role))throw new Error('Нет сохранённой копии для текущей учётной записи. Откройте приложение под своей учётной записью и загрузите данные.');
  const cache={me:{user_id:saved.me.user_id,role:saved.me.role},lastSync:saved.lastSync||null,savedAt:saved.savedAt||null,historyFrom:saved.historyFrom||null};
  for(const name of ['reps','stores','orders','payouts'])cache[name]=Array.isArray(saved[name])&&(name!=='payouts'||cache.me.role==='admin')?saved[name]:[];
  const commands=[],warnings=[],prefix='sverka-queue:'+key.auth+':'+auth.user.id;
  for(const [suffix,status] of [['','pending'],[':payout-review','review']]){
   let list;try{list=await local.read(suffix?'review':'queue',auth.user.id);}catch{warnings.push('Местную очередь не удалось прочитать. В файл войдёт доступная сохранённая копия; проверьте ожидающие изменения после восстановления.');continue;}
   if(Array.isArray(list))for(const w of list)commands.push({table:w.table,action:w.op,id:w.id,row:w.row||{},status});
  }
  if(local.warning(auth.user.id))warnings.push('Перенос прежней копии в защищённое хранилище не завершён. Исходные сведения оставлены на устройстве.');
  if(config.STORAGE_MODE==='github'&&auth.format==='sverka.github.session.v1'){
   let db;
   try{
    const encryptedPrefix='sverka-github-request:'+config.GITHUB_STORE+':'+auth.sealed?.actor+':';
    const names=Array.from({length:storage.length},(_,i)=>storage.key(i)).filter(k=>k?.startsWith(encryptedPrefix));
    if(names.length){
     const profile=await (openProfile?openProfile(auth.sealed):(async()=>{db=new root.SverkaGitStorage.Storage(config.GITHUB_STORE);return db.openSession(auth.sealed);})());
     if(profile.id!==auth.sealed.actor)throw new Error('Неверная учётная запись');
     for(const name of names){
      try{
       const request=await root.SverkaGitProtocol.openKey(parse(storage.getItem(name)),profile.readKey,{format:'sverka-request-v1',store:config.GITHUB_STORE,actor:profile.id,key:name.slice(encryptedPrefix.length)});
       if(request.status==='confirmed')continue;
       const op=request.operation;
       if(op?.type!=='table'||!['orders','payouts'].includes(op.table)){warnings.push('Есть операция, которая не входит в выгрузку записей. Проверьте журнал операций после восстановления связи.');continue;}
       commands.push({table:op.table,action:op.action,id:op.row?.id||op.filters?.find(f=>f.column==='id'&&f.op==='eq')?.value,row:op.row||{},status:request.status==='rejected'?'rejected':'pending'});
      }catch{warnings.push('Один из ожидающих запросов не удалось прочитать. Сохранённые записи остаются в файле.');}
     }
    }
   }catch{warnings.push('Ожидающие запросы не удалось прочитать. В файл войдёт только доступная сохранённая копия.');}
   finally{if(db?.opened)await db.opened.then(value=>value.close()).catch(()=>{});}
  }
  if(storage.getItem(key.auth)!==authText)throw new Error('Учётная запись изменилась. Откройте страницу заново.');
  return {cache,commands:commands.filter(w=>['orders','payouts'].includes(w.table)&&(w.table!=='payouts'||cache.me.role==='admin')),warnings:[...new Set(warnings)]};
 }};
}
const api={create,keys};if(typeof module==='object'&&module.exports)module.exports=api;else root.RecoveryRepository=api;
})(typeof window==='object'?window:globalThis);
