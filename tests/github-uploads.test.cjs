'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),U=require('../scripts/github/uploads.cjs');
test('Большая команда собирается точно; неполная, чужая и подменённая части отклоняются',async()=>{
 const actor={id:randomUUID(),kind:'staff',active:true},uploadId=randomUUID(),extra={},store='uploads_fixture',key=randomBytes(32).toString('base64'),now=Date.now(),files=new Map();
 const operation={type:'rpc',name:'import_docs',args:{p_rows:Array.from({length:250},(_,i)=>({num:'00'+i,name:'Вымышленная строка «проверка»',amount:'1200.10'}))}};
 const bytes=Buffer.from(P.canonical(operation)),hash=await P.hash(operation),total=Math.ceil(bytes.length/15360),base={store,key,now,read:async p=>files.get(p)};
 for(let i=0;i<total;i++){
  const op={uploadId,hash,index:i,total,data:bytes.subarray(i*15360,(i+1)*15360).toString('base64')};
  const result=await U.stage(actor,op,extra,base);for(const f of result.files)files.set(f.path,f.envelope);
  assert.equal((await U.stage(actor,op,extra,base)).files.length,0);
  if(i<total-1)await assert.rejects(U.assemble(actor,{uploadId,hash},extra,base),{code:'UPLOAD_INCOMPLETE'});
  await assert.rejects(U.stage(actor,{...op,data:Buffer.from('подмена').toString('base64')},extra,base),{code:'UPLOAD_CONFLICT'});
 }
 await assert.rejects(U.assemble({...actor,id:randomUUID()},{uploadId,hash},extra,base),{code:'UPLOAD_INCOMPLETE'});
 assert.deepEqual(await U.assemble(actor,{uploadId,hash},extra,base),operation);assert.equal(Object.keys(extra.uploads).length,0);
 await assert.rejects(U.stage({...actor,kind:'link'},{uploadId,hash,index:0,total:1,data:'eA=='},extra,base),{code:'INVALID_UPLOAD'});
});
test('Сжатие браузера уменьшает части, сервер восстанавливает точные строки и проверяет хеш',async()=>{
 const vm=require('node:vm'),fs=require('node:fs');const context=vm.createContext({window:{SverkaGitProtocol:P},TextEncoder,Blob,Response,CompressionStream});vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../assets/github/client.js'),'utf8'),context);
 const operation={type:'rpc',name:'import_docs',args:{p_rows:Array.from({length:2000},(_,i)=>({num:'00'+i,kontr:'Вымышленный поставщик',inc:'1000.25',dec:'0.00'}))}};
 const bytes=await context.window.SverkaGitClient.uploadBytes(operation),original=Buffer.byteLength(P.canonical(operation));assert.ok(bytes.length<original/3);
 const actor={id:randomUUID(),kind:'staff',active:true},uploadId=randomUUID(),extra={},store='compressed_fixture',key=randomBytes(32).toString('base64'),files=new Map(),hash=await P.hash(operation),total=Math.ceil(bytes.length/15360),base={store,key,now:Date.now(),read:async p=>files.get(p)};
 for(let i=0;i<total;i++){const result=await U.stage(actor,{uploadId,hash,index:i,total,data:Buffer.from(bytes.slice(i*15360,(i+1)*15360)).toString('base64')},extra,base);for(const f of result.files)files.set(f.path,f.envelope);}
 await assert.rejects(U.assemble(actor,{uploadId,hash:await P.hash({wrong:true})},extra,base),{code:'UPLOAD_INCOMPLETE'});
 assert.deepEqual(await U.assemble(actor,{uploadId,hash},extra,base),operation);
 console.log(JSON.stringify({originalBytes:original,compressedBytes:bytes.length,previousParts:Math.ceil(original/15360),compressedParts:total}));
});
test('Распаковка отклоняет архив сверх лимита и оставляет его вне бизнес-операций',async()=>{
 const {gzipSync}=require('node:zlib'),data=gzipSync(Buffer.alloc(7*1024*1024+1,65)).toString('base64'),bytes=Buffer.from(JSON.stringify({format:'sverka-upload-gzip-v1',data})),actor={id:randomUUID(),kind:'staff',active:true},uploadId=randomUUID(),extra={},store='bomb_fixture',key=randomBytes(32).toString('base64'),files=new Map(),hash=await P.hash({type:'rpc'}),total=Math.ceil(bytes.length/15360),base={store,key,now:Date.now(),read:async p=>files.get(p)};
 for(let i=0;i<total;i++){const r=await U.stage(actor,{uploadId,hash,index:i,total,data:bytes.subarray(i*15360,(i+1)*15360).toString('base64')},extra,base);for(const f of r.files)files.set(f.path,f.envelope);}
 await assert.rejects(U.assemble(actor,{uploadId,hash},extra,base),{code:'INVALID_UPLOAD'});assert.ok(extra.uploads[actor.id+'_'+uploadId]);
});
test('Массовая сверка ограничена размером и UUID до выполнения SQL',async()=>{
 const {reconcileMany}=require('../scripts/github/reconcile-batch.cjs'),db={query:()=>{throw Error('SQL must not run');}};
 for(const ids of [[],['wrong'],Array(5001).fill(randomUUID())])await assert.rejects(reconcileMany(db,{},ids),{code:'INVALID_ARGUMENTS'});
});
