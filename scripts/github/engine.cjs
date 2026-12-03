// Команда и её результат публикуются в одном git-коммите со снимком базы.
// Локальная SQL-транзакция всегда откатывается: это одноразовая рабочая копия.
'use strict';
const P=require('../../assets/github/protocol.js');
const S=require('../../assets/github/store.cjs');
const {processCommand}=require('./processor.cjs');
const {execute,actorContext}=require('./postgres.cjs');
const {decodeSnapshot,restoreDatabase,exportDatabase,encodeSnapshot}=require('./snapshot.cjs');
const {materialize}=require('./views.cjs');
const credentials=require('./credentials.cjs');
const uploads=require('./uploads.cjs');
const workspace=require('./workspace.cjs');
async function command(signed,{db,repository,read,store,key,schemaHash,queueToken=null,brokerPublicKey=null,now=Date.now()}){
 const head=await repository.head();
 // read(path, head) обязательно читает этот коммит, не меняющуюся вершину ветки.
 const envelope=await read('data/v1/state.enc',head);
 const root=await S.openKey(envelope,key,{store,audience:'state',revision:envelope.revision});
 const profile=root.extra?.profiles?.[signed?.body?.actor];
 await P.verify(signed,profile,store,{now,checkTime:false});
 if(root.format!=='sverka-snapshot-v2'||root.store!==store||root.schemaHash!==schemaHash||!Number.isSafeInteger(root.revision)||root.revision<1)throw P.error('SCHEMA_MISMATCH');
 // Части загрузки меняют только закрытый буфер, без восстановления всей БД.
 if(signed.body.operation.type==='upload_part'){
  const ledger={...root.extra.ledger};let stageFiles=[];
  return processCommand(signed,{store,profiles:root.extra.profiles,ledger,now,
   run:async(actor,operation,accept)=>{
    const before=JSON.parse(JSON.stringify(root.extra));let result;
    try{const staged=await uploads.stage(actor,operation,root.extra,{store,key,now});stageFiles=staged.files;result={ok:true,data:staged.data};}
    catch(e){root.extra=before;stageFiles=[];result={ok:false,error:{code:e.code||'UPLOAD_FAILED'}};}
    return accept(result);
   },
   commit:async({key:operationKey,entry,operationId})=>{
    const revision=root.revision+1,nextRoot={...root,revision,extra:{...root.extra,ledger:{...ledger,[operationKey]:entry}}};
    const next={files:[{path:'data/v1/state.enc',envelope:await S.sealKey(nextRoot,key,{store,audience:'state',revision})}]};
    const audience=profile.id+'_'+operationId;
    next.files.push(...stageFiles,{path:'data/v1/receipts/'+audience+'.enc',envelope:await S.sealKey(entry,profile.readKey,{store,audience,revision:1})});
    await repository.commit(head,next.files,operationId);
   }
  });
 }
 const snapshot=await decodeSnapshot(root,{store,key,schemaHash,read:path=>read(path,head)});
 await db.query('begin isolation level serializable');
 try{
  // Пометка должна быть поставлена доверенным запуском рабочего окружения заранее.
  await restoreDatabase(db,snapshot);
  await actorContext(db,profile);await db.query('reset role');
  const ledger={...root.extra.ledger};let accessFiles=[];
  return await processCommand(signed,{store,profiles:root.extra.profiles,ledger,now,
   run:async(actor,operation,accept)=>{
    await db.query('savepoint operation');let result;const before=JSON.parse(JSON.stringify(root.extra));
    try{
     if(operation.type==='uploaded')operation=await uploads.assemble(actor,operation,root.extra,{store,key,now,read:path=>read(path,head)});
     if(operation.type==='admin'){const admin=await credentials.admin(db,actor,operation.input,root.extra,{store,queueToken,brokerPublicKey});accessFiles=admin.files;result={ok:true,data:admin.data};}
     else if(operation.type==='reconcile_many')result={ok:true,data:await require('./reconcile-batch.cjs').reconcileMany(db,actor,operation.reps)};
     else if(operation.type==='import_docs_batch')result={ok:true,data:await require('./import-batch.cjs').importBatch(db,actor,operation)};
     else if(operation.type==='workspace'){const changed=await workspace.execute(db,actor,operation.input,root.extra,{store,now});accessFiles=changed.files;result={ok:true,data:changed.data};}
     else result={ok:true,data:await execute(db,actor,operation)};
     await db.query('reset role');await db.query('release savepoint operation');
    }
    catch(e){
     root.extra=before;accessFiles=[];
     await db.query('rollback to savepoint operation');await db.query('reset role');await db.query('release savepoint operation');
     // Текст SQL-ошибки может содержать данные. Он не попадает в журнал Actions.
     result={ok:false,error:{code:/^[A-Z0-9_]{2,60}$/.test(e.code||'')?e.code:'COMMAND_FAILED'}};
    }
    return accept(result);
   },
   commit:async({key:operationKey,entry,operationId})=>{
    if(root.extra.credentials)accessFiles.push(...await credentials.syncLinks(db,root.extra,{store,queueToken,brokerPublicKey}));
    const visible=await materialize(db,{store,profiles:root.extra.profiles,previous:root.extra.views,workspace:root.extra.workspace});
    const state=await exportDatabase(db);
    const next=await encodeSnapshot(state,{store,key,schemaHash,previous:root,extra:{...root.extra,views:visible.views,ledger:{...ledger,[operationKey]:entry}}});
    next.files.push(...visible.files,...accessFiles);
    // Ответ читает только инициатор. Факт готовности виден лишь после того же коммита.
    const audience=profile.id+'_'+operationId;
    next.files.push({path:'data/v1/receipts/'+audience+'.enc',envelope:await S.sealKey(entry,profile.readKey,{store,audience,revision:1})});
    await repository.commit(head,next.files,operationId);
   }
  });
 }finally{await db.query('rollback');}
}
module.exports={command};
