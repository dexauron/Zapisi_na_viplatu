// Один и тот же набор миграций используется при записи и при чтении в браузере.
'use strict';
const {readFileSync,readdirSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const preface=`create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create schema auth;
create table auth.users(id uuid primary key,instance_id uuid,aud text,role text,email text,created_at timestamptz,updated_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
grant usage on schema public,auth,extensions to anon,authenticated,service_role;
grant select on auth.users to authenticated;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
`;
function build(){
 const dir=join(__dirname,'../../supabase/migrations'),hash=createHash('sha256');let sql=preface;
 for(const name of readdirSync(dir).filter(n=>/^\d{14}_[a-z0-9_]+\.sql$/.test(n)).sort()){
  const text=readFileSync(join(dir,name),'utf8');hash.update(name+'\0');hash.update(text);hash.update('\0');sql+='\n-- '+name+'\n'+text+'\n';
 }
 return ('-- schemaHash: '+hash.digest('hex')+'\n'+sql).trimEnd()+'\n';
}
if(require.main===module)writeFileSync(join(__dirname,'../../assets/github/read-schema.sql'),build());
module.exports={build};
