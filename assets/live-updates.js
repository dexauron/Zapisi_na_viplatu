// Обновляем только разрешённый личный набор. Открытая карточка и ввод не прерываются.
(function(root){
'use strict';
class Watcher{
 constructor({client,scope,read,apply,blocked=()=>false,stale=()=>false,notice=()=>{},now=()=>Date.now()}){
  Object.assign(this,{client,scope,read,apply,blocked,stale,notice,now});
  this.head=client?.transport?.latest?.sha||null;this.next=0;this.retryAt=0;this.busy=false;this.pending=false;this.stopped=false;
 }
 async tick(force=false){
  if(this.stopped||this.busy)return false;
  const owner=this.scope();if(!owner)return false;
  this.busy=true;
  try{
   if(!force&&(this.now()<this.retryAt||!this.pending&&this.now()<this.next))return false;
   // Во время ввода, открытой формы или импорта не опрашиваем GitHub зря.
   // После закрытия формы отложенное обновление по-прежнему будет применено.
   if(!force&&this.blocked())return false;
   const interval=this.client?.transport?(this.client.transport.token&&!(this.client.transport.publicReadUntil>this.now())?20000:90000):60000;
   this.next=this.now()+interval;
   const head=this.client?.transport?await this.client.transport.head():String(this.now());
   if(this.stopped||owner!==this.scope())return false;
   // Тот же коммит ещё не подтверждает свежесть экрана: предыдущее ручное
   // чтение могло оборваться и вернуть местную копию вне этого наблюдателя.
   if(!force&&head===this.head&&!this.pending&&!this.stale()){this.notice('');return false;}
   this.pending=true;
   if(this.blocked()){this.notice('Есть новые данные · закройте карточку, чтобы обновить список');return false;}
   const data=await this.read();
   if(this.stopped||owner!==this.scope())return false;
   if(this.blocked()){this.notice('Есть новые данные · обновим после завершения ввода');return false;}
   if(await this.apply(data)===false){this.retryAt=this.next;this.notice('Обновление отложено · повторим автоматически');return false;}
   if(this.stopped||owner!==this.scope())return false;
   this.head=head;this.pending=false;this.retryAt=0;this.notice('');return true;
  }catch{this.next=this.now()+60000;this.retryAt=this.next;this.pending=true;this.notice('Не удалось обновить данные · повторим автоматически');return false;}
  finally{this.busy=false;}
 }
 stop(){this.stopped=true;this.notice('');}
}
function watchUpdates(options){
 const A=root.App,notice=message=>{
  let bar=document.getElementById('live-update-status');
  if(!bar){bar=document.createElement('button');bar.id='live-update-status';bar.type='button';bar.className='live-update-status';bar.setAttribute('role','status');bar.onclick=()=>watcher.tick(true);document.body.append(bar);}
  bar.textContent=message;bar.hidden=!message;
 };
 const watcher=new Watcher({...options,notice:options.notice||notice});
 const tick=()=>{if(!document.hidden&&navigator.onLine!==false)watcher.tick();};
 const timer=setInterval(tick,5000);
 document.addEventListener('visibilitychange',tick);root.addEventListener('focus',tick);root.addEventListener('online',tick);
 root.addEventListener('sverka-github-confirmed',()=>{watcher.next=0;tick();});
 const stop=()=>{watcher.stop();clearInterval(timer);document.removeEventListener('visibilitychange',tick);root.removeEventListener('focus',tick);root.removeEventListener('online',tick);};
 root.addEventListener('pagehide',event=>{if(!event.persisted)stop();});
 return watcher;
}
if(typeof module==='object'&&module.exports)module.exports={Watcher};
else root.App.watchUpdates=watchUpdates;
})(typeof window==='object'?window:globalThis);
