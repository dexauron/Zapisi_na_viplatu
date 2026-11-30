// Отдельная копия Auth для приёмки восстановления. Обработчик очереди её не использует.
// Не публиковать как обычный снимок и не печатать строки/хеши паролей/токены в логах.
'use strict';
const {gzipSync,gunzipSync}=require('node:zlib');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const FORMAT='sverka-auth-recovery-v1',MAX_BYTES=64*1024*1024;
const q=x=>'"'+x.replaceAll('"','""')+'"';
const rel=name=>q('auth')+'.'+q(name);
async function layout(db){
 const tables=(await db.query("select tablename from pg_tables where schemaname='auth' order by tablename")).rows.map(r=>r.tablename);
 if(!tables.includes('users'))throw P.error('AUTH_SCHEMA_UNSUPPORTED');
 const spec=[];
 for(const table of tables){
  const columns=(await db.query(`select a.attname as name,format_type(a.atttypid,a.atttypmod) as type,a.attgenerated as generated
   from pg_attribute a where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`,['auth.'+q(table)])).rows;
  const sequences=(await db.query(`select a.attname as column,format('%I.%I',n.nspname,c.relname) as name
   from pg_attribute a join pg_depend d on d.refclassid='pg_class'::regclass and d.refobjid=a.attrelid and d.refobjsubid=a.attnum
   and d.classid='pg_class'::regclass and d.objsubid=0 and d.deptype in ('a','i')
   join pg_class c on c.oid=d.objid and c.relkind='S' join pg_namespace n on n.oid=c.relnamespace
   where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`,['auth.'+q(table)])).rows;
  spec.push({table,columns,sequences});
 }
 return spec;
}
async function capture(db){
 const isolation=(await db.query('show transaction_isolation')).rows[0].transaction_isolation;
 if(!['serializable','repeatable read'].includes(isolation))throw P.error('SNAPSHOT_NEEDS_TRANSACTION');
 const spec=await layout(db),tables={},sequences={};let size=0;
 for(const entry of spec){
  const rows=(await db.query('select row_to_json(r)::text as row from '+rel(entry.table)+' r order by row_to_json(r)::text collate "C"')).rows.map(r=>r.row);
  size+=Buffer.byteLength(S.canonical(rows));if(size>MAX_BYTES)throw P.error('AUTH_ARCHIVE_TOO_LARGE');tables[entry.table]=rows;
  for(const sequence of entry.sequences){
   // Имя и границы счётчика берутся из доверенного каталога.
   const state=(await db.query('select last_value::text,is_called from '+sequence.name)).rows[0];
   sequences[sequence.name]=state;
  }
 }
 return {format:FORMAT,spec,tables,sequences};
}
async function seal(snapshot,{store,key}){
 if(snapshot?.format!==FORMAT)throw P.error('INVALID_AUTH_ARCHIVE');
 const data=S.canonical(snapshot);if(Buffer.byteLength(data)>MAX_BYTES)throw P.error('AUTH_ARCHIVE_TOO_LARGE');
 return S.sealKey({format:FORMAT,gzip:gzipSync(data).toString('base64')},key,{store,audience:'auth_recovery',revision:1});
}
async function open(envelope,{store,key}){
 const value=await S.openKey(envelope,key,{store,audience:'auth_recovery',revision:1});
 if(value?.format!==FORMAT)throw P.error('INVALID_AUTH_ARCHIVE');
 const snapshot=JSON.parse(gunzipSync(P.un64(value.gzip,MAX_BYTES),{maxOutputLength:MAX_BYTES}).toString('utf8'));
 if(snapshot?.format!==FORMAT)throw P.error('INVALID_AUTH_ARCHIVE');return snapshot;
}
async function restore(db,snapshot){
 const target=db.connectionParameters;
 if(!target||!['127.0.0.1','localhost','::1'].includes(target.host)||![54322,55432].includes(Number(target.port))||target.database!=='postgres')throw P.error('LOCAL_RECOVERY_DATABASE_REQUIRED');
 const gate=(await db.query("select current_setting('sverka.github_ephemeral',true) as ephemeral,current_setting('sverka.auth_recovery',true) as recovery")).rows[0];
 if(gate.ephemeral!=='yes'||gate.recovery!=='yes')throw P.error('AUTH_RESTORE_REQUIRES_RECOVERY_DATABASE');
 const isolation=(await db.query('show transaction_isolation')).rows[0].transaction_isolation;
 if(!['serializable','repeatable read'].includes(isolation))throw P.error('SNAPSHOT_NEEDS_TRANSACTION');
 // Даже с default_transaction_isolation=serializable нужен один явный BEGIN.
 const xid1=(await db.query('select pg_current_xact_id()::text as xid')).rows[0].xid;
 const xid2=(await db.query('select pg_current_xact_id()::text as xid')).rows[0].xid;
 if(xid1!==xid2)throw P.error('RECOVERY_NEEDS_EXPLICIT_TRANSACTION');
 const spec=await layout(db);
 if(snapshot?.format!==FORMAT||S.canonical(spec)!==S.canonical(snapshot.spec)||S.canonical(Object.keys(snapshot.tables).sort())!==S.canonical(spec.map(s=>s.table).sort()))throw P.error('AUTH_SCHEMA_MISMATCH');
 const sequenceNames=spec.flatMap(s=>s.sequences.map(x=>x.name)).sort();
 if(S.canonical(sequenceNames)!==S.canonical(Object.keys(snapshot.sequences).sort()))throw P.error('INVALID_SEQUENCE');
 for(const name of sequenceNames){const state=snapshot.sequences[name];if(!state||!/^\d{1,19}$/.test(state.last_value)||BigInt(state.last_value)>9223372036854775807n||typeof state.is_called!=='boolean')throw P.error('INVALID_SEQUENCE');}
 for(const entry of spec)if(!Array.isArray(snapshot.tables[entry.table])||snapshot.tables[entry.table].some(s=>typeof s!=='string'))throw P.error('INVALID_AUTH_ARCHIVE');
 // Сначала должен быть восстановлен рабочий снимок с теми же исходными UUID пользователей.
 const actualIds=(await db.query('select id::text from auth.users order by id::text')).rows.map(x=>x.id);
 const expectedIds=snapshot.tables.users.map(row=>JSON.parse(row).id).sort();
 if(S.canonical(actualIds)!==S.canonical(expectedIds))throw P.error('AUTH_USER_SET_MISMATCH');
 if(snapshot.tables.schema_migrations){
  const installed=(await db.query('select row_to_json(r)::text as row from auth.schema_migrations r order by row_to_json(r)::text collate "C"')).rows.map(r=>r.row);
  if(S.canonical(installed)!==S.canonical(snapshot.tables.schema_migrations))throw P.error('AUTH_SERVICE_VERSION_MISMATCH');
 }
 const owners=(await db.query("select distinct tableowner from pg_tables where schemaname='auth'")).rows.map(r=>r.tableowner);
 if(owners.length!==1)throw P.error('AUTH_MULTIPLE_OWNERS');
 const originalRole=(await db.query('select current_user as name')).rows[0].name;
 await db.query('set local session_replication_role=replica');
 // Временная БД должна разрешать вход в уже существующую роль владельца Auth.
 // Членство/права не выдаются; отказ останавливает проверку восстановления.
 await db.query('set local role '+q(owners[0]));
 const others=spec.filter(s=>s.table!=='users'&&s.table!=='schema_migrations');
 // Без CASCADE: неизвестная внешняя связь должна остановить восстановление, а не стереть данные.
 if(others.length)await db.query('truncate '+others.map(s=>rel(s.table)).join(',')+' continue identity');
 for(const entry of spec){
  const writable=entry.columns.filter(c=>!c.generated).map(c=>c.name);
  const columns=writable.map(q).join(',');
  for(let i=0;i<snapshot.tables[entry.table].length;i+=500){
   const rows=snapshot.tables[entry.table].slice(i,i+500),payload='['+rows.join(',')+']';
   if(entry.table==='schema_migrations')continue;
   if(entry.table==='users'){
    const changes=writable.filter(c=>c!=='id');
    await db.query('update auth.users t set '+changes.map(c=>q(c)+'=r.'+q(c)).join(',')+' from json_populate_recordset(null::auth.users,$1::json) r where t.id=r.id',[payload]);
   }else await db.query('insert into '+rel(entry.table)+' ('+columns+') overriding system value select '+columns+' from json_populate_recordset(null::'+rel(entry.table)+',$1::json)',[payload]);
  }
 }
 for(const name of sequenceNames){const state=snapshot.sequences[name];await db.query('select setval($1::regclass,$2::bigint,$3)',[name,state.last_value,state.is_called]);}
 await db.query('set local role '+q(originalRole));
 await db.query('set local session_replication_role=origin');
 if(S.canonical(await capture(db))!==S.canonical(snapshot))throw P.error('AUTH_RESTORE_MISMATCH');
}
module.exports={capture,seal,open,restore};
