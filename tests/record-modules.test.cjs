// Старая HTML-оболочка с новым app.js: только вымышленные данные, без рабочей базы.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {fixture,server}=require('./ui-payouts.cjs');
const staticHandler=server.listeners('request')[0];

async function cachedShell({unavailable=false}={}){
 const requests=[];
 const preview=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://fixture.invalid');
  if(url.pathname==='/app.html'){
   const source=await fs.readFile(path.join(__dirname,'../app.html'),'utf8');
   const html=source.replace(/<script src="assets\/(?:services|repositories)\/records\.js"><\/script>\n/g,'').replace('src="assets/app.js"','src="assets/app.js?v=cached-shell"');
   res.setHeader('Content-Type','text/html');return res.end(html);
  }
  if(/^\/assets\/(?:services|repositories)\/records\.js$/.test(url.pathname)){
   requests.push(url);if(unavailable){res.writeHead(503);return res.end();}
  }
  return staticHandler(req,res);
 });
 await new Promise(resolve=>preview.listen(0,'127.0.0.1',resolve));
 let f;
 try{
  f=await fixture('http://127.0.0.1:'+preview.address().port,'/app.html',390);
  if(unavailable){
   await f.until(()=>f.doc.querySelector('#boot-error')?.textContent.includes('Не удалось загрузить обновление'));
   assert.equal(f.doc.querySelector('#boot-error').hidden,false);
   assert.equal(f.doc.querySelector('#boot').classList.contains('hidden'),true);
   assert.equal(f.doc.querySelector('[data-pay]'),null);
  }else{
   await f.until(()=>f.doc.querySelector('[data-pay]'));
   assert.equal(f.doc.querySelectorAll('[data-pay]').length,2);
   assert.equal(typeof f.dom.window.RecordService.Records,'function');
   assert.equal(typeof f.dom.window.RecordRepository.create,'function');
   assert.deepEqual(f.errors,[]);
  }
  assert.equal(requests.length,2);
  assert.ok(requests.every(url=>url.searchParams.get('v')==='cached-shell'),'Версия новых файлов совпадает с URL загруженного app.js');
  assert.equal(f.state.calls,0,'Запуск и ошибка загрузки не отправляют финансовые операции');
 }finally{f?.dom.window.close();await new Promise(resolve=>preview.close(resolve));}
}
test('Старая страница загружает новые модули и открывает прежние выплаты',()=>cachedShell());
test('Сбой загрузки нового модуля показывает понятную ошибку без финансовой записи',()=>cachedShell({unavailable:true}));
