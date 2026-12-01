// Запросы привязаны к точному коммиту. GitHub-токен уходит только в заголовке api.github.com.
(function(root){
'use strict';
const P=root.SverkaGitProtocol;
class Transport{
 constructor({repo,store,cache}){
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||''))throw P.error('INVALID_REPOSITORY');
  this.repo=repo;this.store=store;this.cache=cache;this.token=null;this.latest=null;this.headWork=null;this.reads=new Map();
 }
 async api(path,method='GET',body){
  const response=await fetch('https://api.github.com/repos/'+this.repo+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(this.token?{Authorization:'Bearer '+this.token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Object.assign(P.error('GITHUB_'+response.status),{status:response.status});return response.json();
 }
 async head(){
  if(this.latest&&Date.now()-this.latest.at<15000)return this.latest.sha;
  if(this.headWork)return this.headWork;
  this.headWork=(async()=>{const value=await this.api('/git/ref/heads/github-data'),sha=value.object?.sha;if(!/^[a-f0-9]{40}$/.test(sha||''))throw P.error('INVALID_HEAD');this.latest={sha,at:Date.now()};return sha;})();
  try{return await this.headWork;}finally{this.headWork=null;}
 }
 async read(path,head,{optional=false}={}){
  if(!/^data\/v1\/[a-zA-Z0-9_/-]+\.enc$/.test(path)||path.includes('..')||!/^[a-f0-9]{40}$/.test(head||''))throw P.error('INVALID_READ');
  const id=head+':'+path;
  if(this.reads.has(id))return this.reads.get(id);
  const work=(async()=>{
   let cached;try{cached=await this.cache?.get('ciphertext',id);}catch{}
   if(cached)return cached;
   let response;
   try{
    response=await fetch('https://raw.githubusercontent.com/'+this.repo+'/'+head+'/'+path,{redirect:'error',cache:'force-cache',signal:AbortSignal.timeout(12000)});
    if(!response.ok&&response.status!==404)throw P.error('RAW_UNAVAILABLE');
   }catch{
    // Тот же зафиксированный коммит; ключ авторизации передаётся только api.github.com.
    response=await fetch('https://api.github.com/repos/'+this.repo+'/contents/'+path+'?ref='+head,{redirect:'error',cache:'force-cache',signal:AbortSignal.timeout(15000),headers:{Accept:'application/vnd.github.raw+json',...(this.token?{Authorization:'Bearer '+this.token}:{})}});
   }
   if(response.status===404&&optional)return null;
   if(!response.ok)throw Object.assign(P.error('GITHUB_'+response.status),{status:response.status});
   if(Number(response.headers.get('content-length'))>64*1024*1024)throw P.error('STATE_TOO_LARGE');
   const text=await response.text();if(text.length>64*1024*1024)throw P.error('STATE_TOO_LARGE');
   const value=JSON.parse(text);try{await this.cache?.put('ciphertext',id,value);}catch{}
   return value;
  })();
  this.reads.set(id,work);
  try{return await work;}finally{this.reads.delete(id);}
 }
 async send(envelope){
  if(!this.token)throw P.error('INBOX_NOT_CONFIGURED');
  const body=JSON.stringify(envelope);if(body.length>60000)throw P.error('COMMAND_TOO_LARGE');
  return (await this.api('/issues','POST',{title:'sverka-command-v1',body})).number;
 }
}
root.SverkaGitTransport={Transport};
})(typeof window==='object'?window:globalThis);
