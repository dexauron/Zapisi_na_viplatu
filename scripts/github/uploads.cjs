// Большие команды передаются шифрованными частями. Только finalize выполняет бизнес-операцию.
'use strict';
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function validate(profile,op){
 if(profile.kind!=='staff'||!profile.active||!UUID.test(op.uploadId||'')||typeof op.hash!=='string'||P.un64(op.hash,32).length!==32)throw P.error('INVALID_UPLOAD');
}
async function stage(profile,op,extra,{store,key,now}){
 validate(profile,op);
 if(!Number.isSafeInteger(op.total)||op.total<1||op.total>512||!Number.isSafeInteger(op.index)||op.index<0||op.index>=op.total)throw P.error('INVALID_UPLOAD');
 const bytes=P.un64(op.data,15360);if(!bytes.length)throw P.error('INVALID_UPLOAD');
 const uploads=extra.uploads||={};
 for(const [id,value] of Object.entries(uploads))if(now-value.createdAt>48*60*60*1000)delete uploads[id];
 const id=profile.id+'_'+op.uploadId;
 if(!Object.hasOwn(uploads,id)&&Object.values(uploads).filter(u=>u.actor===profile.id).length>=4)throw P.error('UPLOAD_LIMIT');
 const u=uploads[id]||={actor:profile.id,hash:op.hash,total:op.total,createdAt:now,chunks:{}};
 if(u.hash!==op.hash||u.total!==op.total)throw P.error('UPLOAD_CONFLICT');
 const hash=await P.hash({data:op.data}),old=u.chunks[op.index];
 if(old){if(old.hash!==hash)throw P.error('UPLOAD_CONFLICT');return {data:{staged:true,index:op.index},files:[]};}
 const audience=id+'_'+op.index,path='data/v1/uploads/'+audience+'.enc';
 u.chunks[op.index]={path,audience,hash,size:bytes.length};
 const total=Object.values(uploads).reduce((n,u)=>n+Object.values(u.chunks).reduce((s,c)=>s+c.size,0),0);if(total>32*1024*1024)throw P.error('UPLOAD_LIMIT');
 return {data:{staged:true,index:op.index},files:[{path,envelope:await S.sealKey({data:op.data},key,{store,audience,revision:1})}]};
}
async function assemble(profile,op,extra,{store,key,now,read}){
 validate(profile,op);const id=profile.id+'_'+op.uploadId,u=extra.uploads?.[id];
 if(!u||u.hash!==op.hash||u.actor!==profile.id||now-u.createdAt>48*60*60*1000||Object.keys(u.chunks).length!==u.total)throw P.error('UPLOAD_INCOMPLETE');
 const parts=[];
 for(let i=0;i<u.total;i++){
  const c=u.chunks[i];if(!c||c.path!=='data/v1/uploads/'+id+'_'+i+'.enc'||c.audience!==id+'_'+i)throw P.error('INVALID_UPLOAD');
  const value=await S.openKey(await read(c.path),key,{store,audience:c.audience,revision:1});
  if(await P.hash({data:value.data})!==c.hash)throw P.error('INVALID_UPLOAD');parts.push(P.un64(value.data,15360));
 }
 let operation;try{
  const decoder=new TextDecoder('utf-8',{fatal:true});operation=JSON.parse(decoder.decode(Buffer.concat(parts)));
  if(operation?.format==='sverka-upload-gzip-v1'){
   if(Object.keys(operation).sort().join(',')!=='data,format')throw Error('INVALID_UPLOAD');
   const packed=P.un64(operation.data,7*1024*1024),bytes=require('node:zlib').gunzipSync(packed,{maxOutputLength:7*1024*1024});
   operation=JSON.parse(decoder.decode(bytes));
  }
 }catch{throw P.error('INVALID_UPLOAD');}
 if(await P.hash(operation)!==op.hash||!['rpc','table','admin','reconcile_many','import_docs_batch'].includes(operation.type))throw P.error('INVALID_UPLOAD');
 delete extra.uploads[id];return operation;
}
module.exports={stage,assemble};
