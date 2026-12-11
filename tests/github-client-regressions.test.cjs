// Регрессии асинхронного входа и подтверждённых отказов; только вымышленные данные.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture({timer=setTimeout}={}){
 const context=vm.createContext({crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,Buffer,Event,setTimeout:timer,clearTimeout,console,SverkaGitSession:{isTemporaryReadError:require('../assets/github/session.js').isTemporaryReadError}});
 vm.runInContext('window=globalThis;navigator={};dispatchEvent=()=>{};App={privateStore:{get:async()=>[],set:async()=>{}}};',context);
 for(const file of ['protocol.js','provider.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',file),'utf8'),context);
 vm.runInContext(`
 const values=new Map();localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const P=SverkaGitProtocol,c=Object.create(SverkaGitClient.Client.prototype);let current=null,release;
 const delayed=new Promise(r=>release=r);
 Object.assign(c,{storageKey:'fixture',store:'fixture',config:{},anon:false,generation:0,resuming:null,transport:{token:null},pendingRequests:new Map(),activeWork:new Map(),completed:new Map(),storage:{openSession:()=>delayed,remove:async()=>{}},session:{get current(){return current},info:()=>current?{user:{id:current.userId||'fixture-user'}}:null,require:()=>{if(!current)throw P.error('SESSION_REQUIRED');return current;},signOut:()=>{current=null},resume:async p=>{current={profile:p,userId:p.userId}},signIn:async()=>{current={profile:{id:'new-profile'},userId:'new-user'}}},configure:async()=>{},persist:async()=>localStorage.setItem('fixture','RESTORED'),monitor:()=>{},status:()=>{}});
 function saved(){localStorage.setItem('fixture',JSON.stringify({format:'sverka.github.session.v1',expiresAt:Date.now()+60000,user:{id:'fixture-user'},sealed:{}}));}
 `,context);return source=>vm.runInContext(source,context);
}
test('Выход во время открытия IndexedDB не восстанавливает сессию и запись',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{saved();const pending=c.getSession();await c.signOut();release({id:'old-profile'});const r=await pending;return !r.data.session&&r.error.code==='SESSION_CHANGED'&&!current&&!localStorage.getItem('fixture');})()`),true);
});
test('Запоздавшее восстановление не сбрасывает новый вход другой учётки',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{saved();const pending=c.getSession();await c.signIn({email:'fixture',password:'fixture'});release({id:'old-profile'});const r=await pending;return r.error.code==='SESSION_CHANGED'&&current.userId==='new-user';})()`),true);
});
test('Выход во время шифрования не оставляет запоздавшую сохранённую сессию',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture-profile'}};c.storage.sealSession=()=>delayed;const pending=SverkaGitClient.Client.prototype.persist.call(c);await c.signOut();release({actor:'fixture-profile'});try{await pending;return false;}catch(e){return e.code==='SESSION_CHANGED'&&!localStorage.getItem('fixture');}})()`),true);
});
test('Выход во время configure отменяет последующее сохранение восстановленного входа',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{saved();let unblock,entered;const configuring=new Promise(r=>entered=r);c.storage.openSession=async()=>({id:'old-profile'});c.configure=()=>{entered();return new Promise(r=>unblock=r);};const pending=c.getSession();await configuring;await c.signOut();unblock();const r=await pending;return r.error.code==='SESSION_CHANGED'&&!current&&!localStorage.getItem('fixture');})()`),true);
});
test('Окончательный отказ показан один раз, следующее явное действие создаёт новую попытку',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const profile={id:'fixture',readKey:Buffer.alloc(32,7).toString('base64')},actor={profile},operation={type:'table',table:'orders',action:'delete',filters:[{column:'id',op:'eq',value:'fixture-id'}]},fingerprint=await P.hash(operation),key='sverka-github-request:fixture:fixture:'+fingerprint,context={format:'sverka-request-v1',store:'fixture',actor:'fixture',key:fingerprint};current=actor;c.transport.token='fixture';let retried=0;c.provider={acknowledge:async()=>{}};localStorage.setItem(key,JSON.stringify(await P.sealKey({status:'rejected',final:'old-uuid',error:{code:'23503'}},profile.readKey,context)));try{await c.mutate(operation,actor);return false;}catch(e){if(e.code!=='23503')return false;}if(values.has(key))return false;c.finishRequest=async()=>{retried++;return 'new attempt';};const result=await c.mutate(operation,actor);return result==='new attempt'&&retried===1;})()`),true);
});
test('Неизвестный исход сохраняет UUID и не превращается в новую операцию',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const request={parts:[],done:0,final:'same-uuid',operation:{type:'fixture'}};let prepared=0,dispatched=[];c.provider={prepare:async()=>{prepared++;return {id:'new-uuid'};},dispatch:async id=>dispatched.push(id)};c.wait=async()=>{throw P.error('QUEUE_SEND_UNKNOWN');};const save=async()=>{};current={profile:{id:'fixture'}};for(let i=0;i<2;i++)try{await c.finishRequest('fixture','hash',request,current,save);}catch(e){if(e.code!=='QUEUE_SEND_UNKNOWN')return false;}return prepared===0&&request.final==='same-uuid'&&dispatched.join(',')==='same-uuid,same-uuid'&&!request.status;})()`),true);
});

test('Выход во время подготовки записи не отправляет действие от новой учётки',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const actor={profile:{id:'fixture',readKey:Buffer.alloc(32,7).toString('base64')}};current=actor;c.transport.token='fixture';let entered,unblock,sent=0;const sealing=new Promise(r=>entered=r),seal=P.sealKey;P.sealKey=async(...args)=>{entered();await new Promise(r=>unblock=r);return seal(...args);};c.finishRequest=async()=>{sent++;};const pending=c.mutate({type:'table',table:'orders',action:'insert',row:{id:'fixture'}},actor);await sealing;await c.signOut();current={profile:{id:'new-profile'},userId:'new-user'};unblock();try{await pending;return false;}catch(e){return e.code==='SESSION_CHANGED'&&sent===0;}})()`),true);
});

