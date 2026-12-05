'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const S=require('../assets/github/store.cjs'),{Reader}=require('../assets/github/reader.js');
async function fixture({profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')},store='reader_test'}={}){
 const files=new Map(),reads=[];
 const id='orders_0',audience=profile.id+'_'+id,path='data/v1/views/'+audience+'.enc';let head='a'.repeat(40),publication=0;
 const view={actor:profile.id,epoch:profile.epoch,revoked:false,bootstrap:{me:{role:'employee'}},tables:{orders:Array.from({length:16},(_,i)=>'orders_'+i)},chunks:{}};
 for(let i=0;i<16;i++)view.chunks['orders_'+i]={empty:true,hash:'fixture'};
 view.chunks[id]={path,audience,revision:1,hash:'fixture'};
 files.set(path,await S.sealKey(['{"id":"fixture","amount":"12345.67","at":"2026-11-28T12:34:56.123456+00:00"}'],profile.readKey,{store,audience,revision:1}));
 // В Git изменение файлов всегда создаёт новый SHA, включая откат содержимого.
 async function publish(value=view,revision=1){if(publication++)head=require('node:crypto').createHash('sha1').update(String(publication)).digest('hex');files.set('data/v1/views/'+profile.id+'.enc',await S.sealKey(value,profile.readKey,{store,audience:profile.id,revision}));}
 await publish();
 const config={store,profile,head:async()=>head,read:async(path,ref)=>{reads.push({path,ref});return files.get(path);}};
 return {reader:new Reader(config),profile,config,files,view,publish,reads,get head(){return head;}};
}
test('Браузер читает один коммит, сохраняет текстовые деньги и микросекунды; кэш не меняется снаружи',async()=>{
 const f=await fixture();await f.reader.refresh();const rows=await f.reader.table('orders');
 assert.equal(rows[0].amount,'12345.67');assert.equal(rows[0].at,'2026-11-28T12:34:56.123456+00:00');
 rows[0].amount='0';assert.equal((await f.reader.table('orders'))[0].amount,'12345.67');
 assert.ok(f.reads.every(r=>r.ref===f.head));
 await assert.rejects(f.reader.table('payouts'),{code:'ACCESS_DENIED'});
});
test('Другой ключ, эпоха и чужой путь не открывают набор',async()=>{
 const f=await fixture();
 await assert.rejects(new Reader({...f.config,profile:{...f.profile,readKey:randomBytes(32).toString('base64')}}).refresh(),{code:'DECRYPT_FAILED'});
 await f.publish({...f.view,epoch:2});await assert.rejects(f.reader.refresh(),{code:'INVALID_VIEW'});
 const view=structuredClone(f.view);view.chunks.orders_0.path='data/v1/state.enc';await f.publish(view);
 await assert.rejects(f.reader.refresh(),{code:'INVALID_VIEW'});
});
test('Отзыв доступа и ошибка сети убирают доступ к прежнему проверенному кэшу',async()=>{
 const f=await fixture();await f.reader.refresh();await f.reader.table('orders');
 await f.publish({...f.view,revoked:true,tables:{},chunks:{}},2);
 await assert.rejects(f.reader.refresh(),{code:'ACCESS_DENIED'});
 await assert.rejects(f.reader.table('orders'),{code:'VIEW_NOT_READY'});
 await f.publish(f.view,3);await f.reader.refresh();
 f.reader.head=async()=>{throw new Error('network');};await assert.rejects(f.reader.refresh());
 await assert.rejects(f.reader.table('orders'),{code:'VIEW_NOT_READY'});
});
test('Откат версии и ответ закрытого окна не возвращают устаревшие данные',async()=>{
 const f=await fixture();await f.publish(f.view,2);await f.reader.refresh();await f.publish(f.view,1);
 await assert.rejects(f.reader.refresh(),{code:'VIEW_ROLLBACK'});
 let resolve;f.reader.head=()=>new Promise(r=>resolve=r);const pending=f.reader.refresh();f.reader.close();resolve(f.head);
 await assert.rejects(pending,{code:'VIEW_SUPERSEDED'});
 await assert.rejects(f.reader.table('orders'),{code:'VIEW_NOT_READY'});
});

test('Повторное чтение неизменённого коммита не загружает и не расшифровывает набор заново',async()=>{
 const f=await fixture();let opens=0,heads=0;const open=f.reader.open.bind(f.reader),head=f.reader.head;
 f.reader.open=(...args)=>{opens++;return open(...args);};f.reader.head=()=>{heads++;return head();};
 await f.reader.refresh();await f.reader.table('orders');const reads=f.reads.length,decoded=opens;
 for(let i=0;i<5;i++){await f.reader.refresh();assert.equal((await f.reader.table('orders'))[0].amount,'12345.67');}
 assert.equal(heads,6);assert.equal(f.reads.length,reads);assert.equal(opens,decoded);
 await f.publish({...f.view,revoked:true,tables:{},chunks:{}},2);
 await assert.rejects(f.reader.refresh(),{code:'ACCESS_DENIED'});
 await assert.rejects(f.reader.table('orders'),{code:'VIEW_NOT_READY'});
});
test('Новые версии таблицы заменяют данные и не накапливают прежние части в памяти',async()=>{
 const f=await fixture();await f.reader.refresh();await f.reader.table('orders');
 for(let revision=2;revision<=5;revision++){
  const c=f.view.chunks.orders_0;c.revision=revision;c.hash='revision-'+revision;
  f.files.set(c.path,await S.sealKey([JSON.stringify({id:'fixture',amount:revision+'.01'})],f.profile.readKey,{store:f.config.store,audience:c.audience,revision}));
  await f.publish(f.view,revision);await f.reader.refresh();
  assert.equal((await f.reader.table('orders'))[0].amount,revision+'.01');assert.equal(f.reader.parts.size,1);
 }
});
function persistent(){
 const values=new Map();return {values,get:async(table,key)=>structuredClone(values.get(table+':'+key)),put:async(table,key,value)=>values.set(table+':'+key,structuredClone(value))};
}
test('Новая страница после технического коммита берёт неизменённую часть из шифрованного кэша',async()=>{
 const f=await fixture(),cache=persistent();f.config.cache=cache;f.reader=new Reader(f.config);
 await f.reader.refresh();await f.reader.table('orders');await f.publish(f.view,2);
 const next=new Reader(f.config);await next.refresh();assert.equal((await next.table('orders'))[0].amount,'12345.67');
 assert.equal(f.reads.filter(r=>r.path===f.view.chunks.orders_0.path).length,1);
 assert.equal(cache.values.size,1);const saved=JSON.stringify([...cache.values.values()]);
 assert.ok(!saved.includes('12345.67'),'В устойчивом кэше нет открытых денег');
 await f.publish({...f.view,revoked:true,tables:{},chunks:{}},3);
 await assert.rejects(new Reader(f.config).refresh(),{code:'ACCESS_DENIED'});
});
test('Изменённая часть загружается заново и заменяет предыдущую копию на устройстве',async()=>{
 const f=await fixture(),cache=persistent();f.config.cache=cache;
 const first=new Reader(f.config);await first.refresh();await first.table('orders');
 const c=f.view.chunks.orders_0;c.revision=2;c.hash='changed';
 f.files.set(c.path,await S.sealKey(['{"id":"fixture","amount":"98.76"}'],f.profile.readKey,{store:f.config.store,audience:c.audience,revision:2}));
 await f.publish(f.view,2);const next=new Reader(f.config);await next.refresh();
 assert.equal((await next.table('orders'))[0].amount,'98.76');assert.equal(cache.values.size,1);
 assert.equal(f.reads.filter(r=>r.path===c.path).length,2);
});
test('Повреждённая вспомогательная копия повторно читается из проверенного коммита',async()=>{
 const f=await fixture(),cache=persistent();f.config.cache=cache;
 const first=new Reader(f.config);await first.refresh();await first.table('orders');
 assert.equal(cache.values.size,1);
 for(const saved of cache.values.values())saved.envelope.ciphertext='broken';
 const next=new Reader(f.config);await next.refresh();assert.equal((await next.table('orders'))[0].amount,'12345.67');
 assert.equal(f.reads.filter(r=>r.path===f.view.chunks.orders_0.path).length,2);
});
test('Кэш частей разделён по магазину, профилю и эпохе; отказ IndexedDB не ломает чтение',async()=>{
 const a=await fixture(),b=await fixture(),c=await fixture({profile:{...a.profile,epoch:2}}),d=await fixture({profile:a.profile,store:'another_store'}),cache=persistent();
 for(const f of [a,b,c,d]){const reader=new Reader({...f.config,cache});await reader.refresh();await reader.table('orders');assert.equal(f.reads.filter(r=>r.path===f.view.chunks.orders_0.path).length,1);}
 assert.equal(cache.values.size,4);
 const unavailable={get:async()=>{throw Error('fixture IndexedDB unavailable');},put:async()=>{throw Error('fixture quota');}};
 const reader=new Reader({...a.config,cache:unavailable});await reader.refresh();assert.equal((await reader.table('orders'))[0].amount,'12345.67');
});
test('Ответ закрытой сессии не возвращает часть в память и не сохраняет её в новый кэш',async()=>{
 const f=await fixture(),cache=persistent(),reader=new Reader({...f.config,cache});await reader.refresh();
 let release;reader.read=()=>new Promise(resolve=>release=resolve);const pending=reader.table('orders');
 while(!release)await new Promise(resolve=>setImmediate(resolve));reader.close();release(f.files.get(f.view.chunks.orders_0.path));
 await assert.rejects(pending,{code:'VIEW_SUPERSEDED'});assert.equal(reader.parts.size,0);assert.equal(cache.values.size,0);
});
