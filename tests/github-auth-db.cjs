// Только локальная одноразовая БД. Все пользователи и секреты тестовые, транзакция откатывается.
'use strict';
const assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto');
if(process.env.DB_URL){const u=new URL(process.env.DB_URL);if(!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||!['54322','55432'].includes(u.port)||u.pathname!=='/postgres'||u.search||u.hash)throw new Error('LOCAL_TEST_DATABASE_REQUIRED');}
const {Client}=require(process.env.PG_MODULE||'pg'),A=require('../scripts/github/auth-recovery.cjs'),S=require('../assets/github/store.cjs'),B=require('../scripts/github/snapshot.cjs');
const db=new Client(process.env.DB_URL?{connectionString:process.env.DB_URL}:{host:'127.0.0.1',port:55432,user:'postgres',password:'local-test-only',database:'postgres'});
let phase='connect',checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
(async()=>{
 await db.connect();await db.query('begin isolation level serializable');
 phase='fixtures';
 const id=randomUUID(),session=randomUUID(),token='fictional-refresh-'+randomUUID(),passwordHash='fictional-password-hash-'+randomUUID();
 await db.query('insert into auth.users(id,email,encrypted_password,created_at,updated_at) values($1,$2,$3,now(),now())',[id,'recovery-fixture@test.local',passwordHash]);
 await db.query('insert into auth.sessions(id,user_id,created_at,updated_at) values($1,$2,now(),now())',[session,id]);
 await db.query('insert into auth.refresh_tokens(token,user_id,session_id,revoked,created_at,updated_at) values($1,$2,$3,false,now(),now())',[token,id,session]);
 phase='capture';
 await db.query('set local role postgres');
 const source=await A.capture(db);await db.query('reset role');
 const business=await B.exportDatabase(db),key=randomBytes(32).toString('base64'),store='auth_recovery_test';
 ok(source.tables.users.some(r=>r.includes(passwordHash))&&source.tables.sessions.some(r=>r.includes(session))&&source.tables.refresh_tokens.some(r=>r.includes(token)),'Полные поля пароля, сессия и токен вошли в архив');
 const envelope=await A.seal(source,{store,key});
 const raw=JSON.stringify(envelope);ok(![passwordHash,token,'recovery-fixture@test.local'].some(s=>raw.includes(s)),'Архив не раскрывает исходные секреты');
 const decoded=await A.open(envelope,{store,key});ok(S.canonical(source)===S.canonical(decoded),'Архив расшифровывается без потери строк');
 await assert.rejects(A.open(envelope,{store,key:randomBytes(32).toString('base64')}));checks++;
 await assert.rejects(A.restore(db,decoded),{code:'AUTH_RESTORE_REQUIRES_RECOVERY_DATABASE'});checks++;
 await db.query("select set_config('sverka.github_ephemeral','yes',true)");
 phase='business-restore';
 await B.restoreDatabase(db,business);
 phase='password-projection';
 ok((await db.query('select encrypted_password from auth.users where id=$1',[id])).rows[0].encrypted_password!==passwordHash,'Обычный рабочий снимок не восстанавливает поле пароля Auth');
 phase='recovery-gate';
 await assert.rejects(A.restore(db,decoded),{code:'AUTH_RESTORE_REQUIRES_RECOVERY_DATABASE'});checks++;
 await db.query("select set_config('sverka.auth_recovery','yes',true)");
 phase='schema-guard';
 await assert.rejects(A.restore(db,{...decoded,spec:[]}),{code:'AUTH_SCHEMA_MISMATCH'});checks++;
 if(decoded.tables.schema_migrations){phase='service-version-guard';const different=structuredClone(decoded);different.tables.schema_migrations=[...different.tables.schema_migrations,JSON.stringify({version:'99999999999999'})];await assert.rejects(A.restore(db,different),{code:'AUTH_SERVICE_VERSION_MISMATCH'});checks++;}
 phase='auth-restore';
 await A.restore(db,decoded);checks++;
 ok(S.canonical(await A.capture(db))===S.canonical(source),'Полный Auth восстановлен побайтово, включая счётчики и служебные данные');
 ok(S.canonical(await B.exportDatabase(db))===S.canonical(business),'Рабочие строки и ссылки не изменились после восстановления Auth');
 ok((await db.query('select encrypted_password from auth.users where id=$1',[id])).rows[0].encrypted_password===passwordHash,'Исходный хеш пароля сохранился');
 const M=require('../scripts/github/migration-copy.cjs'),options={store,key,schemaHash:'a'.repeat(64)};
 const bundle=await M.pack(business,source,options);
 const proof=await M.verify(db,bundle,options);ok(proof.verified,'Единый пакет бизнеса и Auth восстановлен и повторно сверен');
 ok(S.canonical(await B.exportDatabase(db))===S.canonical(business),'Проверка единого пакета сохранила исходные строки');
 console.log('GitHub Auth recovery PASS: '+checks+' checks; fictional data rolled back; live Auth sign-in not tested');
})().catch(e=>{console.error('AUTH_RECOVERY_'+phase.toUpperCase().replaceAll('-','_')+': '+(/^[A-Z0-9_]{2,60}$/.test(e.code||'')?e.code:'AUTH_TEST_FAILED'));if(e.code==='ERR_ASSERTION')console.error('ASSERT_CODES expected='+String(e.expected?.code||'none')+' actual='+String(e.actual?.code||'none'));process.exitCode=1;}).finally(async()=>{await db.query('rollback').catch(()=>{});await db.end();});
