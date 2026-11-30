'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomBytes}=require('node:crypto');
const M=require('../scripts/github/migration-copy.cjs'),B=require('../scripts/github/snapshot.cjs');
function fixture(){
 const user={id:'00000000-0000-4000-8000-000000000001',email:'fictional@example.test'};
 const spec=B.TABLES.map(table=>({table,columns:table==='auth.users'?['id','email']:['id'],keys:['id'],sequences:[]}));
 const chunks=spec.flatMap(s=>Array.from({length:16},(_,i)=>{const rows=s.table==='auth.users'&&i===0?[JSON.stringify(user)]:[];return {id:s.table.replace('.','_')+'_'+String(i).padStart(2,'0'),data:JSON.stringify(rows),count:rows.length};}));
 return {business:{spec,chunks,sequences:{}},auth:{format:'sverka-auth-recovery-v1',spec:[],tables:{users:[JSON.stringify({...user,encrypted_password:'fictional-only'})]},sequences:{}},options:{key:randomBytes(32).toString('base64'),store:'migration_test',schemaHash:'a'.repeat(64)}};
}
test('Единый пакет сохраняет точные строки и не раскрывает учётку или пароль',async()=>{
 const f=fixture(),b=await M.pack(f.business,f.auth,f.options),opened=await M.unpack(b,f.options);
 assert.deepEqual(opened,{business:f.business,auth:f.auth});
 for(const value of ['fictional@example.test','fictional-only'])assert.ok(!JSON.stringify(b).includes(value));
});
test('Копии Auth разных моментов нельзя незаметно смешать',async()=>{
 const f=fixture(),a=await M.pack(f.business,f.auth,f.options);f.auth.tables.users[0]=f.auth.tables.users[0].replace('fictional-only','different-fixture');
 const b=await M.pack(f.business,f.auth,f.options);await assert.rejects(M.unpack({...a,auth:b.auth},f.options),{code:'COPY_SNAPSHOT_MISMATCH'});
});
test('Потеря блока, дублирование пути, чужой магазин и неверный ключ обнаруживаются',async()=>{
 const f=fixture(),b=await M.pack(f.business,f.auth,f.options);
 await assert.rejects(M.unpack({...b,files:b.files.slice(1)},f.options));
 await assert.rejects(M.unpack({...b,files:[...b.files,b.files[0]]},f.options));
 await assert.rejects(M.unpack(b,{...f.options,store:'other'}));
 await assert.rejects(M.unpack(b,{...f.options,key:randomBytes(32).toString('base64')}));
});
test('Несовпадающий набор пользователей не принимается',async()=>{
 const f=fixture();f.auth.tables.users=[];await assert.rejects(M.pack(f.business,f.auth,f.options),{code:'COPY_AUTH_USER_MISMATCH'});
});
test('Удалённая база отвергается до SQL; исходник без READ ONLY не экспортируется',async()=>{
 let called=false;await assert.rejects(M.verify({connectionParameters:{host:'production.example',port:54322,database:'postgres'},query:async()=>{called=true;}},{},{}),{code:'LOCAL_RECOVERY_DATABASE_REQUIRED'});assert.equal(called,false);
 await assert.rejects(M.capture({query:async()=>({rows:[{transaction_read_only:'off'}]})},{}),{code:'COPY_REQUIRES_READ_ONLY_TRANSACTION'});
});
test('Восстановление без явной транзакции не доходит до изменения таблиц',async()=>{
 let xid=0;const db={connectionParameters:{host:'localhost',port:55432,database:'postgres'},query:async sql=>{
 if(sql.includes('current_setting'))return {rows:[{ephemeral:'yes',recovery:'yes'}]};
 if(sql==='show transaction_isolation')return {rows:[{transaction_isolation:'serializable'}]};
 if(sql.includes('pg_current_xact_id'))return {rows:[{xid:String(++xid)}]};
 throw new Error('Изменение таблиц запрещено');}};
 await assert.rejects(M.verify(db,{},{}),{code:'RECOVERY_NEEDS_EXPLICIT_TRANSACTION'});
});
