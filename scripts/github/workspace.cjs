// Комментарии и вложения не меняют бухгалтерский снимок. Доступ повторно проверяет RLS.
'use strict';
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const {actorContext}=require('./postgres.cjs');
const ENTITIES={orders:['admin','employee'],reps:['admin','employee'],payouts:['admin'],docs:['admin'],debt_checks:['admin']};
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function validateFile(file){
 if(!file||typeof file.name!=='string'||file.name.length>160)throw P.error('INVALID_FILE');
 const bytes=P.un64(file.data,1024*1024);if(!bytes.length)throw P.error('INVALID_FILE');
 const name=file.name.replace(/[\\/\x00-\x1f\x7f]/g,'_').trim(),type=String(file.type||''),head=Buffer.from(bytes.slice(0,12));
 const accepted=type==='application/pdf'&&/\.pdf$/i.test(name)&&head.subarray(0,5).toString()==='%PDF-'
  ||type==='image/png'&&/\.png$/i.test(name)&&head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  ||type==='image/jpeg'&&/\.jpe?g$/i.test(name)&&head[0]===255&&head[1]===216&&head[2]===255
  ||type==='image/webp'&&/\.webp$/i.test(name)&&head.subarray(0,4).toString()==='RIFF'&&head.subarray(8,12).toString()==='WEBP'
  ||type==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'&&/\.xlsx$/i.test(name)&&head.subarray(0,4).equals(Buffer.from([80,75,3,4]))
  ||type==='application/vnd.ms-excel'&&/\.xls$/i.test(name)&&head.subarray(0,4).equals(Buffer.from([208,207,17,224]))
  ||['text/plain','text/csv'].includes(type)&&/\.(txt|csv)$/i.test(name)&&!bytes.includes(0);
 if(!accepted||!name)throw P.error('FILE_TYPE_NOT_ALLOWED');
 return {name,type,size:bytes.length,data:Buffer.from(bytes).toString('base64')};
}
async function execute(db,actor,input,extra,{store,now=Date.now()}){
 if(!input||!Object.hasOwn(ENTITIES,input.entity)||!UUID.test(input.id||'')||!['comment','file','remove','plan'].includes(input.action))throw P.error('INVALID_ARGUMENTS');
 const role=await actorContext(db,actor);
 if(!ENTITIES[input.entity].includes(role))throw P.error('ACCESS_DENIED');
 const found=(await db.query('select id from public."'+input.entity+'" where id=$1',[input.id])).rows.length;
 if(!found)throw P.error('ACCESS_DENIED');await db.query('reset role');
 const author=(await db.query('select full_name from public.staff where user_id=$1',[actor.userId])).rows[0]?.full_name||'Сотрудник';
 extra.workspace??={};const key=input.entity+':'+input.id,old=extra.workspace[key]||{version:0,comments:[],files:[]};
 if(!Number.isSafeInteger(input.version)||input.version!==old.version)throw P.error('40001');
 if(!extra.workspace[key]&&Object.keys(extra.workspace).length>=5000)throw P.error('WORKSPACE_LIMIT');
 const value=structuredClone(old),at=new Date(now).toISOString(),files=[];
 if(input.action==='comment'){
  const text=typeof input.text==='string'?input.text.trim():'';if(!text||text.length>4000||value.comments.length>=500)throw P.error('INVALID_COMMENT');
  value.comments.push({id:randomUUID(),text,author,userId:actor.userId,at});
 }else if(input.action==='file'){
  if(value.files.filter(f=>!f.deleted).length>=20)throw P.error('FILE_LIMIT');
  const file=validateFile(input.file);const allFiles=Object.values(extra.workspace).flatMap(x=>x.files||[]);if(allFiles.reduce((n,f)=>n+f.size,0)+file.size>50*1024*1024)throw P.error('FILE_STORAGE_LIMIT');
  const id=randomUUID(),key=randomBytes(32).toString('base64'),audience='file_'+id,path='data/v1/files/'+id+'.enc';
  files.push({path,envelope:await S.sealKey({data:file.data},key,{store,audience,revision:1})});
  value.files.push({id,name:file.name,type:file.type,size:file.size,hash:await P.hash({data:file.data}),path,key,author,userId:actor.userId,at});
 }else if(input.action==='plan'){
  if(input.entity!=='debt_checks'||role!=='admin')throw P.error('ACCESS_DENIED');
  if(typeof input.done!=='boolean'||typeof input.step!=='string'||input.step.length>80||typeof input.number!=='string'||input.number.length>120||typeof input.comment!=='string'||input.comment.length>1000||typeof input.enteredOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.enteredOn)||!Number.isFinite(Date.parse(input.enteredOn))||new Date(input.enteredOn).toISOString().slice(0,10)!==input.enteredOn||input.done&&!input.number.trim())throw P.error('INVALID_ARGUMENTS');
  const out=await require('./postgres.cjs').execute(db,actor,{type:'rpc',name:'export_debt_check',args:{p_check:input.id}});await db.query('reset role');
  const step=require('../../assets/factual.js').manualSteps(out).find(x=>x.kind+':'+x.id===input.step);
  if(!step||await P.hash(step)!==input.fingerprint)throw P.error('40001');
  value.plan??={};value.planHistory??=[];if(value.planHistory.length>=5000)throw P.error('WORKSPACE_LIMIT');
  const mark={done:input.done,number:input.number.trim(),enteredOn:input.enteredOn,comment:input.comment.trim(),fingerprint:input.fingerprint,repId:step.rep_id,supplier:step.supplier,targetBalance:step.targetBalance,at,author,userId:actor.userId};
  value.plan[input.step]=mark;value.planHistory.push({step:input.step,...mark});
 }else{
  const item=[...value.comments,...value.files].find(x=>x.id===input.itemId&&!x.deleted);
  if(!item||role!=='admin'&&item.userId!==actor.userId)throw P.error('ACCESS_DENIED');item.deleted=true;item.deletedBy=actor.userId;item.deletedAt=at;
 }
 value.version++;value.updatedAt=at;const next={...extra.workspace,[key]:value};
 if(Buffer.byteLength(JSON.stringify(next))>8*1024*1024)throw P.error('WORKSPACE_LIMIT');
 extra.workspace=next;
 return {data:{version:value.version},files};
}
function visible(workspace,allowed){
 return Object.fromEntries(Object.entries(workspace||{}).filter(([key])=>{const cut=key.indexOf(':'),entity=key.slice(0,cut),id=key.slice(cut+1);return Object.hasOwn(ENTITIES,entity)&&allowed[entity]?.has(id); }));
}
module.exports={execute,visible,validateFile,ENTITIES};
