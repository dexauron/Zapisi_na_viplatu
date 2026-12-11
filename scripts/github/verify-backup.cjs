// Проверка копии только в отдельном PostgreSQL/WASM в памяти, без сетевого адреса БД.
// На диск не записываются расшифрованные строки, ключи или проверочная операция.
'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const snapshots=require('./snapshot.cjs'),{execute}=require('./postgres.cjs');
const {schemaHash}=require('./worker.cjs'),{build}=require('./build-read-schema.cjs');
const quote=name=>'"'+name.replaceAll('"','""')+'"';

async function checkLinks(db){
 const links=(await db.query(`select c.conrelid::regclass::text as child,c.confrelid::regclass::text as parent,
 array(select a.attname from unnest(c.conkey) with ordinality k(n,pos) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.n order by k.pos) as children,
 array(select a.attname from unnest(c.confkey) with ordinality k(n,pos) join pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.n order by k.pos) as parents
 from pg_constraint c join pg_namespace n on n.oid=c.connamespace where c.contype='f' and n.nspname in ('public','private')`)).rows;
 for(const link of links){
  const nonnull=link.children.map(n=>'c.'+quote(n)+' is not null').join(' and ');
  const match=link.children.map((n,i)=>'c.'+quote(n)+'=p.'+quote(link.parents[i])).join(' and ');
  const count=(await db.query('select count(*)::text as n from '+link.child+' c where '+nonnull+' and not exists(select 1 from '+link.parent+' p where '+match+')')).rows[0].n;
  if(count!=='0')throw P.error('BACKUP_HAS_BROKEN_LINKS');
 }
 return links.length;
}

async function verifyBackup({snapshotDirectory,keyFile,onProgress=()=>{}}){
 const started=performance.now(),directory=path.resolve(snapshotDirectory);
 // Ключ передаётся только путём к отдельно сохранённому JSON. Файлы .env не читаются.
 if(!/\.json$/i.test(keyFile)||path.basename(keyFile).startsWith('.env'))throw P.error('RECOVERY_KEY_JSON_REQUIRED');
 const access=JSON.parse(await fs.readFile(keyFile,'utf8'));
 if(P.un64(access.key,32).length!==32)throw P.error('INVALID_KEY');
 const read=async name=>{
  if(!/^data\/v1\/[a-zA-Z0-9_/-]+\.enc$/.test(name)||name.includes('..'))throw P.error('INVALID_BACKUP_PATH');
  return JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
 };
 const schema=await schemaHash(),envelope=await read('data/v1/state.enc');
 const root=await S.openKey(envelope,access.key,{store:access.store,audience:'state',revision:envelope.revision});
 const snapshot=await snapshots.decodeSnapshot(root,{store:access.store,key:access.key,schemaHash:schema,read});
 onProgress('SNAPSHOT_VERIFIED');
 const [{PGlite},{pgcrypto}]=await Promise.all([
  import(pathToFileURL(path.join(__dirname,'../../vendor/pglite/index.js')).href),
  import(pathToFileURL(path.join(__dirname,'../../vendor/pglite/contrib/pgcrypto.js')).href)
 ]);
 const db=new PGlite({extensions:{pgcrypto}});
 try{
  await db.waitReady;await db.exec(build());
  await db.exec("begin isolation level serializable;select set_config('sverka.github_ephemeral','yes',true)");
  await snapshots.restoreDatabase(db,snapshot);
  const links=await checkLinks(db),restoredAt=performance.now();
  onProgress('DATABASE_RESTORED');
  // Новые вымышленные автор, поставщик и заказ принадлежат только этой копии в памяти.
  const userId=randomUUID();
  await db.query("insert into auth.users(id,email,aud,role,created_at,updated_at) values($1,$2,'authenticated','authenticated',now(),now())",[userId,'recovery-fixture-'+userId+'@example.invalid']);
  await db.query("insert into public.staff(user_id,login,full_name,role) values($1,$2,'Проверка восстановления','admin')",[userId,'recovery_'+userId.replaceAll('-','')]);
  const actor={kind:'staff',active:true,userId};
  const rep=await execute(db,actor,{type:'table',table:'reps',action:'insert',row:{full_name:'Проверка восстановления: вымышленный поставщик'},single:true});
  await db.query('reset role');
  const order=await execute(db,actor,{type:'table',table:'orders',action:'insert',row:{rep_id:rep.id,amount:'123.45',order_date:'2026-12-10'},single:true});
  await db.query('reset role');await db.query('commit');
  const saved=(await db.query('select amount::text as amount,status from public.orders where id=$1',[order.id])).rows[0];
  if(saved?.amount!=='123.45'||saved.status!=='ordered')throw P.error('RECOVERY_WRITE_FAILED');
  const rows=snapshot.chunks.reduce((n,c)=>n+c.count,0);
  return {verified:true,engine:'isolated-postgresql-wasm',format:root.format,schemaHash:schema,tables:snapshot.spec.length,rows,foreignKeysChecked:links,exactRows:true,testWrite:true,restoreSeconds:Number(((restoredAt-started)/1000).toFixed(3)),totalSeconds:Number(((performance.now()-started)/1000).toFixed(3))};
 }finally{await db.close();}
}

async function main(){
 const [snapshotDirectory,keyFile,report]=process.argv.slice(2);
 if(!snapshotDirectory||!keyFile)throw P.error('SNAPSHOT_DIRECTORY_AND_KEY_FILE_REQUIRED');
 const result=await verifyBackup({snapshotDirectory,keyFile,onProgress:code=>console.error(code)});
 if(report)await fs.writeFile(report,JSON.stringify(result,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify(result));
}
if(require.main===module)main().catch(error=>{console.error(/^[A-Z0-9_]{2,60}$/.test(error.code||'')?error.code:'BACKUP_VERIFICATION_FAILED');process.exitCode=1;});
module.exports={verifyBackup,checkLinks};
