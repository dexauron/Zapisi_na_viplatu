'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../scripts/github/auth-recovery.cjs');
test('Пометки временной базы не разрешают восстановление на удалённый адрес или чужой порт',async()=>{
 for(const connectionParameters of [{host:'database.example',port:54322,database:'postgres'},{host:'127.0.0.1',port:5432,database:'postgres'},{host:'localhost',port:54322,database:'production'}]){
  let called=false;await assert.rejects(A.restore({connectionParameters,query:async()=>{called=true;}},{}),{code:'LOCAL_RECOVERY_DATABASE_REQUIRED'});assert.equal(called,false);
 }
});
test('Отдельное восстановление требует явной транзакции даже при serializable по умолчанию',async()=>{
 let xid=0;const db={connectionParameters:{host:'127.0.0.1',port:54322,database:'postgres'},query:async sql=>{
  if(sql.includes('current_setting'))return {rows:[{ephemeral:'yes',recovery:'yes'}]};
  if(sql==='show transaction_isolation')return {rows:[{transaction_isolation:'serializable'}]};
  if(sql.includes('pg_current_xact_id'))return {rows:[{xid:String(++xid)}]};
  throw new Error('Не должно быть изменений');
 }};
 await assert.rejects(A.restore(db,{}),{code:'RECOVERY_NEEDS_EXPLICIT_TRANSACTION'});
});
