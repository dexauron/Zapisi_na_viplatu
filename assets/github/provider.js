// Источник данных для экранов. Подтверждение записи приходит только из проверенного receipt.
// Подключение к HTML выполняется после выдачи ключей и приёмки рабочего интерфейса.
(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const P=node?require('./protocol.js'):root.SverkaGitProtocol;
class Provider{
 constructor({session,createQueue}){
  if(!session||typeof session.snapshot!=='function'||typeof session.require!=='function'||typeof createQueue!=='function')throw P.error('INVALID_PROVIDER_CONFIG');
  this.session=session;this.createQueue=createQueue;this.queues=new WeakMap();this.inFlight=new Map();
 }
 async load(tables=[]){return this.session.snapshot(tables);}
 async binding({refresh=true}={}){
  const current=this.session.require();if(refresh)await this.session.refresh();this.check(current);
  let queue=this.queues.get(current);
  if(!queue){
   queue=this.createQueue(current.profile);
   if(queue?.profile?.id!==current.profile.id||queue.profile.epoch!==current.profile.epoch||queue.profile.readKey!==current.profile.readKey||queue.store!==this.session.store)throw P.error('INVALID_PROVIDER_QUEUE');
   this.queues.set(current,queue);
  }
  return {current,queue};
 }
 check(current){if(this.session.require()!==current)throw P.error('SESSION_CHANGED');}
 async prepare(operation,{refresh=true}={}){
  const {current,queue}=await this.binding({refresh});
  const id=await queue.prepare(operation);this.check(current);
  return {id,status:'prepared'};
 }
 async pending(){
  const {current,queue}=await this.binding(),items=queue.list();this.check(current);return items;
 }
 dispatch(id){return this.run(id,true);}
 checkResult(id){return this.run(id,false);}
 async run(id,send){
  const {current,queue}=await this.binding({refresh:send}),key=current.profile.id+':'+current.profile.epoch+':'+this.session.generation+':'+id+':'+(send?'send':'check');
  if(this.inFlight.has(key))return this.inFlight.get(key);
  const work=(async()=>{
   // После потери ответа повторяется прежний UUID, а не новое действие.
   const result=await queue.check(id,{retain:true});this.check(current);
   if(result.status!=='pending'||!send)return result;
   try{const pending=await queue.dispatch(id);this.check(current);return pending;}
   catch(e){this.check(current);if(e.code==='QUEUE_SEND_UNKNOWN')return {id,status:'pending',deliveryUnknown:true};throw e;}
  })();
  this.inFlight.set(key,work);
  try{return await work;}finally{if(this.inFlight.get(key)===work)this.inFlight.delete(key);}
 }
 async acknowledge(id){
  const {current,queue}=await this.binding(),result=await queue.check(id,{retain:true});this.check(current);
  if(!['confirmed','rejected'].includes(result.status))throw P.error('COMMAND_NOT_FINISHED');
  queue.forget(id);return result;
 }
}
if(node)module.exports={Provider};else root.SverkaGitProvider={Provider};
})(typeof window==='object'?window:globalThis);
