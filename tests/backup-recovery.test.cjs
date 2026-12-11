'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {verifyBackup}=require('../scripts/github/verify-backup.cjs');
const S=require('../assets/github/store.cjs');
const {encodeSnapshot,exportDatabase}=require('../scripts/github/snapshot.cjs');
const {schemaHash}=require('../scripts/github/worker.cjs');
const {build}=require('../scripts/github/build-read-schema.cjs');
test('Копия восстанавливается отдельно с точными строками, связями и новой записью',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-recovery-fixture-'));
 const [{PGlite},{pgcrypto}]=await Promise.all([import('../vendor/pglite/index.js'),import('../vendor/pglite/contrib/pgcrypto.js')]);
 const db=new PGlite({extensions:{pgcrypto}}),store='recovery_fixture',key=randomBytes(32).toString('base64');
 try{
  await db.waitReady;await db.exec(build());await db.exec('begin isolation level serializable');
  const snapshot=await exportDatabase(db),hash=await schemaHash();
  const encoded=await encodeSnapshot(snapshot,{store,key,schemaHash:hash});
  for(const file of encoded.files){const target=path.join(directory,file.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,JSON.stringify(file.envelope));}
  const keyFile=path.join(directory,'fixture-key.json');await fs.writeFile(keyFile,JSON.stringify({store,key}),{mode:0o600});
  const report=await verifyBackup({snapshotDirectory:directory,keyFile});
  assert.equal(report.verified,true);assert.equal(report.tables,18);assert.ok(report.foreignKeysChecked>0);assert.equal(report.exactRows,true);assert.equal(report.testWrite,true);
  // Неверный ключ и несовместимый старый формат должны отказать до восстановления.
  await fs.writeFile(keyFile,JSON.stringify({store,key:randomBytes(32).toString('base64')}));
  await assert.rejects(verifyBackup({snapshotDirectory:directory,keyFile}),{code:'DECRYPT_FAILED'});
  await fs.writeFile(keyFile,JSON.stringify({store,key}));
  const old=await S.sealKey({...encoded.root,format:'sverka-snapshot-v1'},key,{store,audience:'state',revision:encoded.root.revision});
  await fs.writeFile(path.join(directory,'data/v1/state.enc'),JSON.stringify(old));
  await assert.rejects(verifyBackup({snapshotDirectory:directory,keyFile}),{code:'SCHEMA_MISMATCH'});
 }finally{await db.close();await fs.rm(directory,{recursive:true,force:true});}
});
