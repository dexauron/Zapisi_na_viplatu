// Только обращения к БД. Транзакцией и её откатом владеет обработчик команды.
'use strict';
const {actorContext}=require('../postgres.cjs');
const P=require('../../../assets/github/protocol.js');
function createAccountsRepository(db){
 return {
  async role(actor){const role=await actorContext(db,actor);await db.query('reset role');return role;},
  async getAccount(id){
   const user=(await db.query('select id,email from auth.users where id=$1',[id])).rows[0];
   const staff=(await db.query('select * from public.staff where user_id=$1',[id])).rows[0];
   const rep=(await db.query('select * from public.rep_users where user_id=$1',[id])).rows[0];
   return {user,staff,rep};
  },
  async links(){
   const active=(await db.query('select a.rep_id,a.token,r.active from public.rep_access a join public.reps r on r.id=a.rep_id')).rows;
   const shared=(await db.query('select token from private.shared_link where id=1')).rows[0];
   return {active,shared};
  },
  async isBound(id){return (await db.query('select 1 from public.staff where user_id=$1 union all select 1 from public.rep_users where user_id=$1',[id])).rows.length>0;},
  async target(isRep,id){return (await db.query(isRep?'select row_to_json(t) as data from public.rep_users t where rep_id=$1':'select row_to_json(t) as data from public.staff t where user_id=$1',[id])).rows[0]?.data;},
  async repExists(id){return (await db.query('select id from public.reps where id=$1',[id])).rows.length>0;},
  async createUser(id,email){await db.query("insert into auth.users(id,email,aud,role,created_at,updated_at) values($1,$2,'authenticated','authenticated',now(),now())",[id,email]);},
  async createProfile({isRep,userId,repId,login,name,role}){
   const sql=isRep?'insert into public.rep_users(user_id,rep_id,login) values($1,$2,$3) returning row_to_json(rep_users) as data':'insert into public.staff(user_id,login,full_name,role) values($1,$2,$3,$4) returning row_to_json(staff) as data';
   return (await db.query(sql,isRep?[userId,repId,login]:[userId,login,name,role])).rows[0].data;
  },
  async deleteUser(id){await db.query('delete from auth.users where id=$1',[id]);},
  async updateProfile(isRep,id,patch){
   const keys=Object.keys(patch),allowed=isRep?['active']:['active','full_name','role'];
   if(!keys.length||keys.some(k=>!allowed.includes(k)))throw P.error('INVALID_ACCOUNT_PATCH');
   const table=isRep?'rep_users':'staff';
   return (await db.query('update public.'+table+' set '+keys.map((k,i)=>'"'+k+'"=$'+(i+2)).join(',')+' where user_id=$1 returning row_to_json('+table+') as data',[id,...keys.map(k=>patch[k])])).rows[0].data;
  }
 };
}
module.exports={createAccountsRepository};
