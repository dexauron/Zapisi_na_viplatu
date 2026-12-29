// Настоящий браузерный транспорт; ответы и ключи только вымышленные.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const head='a'.repeat(40),file='data/v1/views/fixture.enc';
function fixture(fetch){
 const calls=[],context=vm.createContext({AbortSignal,JSON,Date,Map,window:{},fetch:async(url,options)=>{calls.push({url,options});return fetch(url,options);}});
 context.window.SverkaGitProtocol={error:code=>Object.assign(Error(code),{code})};
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github/transport.js'),'utf8'),context);
 const transport=new context.window.SverkaGitTransport.Transport({repo:'example/test',store:'fixture'});
 return {transport,calls};
}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
test('Обрыв тела raw повторяется через API на том же SHA без раскрытия ключа',async()=>{
 const f=fixture(async url=>url.startsWith('https://raw.')?{ok:true,status:200,headers:new Headers(),text:async()=>{throw TypeError('Failed to fetch');}}:json({encrypted:true}));
 f.transport.token='fixture-token';
 assert.deepEqual(await f.transport.read(file,head),{encrypted:true});
 assert.equal(f.calls.length,2);assert.equal(f.calls[0].options.headers,undefined);
 assert.ok(f.calls[1].url.endsWith('?ref='+head));assert.equal(f.calls[1].options.headers.Authorization,'Bearer fixture-token');
});
test('Обрезанный JSON raw не попадает в кэш и повторяется через API',async()=>{
 const saved=[],f=fixture(async url=>url.startsWith('https://raw.')?new Response('{"ciphertext":'):json({ciphertext:'fixture'}));
 f.transport.cache={get:async()=>null,put:async(...a)=>saved.push(a)};
 assert.deepEqual(await f.transport.read(file,head),{ciphertext:'fixture'});assert.equal(saved.length,1);
 assert.deepEqual(saved[0][2],{ciphertext:'fixture'});
});
test('Недоступный служебный доступ не блокирует чтение публичного HEAD; запись не повторяется анонимно',async()=>{
 const f=fixture(async(url,options)=>options.headers.Authorization?json({message:'fixture denied'},401):json({object:{sha:head}}));
 f.transport.token='fixture-unavailable';assert.equal(await f.transport.head(),head);
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].options.headers.Authorization,undefined);
 assert.equal(f.transport.token,'fixture-unavailable');
 const before=f.calls.length;await assert.rejects(f.transport.send({fixture:true}),{code:'GITHUB_401'});
 assert.equal(f.calls.length,before+1);assert.equal(f.calls.at(-1).options.method,'POST');
});
test('Недоступный доступ Contents повторяется без токена и сохраняет точный SHA',async()=>{
 const f=fixture(async(url,options)=>url.startsWith('https://raw.')?Promise.reject(TypeError('Failed to fetch')):options.headers.Authorization?json({},403):json({encrypted:true}));
 f.transport.token='fixture-unavailable';assert.deepEqual(await f.transport.read(file,head),{encrypted:true});
 assert.equal(f.calls.length,3);assert.ok(f.calls.slice(1).every(c=>c.url.endsWith('?ref='+head)));
 assert.equal(f.calls[2].options.headers.Authorization,undefined);
});
test('Полный обрыв обоих маршрутов повторим и не удаляет сохранённый вход',async()=>{
 const f=fixture(async url=>url.startsWith('https://raw.')?new Response('{'):new Response('<html>fixture unavailable</html>'));
 const {isTemporaryReadError}=require('../assets/github/session.js');
 await assert.rejects(f.transport.read(file,head),error=>isTemporaryReadError(error));
});
test('Размер и 404 проверяются без обхода ограничений и ложного подтверждения',async()=>{
 const large=fixture(async()=>({ok:true,status:200,headers:new Headers({'content-length':String(65*1024*1024)}),text:async()=>'{"fixture":true}'}));
 await assert.rejects(large.transport.read(file,head),{code:'STATE_TOO_LARGE'});assert.equal(large.calls.length,1);
 const missing=fixture(async()=>json({},404));
 assert.equal(await missing.transport.read(file,head,{optional:true}),null);
 await assert.rejects(missing.transport.read(file,head),{code:'GITHUB_404'});
});
test('Части разных таблиц скачиваются не больше четырёх одновременно, включая тело ответа',async()=>{
 let active=0,peak=0;const releases=[];
 const f=fixture(async()=>{active++;peak=Math.max(peak,active);return {ok:true,status:200,headers:new Headers(),text:()=>new Promise(resolve=>releases.push(()=>{active--;resolve('{"fixture":true}');}))};});
 const work=Array.from({length:11},(_,i)=>f.transport.read('data/v1/views/fixture_'+i+'.enc',head));
 let done=false;const all=Promise.all(work).then(value=>{done=true;return value;});
 for(let rounds=0;!done&&rounds<30;rounds++){
  await new Promise(resolve=>setImmediate(resolve));for(const release of releases.splice(0))release();
 }
 assert.equal((await all).length,11);assert.ok(peak<=4,'Одновременных загрузок: '+peak);
 assert.equal(f.transport.reads.size,0);
});
test('Ожидание квитанции быстрее обновляет HEAD, обычное чтение сохраняет прежний кэш',async()=>{
 let sha=head;
 const f=fixture(async()=>json({object:{sha}}));f.transport.token='fixture-token';
 assert.equal(await f.transport.head(),head);
 sha='b'.repeat(40);f.transport.latest.at-=3000;
 assert.equal(await f.transport.head({maxAge:2000}),sha);
 assert.equal(f.calls.length,2);
 f.transport.latest.at-=3000;
 assert.equal(await f.transport.head(),sha);assert.equal(f.calls.length,2);
});
test('Ускоренная проверка квитанции не повышает частоту анонимных запросов',async()=>{
 const f=fixture(async()=>json({object:{sha:head}}));
 await f.transport.head();f.transport.latest.at-=3000;
 assert.equal(await f.transport.head({maxAge:2000}),head);assert.equal(f.calls.length,1);
 f.transport.token='fixture-token';f.transport.publicReadUntil=Date.now()+60000;
 assert.equal(await f.transport.head({maxAge:2000}),head);assert.equal(f.calls.length,1);
});

test('Обязательный пакет входа: raw 404 проверяется через API на том же SHA',async()=>{
 const f=fixture(async url=>url.startsWith('https://raw.')?json({},404):json({encrypted:true}));
 assert.deepEqual(JSON.parse(JSON.stringify(await f.transport.read(file,head))),{encrypted:true});
 assert.equal(f.calls.length,2);assert.ok(f.calls[1].url.endsWith('?ref='+head));
});
test('Вход проверяет свежий HEAD даже при сохранённом недавнем SHA',async()=>{
 let sha=head;const f=fixture(async()=>json({object:{sha}}));
 assert.equal(await f.transport.head(),head);sha='b'.repeat(40);
 assert.equal(await f.transport.head(),head);
 assert.equal(await f.transport.head({force:true}),sha);assert.equal(f.calls.length,2);
});
test('Обязательное чтение не делит результат null с необязательной квитанцией',async()=>{
 const f=fixture(async url=>url.startsWith('https://raw.')?json({},404):json({encrypted:true}));
 const [optional,required]=await Promise.all([f.transport.read(file,head,{optional:true}),f.transport.read(file,head)]);
 assert.equal(optional,null);assert.equal(required.encrypted,true);
});
