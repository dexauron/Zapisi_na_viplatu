// Готовит файлы переноса только из проверенной локальной копии. В GitHub ничего не публикует.
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {Client}=require('pg');
const X=require('./sql-export.cjs'),M=require('./migration-copy.cjs'),B=require('./snapshot.cjs'),A=require('./auth-recovery.cjs');
const C=require('./credentials.cjs'),{materialize}=require('./views.cjs'),{schemaHash}=require('./worker.cjs');
async function main(env=process.env){
 const source=fs.readFileSync(env.SVERKA_SEED_SOURCE),copy=X.decode(source),options=JSON.parse(fs.readFileSync(env.SVERKA_RECOVERY_KEY));
 const hash=await schemaHash();if(options.schemaHash!==hash)throw Error('SCHEMA_MISMATCH');
 if(env.SVERKA_SOURCE_CENSUS)X.verifyCensus(copy,JSON.parse(fs.readFileSync(env.SVERKA_SOURCE_CENSUS)));
 const broker=JSON.parse(fs.readFileSync(env.SVERKA_BROKER_FILE));
 const S=require('../../assets/github/store.cjs');
 let previous=null;
 if(env.SVERKA_PREVIOUS_STATE){const e=JSON.parse(fs.readFileSync(env.SVERKA_PREVIOUS_STATE));previous=await S.openKey(e,options.key,{store:options.store,audience:'state',revision:e.revision});options.previousExtra=previous.extra;}
 Object.assign(options,{queueToken:env.SVERKA_INBOX_FILE?fs.readFileSync(env.SVERKA_INBOX_FILE,'utf8').trim():env.SVERKA_INBOX_TOKEN||null,brokerPublicKey:broker.publicKey});
 const bundle=await M.pack(copy.business,copy.auth,options);
 const db=new Client({host:'127.0.0.1',port:55432,user:'postgres',password:'local-test-only',database:'postgres'});await db.connect();
 try{
  await db.query("set timezone='UTC';select set_config('sverka.github_ephemeral','yes',false),set_config('sverka.auth_recovery','yes',false)");
  await db.query('begin isolation level serializable');
  const verified=await M.verify(db,bundle,options);
  const issued=await C.initialize(db,copy.auth,options),visible=await materialize(db,{store:options.store,profiles:issued.extra.profiles,previous:previous?.extra?.views||{},workspace:issued.extra.workspace||{}});
  const current=await B.exportDatabase(db);
  if(S.canonical(current)!==S.canonical(copy.business))throw Error('SEED_CHANGED_SOURCE_ROWS');
  const sourceProof={takenAt:copy.metadata.takenAt,sha256:createHash('sha256').update(source).digest('hex'),census:X.census(copy)};
  const encoded=await B.encodeSnapshot(current,{...options,previous,extra:{...issued.extra,views:visible.views,sourceProof}});
  const files=[...encoded.files,...issued.files,...visible.files,{path:'data/v1/recovery/auth.enc',envelope:await A.seal(copy.auth,options)}];
  const directory=path.resolve(env.SVERKA_SEED_OUTPUT);fs.mkdirSync(directory,{recursive:true,mode:0o700});
  for(const f of files){const target=path.join(directory,f.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(f.envelope),{mode:0o600});}
  const summary={...verified,schemaHash:hash,sourceProof:{takenAt:sourceProof.takenAt,sha256:sourceProof.sha256},profiles:Object.values(issued.extra.profiles).reduce((m,p)=>(m[p.kind]=(m[p.kind]||0)+1,m),{}),files:files.length,totalBytes:files.reduce((n,f)=>n+Buffer.byteLength(JSON.stringify(f.envelope)),0)};
  fs.writeFileSync(path.join(directory,'verification.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary));
 }finally{await db.query('rollback');await db.end();}
}
if(require.main===module)main().catch(e=>{console.error(e.code||e.message||'SEED_FAILED');process.exitCode=1;});
module.exports={main};
