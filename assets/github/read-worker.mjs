import {PGlite} from '../../vendor/pglite/index.js';
import {pgcrypto} from '../../vendor/pglite/contrib/pgcrypto.js';
const version=new URL(import.meta.url).search;
// Обработчик устанавливается до асинхронных импортов: первый запрос не теряется.
let readerPromise,work=Promise.resolve();
self.onmessage=({data})=>{
 work=work.catch(()=>{}).then(async()=>{
  try{
   if(!readerPromise)readerPromise=(async()=>{
    await import('./protocol.js'+version);await import('./sql.js'+version);
    const {LocalRead}=await import('./local-read.mjs'+version);
    const response=await fetch(new URL('read-schema.sql'+version,import.meta.url));if(!response.ok)throw Error('SCHEMA_NOT_FOUND');
    return new LocalRead({PGlite,pgcrypto,schema:await response.text(),sql:self.SverkaGitSql});
   })();
   const reader=await readerPromise;
   await reader.load(data.snapshot);const result=await reader.query(data.operation);self.postMessage({id:data.id,data:result});
  }catch(e){self.postMessage({id:data.id,error:{code:e.code||'LOCAL_READ_FAILED',message:e.message}});}
 });
};
