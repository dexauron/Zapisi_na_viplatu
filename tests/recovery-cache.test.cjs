'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('Первая установка готовит аварийную страницу и Excel; первая выгрузка доступна без сети',async()=>{
 const listeners={},saved=new Map(),requests=[],scope='https://fixture.invalid/Zapisi_na_viplatu/';let offline=false,installed,claimed=false;
 const cache={put:async(k,v)=>saved.set(typeof k==='string'?k:k.url,v),match:async(k)=>saved.get(typeof k==='string'?k:k.url)};
 const self={registration:{scope},location:{href:scope+'sw.js?v=fixture-release'},skipWaiting:async()=>{},clients:{claim:async()=>{claimed=true;}},addEventListener:(name,fn)=>listeners[name]=fn};
 const context=vm.createContext({self,URL,Response,AbortController,setTimeout,clearTimeout,caches:{open:async()=>cache,match:async()=>undefined},fetch:async(url)=>{if(offline)throw new TypeError('offline');requests.push(String(url));return new Response('fixture-static-content');}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8'),context);
 listeners.install({waitUntil:p=>installed=p});await installed;assert.ok(requests.includes(scope+'recovery.html'));assert.ok(requests.includes(scope+'vendor/xlsx.core.min.js?v=fixture-release'));assert.ok(requests.includes(scope+'assets/config.js?v=fixture-release'));
 listeners.activate({waitUntil:p=>installed=p});await installed;assert.ok(claimed);offline=true;
 for(const [path,mode] of [['recovery.html','navigate'],['assets/services/excel.js?v=fixture-release','cors'],['vendor/xlsx.core.min.js?v=fixture-release','cors']]){
  let response;listeners.fetch({request:{url:scope+path,method:'GET',cache:'default',mode},respondWith:p=>response=p});assert.equal(await (await response).text(),'fixture-static-content');
 }
 assert.ok(requests.every(url=>url.startsWith(scope)),'Ни одного запроса к общей базе');
});
