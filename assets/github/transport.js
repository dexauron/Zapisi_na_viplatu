// Запросы привязаны к точному коммиту. GitHub-токен уходит только в заголовке api.github.com.
(function(root){
'use strict';
const P=root.SverkaGitProtocol;
class Transport{
 constructor({repo,store,cache}){
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||''))throw P.error('INVALID_REPOSITORY');
  this.repo=repo;this.store=store;this.cache=cache;this.token=null;this.latest=null;this.headWork=null;this.reads=new Map();this.publicReadUntil=0;this.activeReads=0;this.readQueue=[];
 }
 async withReadSlot(run){
  // Как в каталоге: общая очередь частей, чтобы несколько таблиц не создавали
  // десятки одновременных загрузок. Слот занят до конца чтения тела ответа.
  if(this.activeReads>=4)await new Promise(resolve=>this.readQueue.push(resolve));else this.activeReads++;
  try{return await run();}finally{const next=this.readQueue.shift();if(next)next();else this.activeReads--;}
 }
 async fetchApi(path,{method='GET',body,accept='application/vnd.github+json',cache='no-store',timeout=30000}={}){
  const request=token=>fetch('https://api.github.com/repos/'+this.repo+path,{method,redirect:'error',cache,signal:AbortSignal.timeout(timeout),headers:{Accept:accept,'X-GitHub-Api-Version':'2022-11-28',...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const token=method==='GET'&&Date.now()<this.publicReadUntil?null:this.token;
  let response=await request(token);
  // Шифротекст публичный: отказ служебного доступа не должен обрывать чтение.
  // POST никогда не повторяется без токена; результат записи проверяется квитанцией.
  if(method==='GET'&&token&&[401,403,429].includes(response.status)){
   await response.body?.cancel().catch(()=>{});this.publicReadUntil=Date.now()+60000;response=await request(null);
  }
  return response;
 }
 async api(path,method='GET',body){
  const response=await this.fetchApi(path,{method,body});
  if(!response.ok)throw Object.assign(P.error('GITHUB_'+response.status),{status:response.status});
  try{return await response.json();}catch(e){if(method==='GET'&&e.name==='SyntaxError')throw P.error('READ_UNAVAILABLE');throw e;}
 }
 async head({maxAge=15000,force=false}={}){
  // Частые проверки квитанции разрешены только при рабочем служебном доступе.
  const age=this.token&&Date.now()>=this.publicReadUntil&&Number.isSafeInteger(maxAge)?Math.max(2000,Math.min(15000,maxAge)):15000;
  if(!force&&this.latest&&Date.now()-this.latest.at<age)return this.latest.sha;
  if(this.headWork)return this.headWork;
  this.headWork=(async()=>{const value=await this.api('/git/ref/heads/github-data'),sha=value.object?.sha;if(!/^[a-f0-9]{40}$/.test(sha||''))throw P.error('INVALID_HEAD');this.latest={sha,at:Date.now()};return sha;})();
  try{return await this.headWork;}finally{this.headWork=null;}
 }
 async read(path,head,{optional=false}={}){
  if(!/^data\/v1\/[a-zA-Z0-9_/-]+\.enc$/.test(path)||path.includes('..')||!/^[a-f0-9]{40}$/.test(head||''))throw P.error('INVALID_READ');
  const id=head+':'+path,requestId=id+':'+(optional?'optional':'required');
  // Необязательная квитанция не должна возвращать null обязательному чтению.
  if(this.reads.has(requestId))return this.reads.get(requestId);
  const work=(async()=>{
   let cached;try{cached=await this.cache?.get('ciphertext',id);}catch{}
   if(cached)return cached;
   return this.withReadSlot(async()=>{
   const decode=async response=>{
    if(response.status===404&&optional)return null;
    if(!response.ok)throw Object.assign(P.error('GITHUB_'+response.status),{status:response.status});
    if(Number(response.headers.get('content-length'))>64*1024*1024)throw P.error('STATE_TOO_LARGE');
    const text=await response.text();if(text.length>64*1024*1024)throw P.error('STATE_TOO_LARGE');
    try{return JSON.parse(text);}catch{throw P.error('READ_UNAVAILABLE');}
   };
   let value;
   try{
    const response=await fetch('https://raw.githubusercontent.com/'+this.repo+'/'+head+'/'+path,{redirect:'error',cache:'force-cache',signal:AbortSignal.timeout(12000)});
    // Резервный маршрут нужен и при обрыве тела после успешных HTTP-заголовков.
    value=await decode(response);
   }catch(e){
    if(e.code==='STATE_TOO_LARGE')throw e;
    // Raw CDN может временно не видеть опубликованный коммит. Обязательное
    // чтение проверяет тот же SHA через API прежде чем сообщить об отсутствии.
    // Необязательные квитанции по-прежнему проверяются следующим опросом.
    // Тот же зафиксированный коммит; ключ авторизации передаётся только api.github.com.
    value=await decode(await this.fetchApi('/contents/'+path+'?ref='+head,{accept:'application/vnd.github.raw+json',cache:'force-cache',timeout:15000}));
   }
   if(value!==null)try{await this.cache?.put('ciphertext',id,value);}catch{}
   return value;
   });
  })();
  this.reads.set(requestId,work);
  try{return await work;}finally{this.reads.delete(requestId);}
 }
 async send(envelope){
  if(!this.token)throw P.error('INBOX_NOT_CONFIGURED');
  const body=JSON.stringify(envelope);if(body.length>60000)throw P.error('COMMAND_TOO_LARGE');
  return (await this.api('/issues','POST',{title:'sverka-command-v1',body})).number;
 }
}
root.SverkaGitTransport={Transport};
})(typeof window==='object'?window:globalThis);
