'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/rep.js'),'utf8');
async function open({authError,dataError}){
 let signOuts=0,reads=0,clickHandler;const page={innerHTML:''},retry={set onclick(fn){clickHandler=fn;}},session={user:{id:'fixture',email:'fixture@rep.zapisi.app'}};
 const client={auth:{storageKey:'saved',getSession:async()=>({data:{session:authError?null:session},error:authError}),signOut:async()=>{signOuts++;}},rpc:async()=>{reads++;return {data:null,error:dataError};}};
 const doc={getElementById:id=>id==='page'?page:id==='rep-retry'?retry:{textContent:''}};
 const context=vm.createContext({document:doc,location:{hash:'',search:'',reload(){}},URLSearchParams,localStorage:{getItem:()=>'{fixture}'},window:{App:{navScroll(){},emptyState:(t,s)=>t+' '+s,repClient:()=>client}}});
 await vm.runInContext(source,context);
 return {text:page.innerHTML,signOuts,reads,clickHandler};
}
test('Сетевой сбой восстановленного входа не отправляет представителя к форме пароля',async()=>{
 const result=await open({authError:{code:'GITHUB_503',retryable:true,message:'fixture'}});
 assert.match(result.text,/Вход сохранён/);assert.match(result.text,/Повторить/);assert.equal(result.signOuts,0);assert.equal(result.reads,0);assert.equal(typeof result.clickHandler,'function');
});
test('HTTP 401 хранилища не считается отзывом учётной записи представителя',async()=>{
 const result=await open({dataError:{code:'GITHUB_401',retryable:true,message:'HTTP 401'}});
 assert.match(result.text,/Вход сохранён/);assert.equal(result.signOuts,0);assert.equal(result.reads,1);
});
