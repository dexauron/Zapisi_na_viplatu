'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {create}=require('../assets/services/excel.js'),XLSX=require('../vendor/xlsx.core.min.js');
const sheets=[{name:'Выплаты',head:['Код','Сумма','Комментарий'],rows:[['00001234567890123456789',123.45,'=HYPERLINK("https://fixture.invalid")'],['00007',0,'<ИП> & ООО "Тест"']]}];
function workerFactory(url){
 const worker={terminate(){this.terminated=true;}},c=vm.createContext({URL,Uint8Array,ArrayBuffer,console});
 c.self=c;c.location={href:url.href,search:url.search};c.importScripts=target=>{assert.match(target,/vendor\/xlsx\.core\.min\.js/);vm.runInContext(fs.readFileSync(path.join(__dirname,'../vendor/xlsx.core.min.js'),'utf8'),c);};
 c.postMessage=data=>queueMicrotask(()=>worker.onmessage({data}));
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/excel-worker.js'),'utf8'),c);
 worker.postMessage=data=>queueMicrotask(()=>c.onmessage({data}));return worker;
}
async function check(file){
 const wb=XLSX.read(Buffer.from(await file.blob.arrayBuffer()),{type:'buffer'}),ws=wb.Sheets['Выплаты'];
 assert.equal(ws.A2.v,'00001234567890123456789');assert.equal(ws.A2.t,'s');assert.equal(ws.B2.v,123.45);assert.equal(ws.B2.t,'n');assert.equal(ws.C2.v,sheets[0].rows[0][2]);assert.equal(ws.C2.f,undefined);assert.equal(ws.A3.v,'00007');assert.equal(ws.B3.v,0);assert.equal(ws.C3.v,'<ИП> & ООО "Тест"');
}
test('Настоящая библиотека собирает XLSX в отдельном потоке, сохраняя суммы, коды и текст без формул',async()=>{
 const file=await create(sheets,{workerFactory});assert.equal(file.extension,'xlsx');await check(file);
});
test('Без загрузки библиотеки запасной Excel XML сохраняет те же значения',async()=>{
 const file=await create(sheets,{workerFactory:()=>{throw new Error('offline');}});assert.equal(file.extension,'xml');await check(file);
});
test('Зависший поток останавливается; длинный запасной файл уступает время интерфейсу',async()=>{
 let stopped=false,ticked=false;const timer=setTimeout(()=>ticked=true,0);
 const file=await create([{name:'Большой/лист',head:['№'],rows:Array.from({length:65001},(_,i)=>[String(i)])}],{timeout:5,workerFactory:()=>({postMessage(){},terminate(){stopped=true;}})});
 clearTimeout(timer);assert.ok(stopped);assert.ok(ticked);assert.equal(file.extension,'xml');
 const xml=await file.blob.text();assert.equal((xml.match(/<Worksheet /g)||[]).length,2);assert.ok(xml.includes('Большой лист 2'));assert.ok(xml.includes('>65000<'));
});
