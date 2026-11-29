// Сквозная приёмка ТОЛЬКО одноразового локального стека Supabase: настоящий GoTrue и RLS.
// Создаёт вымышленного пользователя; рабочие проекты/порты и редиректы не принимает.
'use strict';
const assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto'),{execFileSync}=require('node:child_process');
const A=require('../scripts/github/auth-recovery.cjs'),B=require('../scripts/github/snapshot.cjs'),S=require('../assets/github/store.cjs');
if(process.env.LIVE_AUTH_TEST_ONLY!=='true')throw new Error('LOCAL_AUTH_TEST_REQUIRED');
const url=new URL(process.env.DB_URL||'');
if(!['postgres:','postgresql:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.port!=='54322'||url.pathname!=='/postgres'||url.search||url.hash)throw new Error('LOCAL_TEST_DATABASE_REQUIRED');
const status=JSON.parse(execFileSync('supabase',['status','-o','json'],{stdio:['ignore','pipe','pipe'],encoding:'utf8'}));
const base=new URL(status.API_URL);
if(base.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(base.hostname)||base.port!=='54321'||base.pathname!=='/'||!status.SERVICE_ROLE_KEY||!status.ANON_KEY)throw new Error('LOCAL_AUTH_TEST_REQUIRED');
const {Client}=require(process.env.PG_MODULE||'pg'),db=new Client({connectionString:process.env.DB_URL});
let fixtureId=null,checks=0,phase='create';const ok=(v,m)=>{assert.ok(v,m);checks++;};
async function request(path,body,{token=status.ANON_KEY,key=status.ANON_KEY}={}){
 const response=await fetch(new URL(path,base),{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+token},...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!response.ok)throw Object.assign(new Error('LOCAL_AUTH_HTTP_FAILED'),{code:'AUTH_HTTP_'+response.status});return response.json();
}
(async()=>{
 const email='recovery-'+randomUUID()+'@example.test',password='Fixture-recovery-'+randomUUID();
 const created=await request('/auth/v1/admin/users',{email,password,email_confirm:true},{token:status.SERVICE_ROLE_KEY,key:status.SERVICE_ROLE_KEY});
 const id=created.id||created.user?.id;fixtureId=id;ok(typeof id==='string','Тестовая учётка создана настоящим Auth');
 phase='source-login';const original=await request('/auth/v1/token?grant_type=password',{email,password});ok(original.user.id===id&&!!original.refresh_token,'Парольный вход работает до копирования');
 await db.connect();await db.query("insert into public.staff(user_id,login,full_name,role) values($1,$2,'Вымышленный сотрудник приёмки Auth','employee')",[id,'recovery_'+id.replaceAll('-','')]);
 const before=await request('/rest/v1/rpc/app_bootstrap',{}, {token:original.access_token});ok(before.me.user_id===id&&before.me.role==='employee','Исходный JWT открывает прежний RLS/рабочий bootstrap');
 phase='capture';await db.query('begin isolation level repeatable read');
 const business=await B.exportDatabase(db),auth=await A.capture(db),key=randomBytes(32).toString('base64'),store='auth_live_test';
 const archive=await A.seal(auth,{store,key}),decoded=await A.open(archive,{store,key});
 ok(!JSON.stringify(archive).includes(email)&&S.canonical(auth)===S.canonical(decoded),'Согласованная копия Auth шифруется и читается точно');await db.query('commit');
 phase='restore';await db.query('begin isolation level serializable');
 await db.query("select set_config('sverka.github_ephemeral','yes',true),set_config('sverka.auth_recovery','yes',true)");
 await B.restoreDatabase(db,business);await A.restore(db,decoded);
 ok(S.canonical(await B.exportDatabase(db))===S.canonical(business),'После полного восстановления рабочие строки совпадают');
 ok(S.canonical(await A.capture(db))===S.canonical(auth),'До новых входов полные строки Auth совпадают');await db.query('commit');
 phase='restored-login';const logged=await request('/auth/v1/token?grant_type=password',{email,password});ok(logged.user.id===id,'Прежний пароль действительно работает после восстановления');
 const refreshed=await request('/auth/v1/token?grant_type=refresh_token',{refresh_token:original.refresh_token});ok(refreshed.user.id===id&&!!refreshed.access_token,'Старый refresh-токен работает после восстановления');
 const after=await request('/rest/v1/rpc/app_bootstrap',{}, {token:logged.access_token});ok(after.me.user_id===id&&after.me.role==='employee','Новый JWT открывает прежнюю учётку и права RLS');
 console.log('GitHub Auth LIVE PASS: '+checks+' checks; localhost fixtures only; same installed Auth configuration');
})().catch(e=>{console.error('AUTH_LIVE_'+phase.toUpperCase().replaceAll('-','_')+': '+(/^[A-Z0-9_]{2,60}$/.test(e.code||'')?e.code:'TEST_FAILED'));process.exitCode=1;}).finally(async()=>{await db.query('rollback').catch(()=>{});if(fixtureId)await db.query('delete from auth.users where id=$1',[fixtureId]).catch(()=>{});await db.end().catch(()=>{});});
