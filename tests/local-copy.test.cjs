// Настоящие WebCrypto и IndexedDB, только вымышленные рабочие сведения.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {IDBFactory}=require('fake-indexeddb'),crypto=require('node:crypto').webcrypto;
const {create,DB}=require('../assets/repositories/local-copy.js');
const copy=()=>({project:'fixture-project',me:{user_id:'fixture-owner',role:'admin',active:true},savedAt:'2026-12-10T10:00:00Z',lastSync:'2026-12-10T09:00:00Z',reps:[],stores:[],orders:[],payouts:[{id:'00007',amount:'123.45',comment:'PRIVATE-RECORD-FIXTURE'}],access:[{token:'must-not-persist'}],repUsers:[{login:'must-not-persist'}],staff:[]});
function fixture(){
 const indexedDB=new IDBFactory(),values=new Map();let owner='fixture-owner',blocked=false;
 const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const wrap=d=>new Proxy(d,{get(t,k){if(k==='transaction')return(...args)=>{if(blocked&&args[1]==='readwrite'&&args[0]==='items')throw new DOMException('fixture quota','QuotaExceededError');return t.transaction(...args);};const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v;}});
 const factory={open(...args){const r=indexedDB.open(...args);return new Proxy(r,{get(t,k){if(k==='result')return wrap(t.result);const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v;},set(t,k,v){return Reflect.set(t,k,v,t);}});}};
 const options={project:'fixture-project',currentOwner:()=>owner,legacy:(slot,id)=>slot==='copy'?'legacy-copy':'legacy-'+id+'-'+slot,storage,indexedDB:factory,crypto};
 const rows=async table=>{const d=await new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const r=d.transaction(table).objectStore(table).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{d.close();}};
 return {repo:create(options),options,values,rows,owner:value=>{owner=value;},block:value=>{blocked=value;}};
}
test('Копия и очередь сохраняются шифротекстом, новый экземпляр открывает прежние поля без открытого дублирования',async()=>{
 const f=fixture(),queue=[{id:'fixture-order',row:{comment:'PRIVATE-QUEUE-FIXTURE'}}];
 await f.repo.write('copy','fixture-owner',copy());await f.repo.write('queue','fixture-owner',queue);
 const next=create(f.options),saved=await next.read('copy','fixture-owner');assert.equal(saved.payouts[0].comment,'PRIVATE-RECORD-FIXTURE');assert.deepEqual(saved.access,copy().access);assert.deepEqual(saved.repUsers,copy().repUsers);
 assert.deepEqual(await next.read('queue','fixture-owner'),queue);assert.equal(f.values.size,0);
 const rows=await f.rows('items');assert.equal(rows.length,2);for(const row of rows){assert.ok(row.data.byteLength>0);assert.ok(!new TextDecoder().decode(row.data).includes('PRIVATE-'));}
 const keys=await f.rows('keys');assert.equal(keys.length,1);assert.equal(keys[0].extractable,false);
});
test('Старая открытая копия удаляется только после надёжного переноса, не меняя дату и деньги',async()=>{
 const f=fixture();f.values.set('legacy-copy',JSON.stringify(copy()));
 const saved=await f.repo.read('copy','fixture-owner');assert.equal(saved.savedAt,copy().savedAt);assert.equal(saved.payouts[0].amount,'123.45');assert.equal(f.values.get('legacy-copy'),undefined);
 assert.equal((await create(f.options).read('copy','fixture-owner')).payouts[0].id,'00007');
});
test('Отказ защиты сохраняет исходную копию и показывает ограничение; новая запись не откатывается к открытому JSON',async()=>{
 const f=fixture(),raw=JSON.stringify(copy());f.values.set('legacy-copy',raw);
 const repo=create({...f.options,indexedDB:{open(){throw Error('fixture unavailable');}}});
 assert.equal((await repo.read('copy','fixture-owner')).payouts.length,1);assert.equal(repo.warning('fixture-owner'),true);assert.equal(f.values.get('legacy-copy'),raw);
 await assert.rejects(repo.write('queue','fixture-owner',[{id:'new'}]));assert.equal(f.values.size,1);
});
test('Переполнение оставляет прежнюю защищённую копию и настоящую дату сохранения',async()=>{
 const f=fixture();await f.repo.write('copy','fixture-owner',copy());f.block(true);
 await assert.rejects(f.repo.write('copy','fixture-owner',{...copy(),savedAt:'2026-12-12T10:00:00Z',payouts:[]}),{name:'QuotaExceededError'});
 const saved=await f.repo.read('copy','fixture-owner');assert.equal(saved.savedAt,copy().savedAt);assert.equal(saved.payouts.length,1);
});
test('Параллельное первое сохранение копии и очереди не перезаписывает ключ другой вкладки',async()=>{
 const f=fixture(),other=create(f.options);await Promise.all([f.repo.write('copy','fixture-owner',copy()),other.write('queue','fixture-owner',[{id:'pending'}])]);
 assert.equal((await other.read('copy','fixture-owner')).payouts.length,1);assert.equal((await f.repo.read('queue','fixture-owner'))[0].id,'pending');assert.equal((await f.rows('keys')).length,1);
});
test('Другая учётка не получает копию, не удаляет чужой исходник и не портит свою очередь',async()=>{
 const f=fixture();await f.repo.write('copy','fixture-owner',copy());f.values.set('legacy-copy',JSON.stringify(copy()));f.owner('another-owner');
 assert.equal(await f.repo.read('copy','another-owner'),null);assert.ok(f.values.has('legacy-copy'));await assert.rejects(f.repo.read('copy','fixture-owner'),/Учётная запись изменилась/);
});
test('Смена пользователя во время расшифровки не возвращает предыдущие данные',async()=>{
 const f=fixture();await f.repo.write('copy','fixture-owner',copy());let release,entered;
 const hold=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const subtle=new Proxy(crypto.subtle,{get(t,k){if(k==='decrypt')return async(...args)=>{entered();await hold;return t.decrypt(...args);};const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v;}});
 const r=create({...f.options,crypto:{subtle,getRandomValues:a=>crypto.getRandomValues(a)}}).read('copy','fixture-owner');await started;f.owner('another-owner');release();await assert.rejects(r,/Учётная запись изменилась/);
});
test('Повреждённая прежняя очередь не заменяется пустой и остаётся для проверки',async()=>{
 const f=fixture();f.values.set('legacy-fixture-owner-queue','{broken');await assert.rejects(f.repo.read('queue','fixture-owner'),/повреждены/);assert.equal(f.values.get('legacy-fixture-owner-queue'),'{broken');
});
test('Новая здоровая копия доступна даже при повреждённом старом файле; исходник не стирается',async()=>{
 const f=fixture();f.values.set('legacy-copy','{broken');await f.repo.write('copy','fixture-owner',copy());assert.equal((await f.repo.read('copy','fixture-owner')).payouts.length,1);assert.equal(f.values.get('legacy-copy'),'{broken');assert.equal(f.repo.warning('fixture-owner'),true);
});
test('Неполная прежняя копия получает пустые списки, сотруднику не сохраняются остатки административных разделов',async()=>{
 const f=fixture(),value={...copy(),me:{user_id:'fixture-owner',role:'employee',active:true}};delete value.orders;delete value.reps;
 const service=require('../assets/services/local-copy.js').create({repository:f.repo,project:'fixture-project'});
 await service.write('copy','fixture-owner',value);const saved=await service.read('copy','fixture-owner');assert.deepEqual(saved.orders,[]);assert.deepEqual(saved.reps,[]);assert.deepEqual(saved.payouts,[]);assert.deepEqual(saved.access,[]);
});
for(const locked of [true,false])test('Перенос прежней очереди не стирает новую команду другой вкладки '+(locked?'с Web Locks':'без Web Locks'),{timeout:3000},async t=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator'),pending=new Map();
 const locks={request(name,run){const work=(pending.get(name)||Promise.resolve()).catch(()=>{}).then(run);pending.set(name,work);return work;}};
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:locked?{locks}:{}});
 t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'navigator',descriptor);else delete globalThis.navigator;});
 const f=fixture(),old={id:'legacy-order'},next={id:'new-order'};
 await f.repo.write('queue','fixture-owner',[]);f.values.set('legacy-fixture-owner-queue',JSON.stringify([old]));
 let release,entered;const hold=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const subtle=new Proxy(crypto.subtle,{get(target,name){if(name==='decrypt')return async(...args)=>{entered();await hold;return target.decrypt(...args);};const v=Reflect.get(target,name,target);return typeof v==='function'?v.bind(target):v;}});
 const migrating=create({...f.options,crypto:{subtle,getRandomValues:a=>crypto.getRandomValues(a)}}).read('queue','fixture-owner');
 await started;
 const writing=create(f.options).write('queue','fixture-owner',[old,next]);
 await Promise.race([writing,new Promise(r=>setTimeout(r,100))]);release();
 await Promise.all([migrating,writing]);
 assert.deepEqual(await create(f.options).read('queue','fixture-owner'),[old,next]);
});
