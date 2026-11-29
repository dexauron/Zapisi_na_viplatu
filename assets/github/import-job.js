// Возобновляемая загрузка. Все данные и результаты локального задания зашифрованы.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const FORMAT='sverka-import-job-v1',UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
class ImportJob{
 constructor({queue,storage,withLock}){
  if(!queue?.profile?.id||!queue.profile.readKey||!storage||typeof queue.prepare!=='function'||typeof queue.forget!=='function')throw P.error('INVALID_IMPORT_JOB');
  this.queue=queue;this.storage=storage;this.busy=new Map();
  this.withLock=withLock||((name,run)=>{
   if(!globalThis.navigator?.locks?.request)throw P.error('IMPORT_LOCK_UNAVAILABLE');
   return globalThis.navigator.locks.request(name,{mode:'exclusive'},run);
  });
  this.context={format:FORMAT,store:queue.store,actor:queue.profile.id,epoch:queue.profile.epoch};
  this.prefix='sverka-github-import:'+queue.store+':'+queue.profile.id+':';
 }
 path(id){if(!UUID.test(id||''))throw P.error('INVALID_IMPORT_JOB');return this.prefix+id;}
 async load(id){
  let raw;try{raw=this.storage.getItem(this.path(id));}catch{throw P.error('LOCAL_STORAGE_FAILED');}
  if(!raw)throw P.error('IMPORT_JOB_NOT_FOUND');
  let envelope;try{envelope=JSON.parse(raw);}catch{throw P.error('INVALID_IMPORT_JOB');}
  const job=await P.openKey(envelope,this.queue.profile.readKey,{...this.context,importId:id});
  if(job.importId!==id||!Array.isArray(job.ids)||!job.ids.length||job.ids.some(x=>!UUID.test(x))||new Set(job.ids).size!==job.ids.length||!Number.isSafeInteger(job.next)||job.next<0||job.next>job.ids.length||!Array.isArray(job.results)||job.results.length!==job.next||!['ready','pending','completed','rejected','needs_review'].includes(job.status)||!Array.isArray(job.fingerprints)||job.fingerprints.length!==job.ids.length||typeof job.planHash!=='string'||(job.status==='completed')!==(job.next===job.ids.length))throw P.error('INVALID_IMPORT_JOB');
  return job;
 }
 async save(job){
  const envelope=await P.sealKey(job,this.queue.profile.readKey,{...this.context,importId:job.importId});
  try{this.storage.setItem(this.path(job.importId),JSON.stringify(envelope));}catch{throw P.error('LOCAL_STORAGE_FAILED');}
 }
 validate(plan){
  if(!UUID.test(plan?.importId||'')||!Number.isSafeInteger(plan.rows)||plan.rows<1||!Array.isArray(plan.operations)||plan.operations.length<2||plan.operations.length>10000)throw P.error('INVALID_IMPORT_JOB');
  let rows=0;
  for(let i=0;i<plan.operations.length;i++){
   const op=plan.operations[i];
   if(op?.type!=='rpc'||op.args?.p_import!==plan.importId||op.name!==(i===plan.operations.length-1?'finish_import':'import_docs'))throw P.error('INVALID_IMPORT_JOB');
   if(i<plan.operations.length-1){if(!Array.isArray(op.args.p_rows)||!op.args.p_rows.length)throw P.error('INVALID_IMPORT_JOB');rows+=op.args.p_rows.length;}
  }
  if(rows!==plan.rows)throw P.error('INVALID_IMPORT_JOB');
 }
 async create(plan){
  this.path(plan?.importId);return this.withLock(this.path(plan.importId),()=>this.createUnlocked(plan));
 }
 async createUnlocked(plan){
  // Внешний код не может изменить проверенный план во время подготовки подписей.
  plan=JSON.parse(P.canonical(plan));this.validate(plan);
  const hash=await P.hash(plan);
  try{const existing=await this.load(plan.importId);if(existing.planHash!==hash)throw P.error('IMPORT_JOB_CONFLICT');return existing;}
  catch(e){if(e.code!=='IMPORT_JOB_NOT_FOUND')throw e;}
  const ids=[],fingerprints=[];
  try{
   for(const op of plan.operations){const id=await this.queue.prepare(op);ids.push(id);fingerprints.push(this.queue.load(id).fingerprint);}
   const job={importId:plan.importId,planHash:hash,rows:plan.rows,ids,fingerprints,next:0,results:[],status:'ready'};
   await this.save(job);return job;
  }catch(e){for(const id of ids){try{this.queue.forget(id);}catch{}}throw e;}
 }
 async advance(id){
  this.path(id);
  if(this.busy.has(id))return this.busy.get(id);
  const task=this.withLock(this.path(id),()=>this.step(id));this.busy.set(id,task);
  try{return await task;}finally{this.busy.delete(id);}
 }
 async step(id){
  const job=await this.load(id);
  if(['completed','rejected','needs_review'].includes(job.status))return job;
  const operationId=job.ids[job.next];let item;
  try{item=this.queue.load(operationId);}catch(e){if(e.code!=='PENDING_NOT_FOUND')throw e;}
  if(item&&item.fingerprint!==job.fingerprints[job.next])throw P.error('INVALID_IMPORT_JOB');
  // Проверяем результат ПЕРЕД повторной отправкой: сервер мог сохранить команду при обрыве.
  // Даже при потере отдельного локального запроса остаются UUID/хеш в зашифрованном задании.
  const result=item?await this.queue.check(operationId,{retain:true}):
   await this.queue.readResult(operationId,job.fingerprints[job.next])||{status:'needs_review'};
  if(result.status==='confirmed'){
   job.next++;job.results.push(result.result.data??null);job.status=job.next===job.ids.length?'completed':'ready';
   // Сначала курсор задания, потом очистка запроса. При обрыве старый UUID остаётся проверяемым.
   await this.save(job);try{this.queue.forget(operationId);}catch{}
  }else if(result.status==='rejected'||result.status==='needs_review'){
   job.status=result.status;job.failure=result.result?.error??null;await this.save(job);
  }else{
   job.status='pending';await this.save(job);
   await this.queue.dispatch(operationId);
  }
  return job;
 }
}
if(typeof module==='object'&&module.exports)module.exports={ImportJob};else root.SverkaGitImportJob={ImportJob};
})(typeof window==='object'?window:globalThis);
