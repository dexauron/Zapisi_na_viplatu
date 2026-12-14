'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{Watcher}=require('../assets/live-updates.js');
function fixture(){let time=0,owner='a',head='first',blocked=false,reads=0,applied=[],notices=[],fail=false;const client={transport:{token:'fixture',latest:{sha:head},head:async()=>head}};const w=new Watcher({client,scope:()=>owner,now:()=>time,blocked:()=>blocked,notice:m=>notices.push(m),read:async()=>{reads++;if(fail)throw Error('network');return head;},apply:d=>applied.push(d)});return {w,client,applied,notices,get reads(){return reads;},setHead:v=>head=v,advance:n=>time+=n,block:v=>blocked=v,owner:v=>owner=v,fail:v=>fail=v};}
test('Неизменившийся SHA не загружает весь набор; новая запись другого пользователя обновляется',async()=>{const f=fixture();assert.equal(await f.w.tick(),false);assert.equal(f.reads,0);f.setHead('second');f.advance(20000);assert.equal(await f.w.tick(),true);assert.deepEqual(f.applied,['second']);});
test('Карточка и ввод не теряются: изменения применяются после закрытия',async()=>{const f=fixture();f.block(true);f.setHead('second');await f.w.tick();assert.equal(f.reads,0);assert.equal(f.notices.length,0,'Отложенная проверка не объявляет ещё не полученные новые данные');f.block(false);await f.w.tick();assert.deepEqual(f.applied,['second']);});
test('Карточка, открытая во время чтения, не перерисовывается',async()=>{const f=fixture();f.setHead('second');f.w.read=async()=>{f.block(true);return 'second';};await f.w.tick();assert.equal(f.applied.length,0);assert.equal(f.w.head,'first');});
test('Ответ прежней учётки не передаётся новой',async()=>{const f=fixture();f.setHead('second');f.w.read=async()=>{f.owner('b');return 'private-a';};await f.w.tick();assert.deepEqual(f.applied,[]);});
test('Сеть восстанавливается без ложного успешного обновления',async()=>{const f=fixture();f.setHead('second');f.fail(true);await f.w.tick();assert.equal(f.w.head,'first');assert.match(f.notices.at(-1),/Не удалось/);f.fail(false);f.advance(60000);await f.w.tick();assert.deepEqual(f.applied,['second']);});
test('Скрытые/вышедшие сессии и остановленный наблюдатель не читают набор',async()=>{const f=fixture();f.owner(null);await f.w.tick();assert.equal(f.reads,0);f.owner('a');f.w.stop();await f.w.tick(true);assert.equal(f.reads,0);});
test('Параллельные сигналы не создают повторного чтения',async()=>{const f=fixture();f.setHead('second');let done;f.w.read=()=>new Promise(r=>done=r);const p=f.w.tick();while(!done)await Promise.resolve();await f.w.tick(true);done('second');await p;assert.deepEqual(f.applied,['second']);});
test('Неуспешное применение не поглощает новую версию',async()=>{const f=fixture();f.setHead('second');f.w.apply=()=>false;await f.w.tick();assert.equal(f.w.head,'first');assert.equal(f.w.pending,true);});
test('Без токена частота запросов учитывает лимит публичного GitHub API',async()=>{const f=fixture();f.client.transport.token=null;await f.w.tick();f.advance(20000);f.setHead('second');await f.w.tick();assert.equal(f.reads,0);f.advance(70000);await f.w.tick();assert.deepEqual(f.applied,['second']);});
test('Ошибка принудительного обновления повторяется и при неизменном SHA, с задержкой',async()=>{const f=fixture();f.fail(true);await f.w.tick(true);f.fail(false);await f.w.tick();assert.equal(f.reads,1);f.advance(60000);await f.w.tick();assert.deepEqual(f.applied,['first']);});
test('Пока человек вводит данные, наблюдатель не расходует запросы GitHub',async()=>{const f=fixture();let calls=0;f.setHead('second');f.client.transport.head=async()=>{calls++;return 'second';};f.block(true);for(let i=0;i<8;i++){await f.w.tick();f.advance(5000);}assert.equal(calls,0);f.block(false);assert.equal(await f.w.tick(),true);assert.deepEqual(f.applied,['second']);});
test('Публичный резерв чтения учитывает лимит запросов, даже если токен ещё сохранён',async()=>{const f=fixture();f.client.transport.publicReadUntil=200000;await f.w.tick();f.advance(20000);f.setHead('second');await f.w.tick();assert.equal(f.reads,0);f.advance(70000);await f.w.tick();assert.deepEqual(f.applied,['second']);});
test('Прежняя копия проверяется повторно, даже если коммит хранилища не изменился',async()=>{
 const f=fixture();let stale=true;f.w.stale=()=>stale;
 f.w.apply=data=>{f.applied.push(data);stale=false;};
 assert.equal(await f.w.tick(),true,'Тот же SHA не означает, что экран получил свежий набор');
 assert.deepEqual(f.applied,['first']);f.advance(20000);
 assert.equal(await f.w.tick(),false);assert.equal(f.reads,1,'Здоровый экран снова использует проверку SHA');
});
test('Неудачное восстановление прежней копии не объявляет успех и не снимает задержку повтора',async()=>{
 const f=fixture();f.w.stale=()=>true;f.w.apply=()=>false;
 assert.equal(await f.w.tick(),false);assert.equal(f.reads,1);assert.equal(f.w.pending,true);
 assert.match(f.notices.at(-1),/повторим автоматически/);
 await f.w.tick();assert.equal(f.reads,1);f.advance(20000);
 f.w.apply=data=>f.applied.push(data);assert.equal(await f.w.tick(),true);assert.deepEqual(f.applied,['first']);
});
