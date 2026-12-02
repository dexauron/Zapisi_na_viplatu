// Новая страница с прежним шифротекстом и настоящим IndexedDB/WebCrypto; данные вымышлены.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {IDBFactory}=require('fake-indexeddb'),{randomUUID,randomBytes,webcrypto}=require('node:crypto');
const S=require('../assets/github/store.cjs');
async function fixture(){
 const store='persistent_fixture',id=randomUUID(),profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};
 const me={user_id:id,active:true,role:'admin'},values=new Map(),indexedDB=new IDBFactory();
 const backend={files:new Map(),head:'a'.repeat(40),offline:false},clock={value:Date.now()};
 async function publish(revoked=false){
  backend.head=revoked?'b'.repeat(40):'a'.repeat(40);
  backend.files.set('data/v1/views/'+profile.id+'.enc',await S.sealKey({actor:profile.id,epoch:1,revoked,identity:revoked?null:{kind:'staff',user:{id}},bootstrap:revoked?null:{me},tables:{},chunks:{}},profile.readKey,{store,audience:profile.id,revision:revoked?2:1}));
 }
 await publish();
 const audience=profile.id+'_transport';backend.files.set('data/v1/views/'+audience+'.enc',await S.sealKey({brokerPublicKey:'fixture-broker',queueToken:'fixture-transport'},profile.readKey,{store,audience,revision:1}));
 function page(){
  const context=vm.createContext({crypto:webcrypto,indexedDB,TextEncoder,TextDecoder,Buffer,clock,backend,structuredClone,console,setInterval:()=>0});
  vm.runInContext(`window=globalThis;addEventListener=()=>{};const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[clock.value]));}static now(){return clock.value;}};`,context);
  context.localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  for(const name of ['protocol.js','vault.js','access.js','reader.js','session.js','storage.js','provider.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',name),'utf8'),context);
  vm.runInContext(`SverkaGitTransport={Transport:class{async head(){if(backend.offline)throw TypeError('Failed to fetch');return backend.head;}async read(p){if(backend.offline)throw TypeError('Failed to fetch');return structuredClone(backend.files.get(p));}}};`,context);
  context.config={GITHUB_STORE:store,GITHUB_REPO:'fixture/repository'};
  context.serializedProfile=JSON.stringify(profile);
  const client=vm.runInContext('new SverkaGitClient.Client(config)',context);client.monitor=()=>{};client.status=()=>{};client.fixtureProfile=vm.runInContext('JSON.parse(serializedProfile)',context);
  return client;
 }
 async function signedIn(){const client=page();await client.session.resume(client.fixtureProfile);await client.configure();await client.persist();return client;}
 return {page,signedIn,values,profile,id,backend,clock,publish};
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