test('Монитор после перезапуска возобновляет зашифрованный запрос с тем же UUID',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const profile={id:'fixture',readKey:Buffer.alloc(32,7).toString('base64')},request={parts:[],done:0,final:'retained-uuid',operation:{type:'table',action:'delete',table:'orders'}},fingerprint=await P.hash(request.operation),key='sverka-github-request:fixture:fixture:'+fingerprint;current={profile};navigator.onLine=true;Object.defineProperty(localStorage,'length',{get:()=>values.size});localStorage.key=i=>[...values.keys()][i];localStorage.setItem(key,JSON.stringify(await P.sealKey(request,profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture',key:fingerprint})));c.queue=async()=>({queue:{list:()=>[]}});let resumed=null;c.finishRequest=async(k,f,r)=>{resumed=r.final;};await SverkaGitClient.Client.prototype.monitor.call(c);return resumed==='retained-uuid';})()`),true);
});

test('Повтор из центра операций отменяется при смене учётной записи',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'old-profile'},userId:'old-user'};let sent=0;c.operations=async()=>{await c.signOut();current={profile:{id:'new-profile'},userId:'new-user'};return [{id:'old-operation',status:'rejected',retryOperation:{type:'table',table:'orders',action:'delete'}}];};c.mutate=async()=>{sent++;};try{await c.retryOperation('old-operation');return false;}catch(e){return e.code==='SESSION_CHANGED'&&sent===0;}})()`),true);
});

test('Комментарий не отправляется от новой учётки после ожидания входа',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'old-profile'},userId:'old-user'};let sent=0;c.ensure=()=>delayed;c.mutate=async()=>{sent++;};const pending=c.workspace({entity:'orders',id:'fixture',action:'comment',text:'Текст прежней учётки'});await c.signOut();current={profile:{id:'new-profile'},userId:'new-user'};release(current);const result=await pending;return result.error?.code==='SESSION_CHANGED'&&sent===0;})()`),true);
});

test('Фоновая запись возвращает только принятие запроса, не ждёт бизнес-квитанцию',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture'}};let waited=0,sent=0;c.provider={prepare:async()=>({id:'retained-id'}),dispatch:async()=>{sent++;}};c.wait=async()=>{waited++;throw Error('must not wait');};const request={parts:[],done:0,final:'retained-id',operation:{type:'table'}};const r=await c.finishRequest('key','fingerprint',request,current,async()=>{},{background:true});return r._queued===true&&sent===1&&waited===0&&!request.status;})()`),true);
});
test('Непринятый запрос не возвращается как отправленный',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture'}};c.provider={dispatch:async()=>{throw P.error('QUEUE_SEND_UNKNOWN');}};const request={parts:[],done:0,final:'same-uuid'};try{await c.finishRequest('key','fingerprint',request,current,async()=>{},{background:true});return false;}catch(e){return e.code==='QUEUE_SEND_UNKNOWN'&&request.final==='same-uuid'&&!request.status;}})()`),true);
});

