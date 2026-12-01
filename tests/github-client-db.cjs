// Полные страницы + реальный PostgreSQL + шифрованная очередь, без внешних сервисов.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomUUID,randomBytes,createHash}=require('node:crypto'),{pathToFileURL}=require('node:url');
const {JSDOM,VirtualConsole}=require('jsdom'),{indexedDB}=require('fake-indexeddb');
const {Client}=require('pg');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs');
const {exportDatabase,encodeSnapshot}=require('../scripts/github/snapshot.cjs');
const credentials=require('../scripts/github/credentials.cjs'),{materialize}=require('../scripts/github/views.cjs');
const {command}=require('../scripts/github/engine.cjs'),{schemaHash}=require('../scripts/github/worker.cjs');
const bcrypt=require('../vendor/bcrypt.js');
const url=process.env.DB_URL||'postgresql://postgres:local-test-only@127.0.0.1:55432/postgres';
const parsed=new URL(url);if(!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)||!['54322','55432'].includes(parsed.port)||parsed.pathname!=='/postgres')throw Error('LOCAL_TEST_DATABASE_REQUIRED');
const db=new Client({connectionString:url}),root=path.resolve(__dirname,'..');
let checks=0;const ok=(value,message)=>{assert.ok(value,message);checks++;};
(async()=>{
 await db.connect();await db.query("set timezone='UTC';select set_config('sverka.github_ephemeral','yes',false)");
 await db.query('begin isolation level serializable');
 const admin=randomUUID(),employee=randomUUID(),rep=randomUUID(),pay=randomUUID(),storeId=randomUUID(),token='c'.repeat(36),shop='Тестовый магазин';
 const password='fixture password 123',hash=await bcrypt.hash(password,6),store='client_fixture';
 for(const [id,email,role]of [[admin,'fixture_admin@staff.zapisi.app','admin'],[employee,'fixture_employee@staff.zapisi.app','employee']]){
  await db.query("insert into auth.users(id,email,created_at,updated_at) values($1,$2,now(),now())",[id,email]);
  await db.query("insert into public.staff(user_id,login,full_name,role) values($1,$2,$3,$4)",[id,email.split('@')[0],role==='admin'?'Администратор теста':'Сотрудник теста',role]);
 }
 await db.query('insert into public.reps(id,full_name,company) values($1,$2,$3)',[rep,'Вымышленный представитель','Тестовый поставщик']);
 await db.query('update public.rep_access set token=$1 where rep_id=$2',[token,rep]);
 await db.query('insert into public.stores(id,name) values($1,$2)',[storeId,shop]);
 await db.query("insert into public.payouts(id,rep_id,store_id,amount,payout_date) values($1,$2,$3,123.45,current_date)",[pay,rep,storeId]);
 const invoiceId=randomUUID();await db.query("insert into public.docs(id,rep_id,title,kind,num,year,doc_at,kontr,inc,dec,open_amount,money_src) values($1,$2,'Приходная накладная','in','QA-PLAN',extract(year from current_date),current_date,'Тестовый поставщик',1000,0,1000,'v')",[invoiceId,rep]);
 const key=randomBytes(32).toString('base64'),broker=await P.brokerKeys(),options={store,key,schemaHash:await schemaHash(),queueToken:'fixture-issues-only',brokerPublicKey:broker.publicKey};
 const auth={tables:{users:[{id:admin,encrypted_password:hash},{id:employee,encrypted_password:hash}].map(JSON.stringify),refresh_tokens:[]}};
 const issued=await credentials.initialize(db,auth,options),visible=await materialize(db,{store,profiles:issued.extra.profiles});
 const snapshot=await exportDatabase(db),encoded=await encodeSnapshot(snapshot,{...options,extra:{...issued.extra,views:visible.views}});
 let head='a'.repeat(40),serial=0,issues=0;const versions=new Map([[head,new Map([...encoded.files,...issued.files,...visible.files].map(f=>[f.path,f.envelope]))]]);
 if(process.env.SVERKA_BROWSER_FIXTURE){
  const directory=path.resolve(process.env.SVERKA_BROWSER_FIXTURE),dist=path.join(directory,'dist');fs.mkdirSync(dist,{recursive:true});
  for(const name of ['assets','vendor'])fs.cpSync(path.join(root,name),path.join(dist,name),{recursive:true});
  for(const name of ['app.html','index.html','list.html','admin.html','manifest.webmanifest','sw.js'])fs.copyFileSync(path.join(root,name),path.join(dist,name));
  const adminProfile=Object.values(issued.extra.credentials).find(c=>c.profile.userId===admin).profile;
  for(const [name,value]of versions.get(head)){const target=path.join(dist,'fixture-data',name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(value));}
  fs.writeFileSync(path.join(dist,'assets/config.js'),'window.APP_CONFIG='+JSON.stringify({STORAGE_MODE:'github',GITHUB_STORE:store,GITHUB_REPO:'fixture/repository',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_KEY:'fixture-public',CODE_VERSION:'qa'})+';');
  const stub=`(function(){const original=window.fetch.bind(window);window.fetch=async(input,init={})=>{const u=new URL(typeof input==='string'?input:input.url,document.baseURI);if(u.origin==='https://api.github.com'){if(u.pathname.endsWith('/git/ref/heads/github-data'))return new Response(JSON.stringify({object:{sha:'${head}'}}));return new Response('{}',{status:403});}if(u.origin==='https://raw.githubusercontent.com'){const path=u.pathname.split('/').slice(4).join('/');return original(new URL('fixture-data/'+path,document.baseURI),init);}return original(input,init);};const Base=window.SverkaGitClient.Client;window.SverkaGitClient.Client=class extends Base{constructor(...args){super(...args);const get=this.auth.getSession;this.auth.getSession=async()=>{if(!this.anon&&!this.session.info()){await this.session.resume(${JSON.stringify(adminProfile)});await this.configure();await this.persist();}return get();};}};})();`;
  fs.writeFileSync(path.join(dist,'fixture.js'),stub);
  let html=fs.readFileSync(path.join(root,'app.html'),'utf8').replace('<script src="assets/common.js"></script>','<script src="fixture.js"></script>\n<script src="assets/common.js"></script>');
  fs.writeFileSync(path.join(dist,'index.html'),html);fs.writeFileSync(path.join(dist,'app.html'),html);
  fs.mkdirSync(path.join(directory,'.openai'),{recursive:true});fs.writeFileSync(path.join(directory,'.openai/hosting.json'),JSON.stringify({static:{directory:'dist'}}));
 }
 await db.query('rollback');
 const repository={head:async()=>head,commit:async(expected,files,id)=>{assert.equal(expected,head);const next=new Map(versions.get(head));for(const f of files)next.set(f.path,f.envelope);head=createHash('sha1').update(String(++serial)+id).digest('hex');versions.set(head,next);return {sha:head};}};
 const read=async(p,h)=>versions.get(h).get(p),windows=[];let engineWork=Promise.resolve();
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://test').pathname.slice(1)||'app.html';
  if(name==='assets/config.js'){res.setHeader('Content-Type','text/javascript');return res.end('window.APP_CONFIG='+JSON.stringify({STORAGE_MODE:'github',GITHUB_STORE:store,GITHUB_REPO:'fixture/repository',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_KEY:'fixture-public'})+';');}
  const file=path.resolve(root,name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.statusCode=404;return res.end();}
  const type=name.endsWith('.js')||name.endsWith('.mjs')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.html')?'text/html':'application/octet-stream';res.setHeader('Content-Type',type);res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 async function open(page){
  const errors=[],console=new VirtualConsole();console.on('jsdomError',e=>{if(!/scrollTo|navigation|CSS stylesheet/.test(e.message))errors.push(e.message);});
  const dom=await JSDOM.fromURL(origin+'/'+page,{resources:'usable',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:console,beforeParse(w){
   Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});Object.assign(w,{indexedDB,TextEncoder,TextDecoder,AbortController,AbortSignal,Response,Request,Headers,Blob,DecompressionStream,CompressionStream});
   w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.scrollTo=()=>{};w.confirm=()=>true;
   const timeout=w.setTimeout.bind(w);w.setTimeout=(fn,ms,...args)=>timeout(fn,ms===6000?20:ms,...args);
   w.fetch=async(input,init={})=>{
    const u=new URL(typeof input==='string'?input:input.url,origin);
    if(u.origin==='https://raw.githubusercontent.com'){
     assert.ok(!init.headers?.Authorization);const parts=u.pathname.split('/'),h=parts[3],p=parts.slice(4).join('/'),value=await read(p,h);return new Response(value?JSON.stringify(value):'',{status:value?200:404});
    }
    if(u.origin==='https://api.github.com'){
     if(u.pathname.endsWith('/git/ref/heads/github-data'))return new Response(JSON.stringify({object:{sha:head}}));
     if(u.pathname.endsWith('/issues')&&init.method==='POST'){
      assert.equal(init.headers.Authorization,'Bearer fixture-issues-only');const payload=JSON.parse(init.body);assert.equal(payload.title,'sverka-command-v1');
      const signed=await P.unpack(JSON.parse(payload.body),broker.privateKey,store);
      engineWork=engineWork.then(()=>command(signed,{db,repository,read,...options}));await engineWork;
      for(const open of windows)if(open.App?.sb?.transport)open.App.sb.transport.latest=null;
      return new Response(JSON.stringify({number:++issues}));
     }
     throw Error('Unexpected GitHub endpoint '+u.pathname);
    }
    return fetch(input,init);
   };
   w.Worker=class{
    constructor(){this.closed=false;this.reader=null;}
    async postMessage(input){
     try{
      if(!this.reader){const [{PGlite},{pgcrypto},{LocalRead}]=await Promise.all([import(pathToFileURL(path.join(root,'vendor/pglite/index.js'))),import(pathToFileURL(path.join(root,'vendor/pglite/contrib/pgcrypto.js'))),import(pathToFileURL(path.join(root,'assets/github/local-read.mjs')))]);this.reader=new LocalRead({PGlite,pgcrypto,sql:require('../assets/github/sql.js'),schema:fs.readFileSync(path.join(root,'assets/github/read-schema.sql'),'utf8')});}
      const data=JSON.parse(JSON.stringify(input));await this.reader.load(data.snapshot);const result=await this.reader.query(data.operation);if(!this.closed)this.onmessage?.({data:{id:data.id,data:result}});
     }catch(e){this.onmessage?.({data:{id:input.id,error:{code:e.code,message:e.message}}});}
    }
    terminate(){this.closed=true;this.reader?.close().catch(()=>{});}
   };
  }});
  windows.push(dom.window);
  const until=async predicate=>{const t=Date.now();while(!predicate()){if(Date.now()-t>30000)throw Error('UI timeout: '+errors.join('; ')+' | '+dom.window.document.body.textContent.slice(-1500));await new Promise(r=>setTimeout(r,15));}};
  await until(()=>dom.window.App);return {dom,w:dom.window,doc:dom.window.document,until,errors};
 }
 try{
  const a=await open('app.html');await a.until(()=>!a.doc.querySelector('#login').classList.contains('hidden'));
  a.doc.querySelector('#l-user').value='fixture_admin';a.doc.querySelector('#l-pass').value=password;a.doc.querySelector('#login').dispatchEvent(new a.w.Event('submit',{bubbles:true,cancelable:true}));
  await a.until(()=>!a.doc.querySelector('#nav').classList.contains('hidden'));
  ok(a.doc.body.textContent.includes('Администратор теста'),'Настоящая страница вошла прежним паролем');
  const legacy=JSON.parse(a.w.localStorage.getItem(a.w.App.sb.auth.storageKey));ok(legacy.user.id===admin&&legacy.sealed&&!JSON.stringify(legacy).includes(password),'UUID и защищённая местная сессия');
  const result=await a.w.App.sb.rpc('summary_stats');ok(!result.error,'Подготовленная сводка доступна');
  const stats=await a.w.App.sb.rpc('docs_stats',{p_from:'2026-11-01',p_to:'2026-11-30'});ok(!stats.error,'Параметризованный запрос выполняется локальным SQL');
  const paid=await a.w.App.sb.from('payouts').select('*').eq('id',pay).single();ok(paid.data.amount===123.45&&paid.data.status==='to_pay','Сумма и начальный статус сохранены');
  const mark=await a.w.App.sb.rpc('set_payout_paid',{p_id:pay,p_paid:true,p_expected_updated_at:paid.data.updated_at});
  ok(!mark.error&&mark.data.status==='paid'&&mark.data.paid_by===admin,'Факт выдачи и автор только после настоящей квитанции');
  const repPage=await open('index.html#'+token);await repPage.until(()=>repPage.doc.body.textContent.includes('Вымышленный представитель'));
  const own=await repPage.w.App.sb.rpc('get_rep_data',{p_token:token});ok(own.data.payouts.some(p=>p.id===pay&&p.amount===123.45),'Прежняя ссылка открыла свои выплаты');
  const receipt=await repPage.w.App.sb.rpc('confirm_receipt',{p_token:token,p_id:pay});ok(!receipt.error&&typeof receipt.data==='string','Представитель подтвердил получение');
  const e=await open('app.html');await e.until(()=>!e.doc.querySelector('#login').classList.contains('hidden'));e.doc.querySelector('#l-user').value='fixture_employee';e.doc.querySelector('#l-pass').value=password;e.doc.querySelector('#login').dispatchEvent(new e.w.Event('submit',{bubbles:true,cancelable:true}));await e.until(()=>!e.doc.querySelector('#nav').classList.contains('hidden'));
  ok(!e.doc.querySelector('[data-tab=payouts]'),'Сотруднику недоступен экран выплат');
  const denied=await e.w.App.sb.rpc('set_payout_paid',{p_id:pay,p_paid:false,p_expected_updated_at:mark.data.updated_at});ok(denied.error?.code==='ACCESS_DENIED','Подпись сотрудника не даёт административных прав');
  const note=await a.w.App.sb.workspace({entity:'payouts',id:pay,version:0,action:'comment',text:'Тестовая договорённость'});ok(!note.error&&note.data.version===1,'Общий комментарий подтверждён очередью');
  const staleNote=await a.w.App.sb.workspace({entity:'payouts',id:pay,version:0,action:'comment',text:'Устаревшая версия'});ok(staleNote.error?.code==='40001','Конкурентный комментарий не затёр обсуждение');
  const forbidden=await e.w.App.sb.workspace({entity:'payouts',id:pay,version:1,action:'comment',text:'Запрещённая запись'});ok(forbidden.error?.code==='ACCESS_DENIED','RLS запрещает сотруднику финансовые вложения');
  const attachment=await a.w.App.sb.workspace({entity:'payouts',id:pay,version:1,action:'file',file:{name:'test.txt',type:'text/plain',data:Buffer.from('Тестовое вложение').toString('base64')}});ok(!attachment.error&&attachment.data.version===2,'Вложение сохранено в том же коммите');
  const refreshed=await a.w.App.sb.rpc('app_bootstrap'),extra=refreshed.data.github.workspace['payouts:'+pay];ok(extra.comments.length===1&&extra.files.length===1,'Карточка получила разрешённые комментарии и файлы');
  const file=extra.files[0],opened=await S.openKey(await read(file.path,head),file.key,{store,audience:'file_'+file.id,revision:1});ok(Buffer.from(opened.data,'base64').toString()==='Тестовое вложение','Файл расшифрован только ключом из персонального набора');
  await assert.rejects(()=>S.openKey(versions.get(head).get(file.path),randomBytes(32).toString('base64'),{store,audience:'file_'+file.id,revision:1}));checks++;
  const employeeView=await e.w.App.sb.rpc('app_bootstrap');ok(!employeeView.data.github.workspace['payouts:'+pay],'У сотрудника нет финансовых ключей даже в bootstrap');
  const removed=await a.w.App.sb.workspace({entity:'payouts',id:pay,version:2,action:'remove',itemId:file.id});ok(!removed.error,'Удаление из карточки сохраняет историю');
  const afterNotes=await a.w.App.sb.from('payouts').select('*').eq('id',pay).single();ok(afterNotes.data.amount===123.45&&afterNotes.data.status==='paid','Обсуждения не меняют деньги и факт выдачи');
  const planCheck=randomUUID(),today=new Date().toISOString().slice(0,10);
  const started=await a.w.App.sb.rpc('start_debt_check',{p_id:planCheck,p_title:'Проверка отметок ручного ввода',p_as_of:today});ok(!started.error,'Снимок сверки проходит зашифрованную очередь');
  let planData=(await a.w.App.sb.rpc('get_debt_check',{p_check:planCheck,p_rep:rep})).data;
  const planItem=planData.items.find(i=>i.source_doc_id===invoiceId);ok(!!planItem,'В снимке есть вымышленная накладная');
  const reviewed=await a.w.App.sb.rpc('review_debt_item',{p_item:planItem.id,p_version:planItem.version,p_actual:'100.00',p_cash:'0.00',p_paid_on:null,p_reason:'Вымышленный возврат'});ok(!reviewed.error,'Проверка накладной сохраняется');
  planData=(await a.w.App.sb.rpc('get_debt_check',{p_check:planCheck,p_rep:rep})).data;
  const finished=await a.w.App.sb.rpc('confirm_debt_supplier',{p_check:planCheck,p_rep:rep,p_version:planData.suppliers[0].version,p_residual:'0.00',p_base_verified:true});ok(!finished.error,'Подтверждённый итог доступен для плана');
  const planExport=(await a.w.App.sb.rpc('export_debt_check',{p_check:planCheck})).data,planStep=require('../assets/factual.js').manualSteps(planExport)[0];
  const enteredPlan=await a.w.App.sb.workspace({entity:'debt_checks',id:planCheck,version:0,action:'plan',step:planStep.kind+':'+planStep.id,fingerprint:await P.hash(planStep),done:true,number:'QA-900',enteredOn:today,comment:'Ручной ввод проверен тестом'});ok(!enteredPlan.error,'Отметка плана проходит зашифрованную очередь без финансовой операции');
  const planState=(await a.w.App.sb.rpc('app_bootstrap')).data.github.workspace['debt_checks:'+planCheck];ok(planState.plan[planStep.kind+':'+planStep.id].number==='QA-900','Номер введённого документа читается из общей зашифрованной базы');
  const deniedPlan=await e.w.App.sb.workspace({entity:'debt_checks',id:planCheck,version:1,action:'plan',step:planStep.kind+':'+planStep.id,fingerprint:await P.hash(planStep),done:true,number:'DENIED',enteredOn:today,comment:''});ok(deniedPlan.error?.code==='ACCESS_DENIED','Отметки плана подчиняются правам финансовой сверки');
  const instantId=randomUUID();
  const instant=await e.w.App.sb.from('orders').insert({id:instantId,rep_id:rep,amount:42.15,order_date:today}).select().single().background();ok(!instant.error&&instant.data._queued===true,'Форма получает принятие запроса без ожидания бизнес-квитанции');
  const overlays=await e.w.App.sb.optimisticWrites();ok(overlays.some(x=>x.id===instantId&&x.row.amount===42.15),'Неподтверждённая запись восстанавливается из зашифрованного запроса');
  e.w.App.sb.transport.latest=null;await e.w.App.sb.monitor();await e.until(()=>!e.w.App.sb.activeWork.size);
  ok(!(await e.w.App.sb.optimisticWrites()).some(x=>x.id===instantId),'После квитанции локальная отметка ожидания снимается');
  const finalOrder=await e.w.App.sb.from('orders').select('*').eq('id',instantId).single();ok(!finalOrder.error&&finalOrder.data.amount===42.15,'Обычная запись подтверждена прежним SQL и сохранена в общей базе');
  const bulk=await a.w.App.sb.reconcileMany(Array.from({length:250},()=>randomUUID()).concat(rep));ok(!bulk.error,'Все поставщики сверены одной командой с прежними SQL-лимитами');
  const deniedBulk=await e.w.App.sb.reconcileMany([rep]);ok(deniedBulk.error?.code==='ACCESS_DENIED','Сотрудник не получает право массовой сверки');
  const big=await a.w.App.sb.rpc('import_reps',{p_rows:Array.from({length:200},(_,i)=>({key:'fixture-'+i,full_name:'Вымышленная организация '+i,company:'Тест '.repeat(20)})),p_deactivate_missing:false});ok(!big.error,'Большая команда прошла части и единое подтверждение');
  const account=await a.w.App.sb.functions.invoke('staff-admin',{body:{action:'create',login:'created_fixture',full_name:'Созданный тестом',password,role:'employee'}});ok(!account.error&&account.data.staff.user_id,'Управление учёткой формирует парольный пакет');
  const staffId=account.data.staff.user_id;
  const changed=await a.w.App.sb.functions.invoke('staff-admin',{body:{action:'update',user_id:staffId,password:'another fixture password'}});ok(!changed.error,'Смена пароля создаёт новый ключ');
  const self=await a.w.App.sb.functions.invoke('staff-admin',{body:{action:'delete',user_id:admin}});ok(self.error?.code==='SELF_ACCESS_CHANGE','Нельзя удалить самого себя');
  for(const page of [a,e,repPage])ok(page.errors.length===0,page.errors.join('; '));
  console.log(JSON.stringify({clientDatabaseChecks:checks,encryptedCommands:issues,success:true}));
 }finally{for(const w of windows){w.App?.sb?.worker?.terminate();w.close();}server.close();}
})().catch(e=>{console.error({code:e.code,message:e.message,stack:e.stack});process.exitCode=1;}).finally(()=>db.end());
