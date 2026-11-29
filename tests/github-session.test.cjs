'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs'),V=require('../assets/github/vault.js'),{Session,loginPath}=require('../assets/github/session.js');
const password='Вымышленный-длинный-пароль-123';
async function fixture(){
 const store='session_test',id=randomUUID(),profile={id,epoch:1,...await P.identity(),readKey:randomBytes(32).toString('base64')};
 let now=Date.now(),head='a'.repeat(40);const reads=[],files=new Map();
 const vault=await V.lock(profile,password,store);files.set(await loginPath(store,'fixture@staff.test'),vault);
 const view={actor:id,epoch:1,revoked:false,bootstrap:{me:{user_id:id,active:true,role:'employee'}},tables:{},chunks:{}};
 async function publish(value=view,revision=1){files.set('data/v1/views/'+id+'.enc',await S.sealKey(value,profile.readKey,{store,audience:id,revision}));}
 await publish();
 const config={store,head:async()=>head,read:async(path,ref)=>{reads.push({path,ref});return files.get(path);},now:()=>now};
 return {profile,view,files,config,reads,publish,session:new Session(config),expire:()=>{now+=16*60*1000;}};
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
test('Отзыв доступа, истечение сессии и ошибка обновления закрывают ключи и старый набор',async()=>{
 const f=await fixture();await f.session.signIn('fixture@staff.test',password);
 await f.publish({...f.view,revoked:true,bootstrap:null},2);await assert.rejects(f.session.refresh(),{code:'ACCESS_DENIED'});assert.equal(f.session.info(),null);
 await f.publish(f.view,3);await f.session.signIn('fixture@staff.test',password);f.expire();assert.throws(()=>f.session.require(),{code:'SESSION_EXPIRED'});assert.equal(f.session.info(),null);
 await f.session.signIn('fixture@staff.test',password);f.session.head=async()=>{throw new Error('network');};f.session.current.reader.head=f.session.head;
 await assert.rejects(f.session.refresh());assert.equal(f.session.info(),null);
});
test('Опоздавший ответ входа после выхода не открывает программу повторно',async()=>{
 const f=await fixture();let resolve;
 f.session.head=()=>new Promise(r=>resolve=r);
 const pending=f.session.signIn('fixture@staff.test',password);
 // Дать закончиться хешированию логина, без таймеров и сетевых ожиданий.
 while(!resolve)await new Promise(r=>setImmediate(r));
 f.session.signOut();resolve('a'.repeat(40));await assert.rejects(pending,{code:'SESSION_CHANGED'});assert.equal(f.session.info(),null);
});
