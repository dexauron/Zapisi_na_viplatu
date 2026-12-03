// План и курсор большого импорта: исходные строки сохраняются зашифрованными до подтверждения.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i,encoder=new TextEncoder();
const size=value=>encoder.encode(P.canonical(value)).length;
function plan({groups,scopes=[],files=[]},{maxBytes=6*1024*1024,maxRows=12000}={}){
 if(!Array.isArray(groups)||!groups.length||!Array.isArray(scopes)||!Array.isArray(files))throw P.error('INVALID_IMPORT');
 const importId=globalThis.crypto.randomUUID(),operations=[];let total=0,totalBytes=0,rows=0,bytes=0;
 const fresh=()=>({type:'import_docs_batch',importId,groups:[],finish:null});let current=fresh();bytes=size(current);
 const append=group=>{
  const n=size(group);
  if(n+size(fresh())>maxBytes)throw P.error('IMPORT_ROW_TOO_LARGE');
  if(current.groups.length&&(bytes+n+1>maxBytes||rows+group.rows.length>maxRows)){operations.push(current);current=fresh();bytes=size(current);rows=0;}
  current.groups.push(group);bytes+=n+1;rows+=group.rows.length;
 };
 for(const group of groups){
  if(!Array.isArray(group?.fields)||!Array.isArray(group.rows)||!group.fields.length||new Set(group.fields).size!==group.fields.length||group.fields.some(f=>typeof f!=='string'))throw P.error('INVALID_IMPORT');
  let chunk=[],chunkBytes=size({fields:group.fields,rows:[]});
  for(const row of group.rows){
   if(!row||typeof row!=='object'||Array.isArray(row)||++total>100000)throw P.error('INVALID_IMPORT');
   const n=size(row);totalBytes+=n;if(totalBytes>64*1024*1024)throw P.error('IMPORT_TOO_LARGE');
   if(chunk.length&&(chunk.length===2000||chunkBytes+n+1>Math.min(maxBytes-1024,1024*1024))){append({fields:group.fields,rows:chunk});chunk=[];chunkBytes=size({fields:group.fields,rows:[]});}
   chunk.push(row);chunkBytes+=n+1;
  }
  if(chunk.length)append({fields:group.fields,rows:chunk});
 }
 if(!total)throw P.error('EMPTY_IMPORT');
 const finish={scopes,files};
 if(size(finish)+size(fresh())>maxBytes)throw P.error('IMPORT_METADATA_TOO_LARGE');
 if(size(current)+size(finish)>maxBytes){operations.push(current);current=fresh();}
 current.finish=finish;operations.push(current);
 return JSON.parse(P.canonical({importId,operations,rows:total,files,next:0,results:[],status:'pending'}));
}
class Flow{
 constructor({storage,store,profile,execute,acknowledge=async()=>{},withLock}){
  this.storage=storage;this.profile=profile;this.execute=execute;this.acknowledge=acknowledge;
  this.key='import-flow:'+profile.id;this.context={format:'sverka-import-flow-v1',store,actor:profile.id,epoch:profile.epoch};
  this.withLock=withLock||((name,run)=>{if(!globalThis.navigator?.locks?.request)throw P.error('IMPORT_LOCK_UNAVAILABLE');return globalThis.navigator.locks.request(name,run);});
 }
 async load(){
  const encrypted=await this.storage.get('ciphertext',this.key);if(!encrypted)return null;
  const job=await P.openKey(encrypted,this.profile.readKey,this.context);
  if(!UUID.test(job?.importId||'')||!Array.isArray(job.operations)||!job.operations.length||!Number.isInteger(job.next)||job.next<0||job.next>job.operations.length||!Array.isArray(job.results)||job.results.length!==job.next||!['pending','completed','rejected','needs_review'].includes(job.status)||(job.status==='completed')!==(job.next===job.operations.length)||job.operations.some((op,i)=>op.type!=='import_docs_batch'||op.importId!==job.importId||!Array.isArray(op.groups)||!!op.finish!==(i===job.operations.length-1)))throw P.error('INVALID_IMPORT_JOB');
  return job;
 }
 async save(job){
  await this.storage.put('ciphertext',this.key,await P.sealKey(job,this.profile.readKey,this.context));
  const confirmedRows=job.operations.slice(0,job.next).reduce((sum,op)=>sum+op.groups.reduce((n,g)=>n+g.rows.length,0),0);
  const summary={importId:job.importId,status:job.status,rows:job.rows,confirmedRows,next:job.next,total:job.operations.length,files:job.files,failure:job.failure||null};
  await this.storage.put('ciphertext',this.key+':summary',await P.sealKey(summary,this.profile.readKey,{...this.context,purpose:'summary'}));
 }
 async summary(){const value=await this.storage.get('ciphertext',this.key+':summary');return value?P.openKey(value,this.profile.readKey,{...this.context,purpose:'summary'}):null;}
 async create(input,options){
  return this.withLock(this.context.store+':'+this.key,async()=>{const prior=await this.load();if(['pending','needs_review'].includes(prior?.status))throw P.error('IMPORT_ALREADY_PENDING');const job=plan(input,options);await this.save(job);return job;});
 }
 async run(progress=()=>{}){
  return this.withLock(this.context.store+':'+this.key,async()=>{
   const job=await this.load();if(!job)return null;
   if(job.status==='rejected')throw Object.assign(P.error(job.failure||'IMPORT_REJECTED'),{receipt:true});
   if(job.status==='needs_review')throw P.error('COMMAND_EXPIRED');
   if(job.next)await this.acknowledge(job.operations[job.next-1]).catch(()=>{});
   while(job.next<job.operations.length){
    progress(job);const operation=job.operations[job.next];let result;
    try{result=await this.execute(operation);}catch(error){if(error.receipt||error.code==='COMMAND_EXPIRED'){job.status=error.receipt?'rejected':'needs_review';job.failure=error.code||'IMPORT_REJECTED';await this.save(job);}throw error;}
    job.results.push(result);job.next++;job.status=job.next===job.operations.length?'completed':'pending';
    // Квитанция и прежний UUID остаются до сохранения курсора, включая сбой IndexedDB.
    await this.save(job);await this.acknowledge(operation).catch(()=>{});
   }
   progress(job);return job;
  });
 }
}
const api={plan,Flow};if(typeof module==='object'&&module.exports)module.exports=api;else root.SverkaGitImportBatch=api;
})(typeof window==='object'?window:globalThis);
