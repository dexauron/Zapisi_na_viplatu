'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs'),V=require('../assets/github/vault.js'),{Session,loginPath}=require('../assets/github/session.js');
const password='Вымышленный-длинный-пароль-123';
async function fixture(options={}){
 const store='session_test',id=randomUUID(),profile={id,epoch:1,...await P.identity(),readKey:randomBytes(32).toString('base64')};
 let now=Date.now(),head='a'.repeat(40),publication=0;const reads=[],files=new Map();
 const vault=await V.lock(profile,password,store);files.set(await loginPath(store,'fixture@staff.test'),vault);
 const view={actor:id,epoch:1,revoked:false,bootstrap:{me:{user_id:id,active:true,role:'employee'}},tables:{},chunks:{}};
 // В Git изменение файлов всегда создаёт новый SHA, включая откат содержимого.
 async function publish(value=view,revision=1){if(publication++)head=require('node:crypto').createHash('sha1').update(String(publication)).digest('hex');files.set('data/v1/views/'+id+'.enc',await S.sealKey(value,profile.readKey,{store,audience:id,revision}));}
 await publish();
 const config={store,head:async()=>head,read:async(path,ref)=>{reads.push({path,ref});return files.get(path);},now:()=>now,...options};
 return {profile,view,files,config,reads,publish,session:new Session(config),expire:()=>{now+=16*60*1000;},advance:ms=>{now+=ms;}};
}
test('Вход открывает личный набор из того же коммита и не возвращает пароль или ключи интерфейсу',async()=>{
 const f=await fixture(),events=[];f.session.onChange(ev=>events.push(ev));
 const result=await f.session.signIn('  FIXTURE@STAFF.TEST ',password);
 assert.equal(result.user.id,f.profile.id);assert.equal(result.bootstrap.me.role,'employee');
 const text=JSON.stringify(result);for(const secret of [password,f.profile.readKey,f.profile.privateKey.d])assert.ok(!text.includes(secret));
 assert.ok(f.reads.every(r=>r.ref==='a'.repeat(40)));assert.ok(f.reads.every(r=>!r.path.includes('fixture@')));
 f.session.signOut();assert.equal(f.session.info(),null);assert.deepEqual(events,['SIGNED_IN','SIGNED_OUT']);assert.throws(()=>f.session.require(),{code:'SESSION_REQUIRED'});
});
test('Неверный пароль и чужой набор не создают сессию',async()=>{
 const f=await fixture();await assert.rejects(f.session.signIn('fixture@staff.test','Другой-вымышленный-пароль'),{code:'PROFILE_UNLOCK_FAILED'});assert.equal(f.session.info(),null);
 await f.publish({...f.view,actor:randomUUID()});await assert.rejects(f.session.signIn('fixture@staff.test',password),{code:'INVALID_VIEW'});assert.equal(f.session.info(),null);
});
test('Отзыв доступа и явно ограниченный срок сессии закрывают ключи и старый набор',async()=>{
 const f=await fixture();await f.session.signIn('fixture@staff.test',password);
 await f.publish({...f.view,revoked:true,bootstrap:null},2);await assert.rejects(f.session.refresh(),{code:'ACCESS_DENIED'});assert.equal(f.session.info(),null);
 await f.publish(f.view,3);await f.session.signIn('fixture@staff.test',password);f.expire();assert.throws(()=>f.session.require(),{code:'SESSION_EXPIRED'});assert.equal(f.session.info(),null);
});
test('Запомненный вход не истекает после длительного бездействия, но ручной выход закрывает его',async()=>{
 const f=await fixture({lifetimeMs:null}),events=[];f.session.onChange(e=>events.push(e));
 await f.session.signIn('fixture@staff.test',password);f.advance(10*365*86400000);
 assert.equal(f.session.info()?.user.id,f.profile.id);assert.equal(f.session.require().profile.id,f.profile.id);
 assert.equal((await f.session.refresh()).me.user_id,f.profile.id);
 f.session.signOut();assert.equal(f.session.info(),null);assert.deepEqual(events,['SIGNED_IN','SIGNED_OUT']);
});
test('Обрыв сети не завершает вход и не выдаёт старый набор за свежий; повтор восстанавливает чтение',async()=>{
 const f=await fixture(),events=[];await f.session.signIn('fixture@staff.test',password);f.session.onChange(e=>events.push(e));
 const current=f.session.current,head=current.reader.head;
 for(const error of [new TypeError('Failed to fetch'),...['401','403','429','503'].map(s=>Object.assign(Error('GITHUB_'+s),{code:'GITHUB_'+s,status:Number(s)})),Object.assign(Error('timeout'),{name:'TimeoutError'})]){
  current.reader.head=async()=>{throw error;};await assert.rejects(f.session.refresh());
  assert.equal(f.session.current,current);assert.ok(f.session.info());
  await assert.rejects(current.reader.table('orders'),{code:'VIEW_NOT_READY'});
  current.reader.head=head;assert.equal((await f.session.refresh()).me.user_id,f.profile.id);
 }
 assert.deepEqual(events,[]);
 await f.publish({...f.view,revoked:true,bootstrap:null},2);await assert.rejects(f.session.refresh(),{code:'ACCESS_DENIED'});
 assert.equal(f.session.info(),null);assert.deepEqual(events,['SIGNED_OUT']);
});
test('Ошибка чтения части таблицы сохраняет вход; повтор заново проверяет набор',async()=>{
 const f=await fixture(),tables={orders:Array.from({length:16},(_,i)=>'orders_'+i)},chunks={};
 for(const name of tables.orders)chunks[name]={empty:true,hash:'fixture'};
 const audience=f.profile.id+'_orders_0',path='data/v1/views/'+audience+'.enc';chunks.orders_0={path,audience,revision:1,hash:'fixture'};
 f.files.set(path,await S.sealKey(['{"id":"fixture","amount":"123.45"}'],f.profile.readKey,{store:f.config.store,audience,revision:1}));
 await f.publish({...f.view,tables,chunks});await f.session.signIn('fixture@staff.test',password);
 const current=f.session.current,read=current.reader.read;let failed=true;
 current.reader.read=async(p,h)=>{if(failed&&p===path)throw TypeError('Failed to fetch');return read(p,h);};
 await assert.rejects(f.session.table('orders'));assert.ok(f.session.current===current);assert.ok(f.session.info());
 await assert.rejects(current.reader.table('orders'),{code:'VIEW_NOT_READY'});
 failed=false;assert.equal((await f.session.table('orders'))[0].amount,'123.45');
});
test('Опоздавший ответ входа после выхода не открывает программу повторно',async()=>{
 const f=await fixture();let resolve;
 f.session.head=()=>new Promise(r=>resolve=r);
 const pending=f.session.signIn('fixture@staff.test',password);
 // Дать закончиться хешированию логина, без таймеров и сетевых ожиданий.
 while(!resolve)await new Promise(r=>setImmediate(r));
 f.session.signOut();resolve('a'.repeat(40));await assert.rejects(pending,{code:'SESSION_CHANGED'});assert.equal(f.session.info(),null);
});

