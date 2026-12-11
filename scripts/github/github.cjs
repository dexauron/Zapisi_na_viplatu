// Узкий транспорт GitHub: никаких URL из тела команды или перенаправлений с токеном.
'use strict';
const P=require('../../assets/github/protocol.js');
const {Repository}=require('../../assets/github/store.cjs');
function connect({repo,token,branch='github-data',inboxAuthor,fetch:transport=globalThis.fetch}){
 if(typeof token!=='string'||!token||typeof transport!=='function')throw P.error('INVALID_TRANSPORT');
 const author=inboxAuthor===undefined?String(repo||'').split('/')[0]:inboxAuthor;
 if(typeof author!=='string'||!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(author))throw P.error('INVALID_INBOX_AUTHOR');
 async function request(path,options={}){
  if(!path.startsWith('/repos/'+repo+'/')||path.includes('..')||/[\r\n]/.test(path))throw P.error('INVALID_API_PATH');
  return transport('https://api.github.com'+path,{...options,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',Authorization:'Bearer '+token,'Content-Type':'application/json'}});
 }
 const repository=new Repository({repo,branch,request}),trees=new Map(),blobs=new Map();let cacheBytes=0;
 async function read(path,head){
  if(!/^data\/v1\/[a-zA-Z0-9_/-]+\.enc$/.test(path)||!/^[a-f0-9]{40}$/.test(head))throw P.error('INVALID_READ');
  if(!trees.has(head)){
   const tree=await repository.api('/git/trees/'+head+'?recursive=1');
   if(tree.truncated)throw P.error('TREE_TRUNCATED');
   trees.clear();trees.set(head,new Map(tree.tree.filter(f=>f.type==='blob').map(f=>[f.path,f])));
  }
  const file=trees.get(head).get(path);if(!file)throw P.error('STATE_NOT_FOUND');
  if(file.size>64*1024*1024)throw P.error('STATE_TOO_LARGE');
  if(blobs.has(file.sha)){const cached=blobs.get(file.sha);blobs.delete(file.sha);blobs.set(file.sha,cached);return cached.value;}
  const blob=await repository.api('/git/blobs/'+file.sha);
  if(blob.encoding!=='base64')throw P.error('INVALID_BLOB');
  try{const text=Buffer.from(blob.content,'base64').toString('utf8'),value=JSON.parse(text),size=Buffer.byteLength(text);
   if(size<=32*1024*1024){blobs.set(file.sha,{value,size});cacheBytes+=size;while(cacheBytes>64*1024*1024&&blobs.size){const oldest=blobs.keys().next().value;cacheBytes-=blobs.get(oldest).size;blobs.delete(oldest);}}
   return value;}catch{throw P.error('INVALID_BLOB');}
 }
 async function* list(){
  // Сначала собрать номера: закрытие Issue во время пагинации сдвигает следующие страницы.
  const selected=[];
  for(let page=1;page<=100;page++){
   // Фильтр GitHub сокращает очередь до доверенного отправителя. Повторная
   // проверка ответа не позволяет изменять чужую задачу даже при ошибке API.
   const rows=await repository.api('/issues?state=open&sort=created&direction=asc&creator='+encodeURIComponent(author)+'&per_page=100&page='+page);
   selected.push(...rows.filter(i=>!i.pull_request&&i.title==='sverka-command-v1'&&typeof i.user?.login==='string'&&i.user.login.toLowerCase()===author.toLowerCase()));
   if(rows.length<100||selected.length>=20){yield*selected.slice(0,20);return;}
  }
  throw P.error('QUEUE_SCAN_LIMIT');
 }
 async function close(number){
  if(!Number.isSafeInteger(number)||number<1)throw P.error('INVALID_ISSUE');
  return repository.api('/issues/'+number,'PATCH',{state:'closed'});
 }
 return {repository,read,list,close};
}
module.exports={connect};
