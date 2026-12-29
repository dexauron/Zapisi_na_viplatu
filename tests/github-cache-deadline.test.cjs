'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {webcrypto}=require('node:crypto');
function fixture(db){
 const context=vm.createContext({crypto:webcrypto,indexedDB:{open(){return db;}},setTimeout,clearTimeout,Date,TextEncoder,TextDecoder,console});
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../assets/github/storage.js'),'utf8'),context);
 return new context.SverkaGitStorage.Storage('fixture',{cacheTimeout:20});
}
test('Зависшая необязательная IndexedDB не удерживает чтение и не открывает транзакцию после дедлайна',async()=>{
 const request={},storage=fixture(request);let transactions=0;
 const read=storage.get('ciphertext','fixture');
 await Promise.resolve();
 const result=await Promise.race([read.then(()=>true,()=>true),new Promise(r=>setTimeout(()=>r(false),150))]);
 assert.equal(result,true,'Вспомогательный кэш должен завершиться даже без событий IndexedDB');
 const keyRead=storage.get('keys','fixture');let keyDone=false;keyRead.then(()=>keyDone=true,()=>keyDone=true);
 await new Promise(r=>setTimeout(r,30));assert.equal(keyDone,false,'Ключи не подменяются промахом кэша');
 request.result={transaction(){transactions++;throw Error('fixture storage error');}};
 request.onsuccess();await assert.rejects(keyRead,/fixture storage error/);
 assert.equal(transactions,1,'Просроченная вспомогательная операция не должна начинать I/O');
});
test('Зависшая транзакция чтения кэша уступает сети; повтор в паузе не создаёт ещё одну',async()=>{
 const request={},storage=fixture(request);let count=0;
 const read=storage.get('ciphertext','fixture');
 await Promise.resolve();
 request.result={transaction(){count++;return {objectStore(){return {get(){return {};}};}};}};
 request.onsuccess();
 const complete=await Promise.race([read.then(()=>true,()=>true),new Promise(r=>setTimeout(()=>r(false),150))]);
 assert.equal(complete,true);assert.equal(count,1);
 await storage.get('ciphertext','another').catch(()=>{});assert.equal(count,1);
});