test('UUID сотрудника сохраняется, даже если ID пакета ключей другой',async()=>{
 const f=await fixture(),userId=randomUUID();
 await f.publish({...f.view,bootstrap:{me:{user_id:userId,active:true,role:'employee'}},identity:{kind:'staff',user:{id:userId,email:'fixture@staff.test'}}});
 const result=await f.session.signIn('fixture@staff.test',password);
 assert.equal(result.user.id,userId);assert.equal(result.actor,f.profile.id);assert.notEqual(result.user.id,result.actor);
 const before=f.session.info();before.user.id='changed';assert.equal(f.session.info().user.id,userId);
 await f.publish({...f.view,bootstrap:{me:{user_id:randomUUID(),active:true}},identity:{kind:'staff',user:{id:userId}}},2);
 await assert.rejects(f.session.refresh(),{code:'ACCESS_DENIED'});assert.equal(f.session.info(),null);
});
test('Одновременные обновления не закрывают сессию и не сбрасывают набор друг друга',async()=>{
 const f=await fixture();await f.session.signIn('fixture@staff.test',password);
 const rows=await Promise.all([f.session.refresh(),f.session.refresh(),f.session.snapshot([])]);
 assert.equal(rows[0].me.user_id,f.profile.id);assert.equal(rows[1].me.user_id,f.profile.id);assert.equal(rows[2].head,'a'.repeat(40));assert.ok(f.session.info());
});
test('Пакет таблиц читается из одного SHA; следующий refresh ждёт окончания чтения',async()=>{
 const f=await fixture(),table='orders',tables={orders:Array.from({length:16},(_,i)=>'orders_'+i)},chunks={};
 for(let i=0;i<16;i++)chunks['orders_'+i]={empty:true,hash:'fixture'};
 const audience=f.profile.id+'_orders_0',path='data/v1/views/'+audience+'.enc';chunks.orders_0={path,audience,revision:1,hash:'fixture'};
 f.files.set(path,await S.sealKey(['{"id":"fixture","amount":"123.45"}'],f.profile.readKey,{store:f.config.store,audience,revision:1}));
 await f.publish({...f.view,tables,chunks});await f.session.signIn('fixture@staff.test',password);
 let release,started;const entered=new Promise(r=>started=r),original=f.session.current.reader.read;
 f.session.current.reader.read=async(p,h)=>{if(p===path){started();await new Promise(r=>release=r);}return original(p,h);};
 const pending=f.session.snapshot([table]);await entered;const refresh=f.session.refresh();release();
 const result=await pending;assert.equal(result.tables.orders[0].amount,'123.45');assert.equal(result.head,await f.config.head());await refresh;assert.ok(f.session.info());
});
test('Выход закрывает ожидающие чтения, старый ответ не выдаётся новой учётке',async()=>{
 const f=await fixture();await f.session.signIn('fixture@staff.test',password);
 let release,started;const entered=new Promise(r=>started=r);f.session.current.reader.head=()=>{started();return new Promise(r=>release=r);};
 const first=f.session.refresh(),second=f.session.refresh();await entered;f.session.signOut();
 const failures=Promise.all([assert.rejects(first,{code:'VIEW_SUPERSEDED'}),assert.rejects(second,{code:'SESSION_CHANGED'})]);release('a'.repeat(40));await failures;assert.equal(f.session.info(),null);
});

