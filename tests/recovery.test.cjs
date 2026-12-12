'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,keys}=require('../assets/repositories/recovery.js'),{build}=require('../assets/services/recovery.js');
const P=require('../assets/github/protocol.js');globalThis.SverkaGitProtocol=P;
const config={STORAGE_MODE:'github',GITHUB_STORE:'fixture',SUPABASE_URL:'https://fixture.supabase.invalid'};
const profile={id:'fixture-actor',readKey:Buffer.alloc(32,7).toString('base64')};
const seed=(role='admin')=>({project:keys(config).auth,me:{user_id:'fixture-owner',role,active:true},lastSync:'2026-12-10T10:00:00Z',savedAt:'2026-12-11T08:00:00Z',historyFrom:'2026-09-11',reps:[{id:'rep',full_name:'Тестовый представитель',company:'ИП Тест',secret:'must-not-export'}],stores:[],orders:[],payouts:[{id:'00001234567890123456789',rep_id:'rep',amount:'123.45',invoice_no:'00007',status:'to_pay',payout_date:'2026-12-11',comment:'=HYPERLINK("https://fixture.invalid")'}],access:[{key:'must-not-export'}]});
function fixture(cache=seed()){
 globalThis.indexedDB=new (require('fake-indexeddb').IDBFactory)();
 const values=new Map([[keys(config).cache,JSON.stringify(cache)],[keys(config).auth,JSON.stringify({format:'sverka.github.session.v1',user:{id:'fixture-owner'},sealed:{actor:profile.id}})]]);
 const storage={get length(){return values.size;},key:i=>[...values.keys()][i],getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 return {storage,values,repo:create({config,storage,openProfile:async()=>profile})};
}
test('Аварийное чтение берёт свою копию без сети и не возвращает доступы',async()=>{
 const {repo}=fixture(),data=await repo.read(),file=build(data);
 assert.equal(file.summary.payouts,1);assert.equal(file.summary.lastSync,'2026-12-10T10:00:00Z');
 assert.ok(!JSON.stringify(file).includes('must-not-export'));assert.equal(data.cache.access,undefined);
 const row=file.sheets.find(s=>s.name==='Выплаты').rows[0];assert.equal(row[0],'00001234567890123456789');assert.equal(row[4],123.45);assert.equal(row[6],'00007');
});
test('Частичный резерв, основание и даты не теряются в аварийной выгрузке выплаты',async()=>{
 const cache=seed();Object.assign(cache.payouts[0],{amount:150,status:'reserved',reserved_amount:100,basis:'Накладная Тест',doc_id:'0000123',updated_at:'2026-12-10T10:00:00Z'});
 const file=build(await fixture(cache).repo.read()),sh=file.sheets.find(s=>s.name==='Выплаты'),row=sh.rows[0];
 assert.equal(row[sh.head.indexOf('Сумма, ₽')],150);assert.equal(row[sh.head.indexOf('Отложено, ₽')],100);assert.equal(row[sh.head.indexOf('Основание выплаты')],'Накладная Тест');assert.equal(row[sh.head.indexOf('ID документа 1С')],'0000123');assert.equal(row[sh.head.indexOf('Изменено в базе')],'2026-12-10T10:00:00Z');
});
test('Чужая копия, выход и другой проект не дают выгрузку',async()=>{
 for(const change of [f=>{f.values.delete(keys(config).auth);},f=>{const c=seed();c.me.user_id='other';f.values.set(keys(config).cache,JSON.stringify(c));},f=>{const c=seed();c.project='other-project';f.values.set(keys(config).cache,JSON.stringify(c));}]){
  const f=fixture();change(f);await assert.rejects(f.repo.read(),/Нет сохранённой копии/);
 }
});
test('Сотруднику не выгружаются выплаты и команды администратора из старой копии',async()=>{
 const f=fixture(seed('employee'));f.values.set('sverka-queue:'+keys(config).auth+':fixture-owner',JSON.stringify([{table:'payouts',op:'insert',id:'secret-payout',row:{amount:500}}]));
 const data=await f.repo.read(),file=build(data);assert.equal(data.cache.payouts.length,0);assert.equal(data.commands.length,0);assert.ok(!file.sheets.some(s=>s.name==='Выплаты'));assert.ok(!JSON.stringify(file).includes('secret-payout'));
});
async function addRequest(f,operation,status){
 const hash=await P.hash(operation),prefix='sverka-github-request:fixture:'+profile.id+':';
 f.values.set(prefix+hash,JSON.stringify(await P.sealKey({operation,status:status||'pending',final:'same-uuid'},profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:profile.id,key:hash})));
}
test('Зашифрованное изменение попадает в отдельные листы без подмены выдачи денег',async()=>{
 const f=fixture();await addRequest(f,{type:'table',table:'payouts',action:'update',filters:[{column:'id',op:'eq',value:'00001234567890123456789'}],row:{amount:222.22}});
 const file=build(await f.repo.read());assert.equal(file.summary.pending,1);assert.equal(file.summary.commands,1);
 const row=file.sheets.find(s=>s.name==='Выплаты').rows[0];assert.equal(row[4],222.22);assert.equal(row[8],'Нет подтверждения');
 assert.equal(file.sheets.find(s=>s.name==='Неподтверждённые записи').rows.length,1);
 assert.ok(!JSON.stringify(file).includes(profile.readKey));
});
test('Отклонённая команда и старая отметка выдачи не становятся подтверждёнными записями',async()=>{
 const f=fixture();await addRequest(f,{type:'table',table:'payouts',action:'update',filters:[{column:'id',op:'eq',value:'00001234567890123456789'}],row:{amount:999}},'rejected');
 f.values.set('sverka-queue:'+keys(config).auth+':fixture-owner:payout-review',JSON.stringify([{table:'payouts',op:'update',id:'old',row:{status:'paid'}}]));
 const file=build(await f.repo.read());assert.equal(file.sheets.find(s=>s.name==='Выплаты').rows[0][4],123.45);
 const rows=file.sheets.find(s=>s.name==='Ожидающие команды').rows;assert.ok(rows.some(r=>r[3]==='Отклонено'));assert.ok(rows.some(r=>r[3]==='Нужна ручная проверка'));
});
test('Смена пользователя во время расшифровки отменяет выгрузку',async()=>{
 const f=fixture();await addRequest(f,{type:'table',table:'orders',action:'insert',row:{id:'new'}});
 const repo=create({config,storage:f.storage,openProfile:async()=>{f.values.set(keys(config).auth,JSON.stringify({user:{id:'other'}}));return profile;}});
 await assert.rejects(repo.read(),/Учётная запись изменилась/);
});
test('Старая копия не получает выдуманную дату, повреждённая очередь не скрывает доступные записи',async()=>{
 const cache=seed();delete cache.lastSync;delete cache.savedAt;delete cache.historyFrom;
 const f=fixture(cache);f.values.set('sverka-github-request:fixture:'+profile.id+':broken','{}');const data=await f.repo.read(),file=build(data);
 assert.equal(file.summary.lastSync,null);assert.ok(file.summary.warnings.length);assert.equal(file.summary.payouts,1);assert.ok(file.sheets[0].rows.some(r=>r[1]==='Дата неизвестна — старая копия'));
});
test('Отказ IndexedDB оставляет выгрузку доступной копии и показывает ограничение',async()=>{
 const f=fixture();await addRequest(f,{type:'table',table:'orders',action:'insert',row:{id:'new'}});
 const previous=globalThis.SverkaGitStorage;globalThis.SverkaGitStorage={Storage:class{openSession(){this.opened=Promise.reject(new Error('IndexedDB unavailable'));return this.opened;}}};
 try{const data=await create({config,storage:f.storage}).read();assert.equal(data.cache.payouts.length,1);assert.match(data.warnings.join(' '),/только доступная сохранённая копия/);}
 finally{globalThis.SverkaGitStorage=previous;}
});
