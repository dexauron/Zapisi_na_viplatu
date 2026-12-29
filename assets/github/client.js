// Совместимый источник для существующих экранов; успех записи только после зашифрованной квитанции.
(function(root){
'use strict';
const P=root.SverkaGitProtocol,UUID=/^[a-f0-9-]{36}$/i;
const clone=value=>JSON.parse(JSON.stringify(value));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const aborted=()=>new DOMException('Aborted','AbortError');
function waitForSignal(work,signal){
 if(!signal)return work;
 // Отмена завершает ожидание страницы, но не стирает уже сохранённую команду.
 return new Promise((resolve,reject)=>{
  const stop=()=>{signal.removeEventListener('abort',stop);reject(aborted());};
  signal.addEventListener('abort',stop,{once:true});
  Promise.resolve(work).then(value=>{signal.removeEventListener('abort',stop);resolve(value);},error=>{signal.removeEventListener('abort',stop);reject(error);});
  if(signal.aborted)stop();
 });
}
const readonly=new Set(['rep_history','summary_stats','open_invoices','docs_stats','find_invoices','search_invoices','check_supplier_balances','get_debt_check','export_debt_check','debt_check_history']);
const deps={rep_history:['orders','payouts','docs'],summary_stats:['docs'],open_invoices:['docs','payouts'],docs_stats:['docs'],find_invoices:['docs','payouts'],search_invoices:['docs','payouts'],check_supplier_balances:['docs','reps'],get_debt_check:['docs','reps','debt_checks','debt_check_suppliers','debt_check_items'],export_debt_check:['docs','reps','debt_checks','debt_check_suppliers','debt_check_items'],debt_check_history:['reps','debt_check_items','debt_check_events']};
async function uploadBytes(operation,{compress=true}={}){
 const original=new TextEncoder().encode(P.canonical(operation));
 if(original.length>7*1024*1024)throw P.error('COMMAND_TOO_LARGE');
 if(!compress||original.length<=24000||typeof CompressionStream!=='function')return original;
 try{const packed=new Uint8Array(await new Response(new Blob([original]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const wrapped=new TextEncoder().encode(JSON.stringify({format:'sverka-upload-gzip-v1',data:P.b64(packed)}));
  if(wrapped.length<original.length*.8)return wrapped;
 }catch{} // Старые браузеры продолжают отправлять прежний несжатый формат.
 return original;
}
function human(error){
 const code=error?.code||'';
 const labels={IMPORT_ALREADY_PENDING:'Предыдущая загрузка ещё не завершена. Продолжите её в окне загрузки',IMPORT_LOCK_UNAVAILABLE:'Браузер не поддерживает безопасное продолжение импорта. Обновите браузер',IMPORT_ROW_TOO_LARGE:'В выгрузке слишком большая строка. Проверьте файл',IMPORT_REJECTED:'Загрузка отклонена. Проверьте файл перед повторной загрузкой',LOCAL_READ_TIMEOUT:'Расчёт занял слишком много времени. Повторите загрузку',FILE_TYPE_NOT_ALLOWED:'Поддерживаются PDF, фото, Excel, TXT и CSV. Проверьте формат файла',INVALID_FILE:'Не удалось прочитать файл',FILE_LIMIT:'В одной карточке можно хранить до 20 файлов',FILE_STORAGE_LIMIT:'Достигнут общий объём вложений 50 МБ. Обратитесь к администратору',WORKSPACE_LIMIT:'Достигнут объём обсуждений. Обратитесь к администратору',INVALID_COMMENT:'Комментарий: от 1 до 4000 символов',PREVIEW_READ_ONLY:'Это проверка переноса: доступен просмотр. Сохранение включится после переключения.',PROFILE_UNLOCK_FAILED:'Неверный логин или пароль',LOGIN_NOT_FOUND:'Неверный логин или пароль',GITHUB_404:'Не найден опубликованный пакет доступа. Обратитесь к администратору после проверки связи.',ACCESS_DENIED:'Нет доступа: войдите снова',INBOX_NOT_CONFIGURED:'Очередь сохранения ещё не настроена',LOCAL_STORAGE_FAILED:'Не удалось сохранить запрос на устройстве. Освободите место',COMMAND_NOT_FINISHED:'Изменение ожидает подтверждения',SELF_ACCESS_CHANGE:'Нельзя отключить или удалить самого себя',PASSWORD_LENGTH:'Пароль: не короче 6 символов и не более 72 байт',ACCOUNT_NOT_FOUND:'Учётная запись не найдена','42501':'Недостаточно прав','40001':'Запись изменилась. Обновите список и проверьте результат','23505':'Такая запись уже существует','23503':'Есть связанные записи',SESSION_CHANGED:'Учётная запись изменилась. Войдите снова',COMMAND_EXPIRED:'Срок запроса истёк. Проверьте записи перед повторным действием'};
 Object.assign(labels,{INVALID_RECEIPT:'Не удалось проверить подтверждение сохранения. Запрос оставлен для проверки.',PENDING_NOT_FOUND:'Не найдена локальная запись запроса. Проверьте результат в «Сохранение изменений».',LOCAL_REQUEST_DAMAGED:'На устройстве есть повреждённый запрос. Он оставлен для проверки; остальные записи продолжают сохраняться. Не очищайте данные сайта.'});
 const retryable=root.SverkaGitSession?.isTemporaryReadError?.(error)===true;
 return {...error,code,...(retryable?{retryable:true}:{}),message:labels[code]||(retryable?'Нет связи с хранилищем. Повторите после восстановления подключения':error?.message)||code||'Не удалось выполнить действие'};
}
class Query{
 constructor(client,operation){this.client=client;this.operation=operation;this.promise=null;this.owner=client.session.info()?.user?.id||null;}
 select(columns='*'){this.operation.columns=columns;return this;}
 insert(row){this.operation.action='insert';this.operation.row=clone(row);return this;}
 update(row){this.operation.action='update';this.operation.row=clone(row);return this;}
 delete(){this.operation.action='delete';return this;}
 upsert(row,options={}){this.operation.action='upsert';this.operation.row=clone(row);this.operation.onConflict=String(options.onConflict||'id').split(',').map(s=>s.trim());return this;}
 filter(column,op,value){(this.operation.filters??=[]).push({column,op,value});return this;}
 eq(c,v){return this.filter(c,'eq',v);}neq(c,v){return this.filter(c,'neq',v);}gte(c,v){return this.filter(c,'gte',v);}gt(c,v){return this.filter(c,'gt',v);}lte(c,v){return this.filter(c,'lte',v);}lt(c,v){return this.filter(c,'lt',v);}in(c,v){return this.filter(c,'in',v);}is(c,v){return this.filter(c,'is',v);}
 order(column,options={}){(this.operation.order??=[]).push({column,ascending:options.ascending!==false});return this;}
 limit(n){this.operation.limit=n;return this;}
 range(from,to){this.operation.offset=from;this.operation.limit=to-from+1;return this;}
 single(){this.operation.single=true;return this;}maybeSingle(){this.operation.maybeSingle=true;return this;}
 background({local=false}={}){this.backgroundSave=local?'local':true;return this;}
 abortSignal(signal){this.signal=signal;return this;}
 setHeader(name,value){if(name.toLowerCase()==='authorization')this.authorization=value;return this;}
 then(ok,bad){
  if(!this.promise)this.promise=this.run();return this.promise.then(ok,bad);
 }
 async run(){
  try{
   const data=await this.client.run(this.operation,{signal:this.signal,owner:this.owner,authorization:this.authorization,background:this.backgroundSave});return {data,error:null,status:200};
  }catch(error){return {data:null,error:human(error),status:error?.status||0};}
 }
}
class Client{
 constructor(config,{anon=false}={}){
  this.config=config;this.store=config.GITHUB_STORE;this.anon=anon;
  this.storage=new root.SverkaGitStorage.Storage(this.store);
  this.transport=new root.SverkaGitTransport.Transport({repo:config.GITHUB_REPO,store:this.store,cache:this.storage});
  this.session=new root.SverkaGitSession.Session({store:this.store,head:options=>this.transport.head(options),read:(p,h)=>this.transport.read(p,h),cache:this.storage,lifetimeMs:null});
  this.provider=new root.SverkaGitProvider.Provider({session:this.session,createQueue:profile=>{
   // Таймер может сработать между восстановлением профиля и configure().
   // Не кэшировать очередь без ключа: после загрузки она создастся заново.
   if(!this.brokerPublicKey)throw P.error('INBOX_NOT_CONFIGURED');
   return new root.SverkaGitQueue.Queue({store:this.store,profile,brokerPublicKey:this.brokerPublicKey,storage:localStorage,send:e=>this.transport.send(e),readReceipt:async audience=>this.transport.read('data/v1/receipts/'+audience+'.enc',await this.transport.head({maxAge:2000}),{optional:true})});
  }});
  this.waits=new Map();this.activeWork=new Map();this.completed=new Map();this.pendingRequests=new Map();this.generation=0;this.resuming=null;this.checking=false;
  const oldRef=String(config.SUPABASE_URL||'').replace(/^https:\/\//,'').split('.')[0];
  this.legacyStorageKey=oldRef?'sb-'+oldRef+'-auth-token':null;
  this.storageKey=config.GITHUB_PREVIEW?'sverka-github-preview:'+this.store:this.legacyStorageKey||'sverka-github-session:'+this.store;
  this.auth={storageKey:this.storageKey,getSession:()=>this.getSession(),signInWithPassword:o=>this.signIn(o),signOut:()=>this.signOut(),onAuthStateChange:fn=>({data:{subscription:{unsubscribe:this.session.onChange((event,info)=>fn(event,info?{user:info.user,access_token:'github:'+info.actor}:null))}}})};
  this.functions={invoke:(name,{body})=>name==='staff-admin'?this.run({type:'admin',input:clone(body)}).then(data=>({data:body.action==='update'&&body.password&&body.user_id===this.session.info()?.user?.id?{...data,reauthRequired:true}:data,error:null})).catch(error=>({data:null,error:human(error)})):Promise.resolve({data:null,error:human(P.error('ACCESS_DENIED'))})};
  if(!anon){
   setInterval(()=>this.monitor(),6000);window.addEventListener('online',()=>this.monitor());
   window.addEventListener('storage',event=>{
    if(event.key!==this.storageKey)return;
    let saved;try{saved=JSON.parse(event.newValue);}catch{}
    if(this.session.current&&saved?.user?.id===this.session.info()?.user?.id&&saved?.sealed?.actor===this.session.current.profile.id)return;
    this.generation++;this.resuming=null;this.importing=null;this.session.signOut();this.transport.token=null;this.worker?.terminate();this.worker=null;
    for(const job of this.pendingRequests.values())job.reject(P.error('SESSION_CHANGED'));this.pendingRequests.clear();this.status('');
   });
  }
 }
 from(table){return new Query(this,{type:'table',table,action:'select'});}
 rpc(name,args={}){return new Query(this,{type:'rpc',name,args:clone(args)});}
 checkAuth(generation,current){
  if(generation!==this.generation||(current&&this.session.current!==current))throw P.error('SESSION_CHANGED');
 }
 async configure(generation=this.generation){
  const c=this.session.require(),audience=c.profile.id+'_transport',head=await this.transport.head();
  const e=await this.transport.read('data/v1/views/'+audience+'.enc',head);
  const context={format:'sverka.github.key.v1',store:this.store,audience,revision:1};
  if(Object.keys(context).some(k=>e[k]!==context[k])||e.alg!=='AES-256-GCM')throw P.error('INVALID_TRANSPORT');
  const t=await P.openKey({v:1,iv:e.iv,data:e.ciphertext},c.profile.readKey,context);
  this.checkAuth(generation,c);
  if(!t.brokerPublicKey)throw P.error('INBOX_NOT_CONFIGURED');
  this.transport.token=t.queueToken||null;this.brokerPublicKey=t.brokerPublicKey;
 }
 async persist(generation=this.generation){
  const info=this.session.info(),c=this.session.require();
  const sealed=await this.storage.sealSession(c.profile);
  this.checkAuth(generation,c);
  const record={format:'sverka.github.session.v1',user:info.user,sealed,expiresAt:null};
  const old=localStorage.getItem(this.storageKey);
  if(old){try{if(JSON.parse(old).format!==record.format&&!localStorage.getItem(this.storageKey+':supabase-before-github'))localStorage.setItem(this.storageKey+':supabase-before-github',old);}catch{}}
  localStorage.setItem(this.storageKey,JSON.stringify(record));
 }
 async signIn({email,password}){
  const generation=++this.generation;this.resuming=null;
  try{
   await this.session.signIn(email,password);this.checkAuth(generation);await this.configure(generation);this.checkAuth(generation);await this.persist(generation);this.checkAuth(generation);this.monitor();
   return {data:{session:this.publicSession()},error:null};
  }catch(e){if(generation===this.generation)this.session.signOut();const error=human(e);if(['PROFILE_UNLOCK_FAILED','LOGIN_NOT_FOUND'].includes(e.code))error.code='invalid_credentials';return {data:{session:null},error};}
 }
 publicSession(){const info=this.session.info();return info?{user:info.user,access_token:'github:'+info.actor}:null;}
 async getSession(){
  if(this.publicSession())return {data:{session:this.publicSession()},error:null};
  if(this.anon)return {data:{session:null},error:null};
  if(this.resuming)return this.resuming;
  const generation=this.generation;
  const task=(async()=>{
   try{
    const text=localStorage.getItem(this.storageKey)||(this.config.GITHUB_PREVIEW&&this.legacyStorageKey?localStorage.getItem(this.legacyStorageKey):null);if(!text)return {data:{session:null},error:null};
    const saved=JSON.parse(text);
    if(saved.format==='sverka.github.session.v1'){
     // Прежний срок 14 дней больше не завершает вход: актуальные права проверяет resume.
     const profile=await this.storage.openSession(saved.sealed);this.checkAuth(generation);await this.session.resume(profile);this.checkAuth(generation);
     if(this.session.info()?.user?.id!==saved.user?.id)throw P.error('SESSION_CHANGED');
    }else if(saved.refresh_token&&saved.user?.id){
     await this.session.access('refresh',saved.refresh_token);this.checkAuth(generation);
     if(this.session.info()?.user?.id!==saved.user.id)throw P.error('SESSION_CHANGED');
    }else return {data:{session:null},error:null};
    this.checkAuth(generation);await this.configure(generation);this.checkAuth(generation);await this.persist(generation);this.checkAuth(generation);this.monitor();return {data:{session:this.publicSession()},error:null};
   }catch(e){
    // Временный сбой настройки не равен ручному выходу: иначе экран сбросит
    // владельца и перестанет повторять восстановление сохранённого входа.
    // Незавершённый сеанс и ключи закрываются и при таком сбое.
    if(generation===this.generation)this.session.signOut({notify:!root.SverkaGitSession?.isTemporaryReadError?.(e)});
    return {data:{session:null},error:human(e)};
   }
  })();this.resuming=task;
  try{return await task;}finally{if(this.resuming===task)this.resuming=null;}
 }
 async signOut(){
  const current=this.session.current;this.generation++;this.resuming=null;this.importing=null;localStorage.removeItem(this.storageKey);this.session.signOut();this.transport.token=null;
  this.worker?.terminate();this.worker=null;for(const value of this.pendingRequests.values())value.reject(P.error('SESSION_CHANGED'));this.pendingRequests.clear();
  this.status('');if(current)await this.storage.remove('keys',current.profile.id).catch(()=>{});return {error:null};
 }
 async ensure(){
  if(!this.session.info()){const result=await this.getSession();if(result.error)throw result.error;}
  return this.session.require();
 }
 async link(kind,token){
  if(!this.linkIdentity||this.linkIdentity.kind!==kind||this.linkIdentity.token!==token||!this.session.info()){
   await this.session.access(kind,token);await this.configure();this.linkIdentity={kind,token};
  }
 }
 run(operation,options={}){
  if(options.signal?.aborted)return Promise.reject(aborted());
  return waitForSignal(this.perform(operation,options),options.signal);
 }
 async perform(operation,{signal,owner=null,authorization,background=false}={}){
  if(operation.type==='rpc'&&['get_rep_data','confirm_receipt','get_payout_schedule'].includes(operation.name))await this.link(operation.name==='get_payout_schedule'?'shared':'link',operation.args?.p_token);
  else await this.ensure();
  // Пока восстанавливался вход, ожидание могло закончиться до создания команды.
  if(signal?.aborted)throw aborted();
  const current=this.session.require();
  if(owner&&current.identity.user?.id!==owner||authorization&&authorization!=='Bearer github:'+current.profile.id)throw P.error('SESSION_CHANGED');
  const read=operation.type==='table'&&operation.action==='select'||operation.type==='rpc'&&(readonly.has(operation.name)||['app_bootstrap','my_rep_data','get_rep_data','get_payout_schedule'].includes(operation.name)||operation.name==='shared_link_token'&&!operation.args.p_reset);
  if(read){
   if(signal?.aborted)throw new DOMException('Aborted','AbortError');
   const result=await this.read(operation);if(this.session.require()!==current)throw P.error('SESSION_CHANGED');if(signal?.aborted)throw new DOMException('Aborted','AbortError');return result;
  }
  if(background&&!(operation.type==='table'&&['orders','payouts'].includes(operation.table)&&['insert','update'].includes(operation.action)&&!Object.hasOwn(operation.row||{},'status')))throw P.error('INVALID_OPERATION');
  return this.mutate(operation,current,{background});
 }
 async read(operation){
  const c=this.session.require();
  if(operation.type==='rpc'&&['app_bootstrap','my_rep_data','get_rep_data','get_payout_schedule'].includes(operation.name)){const data=await this.session.refresh();this.scheduleCompletedCleanup();return data;}
  if(operation.type==='rpc'&&operation.name==='shared_link_token')return (await this.session.refresh()).github?.sharedLinkToken||null;
  if(operation.type==='rpc'&&Object.keys(operation.args||{}).length===0&&['summary_stats','open_invoices','get_debt_check'].includes(operation.name)){
   const bootstrap=await this.session.refresh(),cached=bootstrap.github;
   const field={summary_stats:'summary',open_invoices:'openInvoices',get_debt_check:'debtChecks'}[operation.name];
   if(cached&&Object.hasOwn(cached,field)&&(operation.name!=='summary_stats'||cached.asOf===new Date().toISOString().slice(0,10)))return cached[field];
  }
  if(operation.type==='table'){
   let rows=await this.session.table(operation.table);
   const value=(v,c)=>v!==null&&/(?:_at$|^at$)/.test(c)?Date.parse(v):v;
   for(const f of operation.filters||[])rows=rows.filter(row=>{
    const a=value(row[f.column],f.column),b=value(f.value,f.column);
    if(f.op==='is')return row[f.column]===f.value;if(a===null||a===undefined||b===null)return false;
    return {eq:()=>a===b,neq:()=>a!==b,gt:()=>a>b,gte:()=>a>=b,lt:()=>a<b,lte:()=>a<=b,in:()=>f.value.includes(row[f.column])}[f.op]?.()||false;
   });
   if(operation.order?.length)rows.sort((a,b)=>{for(const o of operation.order){const x=value(a[o.column],o.column),y=value(b[o.column],o.column),n=x===y?0:x==null?1:y==null?-1:x<y?-1:1;if(n)return o.ascending===false?-n:n;}return 0;});
   rows=rows.slice(operation.offset||0,(operation.offset||0)+(operation.limit??1000));
   if(operation.columns&&operation.columns!=='*'){const columns=operation.columns.split(',').map(x=>x.trim());rows=rows.map(row=>Object.fromEntries(columns.map(k=>[k,row[k]])));}
   if(operation.single){if(rows.length!==1)throw P.error('PGRST116');return rows[0];}
   if(operation.maybeSingle){if(rows.length>1)throw P.error('PGRST116');return rows[0]||null;}
   return rows;
  }
  const names=[...new Set(['staff',...(deps[operation.name]||[])])];
  const snapshot=await this.session.snapshot(names,{raw:true,availableOnly:true});
  if(!this.worker){
   const url=new URL('assets/github/read-worker.mjs',document.baseURI);url.searchParams.set('v',this.config.CODE_VERSION||'local');
   this.worker=new Worker(url,{type:'module'});
   this.worker.onmessage=({data})=>{const job=this.pendingRequests.get(data.id);if(!job)return;this.pendingRequests.delete(data.id);data.error?job.reject(data.error):job.resolve(data.data);};
   const worker=this.worker;
   this.worker.onerror=()=>{if(this.worker!==worker)return;this.worker=null;for(const job of this.pendingRequests.values())job.reject(P.error('LOCAL_READ_FAILED'));this.pendingRequests.clear();worker.terminate();};
  }
  const id=crypto.randomUUID();return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{if(!this.pendingRequests.has(id))return;const worker=this.worker;this.worker=null;worker?.terminate();for(const job of this.pendingRequests.values())job.reject(P.error('LOCAL_READ_TIMEOUT'));this.pendingRequests.clear();},60000);
   this.pendingRequests.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
   try{this.worker.postMessage({id,snapshot,operation});}catch(error){this.pendingRequests.get(id).reject(error);this.pendingRequests.delete(id);}
  });
 }
 async documents(){
  const generation=this.generation,current=await this.ensure();this.checkAuth(generation,current);
  const docs=await this.session.table('docs');this.checkAuth(generation,current);return docs;
 }
 async queue({refresh=true}={}){const {current,queue}=await this.provider.binding({refresh});return {current,queue};}
 status(message,error=false){
  for(const [state,warning] of [[this.damagedRequests,human(P.error('LOCAL_REQUEST_DAMAGED')).message],[this.unrecordedRejections,'Отклонённая правка сохранена на устройстве, но журнал недоступен. Не очищайте данные сайта; проверьте «Сохранение изменений».']]){
   if(state&&state.generation===this.generation&&state.actor===this.session.current?.profile.id&&state.keys.size){if(!message?.includes(warning))message=message?message+' '+warning:warning;error=true;}
  }
  if(!message&&this.config.GITHUB_PREVIEW)message='Проверка переноса · просмотр данных, сохранение пока отключено';
  let bar=document.getElementById('github-status');if(!bar){bar=document.createElement('div');bar.id='github-status';bar.className='github-status';bar.setAttribute('role','status');document.body.append(bar);}
  bar.textContent=message;bar.classList.toggle('show',!!message);bar.classList.toggle('warn',error);
 }
 async wait(id,current){
  if(this.waits.has(id))return this.waits.get(id);
  const task=(async()=>{
   for(;;){
    if(this.session.current!==current)throw P.error('SESSION_CHANGED');
    let result;
    try{result=await this.provider.checkResult(id);}catch(e){
     // Повторять сетевой сбой, но не выдавать ошибку ключа или квитанции за обрыв связи.
     if(!root.SverkaGitSession?.isTemporaryReadError?.(e))throw e;
     this.status('Нет связи с общей базой. Изменение остаётся в очереди.',true);await pause(6000);continue;
    }
    if(result.status==='confirmed'||result.status==='rejected'){
     if(result.status==='rejected')throw Object.assign(P.error(result.result.error.code),{receipt:true});
     this.transport.latest=null;window.dispatchEvent(new Event('sverka-github-confirmed'));return result.result.data;
    }
    if(result.status==='needs_review')throw P.error('COMMAND_EXPIRED');
    this.status('Сохраняем в общую базу… Одобрение администратора не требуется.');
    try{await this.provider.dispatch(id);}catch(e){if(e.code!=='QUEUE_SEND_UNKNOWN'&&!/GITHUB_|fetch|network/i.test(e.code||e.message))throw e;}
    await pause(6000);
   }
  })();this.waits.set(id,task);
  try{return await task;}finally{this.waits.delete(id);}
 }
 async mutate(operation,current,{background=false,retain=false}={}){
  const generation=this.generation;this.checkAuth(generation,current);
  if(this.config.GITHUB_PREVIEW)throw P.error('PREVIEW_READ_ONLY');
  const fingerprint=await P.hash(operation),key='sverka-github-request:'+this.store+':'+current.profile.id+':'+fingerprint;
  this.checkAuth(generation,current);
  if(this.activeWork.has(key)){
   const result=await this.activeWork.get(key);
   this.checkAuth(generation,current);
   return result?._queued&&!background?this.mutate(operation,current,{retain}):result;
  }
  const execute=async()=>{
   this.checkAuth(generation,current);
   if(!this.transport.token)throw P.error('INBOX_NOT_CONFIGURED');
   let request;
   const context={format:'sverka-request-v1',store:this.store,actor:current.profile.id,key:fingerprint};
   const prior=localStorage.getItem(key);
   if(prior)request=await P.openKey(JSON.parse(prior),current.profile.readKey,context);
   else{
    const bytes=await uploadBytes(operation,{compress:current.bootstrap?.github?.uploadCompression==='gzip-v1'}),parts=[];
    if(bytes.length>7*1024*1024)throw P.error('COMMAND_TOO_LARGE');
    if(bytes.length>24000||new TextEncoder().encode(P.canonical(operation)).length>24000){
     const uploadId=crypto.randomUUID();
     for(let at=0;at<bytes.length;at+=15360)parts.push({type:'upload_part',uploadId,hash:fingerprint,index:parts.length,total:Math.ceil(bytes.length/15360),data:P.b64(bytes.slice(at,at+15360))});
     request={parts:[],final:null,operation:{type:'uploaded',uploadId,hash:fingerprint},done:0};
     const {queue}=await this.queue();for(const part of parts)request.parts.push(await queue.prepare(part));
    }else request={parts:[],final:null,operation,done:0};
    localStorage.setItem(key,JSON.stringify(await P.sealKey(request,current.profile.readKey,context)));
   }
   this.checkAuth(generation,current);
   request.uiId ||= crypto.randomUUID();request.createdAt ||= new Date().toISOString();request.label ||= this.operationLabel(operation);
   if(request.status==='rejected'){await this.clearRejected(key,request,current,generation);throw request.error;}
   const save=async()=>localStorage.setItem(key,JSON.stringify(await P.sealKey(request,current.profile.readKey,context)));
   if(retain)request.retain=true;
   return this.finishRequest(key,fingerprint,request,current,save,{background});
  };
  const work=navigator.locks?.request?navigator.locks.request(key,{mode:'exclusive'},execute):execute();this.activeWork.set(key,work);
  try{return await work;}finally{this.activeWork.delete(key);if(!this.activeWork.size)this.status('');}
 }
 async finishRequest(key,fingerprint,request,current,save,{background=false}={}){
  const generation=this.generation;this.checkAuth(generation,current);
  if(request.status==='confirmed'){if(!request.retain)this.completed.set(key,request.final);await this.recordOperation(request,'confirmed');return request.result;}
  request.uiId ||= crypto.randomUUID();request.createdAt ||= new Date().toISOString();
  await this.recordOperation(request,'pending');
  // Части публикуются заранее; бизнес-операция ожидает подтверждения каждой части.
  for(let i=request.done;i<request.parts.length;i++){this.checkAuth(generation,current);await this.provider.dispatch(request.parts[i]);}
  for(let i=request.done;i<request.parts.length;i++){
   await this.wait(request.parts[i],current);this.checkAuth(generation,current);request.done=i+1;await save();await this.recordOperation(request,'pending');
   try{await this.provider.acknowledge(request.parts[i]);}catch{}
  }
  this.checkAuth(generation,current);
  if(!request.final){request.final=(await this.provider.prepare(request.operation,{refresh:background!=='local'})).id;await save();}
  this.checkAuth(generation,current);
  // К этому моменту намерение и UUID уже сохранены на устройстве. Сеть и
  // очередь GitHub не держат кнопку; сервер по-прежнему проверит права при отправке.
  if(background==='local'){setTimeout(()=>{if(this.session.current===current)Promise.resolve(this.monitor()).catch(e=>this.status(human(e).message,true));},0);return {_queued:true,_local:true};}
  await this.provider.dispatch(request.final);this.checkAuth(generation,current);
  if(background)return {_queued:true};
  try{
   const result=await this.wait(request.final,current);this.checkAuth(generation,current);
   request.status='confirmed';request.result=result;await save();await this.recordOperation(request,'confirmed');if(!request.retain)this.completed.set(key,request.final);
   return result;
  }catch(e){if(e.receipt){request.status='rejected';request.error=human(e);await save();await this.clearRejected(key,request,current,generation);}throw e;}
 }
 async localRequest(key,fingerprint,current,generation=this.generation){
  try{
   const raw=localStorage.getItem(key);if(!raw){this.damagedRequests?.keys.delete(key);this.unrecordedRejections?.keys.delete(key);return null;}
   const request=await P.openKey(JSON.parse(raw),current.profile.readKey,{format:'sverka-request-v1',store:this.store,actor:current.profile.id,key:fingerprint});
   this.checkAuth(generation,current);
   if(!request||typeof request!=='object'||Array.isArray(request))throw P.error('INVALID_LOCAL_REQUEST');
   if(this.damagedRequests&&this.damagedRequests.generation===generation&&this.damagedRequests.actor===current.profile.id)this.damagedRequests.keys.delete(key);
   return request;
  }catch(e){
   // Смена входа отменяет чтение; повреждение одной записи не блокирует все остальные.
   this.checkAuth(generation,current);
   if(!this.damagedRequests||this.damagedRequests.generation!==generation||this.damagedRequests.actor!==current.profile.id)this.damagedRequests={generation,actor:current.profile.id,keys:new Set()};
   this.damagedRequests.keys.add(key);this.status(human(P.error('LOCAL_REQUEST_DAMAGED')).message,true);return null;
  }
 }
 async optimisticWrites(){
  const generation=this.generation,current=await this.ensure(),out=[],prefix='sverka-github-request:'+this.store+':'+current.profile.id+':';
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;const fingerprint=key.slice(prefix.length),raw=localStorage.getItem(key);if(!raw)continue;
   const request=await this.localRequest(key,fingerprint,current,generation);if(!request)continue;
   const op=request.operation;if(request.status==='confirmed'||request.status==='rejected'||!request.final||!op||op.type!=='table'||!['orders','payouts'].includes(op.table)||!['insert','update'].includes(op.action)||Object.hasOwn(op.row||{},'status'))continue;
   const id=op.action==='insert'?op.row?.id:op.filters?.find(f=>f.column==='id'&&f.op==='eq')?.value;if(!id||!op.row)continue;out.push({table:op.table,op:op.action,id,row:clone(op.row)});
  }return out;
 }
 async reconcileMany(reps){
  try{const generation=this.generation,operation={type:'reconcile_many',reps:clone(reps)},current=await this.ensure();this.checkAuth(generation,current);return {data:await this.mutate(operation,current),error:null};}catch(e){return {data:null,error:human(e)};}
 }
 async importFlow(){
  const generation=this.generation,current=await this.ensure();this.checkAuth(generation,current);
  if(this.config.GITHUB_PREVIEW)throw P.error('PREVIEW_READ_ONLY');
  if(current.bootstrap?.me?.role!=='admin')throw P.error('ACCESS_DENIED');
  const flow=new root.SverkaGitImportBatch.Flow({storage:this.storage,store:this.store,profile:current.profile,
   execute:async op=>{this.checkAuth(generation,current);return this.mutate(op,current,{retain:true});},
   acknowledge:async op=>{
    this.checkAuth(generation,current);const fingerprint=await P.hash(op),key='sverka-github-request:'+this.store+':'+current.profile.id+':'+fingerprint,raw=localStorage.getItem(key);if(!raw)return;
    const request=await P.openKey(JSON.parse(raw),current.profile.readKey,{format:'sverka-request-v1',store:this.store,actor:current.profile.id,key:fingerprint});
    if(request.status!=='confirmed')throw P.error('COMMAND_NOT_FINISHED');
    await this.provider.acknowledge(request.final);this.checkAuth(generation,current);localStorage.removeItem(key);this.completed.delete(key);
   }});return flow;
 }
 async pendingImport(){return (await this.importFlow()).summary();}
 async importDocuments(input,{progress=()=>{}}={}){
  const generation=this.generation,current=await this.ensure();this.checkAuth(generation,current);
  const flow=await this.importFlow();await flow.create(input,{maxBytes:typeof CompressionStream==='function'?6*1024*1024:2*1024*1024});this.checkAuth(generation,current);return this.resumeImport({progress});
 }
 async resumeImport({progress=()=>{}}={}){
  if(this.importing)return this.importing;
  const flow=await this.importFlow(),task=flow.run(job=>{progress(job);window.dispatchEvent(new Event('sverka-import-progress'));});this.importing=task;
  try{return await task;}finally{if(this.importing===task)this.importing=null;}
 }
 async workspace(input){
  try{const generation=this.generation,operation={type:'workspace',input:JSON.parse(JSON.stringify(input))},current=await this.ensure();this.checkAuth(generation,current);return {data:await this.mutate(operation,current),error:null};}catch(e){return {data:null,error:human(e)};}
 }
 async clearRejected(key,request,current=this.session.current,generation=this.generation){
  this.checkAuth(generation,current);
  if(request.status!=='rejected')throw P.error('COMMAND_NOT_FINISHED');
  // Сначала надёжный журнал. При его отказе исходная шифрованная правка
  // остаётся на устройстве; монитор повторит запись журнала, а не само действие.
  const recorded=await this.recordOperation(request,'rejected');this.checkAuth(generation,current);
  if(!recorded){
   if(!this.unrecordedRejections||this.unrecordedRejections.generation!==generation||this.unrecordedRejections.actor!==current.profile.id)this.unrecordedRejections={generation,actor:current.profile.id,keys:new Set()};
   this.unrecordedRejections.keys.add(key);this.status('',true);return false;
  }
  try{await this.provider.acknowledge(request.final);}catch{}
  this.checkAuth(generation,current);localStorage.removeItem(key);this.unrecordedRejections?.keys.delete(key);return true;
 }
 scheduleCompletedCleanup(){
  if(!this.completed?.size||this.cleanupTimer||this.cleanupWork)return;
  const current=this.session.current,generation=this.generation;
  this.cleanupTimer=setTimeout(()=>{
   this.cleanupTimer=null;if(this.generation!==generation||this.session.current!==current)return;
   this.cleanCompleted().catch(()=>{}); // Неудача оставляет исходные запросы для следующего прохода.
  },0);
 }
 async cleanCompleted(){
  if(this.cleanupWork)return this.cleanupWork;
  const current=this.session.current,generation=this.generation;if(!current)return;
  const prefix='sverka-github-request:'+this.store+':'+current.profile.id+':';
  const work=(async()=>{
   for(const [key,id] of [...this.completed].filter(([key])=>key.startsWith(prefix)).slice(0,4)){
    this.checkAuth(generation,current);
    try{await this.provider.acknowledge(id);}catch(e){
     this.checkAuth(generation,current);
     if(e.code!=='PENDING_NOT_FOUND'){
      // Неудачные элементы ждут следующего прохода, не заслоняя остальные.
      if(this.completed.get(key)===id){this.completed.delete(key);this.completed.set(key,id);}continue;
     }
    }
    this.checkAuth(generation,current);localStorage.removeItem(key);this.completed.delete(key);
   }
  })();this.cleanupWork=work;
  try{return await work;}finally{if(this.cleanupWork===work)this.cleanupWork=null;}
 }
 operationLabel(operation){
  if(operation?.type==='import_docs_batch')return 'Импорт документов';
  if(operation?.type==='admin')return 'Изменение учётной записи';
  if(operation?.type==='workspace')return ({comment:'Комментарий',file:'Прикрепление файла',remove:'Удаление вложения'})[operation.input?.action]||'Изменение записи';
  if(operation?.type==='rpc')return ({set_payout_paid:'Подтверждение выдачи денег',confirm_receipt:'Подтверждение получения',my_confirm_receipt:'Подтверждение получения',import_docs:'Импорт документов',import_reps:'Импорт представителей',finish_import:'Завершение импорта',start_debt_check:'Новая сверка',review_debt_item:'Проверка накладной',confirm_debt_supplier:'Подтверждение сверки',update_debt_check:'Изменение сверки'})[operation.name]||'Сохранение изменений';
  const name={orders:'заказа',payouts:'выплаты',reps:'представителя',stores:'магазина'}[operation?.table]||'записи';
  return (({insert:'Добавление ',update:'Изменение ',delete:'Удаление ',upsert:'Обновление '})[operation?.action]||'Сохранение ')+name;
 }
 async recordOperation(request,status){
  const store=window.App?.privateStore;if(!store||!this.session.info())return false;
  const current=this.session.current,generation=this.generation;
  const work=async()=>{
   this.checkAuth(generation,current);
   const list=await store.get('operations')||[];
   this.checkAuth(generation,current);
   const id=request.uiId||request.final;if(!id)return false;
   const old=list.find(x=>x.id===id),operation=request.operation;
   // Учётные данные, содержимое файлов и большие импорты в журнал не дублируются.
   const retry=!!operation&&status==='rejected'&&operation?.type!=='admin'&&operation?.type!=='uploaded'&&!(operation?.type==='workspace'&&operation.input?.action==='file')&&!['40001','ACCESS_DENIED','SESSION_CHANGED','COMMAND_EXPIRED'].includes(request.error?.code)&&P.canonical(operation).length<16000;
   const item={id,createdAt:request.createdAt||old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString(),label:request.label||old?.label||this.operationLabel(operation),status,error:request.error?.message||null,done:request.done||0,total:request.parts?.length||0,record:operation?.type==='table'?{table:operation.table,id:operation.row?.id||operation.filters?.find(f=>f.column==='id')?.value}:old?.record||null,...(retry?{retryOperation:operation}:{})};
   await store.set('operations',[item,...list.filter(x=>x.id!==id)].slice(0,100));
   this.checkAuth(generation,current);window.dispatchEvent(new Event('sverka-operations-changed'));return true;
  };
  const run=()=>{const next=(this.journalWork||Promise.resolve()).catch(()=>{}).then(work);this.journalWork=next;return next;};
  try{return navigator.locks?.request?await navigator.locks.request('sverka-operations:'+this.store+':'+current.identity?.user?.id,run):await run();}catch{return false;}
 }
 async operations(){
  await this.ensure();const current=this.session.current,list=await window.App?.privateStore?.get('operations').catch(()=>[])||[],prefix='sverka-github-request:'+this.store+':'+current.profile.id+':';
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;
   try{const fingerprint=key.slice(prefix.length),r=await P.openKey(JSON.parse(localStorage.getItem(key)),current.profile.readKey,{format:'sverka-request-v1',store:this.store,actor:current.profile.id,key:fingerprint});this.checkAuth(this.generation,current);const id=r.uiId||r.final||fingerprint;if(list.some(x=>x.id===id))continue;list.push({id,label:r.label||this.operationLabel(r.operation),status:r.status||'pending',createdAt:r.createdAt||new Date().toISOString(),done:r.done||0,total:r.parts?.length||0,error:r.error?.message||null});}catch{}
  }
  return list.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 }
 async retryOperation(id){
  const generation=this.generation,current=await this.ensure();this.checkAuth(generation,current);
  const list=await this.operations();this.checkAuth(generation,current);const item=list.find(x=>x.id===id);if(!item||item.status!=='rejected'||!item.retryOperation)throw P.error('COMMAND_NOT_FINISHED');
  return this.mutate(item.retryOperation,current);
 }
 async monitor(){
  if(this.checking||!this.session.info()||!navigator.onLine)return;
  this.checking=true;
  try{
   // Просмотр локальной очереди не требует перечитывать общую базу. Перед
   // отправкой Provider всё равно заново проверит актуальные права.
   const generation=this.generation,current=this.session.current,{queue}=await this.queue({refresh:false});
   const prefix='sverka-github-request:'+this.store+':'+current.profile.id+':';
   for(let i=0;i<localStorage.length;i++){
    if(this.activeWork.size>=4)break;
    const key=localStorage.key(i);if(!key?.startsWith(prefix)||this.activeWork.has(key))continue;
    const fingerprint=key.slice(prefix.length),context={format:'sverka-request-v1',store:this.store,actor:current.profile.id,key:fingerprint};
    const request=await this.localRequest(key,fingerprint,current,generation);if(!request)continue;
    if(request.status==='confirmed'){if(!request.retain)this.completed.set(key,request.final);continue;}
    this.checkAuth(generation,current);
    if(request.status==='rejected'){this.status(request.error.message,true);if(await this.clearRejected(key,request,current,generation))i--;continue;}
    const save=async()=>localStorage.setItem(key,JSON.stringify(await P.sealKey(request,current.profile.readKey,context)));
    const work=this.finishRequest(key,fingerprint,request,current,save);this.activeWork.set(key,work);
    work.then(()=>{if(this.session.current===current&&this.activeWork.size<=1)this.status('');}).catch(e=>{if(this.session.current===current)this.status(human(e).message,true);}).finally(()=>{this.activeWork.delete(key);window.dispatchEvent(new Event('sverka-github-confirmed'));});
   }
   for(const item of queue.list()){
    if(this.waits.has(item.id))continue;
    const result=await queue.check(item.id,{retain:true});
    if(['confirmed','rejected'].includes(result.status)){
     // Отдельный монитор не удаляет квитанцию: её ещё может ждать форма или задание.
     window.dispatchEvent(new Event('sverka-github-confirmed'));
     if(result.status==='rejected')this.status(human(result.result.error).message,true);
    }else if(!this.activeWork.size)this.status(item.status==='needs_review'?'Проверьте неподтверждённые запросы перед повтором.':'Идёт сохранение в общую базу.');
   }
   if(this.session.current!==current)return;
   this.scheduleCompletedCleanup();
   if(!this.activeWork.size&&!this.importing&&current.bootstrap?.me?.role==='admin'&&root.SverkaGitImportBatch){
    const summary=await this.pendingImport();if(summary?.status==='pending')this.resumeImport().catch(e=>this.status(human(e).message,true));
   }
  }catch{}finally{this.checking=false;}
 }
}
root.SverkaGitClient={Client,Query,human,uploadBytes};
})(typeof window==='object'?window:globalThis);
