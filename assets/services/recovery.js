// Явный список столбцов: ключи входа и ссылки доступа в Excel не попадают.
(function(root){
'use strict';
const text=v=>v==null?'':String(v),amount=v=>v==null||v===''?'':Number.isFinite(Number(v))?Math.round(Number(v)*100)/100:text(v);
const pay={to_pay:'Запись',reserved:'Деньги отложены',paid:'Деньги выданы'},order={ordered:'Ожидается',delivered:'Пришёл',cancelled:'Отменён'};
const actions={insert:'Добавление',update:'Изменение',delete:'Удаление',upsert:'Обновление'},states={pending:'Нет подтверждения',rejected:'Отклонено',review:'Нужна ручная проверка'};
function build({cache,commands=[],warnings=[]}){
 const admin=cache.me.role==='admin',allowed=commands.filter(w=>w.table==='orders'||admin&&w.table==='payouts');
 const reps=new Map(cache.reps.map(r=>[r.id,r])),stores=new Map(cache.stores.map(s=>[s.id,s.name]));
 const name=id=>{const r=reps.get(id);return r?text(r.full_name):text(id);},company=id=>text(reps.get(id)?.company);
 const tables={orders:new Map(cache.orders.map(r=>[r.id,{...r}])),payouts:new Map((admin?cache.payouts:[]).map(r=>[r.id,{...r}]))};
 for(const w of allowed){
  if(w.status!=='pending'||!['insert','update'].includes(w.action)||Object.hasOwn(w.row,'status')||!w.id)continue;
  const old=tables[w.table].get(w.id);if(w.table==='payouts'&&old?.status==='paid')continue;
  tables[w.table].set(w.id,{status:w.table==='payouts'?'to_pay':'ordered',...old,...w.row,id:w.id,_pending:true});
 }
 const sheets=[],pending=[];
 const details=['Дата ожидаемого прихода','Отложено, ₽','Фактически пришло, ₽','Основание выплаты','Дата выдачи','Подтверждение получения','ID документа 1С','Создано','Изменено в базе'];
 for(const table of admin?['payouts','orders']:['orders']){
  const payout=table==='payouts',title=payout?'Выплаты':'Заказы';
  const head=['ID','Представитель','Компания','Магазин','Сумма, ₽',payout?'Дата выплаты':'Дата заказа',payout?'№ накладной':'№ заказа','Статус','Подтверждение','Комментарий',...details];
  const rows=[...tables[table].values()].map(r=>{
   const row=[text(r.id),name(r.rep_id),company(r.rep_id),text(stores.get(r.store_id)||r.store_id),amount(r.amount),text(payout?r.payout_date:r.order_date),text(payout?r.invoice_no:r.order_no),r._pending&&r.status==='paid'?'Статус не подтверждён':(payout?pay:order)[r.status]||text(r.status),r._pending?'Нет подтверждения':'Сохранённая копия',text(r.comment),text(r.expected_date),payout?amount(r.reserved_amount):'',payout?'':amount(r.actual_amount),text(r.basis),text(r.paid_at),text(r.received_at),text(r.doc_id),text(r.created_at),text(r.updated_at)];
   if(r._pending)pending.push([title,...row]);return row;
  });sheets.push({name:title,head,rows});
 }
 sheets.push({name:'Неподтверждённые записи',head:['Раздел','ID','Представитель','Компания','Магазин','Сумма, ₽','Дата','№ документа','Статус','Подтверждение','Комментарий',...details],rows:pending});
 sheets.push({name:'Ожидающие команды',head:['Раздел','ID','Действие','Результат','Представитель','Сумма, ₽','Дата','№ документа','Запрошенный статус','Комментарий'],rows:allowed.map(w=>[w.table==='payouts'?'Выплаты':'Заказы',text(w.id),actions[w.action]||text(w.action),states[w.status]||'Нет подтверждения',name(w.row.rep_id),amount(w.row.amount),text(w.row.payout_date||w.row.order_date),text(w.row.invoice_no||w.row.order_no),text(w.row.status),text(w.row.comment)])});
 const notes=[['Последнее обновление общей копии',text(cache.lastSync)||'Дата неизвестна — старая копия'],['Копия сохранена на устройстве',text(cache.savedAt)||'Дата неизвестна — старая копия'],['Начало загруженной истории',text(cache.historyFrom)||'Неизвестно'],['Состав файла','Только записи, загруженные на это устройство, и доступные ожидающие изменения. Это не полная резервная копия базы.'],['Подтверждение','Сохранённая копия может устареть. Неподтверждённые изменения и команды не доказывают выдачу денег.'],...warnings.map(w=>['Предупреждение',w])];
 sheets.unshift({name:'О копии',head:['Сведения','Значение'],rows:notes});
 return {sheets,summary:{owner:cache.me.user_id,role:cache.me.role,payouts:tables.payouts.size,orders:tables.orders.size,pending:pending.length,commands:allowed.length,lastSync:cache.lastSync,savedAt:cache.savedAt,historyFrom:cache.historyFrom,warnings}};
}
function create({repository}){return {
 async read(){return build(await repository.read());},
 async assertScope({owner,role}){const data=await repository.read();if(data.cache.me.user_id!==owner||data.cache.me.role!==role)throw new Error('Учётная запись изменилась. Откройте страницу заново.');}
};}
const api={build,create};if(typeof module==='object'&&module.exports)module.exports=api;else root.RecoveryService=api;
})(typeof window==='object'?window:globalThis);
