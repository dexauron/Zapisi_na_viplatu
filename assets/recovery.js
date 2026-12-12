// Аварийная страница не запускает основное приложение и не обращается к общей базе.
(async function(){
'use strict';
const status=document.getElementById('recovery-status'),button=document.getElementById('recovery-download');
const source=document.currentScript?.src||new URL('assets/recovery.js',document.baseURI).href;
const stamp=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'дата неизвестна';
let scopeVersion=0,downloadUrl;
try{
 if(!window.LocalCopyRepository){
  try{await new Promise((resolve,reject)=>{const script=document.createElement('script'),url=new URL('./repositories/local-copy.js',source);url.search=new URL(source).search;script.src=url.href;script.onload=resolve;script.onerror=reject;document.head.append(script);});}
  catch{window.RecoveryBoot?.fail('Не удалось загрузить защиту местной копии. Проверьте связь и обновите страницу.');return;}
 }
 if(!window.APP_CONFIG||!window.RecoveryRepository||!window.RecoveryService||!window.ExcelService){window.RecoveryBoot?.fail();return;}
 const service=RecoveryService.create({repository:RecoveryRepository.create({config:window.APP_CONFIG})});
 const authKey=RecoveryRepository.keys(window.APP_CONFIG).auth;
 window.addEventListener('storage',event=>{if(event.key!==null&&event.key!==authKey)return;scopeVersion++;button.disabled=true;document.getElementById('recovery-result').textContent='Учётная запись изменилась. Откройте страницу заново.';if(downloadUrl)URL.revokeObjectURL(downloadUrl);});
 const show=summary=>{status.textContent=`На устройстве: выплат — ${summary.payouts}, заказов — ${summary.orders}. Последнее обновление общей копии: ${stamp(summary.lastSync)}. Копия на устройстве: ${stamp(summary.savedAt)}. История с: ${summary.historyFrom||'неизвестной даты'}. Неподтверждённых записей: ${summary.pending}, команд: ${summary.commands}.`+(summary.warnings.length?' '+summary.warnings.join(' '):'');};
 const first=await service.read();show(first.summary);button.disabled=false;window.RecoveryBoot?.ready();
 button.onclick=async()=>{
  const version=scopeVersion;button.disabled=true;document.getElementById('recovery-result').textContent='Готовим файл на устройстве…';
  try{
   const data=await service.read();show(data.summary);
   const file=await ExcelService.create(data.sheets);
   // Повторная проверка входа после длительной подготовки файла.
   await service.assertScope(data.summary);if(version!==scopeVersion)throw new Error('Учётная запись изменилась. Откройте страницу заново.');
   if(downloadUrl)URL.revokeObjectURL(downloadUrl);const url=downloadUrl=URL.createObjectURL(file.blob),a=document.createElement('a');a.href=url;a.download='Sverka_records_'+new Date().toISOString().slice(0,10)+'.'+file.extension;a.textContent='Скачать подготовленный файл';
   const result=document.getElementById('recovery-result');result.textContent=file.extension==='xml'?'Модуль XLSX недоступен. Подготовлен запасной формат Excel (.xml). Откройте его в Excel. ':'';result.append(a);a.click();setTimeout(()=>URL.revokeObjectURL(url),300000);
  }catch(e){document.getElementById('recovery-result').textContent=e.message;}
  finally{button.disabled=version!==scopeVersion;}
 };
}catch(e){if(window.RecoveryBoot)window.RecoveryBoot.fail(e.message);else status.textContent=e.message;}
})();
