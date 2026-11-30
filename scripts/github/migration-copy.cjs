// Согласованная шифрованная копия бизнеса и полного Auth. Не переключает программу.
'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const B=require('./snapshot.cjs'),A=require('./auth-recovery.cjs');
const FORMAT='sverka-migration-copy-v1';
function signature(business,auth,key){return createHmac('sha256',P.un64(key,32)).update('sverka-migration-copy-v1\0').update(S.canonical({business,auth})).digest('hex');}
function sameUsers(business,auth){
 const spec=business.spec.find(s=>s.table==='auth.users'),rows=business.chunks.filter(c=>c.id.startsWith('auth_users_')).flatMap(c=>JSON.parse(c.data)).map(JSON.parse);
 const users=auth.tables?.users?.map(JSON.parse);
 if(!spec||!users||new Set(users.map(u=>u.id)).size!==users.length||users.length!==rows.length||new Set(rows.map(u=>u.id)).size!==rows.length)throw P.error('COPY_AUTH_USER_MISMATCH');
 const index=new Map(users.map(u=>[u.id,u]));
 for(const row of rows){const user=index.get(row.id);if(!user||S.canonical(Object.fromEntries(spec.columns.map(k=>[k,user[k]])))!==S.canonical(row))throw P.error('COPY_AUTH_USER_MISMATCH');}
}
async function pack(business,auth,options){
 sameUsers(business,auth);
 const extra={migrationCopy:{digest:signature(business,auth,options.key)}};
 const encoded=await B.encodeSnapshot(business,{...options,previous:null,extra});
 const bundle={format:FORMAT,files:encoded.files,auth:await A.seal(auth,options)};
 await unpack(bundle,options);return bundle;
}
async function unpack(bundle,options){
 if(!bundle||bundle.format!==FORMAT||Object.keys(bundle).sort().join(',')!=='auth,files,format'||!Array.isArray(bundle.files)||bundle.files.length>1000)throw P.error('INVALID_MIGRATION_COPY');
 const files=new Map();
 for(const f of bundle.files){if(!f||typeof f.path!=='string'||files.has(f.path))throw P.error('INVALID_MIGRATION_COPY');files.set(f.path,f.envelope);}
 const envelope=files.get('data/v1/state.enc');
 if(!envelope)throw P.error('INVALID_MIGRATION_COPY');
 const root=await S.openKey(envelope,options.key,{store:options.store,audience:'state',revision:envelope.revision});
 const expected=['data/v1/state.enc',...Object.values(root.chunks).filter(c=>c.path!==null).map(c=>c.path)];
 if(expected.length!==files.size||expected.some(p=>!files.has(p)))throw P.error('INVALID_MIGRATION_COPY');
 const business=await B.decodeSnapshot(root,{...options,read:async path=>files.get(path)}),auth=await A.open(bundle.auth,options);
 const digest=root.extra?.migrationCopy?.digest;
 if(typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)||!timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(signature(business,auth,options.key),'hex')))throw P.error('COPY_SNAPSHOT_MISMATCH');
 sameUsers(business,auth);return {business,auth};
}
async function capture(db,options){
 // Транзакцией управляет вызывающий процесс: один BEGIN READ ONLY для обеих копий.
 const readOnly=(await db.query('show transaction_read_only')).rows[0].transaction_read_only;
 if(readOnly!=='on')throw P.error('COPY_REQUIRES_READ_ONLY_TRANSACTION');
 const business=await B.exportDatabase(db),auth=await A.capture(db);
 return pack(business,auth,options);
}
async function verify(db,bundle,options){
 // Защита проверяется ДО первого TRUNCATE. Даже верный ключ не разрешает рабочую БД.
 const t=db.connectionParameters;
 if(!t||!['127.0.0.1','localhost','::1'].includes(t.host)||![54322,55432].includes(Number(t.port))||t.database!=='postgres')throw P.error('LOCAL_RECOVERY_DATABASE_REQUIRED');
 const gate=(await db.query("select current_setting('sverka.github_ephemeral',true) as ephemeral,current_setting('sverka.auth_recovery',true) as recovery")).rows[0];
 if(gate.ephemeral!=='yes'||gate.recovery!=='yes')throw P.error('AUTH_RESTORE_REQUIRES_RECOVERY_DATABASE');
 const isolation=(await db.query('show transaction_isolation')).rows[0].transaction_isolation;
 if(!['serializable','repeatable read'].includes(isolation))throw P.error('SNAPSHOT_NEEDS_TRANSACTION');
 const xid1=(await db.query('select pg_current_xact_id()::text as xid')).rows[0].xid;
 const xid2=(await db.query('select pg_current_xact_id()::text as xid')).rows[0].xid;
 if(xid1!==xid2)throw P.error('RECOVERY_NEEDS_EXPLICIT_TRANSACTION');
 const {business,auth}=await unpack(bundle,options);
 await B.restoreDatabase(db,business);await A.restore(db,auth);
 if(S.canonical(await B.exportDatabase(db))!==S.canonical(business)||S.canonical(await A.capture(db))!==S.canonical(auth))throw P.error('COPY_RESTORE_MISMATCH');
 return {verified:true,businessRows:business.chunks.reduce((n,c)=>n+c.count,0),authRows:Object.values(auth.tables).reduce((n,rows)=>n+rows.length,0)};
 // COMMIT/ROLLBACK и проверка настоящего входа остаются обязанностью стенда приёмки.
}
module.exports={pack,unpack,capture,verify};
