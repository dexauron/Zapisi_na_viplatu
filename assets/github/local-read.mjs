// Локальные расчёты теми же SQL-функциями. Записи подтверждает только удалённая очередь.
const READ_RPC={
 rep_history:['orders','payouts','docs'],summary_stats:['docs'],open_invoices:['docs','payouts'],
 docs_stats:['docs'],find_invoices:['docs','payouts'],search_invoices:['docs','payouts'],
 check_supplier_balances:['docs','reps'],
 get_debt_check:['docs','reps','staff','debt_checks','debt_check_suppliers','debt_check_items'],
 export_debt_check:['docs','reps','staff','debt_checks','debt_check_suppliers','debt_check_items'],
 debt_check_history:['staff','reps','debt_check_items','debt_check_events']
};
export {READ_RPC};
export class LocalRead{
 constructor({PGlite,pgcrypto,schema,sql}){this.db=new PGlite({extensions:{pgcrypto}});this.schema=schema;this.sql=sql;this.head=null;this.loaded=new Set();this.versions=new Map();}
 async initialize(){await this.db.waitReady;await this.db.exec(this.schema);this.columns={};for(const r of (await this.db.query("select table_name,column_name from information_schema.columns where table_schema='public' order by table_name,ordinal_position")).rows)(this.columns[r.table_name]??=[]).push(r.column_name);}
 async load({head,identity,bootstrap,tables,versions}){
  if(!this.initialized)this.initialized=this.initialize();await this.initialized;
  if(!identity||identity.kind!=='staff'||bootstrap.me?.user_id!==identity.user?.id)throw Error('ACCESS_DENIED');
  const db=this.db;await db.exec('begin');
  try{
   await db.exec("reset role;set local session_replication_role=replica;set local timezone='UTC'");
   if(this.identity?.user?.id!==identity.user.id||!versions&&this.head!==head){
    const rel=Object.keys(this.columns).map(t=>'public."'+t+'"');
    await db.exec('truncate '+[...rel,'auth.users','private.shared_link','private.import_seen'].join(',')+' continue identity cascade');this.loaded.clear();this.versions.clear();
   }
   const ids=new Set([identity.user.id,...(bootstrap.staff||[]).map(s=>s.user_id)]);
   for(const id of ids)await db.query('insert into auth.users(id,email) values($1,$2) on conflict(id) do nothing',[id,id===identity.user.id?identity.user.email||null:null]);
   for(const [table,rows]of Object.entries(tables)){
    if(this.loaded.has(table)&&(!versions||this.versions.get(table)===versions[table]))continue;
    if(!Object.hasOwn(this.columns,table)||!Array.isArray(rows))throw Error('INVALID_VIEW');
    const rel='public."'+table+'"';
    if(versions&&typeof versions[table]!=='string')throw Error('INVALID_VIEW');
    // Удаляется только временная локальная таблица расчёта. Рабочий снимок
    // и очередь выплат не затрагиваются; триггеры в этой транзакции отключены.
    if(this.loaded.has(table))await db.exec('delete from '+rel);
    for(let i=0;i<rows.length;i+=1000)await db.query('insert into '+rel+' overriding system value select * from json_populate_recordset(null::'+rel+',$1::json)',[rows.slice(i,i+1000).every(r=>typeof r==='string')?'['+rows.slice(i,i+1000).join(',')+']':JSON.stringify(rows.slice(i,i+1000))]);
    this.loaded.add(table);if(versions)this.versions.set(table,versions[table]);
   }
   await db.exec('set local session_replication_role=origin');await db.exec('commit');this.head=head;this.identity=identity;
  }catch(e){await db.exec('rollback');this.head=null;this.identity=null;this.loaded.clear();this.versions.clear();throw e;}
 }
 async query(operation){
  if(operation.type!=='rpc'||!Object.hasOwn(READ_RPC,operation.name)||!this.identity)throw Error('ACCESS_DENIED');
  await this.db.exec('begin read only');
  try{
   await this.db.exec("set local timezone='UTC'");
   return await this.sql.execute(this.db,{kind:'staff',userId:this.identity.user.id,active:true},operation);
  }finally{await this.db.exec('rollback;reset role');}
 }
 async close(){await this.db.close();}
}
