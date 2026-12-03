// Несколько прежних пачек SQL и завершающая сверка — один атомарный результат очереди.
'use strict';
const P=require('../../assets/github/protocol.js'),{execute,actorContext}=require('./postgres.cjs');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
async function importBatch(db,actor,operation){
 if(operation?.type!=='import_docs_batch'||!UUID.test(operation.importId||'')||!Array.isArray(operation.groups)||operation.groups.length>100||operation.groups.some(g=>!Array.isArray(g?.fields)||!Array.isArray(g.rows)||!g.rows.length||g.rows.length>2000)||operation.groups.reduce((n,g)=>n+g.rows.length,0)>12000||!operation.groups.length&&!operation.finish||operation.finish&&(!Array.isArray(operation.finish.scopes)||!Array.isArray(operation.finish.files)))throw P.error('INVALID_IMPORT');
 if(await actorContext(db,actor)!=='admin')throw P.error('ACCESS_DENIED');await db.query('reset role');
 const result={added:0,updated:0,same:0,skipped:0,reps_added:0,finish:null};
 for(const group of operation.groups){
  // import_docs создаёт временную _src на одну транзакцию. Между вызовами
  // очищается только эта таблица одноразового обработчика, не документы магазина.
  await db.query('drop table if exists pg_temp._src');
  const part=await execute(db,actor,{type:'rpc',name:'import_docs',args:{p_import:operation.importId,p_fields:group.fields,p_rows:group.rows}});await db.query('reset role');
  for(const key of ['added','updated','same','skipped','reps_added'])result[key]+=part[key]||0;
 }
 if(operation.finish){
  const finished=await execute(db,actor,{type:'rpc',name:'finish_import',args:{p_import:operation.importId,p_scopes:operation.finish.scopes,p_files:operation.finish.files}});await db.query('reset role');
  const reps=finished.reps||[],counts={orders:0,payouts_linked:0,payouts_reserved:0};
  for(let i=0;i<reps.length;i+=5000){const part=await require('./reconcile-batch.cjs').reconcileMany(db,actor,reps.slice(i,i+5000));for(const key of Object.keys(counts))counts[key]+=part[key]||0;}
  result.finish={...finished,...counts};
 }
 return result;
}
module.exports={importBatch};
