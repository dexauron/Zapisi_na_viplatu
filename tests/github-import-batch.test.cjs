'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),{plan,Flow}=require('../assets/github/import-batch.js');
const input=(count=5000)=>({groups:[{fields:['inc','dec','in_no'],rows:Array.from({length:count},(_,i)=>({title:'Приходная накладная',num:String(i).padStart(9,'0'),at:'2026-11-20T10:00:00',kontr:'Вымышленный поставщик',inc:'1000.01',dec:'0.00',in_no:'ТЕСТ-'+i}))}],scopes:[],files:[{name:'Тестовая выгрузка.xlsx',rows:count}]});
test('План объединяет пачки, сохраняет все строки и ставит завершение только последним',()=>{
 const original=input(25001),job=plan(original),rows=job.operations.flatMap(op=>op.groups.flatMap(g=>g.rows));
 assert.deepEqual(rows,original.groups[0].rows);assert.equal(job.rows,25001);assert.ok(job.operations.length<Math.ceil(job.rows/2000));
 assert.ok(job.operations.every(op=>Buffer.byteLength(P.canonical(op))<7*1024*1024&&op.groups.every(g=>g.rows.length<=2000)));
 assert.ok(job.operations.every((op,i)=>!!op.finish===(i===job.operations.length-1)));
 assert.throws(()=>plan(input(0)),{code:'EMPTY_IMPORT'});
});
test('После обрыва продолжается тот же импорт, шифротекст не раскрывает строки, новая загрузка не стирает прежнюю',async()=>{
 const values=new Map(),storage={get:async(t,k)=>values.get(k),put:async(t,k,v)=>values.set(k,v)},profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};
 let lost=true;const receipts=new Map(),executed=[],options={storage,store:'batch_fixture',profile,withLock:async(n,run)=>run(),execute:async op=>{if(receipts.has(op))return receipts.get(op);executed.push(op.importId);return {added:op.groups.reduce((n,g)=>n+g.rows.length,0)};}};
 const f=new Flow(options),created=await f.create(input(5001),{maxRows:2000});
 options.execute=async op=>{const key=await P.hash(op);if(!receipts.has(key)){receipts.set(key,{added:op.groups.reduce((n,g)=>n+g.rows.length,0)});executed.push(key);}if(lost){lost=false;throw P.error('QUEUE_SEND_UNKNOWN');}return receipts.get(key);};
 f.execute=options.execute;await assert.rejects(f.run(),{code:'QUEUE_SEND_UNKNOWN'});
 assert.equal((await f.load()).next,0);await assert.rejects(f.create(input(1)),{code:'IMPORT_ALREADY_PENDING'});
 assert.ok(!JSON.stringify([...values.values()]).includes('ТЕСТ-'));
 const resumed=await new Flow(options).run();assert.equal(resumed.importId,created.importId);assert.equal(resumed.status,'completed');assert.equal(executed.length,created.operations.length);
 assert.equal(resumed.results.reduce((n,r)=>n+r.added,0),5001);
 const other=new Flow({...options,profile:{...profile,id:randomUUID()}});assert.equal(await other.load(),null);
});
test('Сбой сохранения курсора оставляет подтверждение до повторного открытия',async()=>{
 const values=new Map(),profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};let fail=false,acked=0,executed=0;
 const storage={get:async(t,k)=>values.get(k),put:async(t,k,v)=>{if(fail&&k==='import-flow:'+profile.id){fail=false;throw Error('disk full');}values.set(k,v);}};
 const options={storage,store:'batch_fixture',profile,withLock:async(n,run)=>run(),execute:async()=>{executed++;return {added:1};},acknowledge:async()=>{acked++;}};
 const flow=new Flow(options);await flow.create(input(1));fail=true;await assert.rejects(flow.run(),/disk full/);assert.equal(acked,0);
 const job=await flow.load();assert.equal(job.next,0);assert.equal(job.status,'pending');
});
test('Подтверждённый отказ останавливает автоповтор; исходная загрузка остаётся для проверки',async()=>{
 const values=new Map(),storage={get:async(t,k)=>values.get(k),put:async(t,k,v)=>values.set(k,v)},profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};let calls=0;
 const options={storage,store:'batch_fixture',profile,withLock:async(n,run)=>run(),execute:async()=>{calls++;throw Object.assign(P.error('23514'),{receipt:true});}},flow=new Flow(options);
 await flow.create(input(1));await assert.rejects(flow.run(),{code:'23514'});assert.equal((await flow.summary()).status,'rejected');
 await assert.rejects(new Flow(options).run(),{code:'23514'});assert.equal(calls,1);assert.equal((await flow.load()).next,0);
});
test('Истёкший запрос с неизвестным результатом не заменяется новым импортом',async()=>{
 const values=new Map(),storage={get:async(t,k)=>values.get(k),put:async(t,k,v)=>values.set(k,v)},profile={id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64')};
 const flow=new Flow({storage,store:'batch_fixture',profile,withLock:async(n,run)=>run(),execute:async()=>{throw P.error('COMMAND_EXPIRED');}});
 await flow.create(input(1));await assert.rejects(flow.run(),{code:'COMMAND_EXPIRED'});assert.equal((await flow.summary()).status,'needs_review');await assert.rejects(flow.create(input(1)),{code:'IMPORT_ALREADY_PENDING'});
});
test('Настоящий SQL: разные группы не смешиваются; финал и сверка сохраняют фактические выплаты',async()=>{
 const fs=require('node:fs'),path=require('node:path'),[{PGlite},{pgcrypto}]=await Promise.all([import('../vendor/pglite/index.js'),import('../vendor/pglite/contrib/pgcrypto.js')]);
 const db=new PGlite({extensions:{pgcrypto}}),{importBatch}=require('../scripts/github/import-batch.cjs');
 try{
  await db.exec(fs.readFileSync(path.join(__dirname,'../assets/github/read-schema.sql'),'utf8'));
  await db.exec("set sverka.github_ephemeral='yes'");const userId=randomUUID(),repId=randomUUID(),payId=randomUUID();
  await db.query('insert into auth.users(id,email) values($1,$2)',[userId,'fixture@batch.test']);await db.query("insert into public.staff(user_id,login,full_name,role,active) values($1,'batch-admin','Тестовый администратор','admin',true)",[userId]);
  await db.query("insert into public.reps(id,full_name,ext_key) values($1,'Вымышленный поставщик','вымышленный поставщик')",[repId]);
  await db.exec("set session_replication_role=replica");
  await db.query("insert into public.payouts(id,rep_id,amount,payout_date,status,paid_at,paid_by) values($1,$2,999.99,'2026-11-20','paid',now(),$3)",[payId,repId,userId]);
  await db.exec("set session_replication_role=origin");
  const before=(await db.query('select row_to_json(p) as value from public.payouts p where id=$1',[payId])).rows[0].value;
  const actor={kind:'staff',active:true,userId},source=input(3501),job=plan(source);
  await db.exec('begin');const result=await importBatch(db,actor,job.operations[0]);await db.exec('reset role;commit');
  assert.equal(result.added,3501);assert.equal(result.same,0);assert.ok(result.finish);
  const after=(await db.query('select row_to_json(p) as value from public.payouts p where id=$1',[payId])).rows[0].value;assert.deepEqual(after,before);
  assert.equal((await db.query('select count(*)::int as n from public.docs')).rows[0].n,3501);
  const employeeId=randomUUID();await db.query('insert into auth.users(id) values($1)',[employeeId]);await db.query("insert into public.staff(user_id,login,full_name,role) values($1,'batch-employee','Тестовый сотрудник','employee')",[employeeId]);
  await db.exec('begin');await assert.rejects(importBatch(db,{kind:'staff',active:true,userId:employeeId},plan(input(1)).operations[0]),{code:'ACCESS_DENIED'});await db.exec('reset role;rollback');
  const bad=plan(input(2)).operations[0];bad.groups.push({fields:['inc','dec'],rows:[{...input(1).groups[0].rows[0],num:'BAD',at:'invalid-date'}]});
  const beforeBad=(await db.query('select count(*)::int as n from public.docs')).rows[0].n;await db.exec('begin');await assert.rejects(importBatch(db,actor,bad));await db.exec('rollback;reset role');
  assert.equal((await db.query('select count(*)::int as n from public.docs')).rows[0].n,beforeBad);
 }finally{await db.close();}
});
