// Новая страница с прежним шифротекстом и настоящим IndexedDB/WebCrypto; данные вымышлены.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {IDBFactory}=require('fake-indexeddb'),{randomUUID,randomBytes,webcrypto}=require('node:crypto');
const S=require('../assets/github/store.cjs');
const P=require('../assets/github/protocol.js');
async function fixture({withTable=false,withQueue=false}={}){
 const store='persistent_fixture',id=randomUUID(),profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};
 const broker=withQueue?await P.brokerKeys():null;
 if(withQueue)Object.assign(profile,await P.identity());
 const me={user_id:id,active:true,role:'admin'},values=new Map(),indexedDB=new IDBFactory();
 const backend={files:new Map(),head:'a'.repeat(40),offline:false,reads:[]},clock={value:Date.now()};
 async function publish(revoked=false){
  backend.head=revoked?'b'.repeat(40):'a'.repeat(40);
  const tables={},chunks={};
  if(withTable&&!revoked){
   tables.orders=Array.from({length:16},(_,i)=>'orders_'+i);for(const id of tables.orders)chunks[id]={empty:true,hash:'fixture'};
   const audience=profile.id+'_orders_0',path='data/v1/views/'+audience+'.enc';chunks.orders_0={path,audience,revision:1,hash:'fixture-orders'};
   backend.files.set(path,await S.sealKey(['{"id":"fixture-order","amount":"12345.67"}'],profile.readKey,{store,audience,revision:1}));
  }
  backend.files.set('data/v1/views/'+profile.id+'.enc',await S.sealKey({actor:profile.id,epoch:1,revoked,identity:revoked?null:{kind:'staff',user:{id}},bootstrap:revoked?null:{me},tables,chunks},profile.readKey,{store,audience:profile.id,revision:revoked?2:1}));
 }
 await publish();
 const audience=profile.id+'_transport';backend.files.set('data/v1/views/'+audience+'.enc',await S.sealKey({brokerPublicKey:broker?.publicKey||'fixture-broker',queueToken:'fixture-transport'},profile.readKey,{store,audience,revision:1}));
 function page(){
  const context=vm.createContext({crypto:webcrypto,indexedDB,TextEncoder,TextDecoder,Buffer,clock,backend,structuredClone,console,navigator:{onLine:true},setTimeout,clearTimeout,setInterval:()=>0});
  vm.runInContext(`window=globalThis;addEventListener=()=>{};const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[clock.value]));}static now(){return clock.value;}};`,context);
  context.localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  for(const name of ['protocol.js','vault.js','access.js','reader.js','session.js','storage.js','queue.js','provider.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',name),'utf8'),context);
  vm.runInContext(`SverkaGitTransport={Transport:class{async head(){if(backend.offline)throw TypeError('Failed to fetch');return backend.head;}async read(p){if(backend.offline)throw TypeError('Failed to fetch');backend.reads.push(p);return structuredClone(backend.files.get(p));}}};`,context);
  context.config={GITHUB_STORE:store,GITHUB_REPO:'fixture/repository'};
  context.serializedProfile=JSON.stringify(profile);
  const client=vm.runInContext('new SverkaGitClient.Client(config)',context);client.monitor=()=>{};client.status=()=>{};client.fixtureProfile=vm.runInContext('JSON.parse(serializedProfile)',context);client.fixtureOperation=vm.runInContext('({type:"fixture_only"})',context);
  return client;
 }
 async function signedIn(){const client=page();await client.session.resume(client.fixtureProfile);await client.configure();await client.persist();return client;}
 return {page,signedIn,values,profile,id,backend,clock,publish,store,broker};
}
test('Настоящий клиент помнит вход на новой странице после длительного перерыва, пароль и ключи открыто не сохраняются',async()=>{
 const f=await fixture(),a=await f.signedIn(),key=a.auth.storageKey;
 assert.equal(a.session.lifetimeMs,null);assert.equal(JSON.parse(f.values.get(key)).expiresAt,null);
 assert.ok(!f.values.get(key).includes(f.profile.readKey));
 f.clock.value+=10*365*86400000;assert.equal(a.session.info()?.user.id,f.id);
 const old=JSON.parse(f.values.get(key));old.expiresAt=1;f.values.set(key,JSON.stringify(old));
 const b=f.page(),result=await b.auth.getSession();assert.equal(result.error,null);assert.equal(result.data.session?.user.id,f.id);
 assert.equal(b.session.lifetimeMs,null);assert.equal(JSON.parse(f.values.get(key)).expiresAt,null);
 a.session.signOut();b.session.signOut();
});
test('Обрыв сети сохраняет вход настоящего клиента, отзыв доступа закрывает его',async()=>{
 const f=await fixture(),client=await f.signedIn(),events=[];client.auth.onAuthStateChange(e=>events.push(e));
 f.backend.offline=true;const failed=await client.rpc('app_bootstrap');assert.equal(failed.error?.retryable,true);assert.equal(client.session.info()?.user.id,f.id);assert.equal(events.length,0);
 f.backend.offline=false;const recovered=await client.rpc('app_bootstrap');assert.equal(recovered.error,null);assert.equal(recovered.data.me.user_id,f.id);
 await f.publish(true);const denied=await client.rpc('app_bootstrap');assert.equal(denied.error?.code,'ACCESS_DENIED');assert.equal(client.session.info(),null);assert.deepEqual(events,['SIGNED_OUT']);
 const fresh=await f.page().auth.getSession();assert.equal(fresh.data.session,null);assert.equal(fresh.error?.code,'ACCESS_DENIED');
});
test('Ручной выход удаляет запомненный вход и ключ: новая страница не восстанавливает его даже из старой записи',async()=>{
 const f=await fixture(),client=await f.signedIn(),key=client.auth.storageKey,saved=f.values.get(key);
 await client.auth.signOut();assert.equal(f.values.get(key),undefined);assert.equal((await f.page().auth.getSession()).data.session,null);
 f.values.set(key,saved);const restored=await f.page().auth.getSession();assert.equal(restored.data.session,null);assert.equal(restored.error?.code,'SESSION_REQUIRED');
});
test('Обрезанный ответ обоих маршрутов сохраняет вход и восстанавливается следующим чтением',async()=>{
 const f=await fixture(),client=await f.signedIn(),events=[],saved=f.values.get(client.auth.storageKey),read=client.transport.read.bind(client.transport);
 client.auth.onAuthStateChange(e=>events.push(e));f.backend.head='c'.repeat(40);
 client.transport.read=async()=>{throw Object.assign(Error('READ_UNAVAILABLE'),{code:'READ_UNAVAILABLE'});};
 const failed=await client.rpc('app_bootstrap');assert.equal(failed.error?.retryable,true);
 assert.equal(client.session.info()?.user.id,f.id);assert.equal(f.values.get(client.auth.storageKey),saved);assert.deepEqual(events,[]);
 client.transport.read=read;const recovered=await client.rpc('app_bootstrap');
 assert.equal(recovered.error,null);assert.equal(recovered.data.me.user_id,f.id);assert.deepEqual(events,[]);
});
test('Настоящий клиент на новой странице использует зашифрованные части IndexedDB при новом SHA',async()=>{
 const f=await fixture({withTable:true}),a=await f.signedIn();
 const first=await a.from('orders').select();assert.equal(first.error,null);assert.equal(first.data[0].amount,'12345.67');
 f.backend.head='c'.repeat(40);const b=f.page();assert.equal((await b.auth.getSession()).error,null);
 const next=await b.from('orders').select();assert.equal(next.error,null);assert.equal(next.data[0].amount,'12345.67');
 assert.equal(f.backend.reads.filter(p=>p.endsWith('_orders_0.enc')).length,1);
 a.session.signOut();b.session.signOut();
});
test('Монитор во время восстановления входа не запоминает очередь без ключа шифрования',async()=>{
 const f=await fixture({withQueue:true}),a=await f.signedIn(),b=f.page();
 let entered,release;
 const started=new Promise(resolve=>entered=resolve),blocked=new Promise(resolve=>release=resolve),read=b.transport.read.bind(b.transport);
 b.transport.read=async p=>{if(p.endsWith('_transport.enc')){entered();await blocked;}return read(p);};
 const restoring=b.auth.getSession();
 try{
  await started;
  // Таймер монитора может сработать после чтения профиля, пока ключ очереди ещё загружается.
  await b.constructor.prototype.monitor.call(b);
  release();
  assert.equal((await restoring).error,null);
  const prepared=await b.provider.prepare(b.fixtureOperation),{queue}=await b.queue({refresh:false});
  const signed=await P.unpack(JSON.parse(JSON.stringify(queue.load(prepared.id).envelope)),f.broker.privateKey,f.store);
  assert.equal(signed.body.operation.type,'fixture_only');
  assert.equal(signed.body.actor,f.profile.id);
 }finally{release();await restoring;a.session.signOut();b.session.signOut();}
});
test('Временный отказ настройки очереди на новой странице не сообщает о ручном выходе и позволяет повторить восстановление',async()=>{
 const f=await fixture(),a=await f.signedIn(),b=f.page(),events=[],saved=f.values.get(a.auth.storageKey),read=b.transport.read.bind(b.transport);
 b.auth.onAuthStateChange(e=>events.push(e));
 b.transport.read=async p=>{if(p.endsWith('_transport.enc'))throw Object.assign(Error('GITHUB_503'),{code:'GITHUB_503'});return read(p);};
 try{
  const failed=await b.auth.getSession();assert.equal(failed.error?.retryable,true);assert.equal(failed.data.session,null);assert.equal(b.session.info(),null);
  assert.equal(f.values.get(a.auth.storageKey),saved);assert.ok(!events.includes('SIGNED_OUT'),'Сетевой сбой не должен выключать автоматическое восстановление экрана');
  b.transport.read=read;const recovered=await b.auth.getSession();assert.equal(recovered.error,null);assert.equal(recovered.data.session?.user.id,f.id);
 }finally{a.session.signOut();b.session.signOut();}
});
test('Настоящий отказ доступа при настройке новой страницы по-прежнему закрывает её сеанс',async()=>{
 const f=await fixture(),a=await f.signedIn(),b=f.page(),events=[],read=b.transport.read.bind(b.transport);
 b.auth.onAuthStateChange(e=>events.push(e));
 b.transport.read=async p=>{if(p.endsWith('_transport.enc'))throw Object.assign(Error('ACCESS_DENIED'),{code:'ACCESS_DENIED'});return read(p);};
 try{
  const failed=await b.auth.getSession();assert.equal(failed.error?.code,'ACCESS_DENIED');assert.equal(failed.data.session,null);assert.equal(b.session.info(),null);
  assert.ok(events.includes('SIGNED_OUT'));assert.equal(b.publicSession(),null);
 }finally{a.session.signOut();b.session.signOut();}
});
test('Две вкладки одновременно запоминают вход одним ключом без потери первой копии',async()=>{
 const f=await fixture(),a=f.page(),b=f.page();
 const [first,second]=await Promise.all([a.storage.sealSession(a.fixtureProfile),b.storage.sealSession(b.fixtureProfile)]);
 assert.equal((await a.storage.openSession(first)).id,f.profile.id);
 assert.equal((await b.storage.openSession(second)).id,f.profile.id);
 // Оба конверта доступны из одной новой вкладки; ключ не был заменён.
 const next=f.page();assert.equal((await next.storage.openSession(first)).id,f.profile.id);assert.equal((await next.storage.openSession(second)).id,f.profile.id);
});
