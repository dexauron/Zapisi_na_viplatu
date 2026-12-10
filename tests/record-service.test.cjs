'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Records}=require('../assets/services/records.js');
const {admin}=require('../scripts/github/services/accounts.cjs');
const {createAccountsRepository}=require('../scripts/github/repositories/accounts.cjs');
function fixture(overrides={}){
 const calls=[],state={owner:'owner'},repository={optimistic:true,session:async()=>({user:{id:'owner'},access_token:'fixture-token'}),write:async(w,o)=>{calls.push({w,o});return {data:{id:w.id},error:null};},find:async()=>({data:null,error:null}),...overrides};
 return {calls,state,repository,service:new Records({repository,currentOwner:()=>state.owner,record:()=>overrides.record||null})};
}
const command=(more={})=>({table:'orders',op:'update',id:'fixture-id',row:{comment:'Тест'},...more});
test('Чужая сессия не отправляет запись и поздний ответ не возвращается новой учётке',async()=>{
 const f=fixture();f.state.owner='other';await assert.rejects(f.service.send(command(),'owner'),{code:'SESSION_CHANGED'});assert.equal(f.calls.length,0);
 const g=fixture();g.repository.write=async()=>{g.state.owner='other';return {data:{id:'fixture-id'}};};
 await assert.rejects(g.service.send(command(),'owner'),{code:'SESSION_CHANGED'});
});
test('Обычная запись может ожидать в фоне; статусы и уже выданные деньги требуют подтверждения',async()=>{
 for(const [w,record,expected]of [[command(),null,true],[command({row:{status:'delivered'}}),null,false],[command({table:'payouts'}),{status:'paid'},false]]){
  const f=fixture({record});await f.service.send(w,'owner',{background:true});assert.equal(f.calls[0].o.background,expected);
 }
});
test('Повтор вставки после потерянного ответа возвращает прежнюю запись',async()=>{
 const f=fixture({write:async()=>({error:{code:'23505'}}),find:async(table,id,options)=>{assert.equal(options.bearer,'Bearer fixture-token');return {data:{id,amount:123.45}};}});
 assert.deepEqual(await f.service.send(command({op:'insert'}),'owner'),{id:'fixture-id',amount:123.45});
});
test('Конфликт версий сохраняет попытку и не подменяет запись чужой сессией',async()=>{
 const f=fixture({write:async()=>({error:{code:'PGRST116'}}),find:async(t,id,o)=>{assert.equal(o.bearer,'Bearer fixture-token');return {data:{id,comment:'Новая версия'}};}});
 await assert.rejects(f.service.send(command(),'owner'),e=>e.code==='40001'&&e.latest.comment==='Новая версия'&&e.attempted.comment==='Тест');
});
test('Служба учёток проверяет роль до чтения и запрещает снять собственный доступ',async()=>{
 let reads=0;
 await assert.rejects(admin({role:async()=> 'employee',target:async()=>{reads++;}}, {userId:'owner'}, {action:'delete',user_id:'11111111-1111-4111-8111-111111111111'}, {}, {}),{code:'ACCESS_DENIED'});
 assert.equal(reads,0);
 const id='11111111-1111-4111-8111-111111111111';
 await assert.rejects(admin({role:async()=> 'admin',target:async()=>({user_id:id})},{userId:id},{action:'update',user_id:id,active:false},{},{}),{code:'SELF_ACCESS_CHANGE'});
});
test('Репозиторий не принимает имя поля как команду SQL',async()=>{
 let requests=0;const repository=createAccountsRepository({query:async()=>{requests++;}});
 await assert.rejects(repository.updateProfile(false,'fixture',{'active; delete from staff':true}),{code:'INVALID_ACCOUNT_PATCH'});
 assert.equal(requests,0);
});
