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
