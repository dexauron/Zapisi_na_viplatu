// Настоящие шифрованные наборы и SQL в браузерном движке; данные вымышлены.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {randomUUID,randomBytes,webcrypto}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs'),{Session}=require('../assets/github/session.js');
async function fixture({role='admin',docs=[]}={}){
 const store='read_fixture',userId=randomUUID(),profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};
 const me={user_id:userId,login:'fixture',full_name:'Тестовый сотрудник',role,active:true,created_at:'2026-01-01T00:00:00Z'};
 const bootstrap={me,staff:[me],github:{asOf:'2000-01-01',summary:{},openInvoices:[]}};
 const files=new Map(),tables={},chunks={};let head='a'.repeat(40);
 for(const name of role==='admin'?['staff','docs','payouts']:['staff','orders']){
  tables[name]=Array.from({length:16},(_,i)=>name+'_'+i);
  for(const id of tables[name])chunks[id]={empty:true,hash:'fixture'};
 }
 const audience=profile.id+'_staff_0',file='data/v1/views/'+audience+'.enc';
 chunks.staff_0={path:file,audience,revision:1,hash:'fixture'};
 files.set(file,await S.sealKey([JSON.stringify(me)],profile.readKey,{store,audience,revision:1}));
 if(role==='admin'&&docs.length){const audience=profile.id+'_docs_0',path='data/v1/views/'+audience+'.enc';chunks.docs_0={path,audience,revision:1,hash:'docs-fixture'};files.set(path,await S.sealKey(docs.map(row=>JSON.stringify(row)),profile.readKey,{store,audience,revision:1}));}
 const identity={kind:'staff',user:{id:userId,email:'fixture@staff.test'}};
 files.set('data/v1/views/'+profile.id+'.enc',await S.sealKey({actor:profile.id,epoch:1,revoked:false,bootstrap,identity,tables,chunks},profile.readKey,{store,audience:profile.id,revision:1}));
 // Ответ сети приходит отдельной задачей, а не уже разрешённым Promise.
 const session=new Session({store,head:()=>new Promise(resolve=>setImmediate(()=>resolve(head))),read:async p=>files.get(p)});await session.resume(profile);
 const snapshots=[];let worker;
 class Worker{
  constructor(){worker=this;this.work=Promise.resolve();}
  postMessage(input){
   this.work=this.work.then(async()=>{
    try{
     if(!this.reader){const [{PGlite},{pgcrypto},{LocalRead}]=await Promise.all([import('../vendor/pglite/index.js'),import('../vendor/pglite/contrib/pgcrypto.js'),import('../assets/github/local-read.mjs')]);this.reader=new LocalRead({PGlite,pgcrypto,sql:require('../assets/github/sql.js'),schema:fs.readFileSync(path.join(__dirname,'../assets/github/read-schema.sql'),'utf8')});}
     const {snapshot,operation}=structuredClone(input);snapshots.push(snapshot);
     await this.reader.load(snapshot);const data=await this.reader.query(operation);this.onmessage({data:{id:input.id,data}});
    }catch(error){this.onmessage({data:{id:input.id,error:{code:error.code||'LOCAL_READ_FAILED',message:error.message}}});}
   });
  }
 }
 const context=vm.createContext({crypto:webcrypto,TextEncoder,TextDecoder,URL,Worker,setTimeout,clearTimeout,document:{baseURI:'http://fixture.test/'},console});
 vm.runInContext('window=globalThis',context);
 for(const file of ['protocol.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',file),'utf8'),context);
 context.session=session;
 const client=vm.runInContext(`Object.assign(Object.create(SverkaGitClient.Client.prototype),{session,config:{CODE_VERSION:'fixture'},pendingRequests:new Map(),cleanCompleted:async()=>{}})`,context);
 return {client,session,snapshots,changeHead:()=>{head='b'.repeat(40);},reader:()=>worker?.reader,close:async()=>{session.signOut();if(worker){await worker.work;await worker.reader?.close();}}};
}
test('Сводка на следующий день и параллельный список накладных сохраняют таблицу прав для SQL',async()=>{
 const f=await fixture();
 try{
  const [summary,invoices]=await Promise.all([f.client.rpc('summary_stats'),f.client.rpc('open_invoices')]);
  assert.equal(summary.error,null,JSON.stringify(summary.error));assert.equal(invoices.error,null);
  assert.equal(summary.data.open.n,0);assert.deepEqual(invoices.data,[]);
  assert.ok(f.snapshots[0].tables.staff?.length,'SQL должен получить строку действующего сотрудника');
 }finally{await f.close();}
});
test('Расчёт периода во время фонового обновления сохраняет права и суммы',async()=>{
 const f=await fixture();
 try{
  const refresh=f.session.refresh();
  const result=await f.client.rpc('docs_stats',{p_from:'2026-01-01',p_to:'2026-01-31'});await refresh;
  assert.equal(result.error,null,JSON.stringify(result.error));assert.equal(result.data.in?.sum||0,0);
  assert.ok(f.snapshots[0].tables.staff?.length);
 }finally{await f.close();}
});
test('История сотрудника использует разрешённые таблицы, административные расчёты остаются закрыты',async()=>{
 const f=await fixture({role:'employee'});
 try{
  const history=await f.client.rpc('rep_history',{p_rep:randomUUID()});
  assert.equal(history.error,null,JSON.stringify(history.error));
  assert.ok(!Object.hasOwn(f.snapshots[0].tables,'docs'));assert.ok(!Object.hasOwn(f.snapshots[0].tables,'payouts'));
  const denied=await f.client.rpc('docs_stats',{p_from:'2026-01-01',p_to:'2026-01-31'});
  assert.equal(denied.error?.code,'ACCESS_DENIED');
 }finally{await f.close();}
});
test('Новый коммит с прежними таблицами не пересоздаёт локальную базу для каждого чтения',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.client.rpc('docs_stats',{p_from:'2026-01-01',p_to:'2026-01-31'})).error,null);
  let resets=0;const db=f.reader().db,exec=db.exec.bind(db);db.exec=async sql=>{if(/truncate|delete from public/i.test(sql))resets++;return exec(sql);};
  f.changeHead();
  assert.equal((await f.client.rpc('docs_stats',{p_from:'2026-01-01',p_to:'2026-01-31'})).error,null);
  assert.equal(resets,0,'Часть Excel и чужая квитанция не меняют таблицы этого сотрудника');
  assert.ok(f.snapshots[1].versions?.staff,'Снимок связывает таблицу с проверенной версией');
 }finally{await f.close();}
});
test('Ошибка параметра не оставляет локальный SQL в сломанной транзакции',async()=>{
 const f=await fixture();
 try{
  const bad=await f.client.rpc('docs_stats',{p_from:'invalid-date',p_to:'2026-01-31'});
  assert.equal(bad.error?.code,'22007');
  assert.equal((await f.client.rpc('docs_stats',{p_from:'2026-01-01',p_to:'2026-01-31'})).error,null);
 }finally{await f.close();}
});
test('Полный список GitHub не ограничивается первой тысячей и сохраняет права и строки',async()=>{
 const docs=Array.from({length:1501},(_,i)=>({id:randomUUID(),num:String(i).padStart(9,'0'),inc:'1000.01'})),f=await fixture({docs}),employee=await fixture({role:'employee'});
 try{
  const rows=await f.client.documents();assert.equal(rows.length,1501);assert.equal(rows.at(-1).num,'000001500');assert.equal(rows.at(-1).inc,'1000.01');
  rows[0].inc='0';assert.equal((await f.client.documents())[0].inc,'1000.01');
  await assert.rejects(employee.client.documents(),{code:'ACCESS_DENIED'});
 }finally{await f.close();await employee.close();}
});
