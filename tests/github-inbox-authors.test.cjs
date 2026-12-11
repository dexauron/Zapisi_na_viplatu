'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {connect}=require('../scripts/github/github.cjs');
const response=rows=>({ok:true,status:200,json:async()=>rows});
const issue=(number,login)=>({number,title:'sverka-command-v1',user:{login}});

test('Публичная очередь принимает только задачи доверенного отправителя',async()=>{
 const calls=[],api=connect({repo:'owner/store',token:'fixture',fetch:async(url)=>{
  calls.push(url);return response([issue(1,'outsider'),issue(2,'owner'),{...issue(3,'owner'),pull_request:{}},issue(4,'OWNER'),{number:5,title:'sverka-command-v1'}]);
 }});
 const numbers=[];for await(const item of api.list())numbers.push(item.number);
 assert.deepEqual(numbers,[2,4]);
 assert.equal(new URL(calls[0]).searchParams.get('creator'),'owner');
});

test('Отдельный отправитель очереди задаётся явно и не расширяет доступ владельцу',async()=>{
 const api=connect({repo:'owner/store',token:'fixture',inboxAuthor:'queue-bot',fetch:async()=>response([issue(1,'owner'),issue(2,'queue-bot'),issue(3,'outsider')])});
 const numbers=[];for await(const item of api.list())numbers.push(item.number);
 assert.deepEqual(numbers,[2]);
 for(const inboxAuthor of ['*','user,outsider',' owner ','']){
  assert.throws(()=>connect({repo:'owner/store',token:'fixture',inboxAuthor}),{code:'INVALID_INBOX_AUTHOR'});
 }
});

test('Посторонняя публичная задача не запускает рабочее окружение',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/github-storage.yml'),'utf8');
 const expression=source.match(/^    if: (.+)$/m)?.[1];assert.ok(expression);
 function allowed(event,login,author){
  return vm.runInNewContext(expression,{vars:{SVERKA_GITHUB_STORAGE_ENABLED:'true',SVERKA_INBOX_AUTHOR:author||''},github:{event_name:event,repository_owner:'owner',event:{issue:{title:'sverka-command-v1',user:{login}}}}},{timeout:100});
 }
 assert.equal(allowed('issues','outsider'),false);
 assert.equal(allowed('issues','owner'),true);
 assert.equal(allowed('issues','owner','queue-bot'),false);
 assert.equal(allowed('issues','queue-bot','queue-bot'),true);
 assert.equal(allowed('schedule',''),true);
 assert.equal(allowed('workflow_dispatch',''),true);
});
