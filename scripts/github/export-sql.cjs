// Согласованный экспорт через SQL Editor: только чтение, без внешних функций и файлов сервера.
'use strict';
const {TABLES}=require('./snapshot.cjs');
const AUTH=['audit_log_entries','custom_oauth_providers','flow_state','identities','instances','mfa_amr_claims','mfa_challenges','mfa_factors','mfa_recovery_code_sets','mfa_recovery_codes','oauth_authorizations','oauth_client_states','oauth_clients','oauth_consents','one_time_tokens','refresh_tokens','saml_providers','saml_relay_states','schema_migrations','scim_tokens','scim_users','sessions','sso_domains','sso_providers','users','webauthn_challenges','webauthn_credentials'];
const AUTH_COLUMNS=['id','instance_id','aud','role','email','created_at','updated_at'];
const q=s=>'"'+s.replaceAll('"','""')+'"',lit=s=>"'"+s.replaceAll("'","''")+"'";
function metadata(table,auth=false){
 const [schema,name]=table.split('.'),reg=lit(table)+'::regclass';
 const columns=auth?`(select coalesce(json_agg(json_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'generated',a.attgenerated) order by a.attnum),'[]'::json) from pg_attribute a where a.attrelid=${reg} and a.attnum>0 and not a.attisdropped)`:
 table==='auth.users'?lit(JSON.stringify(AUTH_COLUMNS))+'::json':`(select coalesce(json_agg(column_name order by ordinal_position),'[]'::json) from information_schema.columns where table_schema=${lit(schema)} and table_name=${lit(name)})`;
 const keys=`(select coalesce(json_agg(a.attname order by k.pos),'[]'::json) from pg_index i cross join lateral unnest(i.indkey) with ordinality k(n,pos) join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.n where i.indrelid=${reg} and i.indisprimary)`;
 const seq=`(select coalesce(json_agg(json_build_object('column',a.attname,'name',format('%I.%I',n.nspname,c.relname)) order by a.attnum),'[]'::json) from pg_attribute a join pg_depend d on d.refclassid='pg_class'::regclass and d.refobjid=a.attrelid and d.refobjsubid=a.attnum and d.classid='pg_class'::regclass and d.objsubid=0 and d.deptype in ('a','i') join pg_class c on c.oid=d.objid and c.relkind='S' join pg_namespace n on n.oid=c.relnamespace where a.attrelid=${reg} and a.attnum>0 and not a.attisdropped)`;
 const seqName={'public.audit_log':'public.audit_log_id_seq','public.debt_check_events':'public.debt_check_events_id_seq','auth.refresh_tokens':'auth.refresh_tokens_id_seq'}[table];
 const sequenceStates=seqName?`(select json_build_object(${lit(seqName)},json_build_object('last_value',last_value::text,'is_called',is_called)) from ${seqName})`:`'{}'::json`;
 return {columns,keys,sequences:table==='auth.users'&&!auth?`'[]'::json`:seq,sequenceStates};
}
function build(){
 const rows=[];
 // JSON-объект сохраняет порядок первичного ключа и исходную строку без разбора чисел JS.
 TABLES.forEach((table,index)=>{
  const m=metadata(table),relation=table.split('.').map(q).join('.'),projection=table==='auth.users'?AUTH_COLUMNS.map(q).join(','):'*';
  const pk=table==='public.admins'?['email']:table==='public.staff'||table==='public.rep_users'?['user_id']:table==='public.rep_access'?['rep_id']:table==='private.import_seen'?['import_id','doc_id']:['id'];
  const actualKeys=table==='private.import_seen'?['import_id','title','num','year']:table==='public.debt_check_suppliers'?['check_id','rep_id']:pk;
  const keyNames=actualKeys.map(k=>'r.'+q(k)).join(','),order=actualKeys.map((k,i)=>'t.p'+i).join(',');
  const projected=actualKeys.map((k,i)=>'r.'+q(k)+' as p'+i).join(',');
  const data=`select row_to_json(r)::text as row,get_byte(decode(md5(json_build_array(${keyNames})::text),'hex'),0)%16 as bucket,${projected} from (select ${projection} from ${relation}) r`;
  // Если PK изменился, сам запрос/проверка spec остановит перенос, вместо пропуска данных.
  rows.push(`select 'business'::text as section,${index*16}+g.bucket as ordinal,${lit(table)}::text as rel,json_build_object('part',g.bucket,'columns',${m.columns},'keys',${m.keys},'sequences',${m.sequences},'sequenceStates',${m.sequenceStates},'rows',g.rows)::text as payload from (with source as (${data}) select t.bucket,json_agg(json_build_object('row',t.row,'bucket',t.bucket) order by ${order}) as rows from source t group by t.bucket union all select 0,'[]'::json where not exists(select 1 from source)) g`);
 });
 AUTH.forEach((name,index)=>{
  const table='auth.'+name,m=metadata(table,true),relation='auth.'+q(name);
  rows.push(`select 'auth'::text as section,${index} as ordinal,${lit(table)}::text as rel,json_build_object('part',0,'columns',${m.columns},'keys',${m.keys},'sequences',${m.sequences},'sequenceStates',${m.sequenceStates},'rows',(select coalesce(json_agg(row_to_json(r)::text order by row_to_json(r)::text collate "C"),'[]'::json) from ${relation} r))::text as payload`);
 });
 rows.push(`select 'metadata'::text as section,0 as ordinal,'snapshot'::text as rel,json_build_object('format','sverka-sql-export-v1','isolation',current_setting('transaction_isolation'),'readonly',current_setting('transaction_read_only'),'snapshot',pg_current_snapshot()::text,'takenAt',current_timestamp::text,'tables',(select json_agg(schemaname||'.'||tablename order by schemaname,tablename) from pg_tables where schemaname in ('auth','public','private')))::text as payload`);
 return `begin isolation level repeatable read read only;\nset local timezone='UTC';\nselect section,ordinal,rel,payload from (${rows.join('\nunion all\n')}) exported order by section,ordinal,rel;\ncommit;\n`;
}
if(require.main===module)process.stdout.write(build());
module.exports={build};