test('Старый сохранённый вход восстанавливается и после прежнего срока 14 дней',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{saved();const s=JSON.parse(localStorage.getItem('fixture'));s.expiresAt=1;localStorage.setItem('fixture',JSON.stringify(s));c.storage.openSession=async()=>({id:'old-profile'});const r=await c.getSession();return !r.error&&r.data.session?.user.id==='fixture-user';})()`),true);
});
test('Сохранённый вход не получает новый срок автоматического выхода',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture-profile'}};c.storage.sealSession=async()=>({actor:'fixture-profile',data:'encrypted-fixture'});await SverkaGitClient.Client.prototype.persist.call(c);const s=JSON.parse(localStorage.getItem('fixture'));return s.expiresAt===null&&s.sealed.data==='encrypted-fixture';})()`),true);
});
test('Подтверждённая пачка не очищается обновлением экрана до сохранения курсора импорта',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture'}};const request={parts:[],done:0,final:'retained-id',retain:true,operation:{type:'import_docs_batch'}};let saved=0;c.provider={dispatch:async()=>{}};c.wait=async()=>({added:3});const result=await c.finishRequest('key','fingerprint',request,current,async()=>{saved++;});await c.cleanCompleted();return result.added===3&&request.status==='confirmed'&&c.completed.size===0&&saved===1;})()`),true);
});
test('Смена учётки во время сохранения плана не возобновляет импорт другой учётной записи',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'old-profile'}};let entered,unblock,resumed=0;const writing=new Promise(r=>entered=r);c.importFlow=async()=>({create:async()=>{entered();await new Promise(r=>unblock=r);}});c.resumeImport=async()=>{resumed++;};const pending=c.importDocuments({});await writing;await c.signOut();current={profile:{id:'new-profile'}};unblock();try{await pending;return false;}catch(e){return e.code==='SESSION_CHANGED'&&resumed===0;}})()`),true);
});
test('Пустая очередь монитора не перечитывает базу каждые шесть секунд',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{current={profile:{id:'fixture',epoch:1,readKey:'fixture'}};navigator.onLine=true;c.session.store='fixture';c.session.snapshot=async()=>{};let refreshes=0;c.session.refresh=async()=>{refreshes++;};c.provider=new SverkaGitProvider.Provider({session:c.session,createQueue:profile=>({profile,store:'fixture',list:()=>[]})});for(let i=0;i<8;i++)await SverkaGitClient.Client.prototype.monitor.call(c);return refreshes===0;})()`),true);
});
test('Ошибка проверки подтверждения не маскируется под потерю связи и не удаляет запрос',async()=>{
 const run=fixture({timer:fn=>setImmediate(fn)});
 assert.equal(await run(`(async()=>{current={profile:{id:'fixture'}};c.waits=new Map();let checks=0,warnings=0;c.status=()=>{warnings++;};c.provider={checkResult:async()=>{throw P.error(++checks===1?'INVALID_RECEIPT':'SESSION_CHANGED');}};localStorage.setItem('fixture-request','same-uuid');try{await c.wait('same-uuid',current);return false;}catch(e){return e.code==='INVALID_RECEIPT'&&checks===1&&warnings===0&&localStorage.getItem('fixture-request')==='same-uuid'&&c.waits.size===0;}})()`),true);
});
test('Временная ошибка хранилища повторяет проверку прежнего запроса до подтверждения',async()=>{
 const run=fixture({timer:fn=>setImmediate(fn)});
 assert.equal(await run(`(async()=>{current={profile:{id:'fixture'}};c.waits=new Map();let checks=0;c.provider={checkResult:async()=>{if(++checks===1)throw P.error('GITHUB_503');return {status:'confirmed',result:{ok:true,data:'confirmed-fixture'}};}};const value=await c.wait('same-uuid',current);return value==='confirmed-fixture'&&checks===2&&c.waits.size===0;})()`),true);
});
