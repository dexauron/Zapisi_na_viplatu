// Только новая одноразовая БД на loopback. Никаких адресов рабочей базы из окружения.
'use strict';
const {Client}=require('pg');
const {build}=require('./build-read-schema.cjs');
async function initialize(db){
 const count=await db.query("select count(*)::int as n from pg_tables where schemaname in ('public','auth','private')");
 if(count.rows[0].n!==0)throw Object.assign(Error('WORKER_DATABASE_NOT_EMPTY'),{code:'WORKER_DATABASE_NOT_EMPTY'});
 await db.query('begin');
 try{await db.query(build());await db.query('commit');}catch(e){await db.query('rollback');throw e;}
}
async function main(){
 const db=new Client({host:'127.0.0.1',port:54322,user:'postgres',password:'postgres',database:'postgres'});
 await db.connect();try{await initialize(db);}finally{await db.end();}
}
if(require.main===module)main().catch(e=>{console.error(e.code||'WORKER_DATABASE_INIT_FAILED');process.exitCode=1;});
module.exports={initialize};
