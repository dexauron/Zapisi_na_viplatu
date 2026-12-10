// Правила отправки записи: принадлежность сессии, повторы и конфликт версий.
(function(root){
'use strict';
const changed=()=>Object.assign(new Error('Сессия изменилась. Войдите в ту же учётную запись.'),{code:'SESSION_CHANGED'});
class Records{
 constructor({repository,currentOwner,record}){this.repository=repository;this.currentOwner=currentOwner;this.record=record;}
 async send(command,owner,{background=false}={}){
  if(!['orders','payouts'].includes(command.table)||!['insert','update','delete'].includes(command.op)||!command.id)throw Object.assign(new Error('Неверная запись'),{code:'INVALID_RECORD_COMMAND'});
  const w={...command,row:{...command.row}},session=await this.repository.session();
  const check=()=>{if(!owner||session?.user?.id!==owner||owner!==this.currentOwner())throw changed();};
  check();const bearer='Bearer '+session.access_token;
  const pending=background&&this.repository.optimistic&&['insert','update'].includes(w.op)&&!Object.hasOwn(w.row,'status')&&!(w.table==='payouts'&&this.record(w.table,w.id)?.status==='paid');
  const result=await this.repository.write(w,{bearer,background:pending});check();
  if(result.error&&w.op==='insert'&&result.error.code==='23505'){
   const existing=await this.repository.find(w.table,w.id,{bearer});check();
   if(existing.data)return existing.data;
  }
  if(result.error&&w.op==='update'&&result.error.code==='PGRST116'){
   const latest=await this.repository.find(w.table,w.id,{bearer,optional:true});check();
   if(latest.data)throw Object.assign(new Error('Запись уже изменена другим сотрудником'),{code:'40001',latest:latest.data,attempted:w.row});
   throw new Error('Запись больше недоступна. Обновите список.');
  }
  if(result.error)throw result.error;
  return result.data;
 }
}
const api={Records};if(typeof module==='object'&&module.exports)module.exports=api;else root.RecordService=api;
})(typeof window==='object'?window:globalThis);
