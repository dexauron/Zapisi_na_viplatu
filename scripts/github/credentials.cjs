// Доверенная выдача личных ключей. Работает только внутри транзакции одноразовой копии.
'use strict';
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const V=require('../../assets/github/vault.js'),A=require('../../assets/github/access.js');
const {loginPath}=require('../../assets/github/session.js');
const {actorContext}=require('./postgres.cjs');
const bcrypt=require('bcryptjs');
const LOGIN=/^[a-z0-9._-]{3,32}$/,UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
async function identity(kind,more={}){return {...await P.identity(),id:randomUUID(),epoch:1,readKey:randomBytes(32).toString('base64'),active:true,kind,...more};}
const publicProfile=profile=>Object.fromEntries(Object.entries(profile).filter(([k])=>k!=='privateKey'));
async function transportFile(profile,{store,queueToken,brokerPublicKey}){
 const audience=profile.id+'_transport';
 return {path:'data/v1/views/'+audience+'.enc',envelope:await S.sealKey({queueToken:queueToken||null,brokerPublicKey},profile.readKey,{store,audience,revision:1})};
}
async function issueAccount(db,userId,hash,extra,options,{reuse=false}={}){
 const user=(await db.query('select id,email from auth.users where id=$1',[userId])).rows[0];
 const staff=(await db.query('select * from public.staff where user_id=$1',[userId])).rows[0];
 const rep=(await db.query('select * from public.rep_users where user_id=$1',[userId])).rows[0];
 if(!user||!staff&&!rep)throw P.error('ACCOUNT_NOT_FOUND');
 const names=new Set([user.email?.toLowerCase(),(staff||rep).login?.toLowerCase()]);
 if(staff&&!staff.login.includes('@'))names.add(staff.login+'@staff.zapisi.app');
 if(rep)names.add(rep.login+'@rep.zapisi.app');
 const logins=[...names].filter(Boolean).sort();
 const existing=extra.credentials[userId],kind=staff?'staff':'rep';
 const same=reuse&&existing?.passwordHash===hash&&existing.profile.kind===kind&&S.canonical(existing.logins||[])===S.canonical(logins);
 if(existing&&!same)extra.profiles[existing.profile.id].active=false;
 const profile=same?{...existing.profile,active:(staff||rep).active}:await identity(kind,{userId,active:(staff||rep).active});
 const credential={profile,passwordHash:hash,logins};extra.credentials[userId]=credential;extra.profiles[profile.id]=publicProfile(profile);
 const envelope=await A.lock(profile,hash,options.store),files=[];
 for(const name of names)if(name)files.push({path:await loginPath(options.store,name),envelope});
 files.push(await transportFile(profile,options));return files;
}
async function syncLinks(db,extra,options){
 const active=(await db.query('select a.rep_id,a.token,r.active from public.rep_access a join public.reps r on r.id=a.rep_id')).rows;
 const shared=(await db.query('select token from private.shared_link where id=1')).rows[0];
 const wanted=new Map(active.filter(r=>r.active).map(r=>['link:'+r.token,{kind:'link',repId:r.rep_id,token:r.token}]));
 if(shared)wanted.set('shared:'+shared.token,{kind:'shared',token:shared.token});
 const found=new Set(),files=[];
 for(const profile of Object.values(extra.profiles))if(['link','shared'].includes(profile.kind)){
  const k=profile.kind+':'+profile.token;profile.active=wanted.has(k);if(profile.active)found.add(k);
 }
 for(const [k,details]of wanted){
  if(found.has(k))continue;
  const profile=await identity(details.kind,details);extra.profiles[profile.id]=publicProfile(profile);
  files.push({path:await A.path(options.store,details.kind,details.token),envelope:await V.lock(profile,details.token,options.store)});
  files.push(await transportFile(profile,options));
 }
 return files;
}
async function initialize(db,auth,options){
 const extra=options.previousExtra?JSON.parse(JSON.stringify(options.previousExtra)):{profiles:{},credentials:{},ledger:{},views:{}},files=[],boundIds=new Set();
 const users=auth.tables.users.map(JSON.parse);
 for(const user of users){
  const bound=(await db.query('select 1 from public.staff where user_id=$1 union all select 1 from public.rep_users where user_id=$1',[user.id])).rows.length;
  if(!bound)continue;
  boundIds.add(user.id);files.push(...await issueAccount(db,user.id,user.encrypted_password,extra,options,{reuse:true}));
  if(user.deleted_at||user.banned_until&&Date.parse(user.banned_until)>Date.now()){const c=extra.credentials[user.id];c.profile.active=false;extra.profiles[c.profile.id].active=false;}
 }
 for(const [userId,c]of Object.entries(extra.credentials))if(!boundIds.has(userId)){c.profile.active=false;extra.profiles[c.profile.id].active=false;}
 // Действующие старые refresh-токены сохраняют вход при первом обновлении программы.
 const sessions=new Map((auth.tables.sessions||[]).map(JSON.parse).map(s=>[s.id,s]));
 for(const row of (auth.tables.refresh_tokens||[]).map(JSON.parse)){
  const c=extra.credentials[row.user_id],session=sessions.get(row.session_id);
  if(!c||!c.profile.active||row.revoked||!row.token||!session||session.not_after&&Date.parse(session.not_after)<=Date.now())continue;
  const password=await P.hash({purpose:'sverka-refresh-v1',token:row.token});
  files.push({path:await A.path(options.store,'refresh',row.token),envelope:await V.lock(c.profile,password,options.store)});
 }
 files.push(...await syncLinks(db,extra,options));
 for(const profile of Object.values(extra.profiles))if(profile.active)files.push(await transportFile(profile,options));
 const unique=new Map(files.map(f=>[f.path,f]));return {extra,files:[...unique.values()]};
}
async function admin(db,actor,input,extra,options){
 const role=await actorContext(db,actor);await db.query('reset role');
 if(role!=='admin')throw P.error('ACCESS_DENIED');
 if(!input||typeof input!=='object'||Array.isArray(input))throw P.error('INVALID_ARGUMENTS');
 const actions=['create','update','delete','rep_create','rep_update','rep_delete'];
 if(!actions.includes(input.action))throw P.error('INVALID_ACTION');
 const isRep=input.action.startsWith('rep_'),action=input.action.replace('rep_','');
 let target;
 if(action!=='create'){
  const id=isRep?input.rep_id:input.user_id;if(!UUID.test(id||''))throw P.error('INVALID_ARGUMENTS');
  target=(await db.query(isRep?'select row_to_json(t) as data from public.rep_users t where rep_id=$1':'select row_to_json(t) as data from public.staff t where user_id=$1',[id])).rows[0]?.data;
  if(!target)throw P.error('ACCOUNT_NOT_FOUND');
  if(target.user_id===actor.userId&&(action==='delete'||input.active===false||input.role==='employee'))throw P.error('SELF_ACCESS_CHANGE');
 }
 let hash;
 if(input.password!==undefined){
  if(typeof input.password!=='string'||input.password.length<6||bcrypt.truncates(input.password))throw P.error('PASSWORD_LENGTH');
  hash=await bcrypt.hash(input.password,12);
 }
 const files=[];let row,userId;
 if(action==='create'){
  const login=String(input.login||'').trim().toLowerCase();
  if(!LOGIN.test(login)||!hash)throw P.error('INVALID_ARGUMENTS');
  const name=String(input.full_name||'').trim();
  if(!isRep&&!name)throw P.error('INVALID_ARGUMENTS');
  if(isRep){if(!UUID.test(input.rep_id||''))throw P.error('INVALID_ARGUMENTS');const exists=(await db.query('select id from public.reps where id=$1',[input.rep_id])).rows[0];if(!exists)throw P.error('ACCOUNT_NOT_FOUND');}
  userId=randomUUID();const email=login+'@'+(isRep?'rep':'staff')+'.zapisi.app';
  await db.query("insert into auth.users(id,email,aud,role,created_at,updated_at) values($1,$2,'authenticated','authenticated',now(),now())",[userId,email]);
  row=(await db.query(isRep?'insert into public.rep_users(user_id,rep_id,login) values($1,$2,$3) returning row_to_json(rep_users) as data':'insert into public.staff(user_id,login,full_name,role) values($1,$2,$3,$4) returning row_to_json(staff) as data',isRep?[userId,input.rep_id,login]:[userId,login,name,input.role==='admin'?'admin':'employee'])).rows[0].data;
  files.push(...await issueAccount(db,userId,hash,extra,options));
 }else if(action==='delete'){
  userId=target.user_id;const c=extra.credentials[userId];if(c)extra.profiles[c.profile.id].active=false;delete extra.credentials[userId];
  await db.query('delete from auth.users where id=$1',[userId]);
  return {data:{deleted:isRep?input.rep_id:userId},files};
 }else{
  userId=target.user_id;
  const patch={};
  if(typeof input.active==='boolean')patch.active=input.active;
  if(!isRep){if(typeof input.full_name==='string'&&input.full_name.trim())patch.full_name=input.full_name.trim();if(['admin','employee'].includes(input.role))patch.role=input.role;}
  const keys=Object.keys(patch);row=target;
  if(keys.length)row=(await db.query('update public.'+(isRep?'rep_users':'staff')+' set '+keys.map((k,i)=>'"'+k+'"=$'+(i+2)).join(',')+' where user_id=$1 returning row_to_json('+(isRep?'rep_users':'staff')+') as data',[userId,...keys.map(k=>patch[k])])).rows[0].data;
  const credential=extra.credentials[userId];if(!credential)throw P.error('ACCOUNT_NOT_FOUND');
  // Смена пароля и отключение отзывают прежний ключ и сохранённые сессии.
  if(hash||typeof input.active==='boolean')files.push(...await issueAccount(db,userId,hash||credential.passwordHash,extra,options));
 }
 return {data:{[isRep?'rep_user':'staff']:row},files};
}
module.exports={initialize,syncLinks,admin,transportFile};
