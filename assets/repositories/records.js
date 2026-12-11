// Обращения к источнику записей; без правил выплат и управления экраном.
(function(root){
'use strict';
function create(client){
 return {
  optimistic:!!client.optimisticWrites,
  async session(){const {data,error}=await client.auth.getSession();if(error)throw error;return data.session;},
  async write(w,{bearer,background=false}){
   let query;
   if(w.op==='insert')query=client.from(w.table).insert({...w.row,id:w.id}).select().single();
   else if(w.op==='update')query=client.from(w.table).update(w.row).eq('id',w.id).select().single();
   else query=client.from(w.table).delete().eq('id',w.id);
   if(w.op==='update'&&w.expectedUpdatedAt)query=query.eq('updated_at',w.expectedUpdatedAt);
   if(background)query.background({local:true});
   return query.setHeader('Authorization',bearer);
  },
  async find(table,id,{bearer,optional=false}){
   const query=client.from(table).select('*').eq('id',id);
   return (optional?query.maybeSingle():query.single()).setHeader('Authorization',bearer);
  }
 };
}
const api={create};if(typeof module==='object'&&module.exports)module.exports=api;else root.RecordRepository=api;
})(typeof window==='object'?window:globalThis);