test('Старый refresh или ссылка не восстанавливают вход после выхода во время загрузки',async()=>{
 const f=await fixture(),A=require('../assets/github/access.js'),secret='c'.repeat(36);
 f.files.set(await A.path(f.config.store,'link',secret),await V.lock(f.profile,secret,f.config.store));
 let release;f.session.head=()=>new Promise(r=>release=r);
 const pending=f.session.access('link',secret);
 while(!release)await new Promise(r=>setImmediate(r));
 f.session.signOut();release('a'.repeat(40));
 await assert.rejects(pending,{code:'SESSION_CHANGED'});assert.equal(f.session.info(),null);
});

test('Вход запрашивает свежий SHA, а 404 личного набора не превращается в ошибку логина',async()=>{
 let requested;const f=await fixture({head:async options=>{requested=options;return 'a'.repeat(40);}});
 const login=await loginPath(f.config.store,'fixture@staff.test');
 const read=async (path,ref)=>{assert.equal(ref,'a'.repeat(40));if(path!==login)throw P.error('GITHUB_404');return f.files.get(path);};
 const session=new Session({...f.config,read});
 await assert.rejects(session.signIn('fixture@staff.test',password),{code:'GITHUB_404'});
 assert.deepEqual(requested,{force:true});assert.equal(session.info(),null);
 const missing=new Session({...f.config,read:async()=>{throw P.error('GITHUB_404');}});
 await assert.rejects(missing.signIn('fixture@staff.test',password),{code:'LOGIN_NOT_FOUND'});
 assert.equal(missing.info(),null);
});
