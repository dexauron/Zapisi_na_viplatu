// Бумажная сверка: решения сохраняются отдельно от документов 1С и фактических выплат.
(function (root) {
  function cents(value) {
    const m = String(value ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.').match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
    if (!m) throw new Error('Укажите сумму с точностью до копеек');
    const n = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(n)) throw new Error('Сумма слишком велика для точного расчёта');
    return m[1] ? -n : n;
  }
  const decimal = (n) => {
    if (!Number.isSafeInteger(n)) throw new Error('Неверная сумма в копейках');
    return (n < 0 ? '-' : '') + Math.floor(Math.abs(n) / 100) + '.' + String(Math.abs(n) % 100).padStart(2, '0');
  };
  function plan(base, actual, cash) {
    const b = cents(base), a = cents(actual), c = cents(cash), after = b + c, adjustment = a - after;
    if (c < 0 || ![after, adjustment].every(Number.isSafeInteger)) throw new Error('Неверный план корректировки');
    return { base: b, actual: a, cash: c, after, adjustment };
  }
  const ready = (s) => !!s.confirmed_at && !s.stale && s.unchecked === 0;

  function manualSteps(out) {
    const good=out.suppliers.filter(ready), byId=new Map(good.map(s=>[s.rep_id,s])), steps=[];
    for(const i of out.cash_items||[])if(byId.has(i.rep_id)&&cents(i.amount)>0){const s=byId.get(i.rep_id);steps.push({kind:'РКО',supplier:s.name,company:s.company||'',number:i.invoice_no||i.num||'',date:i.paid_on,amount:cents(i.amount),action:'Отразить ранее выданные наличные. Повторно деньги не выдавать.',id:i.id,rep_id:i.rep_id,sourceVersion:s.version,confirmedAt:s.confirmed_at,targetBalance:s.actual_balance});}
    for(const s of good){const p=plan(s.base,s.actual_balance,s.cash);if(p.adjustment)steps.push({kind:'Корректировка',supplier:s.name,company:s.company||'',number:'',date:out.check.as_of,amount:Math.abs(p.adjustment),action:p.adjustment>0?'Уменьшить долг / увеличить аванс':'Увеличить долг / уменьшить аванс',id:s.rep_id,rep_id:s.rep_id,sourceVersion:s.version,confirmedAt:s.confirmed_at,targetBalance:s.actual_balance});}
    return steps;
  }
  function invoiceFields(i,s={},fmt=v=>v) {const date=(i.doc_at||'').slice(0,10);return {names:[s.name,s.ext_key],companies:[s.company],phones:[s.phone],numbers:[i.invoice_no,i.num],amounts:[i.base_open,i.invoice_amount,i.actual,i.missing_cash],dates:[date,fmt(date)],text:[i.reason]};}

  function open({ A, sb, owner, history }) {
    const account = owner(); if (!account) return;
    const E = A.esc, money = (v) => A.fmtMoney(cents(v) / 100);
    const valid = () => owner() === account;
    const field = (label, control) => `<label class="field"><span>${E(label)}</span>${control}</label>`;
    const text = (v) => E(String(v ?? ''));
    const fail = (e) => A.toast(/Failed to fetch|NetworkError/i.test(e?.message || '') ? 'Нет связи с сервером. Сверка не сохраняется без сети.' : e?.message || String(e), true);
    const reads = new Map();
    async function call(name, args = {}) {
      if (!valid()) throw new Error('Учётная запись изменилась. Откройте сверку заново.');
      if (!navigator.onLine) throw new Error('Нет сети. Подключитесь для сохранения сверки.');
      const cacheKey=JSON.stringify(args),cached=name==='get_debt_check'?reads.get(cacheKey):null;
      if(cached&&Date.now()-cached.at<8000)return JSON.parse(JSON.stringify(cached.data));
      if(name!=='get_debt_check'&&name!=='debt_check_history'&&name!=='export_debt_check')reads.clear();
      const { data, error } = await sb.rpc(name, args); if (error) throw error;
      if(name==='get_debt_check')reads.set(cacheKey,{at:Date.now(),data:JSON.parse(JSON.stringify(data))});
      if (!valid()) throw new Error('Учётная запись изменилась. Откройте сверку заново.');
      return data;
    }
    const live = (api) => valid() && !api.closed && api.el.isConnected;
    function bind(api, selector, handler) {
      api.body.addEventListener('click', (event) => {
        const button = event.target.closest(selector); if (button && live(api)) handler(button, event);
      });
    }
    async function home(showDeleted = false) {
      const api = A.sheet({ title: 'Фактические долги', left: 'Закрыть', body: `<button class="btn blue" data-factual-new>Начать сверку</button>
        <div class="footer-note">Возьмите бумажную накладную, найдите её и подтвердите оставшийся долг. Галочка означает проверенную сумму.
        Непроверенные строки остаются неизвестными. Выплаты и документы 1С не меняются.</div><label class="field"><input type="checkbox" data-factual-deleted ${showDeleted ? 'checked' : ''}> Показать удалённые сверки</label><div data-factual-checks>${A.skeleton(3)}</div>` });
      bind(api, '[data-factual-new]', () => create());
      A.privateStore?.get('factual.resume').then(resume=>{if(!live(api)||!resume?.checkId)return;const b=document.createElement('button');b.className='btn plain';b.textContent='Продолжить последнюю проверку';b.onclick=async()=>{try{const d=await call('get_debt_check',{p_check:resume.checkId,p_rep:resume.repId});if(!live(api))return;const s=d.suppliers[0],item=d.items.find(i=>i.id===resume.itemId);if(d.check.deleted_at||s?.stale||!item)return suppliers(resume.checkId);edit(item,s,d.check,()=>supplier(resume.checkId,resume.repId));}catch(e){if(live(api))fail(e);}};api.body.prepend(b);}).catch(()=>{});
      api.body.querySelector('[data-factual-deleted]').addEventListener('change',(e)=>home(e.target.checked));
      bind(api, '[data-factual-check]', (button) => suppliers(button.dataset.factualCheck));
      try {
        const data = await call('get_debt_check'); if (!live(api)) return;
        data.checks = data.checks.filter(c => showDeleted ? c.deleted_at : !c.deleted_at);
        api.body.querySelector('[data-factual-checks]').innerHTML = data.checks.length ? `<div class="section-h"><span>Сохранённые сверки</span></div><div class="list">${data.checks.map((c) =>
          `<button class="cell action" data-factual-check="${text(c.id)}"><div class="main"><div class="t">${text(c.title)}</div><div class="s">На ${text(A.fmtDate(c.as_of))}${c.deleted_at ? ' · удалена' : ''}</div></div><span class="chev">›</span></button>`).join('')}</div>` : A.emptyState('Сверок пока нет');
      } catch (e) { if (live(api)) api.body.querySelector('[data-factual-checks]').innerHTML = A.emptyState('Не удалось открыть сверки', e.message); }
    }
    function create() {
      const id = crypto.randomUUID();
      const api = A.sheet({ title: 'Новая сверка', draftKey:'debt-check:new', left: 'Назад', onBack: home, body: `<div class="list">${field('Название', '<input data-factual-title maxlength="120" value="Бумажные долги" required>')}
        ${field('Дата сверки', `<input data-factual-date type="date" value="${text(A.today())}" required>`)}</div>
        <div class="footer-note">Сначала загрузите в программу все документы 1С, включая расходники, возвраты и корректировки.
        Снимок использует текущие остатки накладных. Дата должна быть не раньше последнего загруженного движения.
        При последующем изменении документов эта сверка потребует нового снимка.</div><button class="btn blue" data-factual-start>Создать снимок долгов</button>` });
      let running = false;
      bind(api, '[data-factual-start]', async () => {
        if (running) return;
        const title = api.body.querySelector('[data-factual-title]').value.trim(), date = api.body.querySelector('[data-factual-date]').value;
        if (!title || !date) return A.toast('Укажите название и дату', true);
        running = true; api.busy(true);
        try { await call('start_debt_check', { p_id: id, p_title: title, p_as_of: date }); if (live(api)) {api.markSaved?.(); suppliers(id);} }
        catch (e) { if (live(api)) fail(e); }
        finally { running = false; if (live(api)) api.busy(false); }
      });
    }
    function settings(check, back) {
      const api=A.sheet({title:'Настройки сверки',draftKey:'debt-check:'+check.id,left:'Назад',onBack:back,body:`<div class="list">
        ${field('Название',`<input data-check-title maxlength="120" value="${text(check.title)}">`)}
        ${field('Комментарий',`<textarea data-check-note maxlength="2000">${text(check.note||'')}</textarea>`)}</div>
        <div class="footer-note">Дата снимка ${text(A.fmtDate(check.as_of))} сохраняется. Суммы меняются в проверке накладных. Удаление обратимо, решения и история остаются.</div>
        <button class="btn blue" data-check-save>Сохранить изменения</button>
        <button class="btn ${check.deleted_at?'plain':'danger'}" data-check-delete>${check.deleted_at?'Восстановить сверку':'Удалить сверку'}</button>`});
      let running=false;
      async function save(deleted) {
        if(running)return;
        if(deleted&&!confirm('Удалить сверку из рабочего списка? Все решения и история сохранятся, сверку можно восстановить.'))return;
        const title=api.body.querySelector('[data-check-title]').value.trim(),note=api.body.querySelector('[data-check-note]').value;
        if(!title)return A.toast('Укажите название',true);
        running=true;api.busy(true);
        try {await call('update_debt_check',{p_id:check.id,p_version:check.version,p_title:title,p_note:note,p_deleted:deleted});if(live(api)){api.markSaved?.();if(deleted)home();else back();}}
        catch(e){if(live(api))fail(e);}finally{running=false;if(live(api))api.busy(false);}
      }
      bind(api,'[data-check-save]',()=>save(!!check.deleted_at));
      bind(api,'[data-check-delete]',()=>save(!check.deleted_at));
    }
    function eventDetails(e) {
      const d=e.details||{}, labels={title:'Название',note:'Комментарий',deleted_at:'Удаление'};
      if(d.before&&d.after) return Object.entries(labels).filter(([k])=>d.before[k]!==d.after[k]).map(([k,label])=>`${label}: ${d.before[k]??'—'} → ${d.after[k]??'—'}`).join('\n')||'Данные сверки сохранены';
      if(e.action==='review') return `Осталось по факту: ${d.actual===null?'не проверено':money(d.actual)}\nПропущенный РКО: ${money(d.cash||'0')}\nДата выдачи: ${d.paid_on||'—'}\nПричина: ${d.reason||'—'}`;
      if(e.action==='confirm') return `Подтверждён остаток вне накладных: ${money(d.residual||'0')}`;
      return 'Решение сохранено';
    }
    async function audit(check,back) {
      const api=A.sheet({title:'История сверки',left:'Назад',onBack:back,body:A.skeleton(3)});
      try {
        const events=await call('debt_check_history',{p_check:check.id});if(!live(api))return;
        const labels={review:'Изменение проверки накладной',confirm:'Подтверждение поставщика',edit:'Изменение сверки',delete:'Удаление сверки',restore:'Восстановление сверки'};
        api.body.innerHTML=events.length?`<div class="list">${events.map(e=>`<details class="cell static"><summary>${text(labels[e.action]||e.action)}${e.invoice_no?' · № '+text(e.invoice_no):''}${e.supplier_name?' · '+text(e.supplier_name):''} · ${text(e.actor_name||'Администратор')}<div class="s">${text(new Date(e.happened_at).toLocaleString('ru-RU'))}</div></summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${text(eventDetails(e))}</pre></details>`).join('')}</div>`:A.emptyState('Изменений пока нет');
      }catch(e){if(live(api))api.body.innerHTML=A.emptyState('Не удалось загрузить историю',e.message);}
    }
    async function suppliers(checkId, query = '', initialFilter='all') {
      const api = A.sheet({ title: 'Фактические долги', left: 'Назад', onBack: home, body: A.skeleton(5) });
      try {
        const data = await call('get_debt_check', { p_check: checkId }); if (!live(api)) return;
        const deleted = !!data.check.deleted_at;
        const rows = data.suppliers, done = deleted ? [] : rows.filter(ready), stale = rows.filter((s) => s.stale).length;
        let supplierFilter=initialFilter, indexWork, indexRows=[], searchVersion=0, searchTimer;
        let total = 0; for (const s of done) { total += cents(s.actual_balance); if (!Number.isSafeInteger(total)) throw new Error('Итог слишком велик'); }
        api.body.innerHTML = `<div class="section-h"><span>${text(data.check.title)}</span><span>${text(A.fmtDate(data.check.as_of))}</span></div>
          <div class="list"><div class="cell static"><div class="main">Поставщиков завершено</div><div class="value">${done.length} / ${rows.length}</div></div>
          <div class="cell static"><div class="main">Подтверждённый остаток завершённых</div><div class="value">${text(A.fmtMoney(total / 100))}</div></div></div>
          <div class="footer-note">Минус — должны поставщику; плюс — аванс у поставщика. Незавершённые поставщики в этот итог не входят.
          ${stale ? `Документы изменились у ${stale} поставщиков: старые решения видны, экспорт заблокирован для этих поставщиков.` : ''}</div>
          <div class="list"><button class="cell action" data-factual-settings>${deleted ? 'Восстановить / изменить сверку' : 'Изменить / удалить сверку'}</button><button class="cell action" data-factual-audit>История изменений и удалений</button></div>
          ${deleted ? '<div class="footer-note">Сверка удалена. Решения и история сохранены, доступен только просмотр.</div>' : ''}
          <button class="btn plain" data-factual-plan ${done.length ? '' : 'disabled'}>План ручного ввода в 1С</button><button class="btn blue" data-factual-export ${done.length ? '' : 'disabled'}>Списки корректировок и РКО в Excel</button>
          <div class="list">${field('Универсальный поиск', `<input type="search" data-factual-search aria-label="Найти поставщика в бумажной сверке" placeholder="Поставщик, ИП, № накладной, сумма, дата" value="${text(query)}">`)}</div>
          <label class="field"><span>Показать поставщиков</span><select data-factual-filter><option value="all">Всех</option><option value="pending">Осталось проверить</option><option value="done">Завершённых</option><option value="stale">Документы изменились</option></select></label><div data-factual-suppliers></div><div data-search-items></div><button class="btn plain" data-factual-home>Все сверки</button>`;
        A.recordExtras?.(api,{entity:'debt_checks',id:checkId});
        api.body.querySelector('[data-factual-filter]').value=supplierFilter;
        A.savedViews?.(api.body,{key:'factual.suppliers',get:()=>({q:query,filter:supplierFilter,list:A.lists?.get('factual.suppliers')}),apply:value=>{if(value.list)A.lists?.set('factual.suppliers',value.list);if(value.plan)openPlan(checkId,query);else suppliers(checkId,value.q||'',value.filter||'all');},builtins:[{label:'Проверяю бумагу',value:{filter:'pending',list:{group:'company',sub:'status',density:'compact',closed:[],attention:true}}},{label:'Ввожу корректировки в 1С',value:{plan:true,filter:'done'}}]});

        const draw = () => {
          const result=A.rank(query,rows.filter(s=>supplierFilter==='all'||supplierFilter==='done'&&ready(s)||supplierFilter==='pending'&&!ready(s)||supplierFilter==='stale'&&s.stale),s=>({names:[s.name,s.ext_key],companies:[s.company],phones:[s.phone],amounts:[s.base,s.actual_balance,s.actual_invoices,s.cash]}));
          const render=s=>`<button class="cell action" data-factual-rep="${text(s.rep_id)}"><div class="main"><div class="t">${text(s.name)}</div><div class="s">${text([s.company,s.phone].filter(Boolean).join(' · '))}</div><div class="s">${s.stale?'Документы изменились':ready(s)?'Проверено полностью':`Не проверено накладных: ${s.unchecked}`}</div></div><div class="value">${text(money(ready(s)?s.actual_balance:s.base))}<span class="chev">›</span></div></button>`;
          const host=api.body.querySelector('[data-factual-suppliers]');
          if(A.lists)A.lists.mount(host,{key:'factual.suppliers',rows:result,query,group:'company',renderRow:render,
            meta:s=>({id:s.rep_id,supplierId:s.rep_id,representativeId:s.rep_id,supplier:s.name,representative:s.name,company:s.company,status:s.stale?'Документы изменились':ready(s)?'Проверено':'Не завершено',attention:!ready(s),...(ready(s)?{debt:Math.max(0,-cents(s.actual_balance)),advance:Math.max(0,cents(s.actual_balance))}:{unchecked:Math.abs(cents(s.base))})})});
          else host.innerHTML='<div class="list">'+result.map(render).join('')+'</div>';
        };
        bind(api, '[data-factual-settings]', () => settings(data.check, () => suppliers(checkId, query)));
        bind(api, '[data-factual-audit]', () => audit(data.check, () => suppliers(checkId, query)));
        async function searchAll() {
          const version=++searchVersion,host=api.body.querySelector('[data-search-items]');
          if(!query.trim()){host.innerHTML='';return;}
          host.innerHTML='<p role="status">Ищем по всем накладным этой сверки…</p>';
          try{
            if(!indexWork)indexWork=(async()=>{const items=[];for(let offset=0;;offset+=1000){const {data:batch,error}=await sb.from('debt_check_items').select('*').eq('check_id',checkId).order('id').range(offset,offset+999);if(error)throw error;if(!valid())throw Error('Учётная запись изменилась');items.push(...batch);if(batch.length<1000)break;}indexRows=items;return items;})().catch(e=>{indexWork=null;throw e;});
            await indexWork;if(!live(api)||version!==searchVersion)return;
            const byId=new Map(rows.map(s=>[s.rep_id,s]));
            const matches=A.rank(query,indexRows.filter(i=>byId.has(i.rep_id)),i=>invoiceFields(i,byId.get(i.rep_id),A.fmtDate));
            host.innerHTML='<div class="section-h">Накладные по всей сверке · '+matches.length+'</div>'+matches.slice(0,100).map(i=>{const s=byId.get(i.rep_id);return `<button class="cell action" data-search-invoice="${text(i.id)}"><div class="main"><b>${text(s.name)} · № ${text(i.invoice_no||i.num)}</b><div class="s">${text(A.fmtDate(i.doc_at.slice(0,10)))} · по базе ${text(money(i.base_open))} · ${i.actual===null?'Не проверено':'Проверено: '+text(money(i.actual))}</div></div></button>`;}).join('')+(matches.length>100?'<p class="footer-note">Показаны первые 100 совпадений. Уточните запрос.</p>':'');
          }catch(e){if(live(api)&&version===searchVersion)host.innerHTML='<p role="alert">Не удалось проверить накладные. '+text(e.message)+'</p>';}
        }
        draw();if(query.trim())searchAll();api.body.querySelector('[data-factual-search]').addEventListener('input', e=>{query=e.target.value;searchVersion++;draw();clearTimeout(searchTimer);searchTimer=setTimeout(searchAll,180);});
        api.body.querySelector('[data-factual-filter]').addEventListener('change',e=>{supplierFilter=e.target.value;draw();});
        bind(api,'[data-search-invoice]',b=>{const i=indexRows.find(i=>i.id===b.dataset.searchInvoice);if(i)supplier(checkId,i.rep_id,query,i.invoice_no||i.num,true);});
        bind(api,'[data-factual-plan]',()=>openPlan(checkId,query));
        bind(api, '[data-factual-rep]', (button) => supplier(checkId, button.dataset.factualRep, query));
        bind(api, '[data-factual-home]', () => home());
        let exporting = false;
        bind(api, '[data-factual-export]', async () => {
          if (exporting) return; exporting = true; api.busy(true);
          try {
            const out = await call('export_debt_check', { p_check: checkId }); if (!live(api)) return;
            const planBoot=await sb.rpc('app_bootstrap');if(planBoot.error)throw planBoot.error;if(!live(api))return;const planMarks=planBoot.data?.github?.workspace?.['debt_checks:'+checkId]?.plan||{},stepRows=[];for(const [n,x] of manualSteps(out).entries()){const mark=planMarks[x.kind+':'+x.id],matches=mark?.done&&mark.fingerprint===await root.SverkaGitProtocol.hash(x);stepRows.push([n+1,x.kind,x.supplier,x.company,x.number,x.date,x.amount/100,x.action,matches?'Отмечено как введённое '+mark.enteredOn:'',matches?mark.number:'',x.id]);}if(!live(api))return;
            const good = out.suppliers.filter(ready), byId = new Map(good.map((s) => [s.rep_id,s]));
            if (!good.length) throw new Error('Нет завершённых сверок с актуальными документами');
            const corrections = good.map((s) => { const p=plan(s.base,s.actual_balance,s.cash); return [s.name,s.company||'',s.phone||'',p.base/100,p.cash/100,p.after/100,p.adjustment/100,p.actual/100,checkId,s.rep_id]; });
            const cash = out.cash_items.filter((i) => byId.has(i.rep_id)).map((i) => { const s=byId.get(i.rep_id); return [s.name,s.company||'',i.invoice_no||i.num,i.doc_at.slice(0,10),cents(i.amount)/100,i.paid_on,i.reason||'',i.id,i.source_doc_id,checkId]; });
            await A.toExcel(`Фактические долги ${out.check.as_of}`, [
              { name:'Корректировки',head:['Поставщик','ИП / компания','Телефон','Остаток 1С со знаком','Пропущенные РКО','После ввода РКО','Корректировка со знаком','Фактический остаток со знаком','ID сверки','ID поставщика'],widths:[30,26,18,20,20,20,24,26,38,38],rows:corrections },
              { name:'Пропущенные РКО',head:['Поставщик','ИП / компания','№ накладной','Дата накладной','Сумма РКО','Фактическая дата выдачи','Основание / причина','ID позиции','ID накладной в программе','ID сверки'],widths:[30,26,20,16,18,22,45,38,38,38],rows:cash },
              { name:'Статусы поставщиков',head:['Поставщик','ИП / компания','Статус','Не проверено накладных'],widths:[30,26,30,25],rows:out.suppliers.map((s)=>[s.name,s.company||'',s.stale?'Документы изменились':ready(s)?'Завершено':'Не завершено',s.unchecked]) },
              { name:'План ввода в 1С',head:['Шаг','Действие','Поставщик','ИП / компания','№ накладной','Дата','Сумма','Что сделать','Отметка о вводе в 1С','Номер созданного документа','ID источника'],widths:[10,20,30,26,22,18,18,65,25,30,38],rows:stepRows },
              { name:'Как использовать',head:['Порядок','Действие'],widths:[12,110],rows:[
                [1,'Это список для ручного ввода или будущего проверенного загрузчика. Файл сам не создаёт документы 1С.'],
                [2,'РКО: только деньги, которые уже фактически выданы наличными, но не отражены в 1С. Не выдавайте их повторно.'],
                [3,'Сначала введите пропущенные РКО, затем корректировку из колонки «Корректировка со знаком». Нулевая корректировка не нужна.'],
                [4,'Остаток 1С + пропущенные РКО + корректировка = фактический остаток. Договор, фирму, кассу и валюту проверьте в 1С.'],
                [5,'После ввода повторно загрузите документы 1С и проверьте остатки. Повторный ввод того же файла не нужен.'],
                [6,'Незавершённые и устаревшие поставщики не включены в листы РКО и корректировок. Итог относится только к завершённым.'],
              ] },
            ]);
          } catch (e) { if (live(api)) fail(e); } finally { exporting=false; if(live(api))api.busy(false); }
        });
      } catch (e) { if (live(api)) { api.body.innerHTML = A.emptyState('Не удалось открыть сверку',e.message)+'<button class="btn plain" data-factual-home>Все сверки</button>'; bind(api,'[data-factual-home]',()=>home()); } }
    }
    async function openPlan(checkId,query=''){
      const api=A.sheet({title:'Загружаем план…',left:'Назад',onBack:()=>suppliers(checkId,query),body:A.skeleton(4)});
      try{
        const out=await call('export_debt_check',{p_check:checkId});
        const boot=await sb.rpc('app_bootstrap');if(boot.error)throw boot.error;if(!live(api))return;
        let workspace=boot.data?.github?.workspace?.['debt_checks:'+checkId]||{version:0,plan:{}};
        const steps=manualSteps(out),P=root.SverkaGitProtocol,hashes=new Map();
        for(const x of steps)hashes.set(x.kind+':'+x.id,await P.hash(x));if(!live(api))return;
        let balances=null;const marks=Object.entries(workspace.plan||{}).filter(([,m])=>m.done).map(([step,m])=>({...m,step}));
        if(marks.some(m=>out.suppliers.find(s=>s.rep_id===m.repId)?.stale))try{balances=await call('check_supplier_balances',{p_as_of:out.check.as_of});}catch{}
        if(!live(api))return;
        api.body.innerHTML='<p class="footer-note">Сначала отразите пропущенные РКО, затем корректировки. Приложение не проводит документы в 1С. Отметка ниже — сообщение сотрудника о ручном вводе. Вид документа, договор, фирму и кассу проверьте в своей 1С.</p><div data-plan-list></div><div data-plan-followup></div>';
        const renderStep=x=>{const key=x.kind+':'+x.id,m=workspace.plan?.[key],done=m?.done&&m.fingerprint===hashes.get(key);return `<div class="cell static"><div class="main"><b>${text(x.kind)} · ${text(x.supplier)}</b><div>${text(x.company)}${x.number?' · № '+text(x.number):''}</div><div class="s">${text(A.fmtDate(x.date))} · ${text(x.action)}</div><p>${done?`Отмечено как введённое ${text(A.fmtDate(m.enteredOn))} · документ ${text(m.number)}`:'Ещё не отмечено как введённое'}</p><button class="chip" data-plan-mark="${text(key)}" ${sb.workspace?'':'disabled'}>${done?'Изменить отметку':'Отметить ручной ввод'}</button>${done?`<div class="s">${text(m.comment)} · ${text(m.author)}</div>`:''}</div><b>${text(A.fmtMoney(x.amount/100))}</b></div>`;};
        const draw=()=>{const host=api.body.querySelector('[data-plan-list]');if(A.lists)A.lists.mount(host,{key:'factual.plan',rows:steps,group:'supplier',renderRow:renderStep,meta:x=>({id:x.kind+':'+x.id,supplierId:x.rep_id,representativeId:x.rep_id,supplier:x.supplier,representative:x.supplier,company:x.company,date:x.date,number:x.number,amount:x.amount/100,status:workspace.plan?.[x.kind+':'+x.id]?.done&&workspace.plan[x.kind+':'+x.id].fingerprint===hashes.get(x.kind+':'+x.id)?'Отмечено как введённое':'К вводу',attention:!(workspace.plan?.[x.kind+':'+x.id]?.done&&workspace.plan[x.kind+':'+x.id].fingerprint===hashes.get(x.kind+':'+x.id))})});else host.innerHTML=steps.map(renderStep).join('')||A.emptyState('Нет действий для ввода');};draw();api.el.querySelector('h3').textContent='План ручного ввода в 1С';
        api.body.querySelector('[data-plan-followup]').innerHTML=marks.length?'<div class="section-h">Результат после изменения выгрузки</div>'+marks.map(m=>{const stale=out.suppliers.find(s=>s.rep_id===m.repId)?.stale,current=balances?.items?.find(s=>s.id===m.repId);let status=hashes.has(m.step)&&hashes.get(m.step)!==m.fingerprint?'План изменён — прежняя отметка не подтверждает текущий план':!hashes.has(m.step)&&!stale?'Действие больше не входит в текущий план — проверьте прежний ввод':'Ожидает изменения загруженных документов';if(stale)status=current?(cents(current.balance)===cents(m.targetBalance)?'Остаток поставщика на дату сверки совпал с планом':'Остаток на дату сверки пока отличается от плана'):'Документы изменились — выполните новую сверку';return `<p class="footer-note">${text(m.supplier)} · ${text(m.number)}: ${text(status)}. Совпадение остатка не подтверждает проведение конкретного документа.</p>`;}).join(''):'';
        bind(api,'[data-plan-mark]',button=>{
          const stepKey=button.dataset.planMark,x=steps.find(x=>x.kind+':'+x.id===stepKey),mark=workspace.plan?.[stepKey]||{};
          const form=A.sheet({title:'Отметка ручного ввода',left:'Назад',draftKey:'plan:'+checkId+':'+stepKey,onBack:()=>openPlan(checkId,query),body:`<p class="footer-note">Это отметка о вашей работе в 1С. Приложение не создаёт РКО, корректировку или выплату.</p><div class="list">${field('Номер созданного документа',`<input name="plan-number" maxlength="120" value="${text(mark.number||'')}">`)}${field('Дата ввода',`<input name="plan-date" type="date" value="${text(mark.enteredOn||A.today())}">`)}${field('Комментарий',`<textarea name="plan-comment" maxlength="1000">${text(mark.comment||'')}</textarea>`)}</div><button class="btn blue" data-plan-save>Сохранить отметку</button>${mark.done?'<button class="btn plain" data-plan-undo>Снять отметку</button>':''}`});
          let running=false;const save=async done=>{if(running||!live(form))return;const number=form.body.querySelector('[name=plan-number]').value.trim(),enteredOn=form.body.querySelector('[name=plan-date]').value,comment=form.body.querySelector('[name=plan-comment]').value.trim();if(done&&(!number||!enteredOn))return A.toast('Укажите номер документа и дату ввода',true);running=true;form.busy(true);try{const r=await sb.workspace({entity:'debt_checks',id:checkId,version:workspace.version,action:'plan',step:stepKey,fingerprint:hashes.get(stepKey),done,number,enteredOn,comment});if(r.error)throw r.error;if(live(form)){form.markSaved();openPlan(checkId,query);}}catch(e){if(live(form))fail(e);}finally{running=false;if(live(form))form.busy(false);}};
          bind(form,'[data-plan-save]',()=>save(true));bind(form,'[data-plan-undo]',()=>save(false));
        });
      }catch(e){if(live(api))api.body.innerHTML=A.emptyState('Не удалось открыть план',e.message);}
    }
    async function supplier(checkId, repId, parentQuery = '', invoiceQuery = '', all = false) {
      const api = A.sheet({ title: 'Накладные по факту', left: 'Назад', onBack: () => suppliers(checkId, parentQuery), body: A.skeleton(4) });
      try {
        const data=await call('get_debt_check',{p_check:checkId,p_rep:repId}); if(!live(api))return;
        const s=data.suppliers[0]; if(!s)throw new Error('Поставщик не найден');
        if(data.check.deleted_at) s.stale=true;
        let limit=100;
        api.body.innerHTML=`<div class="hero"><div class="who">${text(s.name)}</div><div class="who">${text([s.company,s.phone].filter(Boolean).join(' · '))}</div></div>
          <div class="list"><div class="cell static"><div class="main">Остаток в загруженной базе</div><div class="value">${text(money(s.base))}</div></div>
          <div class="cell static"><div class="main">Подтверждено по накладным</div><div class="value">${text(money(s.actual_invoices))}</div></div>
          <div class="cell static"><div class="main">Не проверено накладных</div><div class="value">${s.unchecked}</div></div></div>
          <div class="footer-note">${data.check.deleted_at?'Сверка удалена, доступен только просмотр.':s.stale?'Документы 1С изменились. Этот снимок доступен для просмотра. Создайте новую сверку после загрузки документов.':ready(s)?`Сверка завершена. Фактический остаток: ${text(money(s.actual_balance))}.`:'Отмечайте только проверенные бумажные накладные. Снятая галочка означает «не проверено». Если долг другой или деньги уже выдавали, откройте сумму.'}</div>
          <button class="btn plain" data-factual-next ${s.stale?'disabled':''}>Следующая непроверенная накладная</button><button class="btn blue" data-factual-confirm ${s.stale?'disabled':''}>Завершить сверку поставщика</button>
          <div class="list">${field('Найти накладную',`<input data-factual-invoice-search type="search" aria-label="Найти накладную в бумажной сверке" placeholder="Номер или сумма" value="${text(invoiceQuery)}">`)}
          ${field('Показать',`<select data-factual-all><option value="open" ${all?'':'selected'}>Долги и проверенные</option><option value="all" ${all?'selected':''}>Все накладные, включая закрытые</option></select>`)}</div>
          <div data-factual-items></div><button class="btn plain" data-factual-back>К поставщикам</button><button class="btn plain" data-factual-history>История 1С</button>`;
        const renderItem=i=>`<div class="cell"><label class="factual-tick"><input type="checkbox" data-factual-tick="${text(i.id)}" aria-label="Проверена накладная ${text(i.invoice_no||i.num)}" ${i.actual!==null?'checked':''} ${s.stale?'disabled':''}></label><button class="factual-item" data-factual-item="${text(i.id)}"><span class="t">№ ${text(i.invoice_no||i.num)}</span><span class="s">${text(A.fmtDate(i.doc_at.slice(0,10)))} · по базе ${text(money(i.base_open))}</span><span class="s">${i.actual===null?'Не проверено':`По факту ${text(money(i.actual))}${cents(i.missing_cash)>0?' · пропущен РКО '+text(money(i.missing_cash)):''}`}</span></button><span class="chev">›</span></div>`;
        const draw=()=>{
          const candidates=data.items.filter(i=>all||cents(i.base_open)>0||i.actual!==null),rows=A.rank(invoiceQuery,candidates,i=>({numbers:[i.invoice_no,i.num],amounts:[i.base_open,i.invoice_amount,i.actual]})),host=api.body.querySelector('[data-factual-items]');
          if(A.lists)A.lists.mount(host,{key:'factual.items',rows,query:invoiceQuery,group:'status',renderRow:renderItem,
            meta:i=>({id:i.id,supplierId:repId,representativeId:repId,supplier:s.name,representative:s.name,company:s.company,number:i.invoice_no||i.num,date:i.doc_at.slice(0,10),month:i.doc_at.slice(0,7),amount:i.actual===null?null:Number(i.actual),status:i.actual===null?'Не проверено':'Проверено',attention:s.stale||i.actual===null||cents(i.missing_cash)>0,...(i.actual===null?{unchecked:cents(i.base_open)}:{debt:cents(i.actual)})})});
          else host.innerHTML='<div class="list">'+rows.slice(0,limit).map(renderItem).join('')+'</div>';
        };
        const skipped=new Set();
        const backToItems=()=>supplier(checkId,repId,parentQuery,invoiceQuery,all);
        async function nextItem(currentId=null,skip=false){
          try{if(skip&&currentId)skipped.add(currentId);const fresh=await call('get_debt_check',{p_check:checkId,p_rep:repId});if(!valid())return;const next=fresh.items.find(i=>i.actual===null&&i.id!==currentId&&!skipped.has(i.id));if(!next){A.toast('Непроверенных накладных в этом проходе больше нет');return backToItems();}const source=fresh.suppliers[0];edit(next,source,fresh.check,backToItems,{next:()=>nextItem(next.id),skip:()=>nextItem(next.id,true)});}catch(e){if(valid())fail(e);}
        }
        bind(api,'[data-factual-next]',()=>nextItem());
        draw();
        api.body.querySelector('[data-factual-invoice-search]').addEventListener('input',(e)=>{invoiceQuery=e.target.value;limit=100;draw();});
        api.body.querySelector('[data-factual-all]').addEventListener('change',(e)=>{all=e.target.value==='all';limit=100;draw();});
        bind(api,'[data-factual-more]',()=>{limit+=100;draw();});
        bind(api,'[data-factual-back]',()=>suppliers(checkId,parentQuery));
        bind(api,'[data-factual-history]',()=>history(repId));
        bind(api,'[data-factual-item]',(b)=>edit(data.items.find((i)=>i.id===b.dataset.factualItem),s,data.check,()=>supplier(checkId,repId,parentQuery,invoiceQuery,all)));
        let saving=false;
        api.body.addEventListener('change',async(e)=>{
          const b=e.target.closest('[data-factual-tick]');if(!b||!live(api))return;
          const i=data.items.find((x)=>x.id===b.dataset.factualTick);
          if(saving||s.stale){b.checked=i.actual!==null;return;}
          const actual=b.checked?i.base_open:null;saving=true;api.busy(true);b.disabled=true;
          try{await call('review_debt_item',{p_item:i.id,p_version:i.version,p_actual:actual,p_cash:'0.00',p_paid_on:null,p_reason:null});if(live(api))supplier(checkId,repId,parentQuery,invoiceQuery,all);}
          catch(e){if(live(api)){b.checked=i.actual!==null;fail(e);}}finally{saving=false;if(live(api)){api.busy(false);b.disabled=false;}}
        });
        bind(api,'[data-factual-confirm]',()=>confirmSupplier(data.check,s,()=>supplier(checkId,repId,parentQuery,invoiceQuery,all)));
      }catch(e){if(live(api)){api.body.innerHTML=A.emptyState('Не удалось открыть накладные',e.message)+'<button class="btn plain" data-factual-back>К поставщикам</button>';bind(api,'[data-factual-back]',()=>suppliers(checkId,parentQuery));}}
    }
    function edit(i,s,check,back,navigation={}){
      A.privateStore?.set('factual.resume',{checkId:check.id,repId:s.rep_id,itemId:i.id}).catch(()=>{});
      const api=A.sheet({title:'Проверка накладной',draftKey:'debt-item:'+i.id,left:'Назад',onBack:back,body:`<div class="hero"><div class="who">${text(s.name)}</div><div class="amount">№ ${text(i.invoice_no||i.num)}</div><div class="who">${text(A.fmtDate(i.doc_at.slice(0,10)))}</div></div>
        <div class="footer-note">По базе осталось ${text(money(i.base_open))}. Сумма самой накладной ${text(money(i.invoice_amount))}.
        Указывайте именно оставшийся долг после уже учтённых оплат и возвратов.</div><div class="list">
        ${field('Осталось по факту',`<input data-factual-actual inputmode="decimal" value="${text(i.actual??i.base_open)}" required>`)}
        ${field('Наличные выданы, РКО нет',`<input data-factual-cash inputmode="decimal" value="${text(i.missing_cash)}">`)}
        ${field('Фактическая дата выдачи',`<input data-factual-paid type="date" max="${text(check.as_of)}" value="${text(i.paid_on||'')}">`)}
        ${field('Причина / возврат / пояснение',`<textarea data-factual-reason maxlength="1000">${text(i.reason||'')}</textarea>`)}</div>
        <div class="footer-note">В поле РКО вводите только уже выданные наличные, которые ещё не отражены в 1С. Они будут вычтены из суммы обычной корректировки.
        Если долг закрыт возвратом или другой причиной, оставьте РКО равным нулю и напишите причину.</div>
        <button class="btn blue" data-factual-save ${s.stale?'disabled':''}>Сохранить проверку</button>${navigation.next?'<button class="btn blue" data-factual-save-next>Сохранить и следующая</button><button class="btn plain" data-factual-skip>Пропустить</button>':''}<button class="btn plain" data-factual-edit-back>К накладным</button>`});
      bind(api,'[data-factual-edit-back]',()=>api.goBack());bind(api,'[data-factual-skip]',()=>{if(navigation.skip)navigation.skip();});let running=false;
      bind(api,'[data-factual-save],[data-factual-save-next]',async button=>{
        if(running)return;
        try{
          const v=(name)=>api.body.querySelector(`[data-factual-${name}]`).value.trim();
          const actual=cents(v('actual')),cash=cents(v('cash'));
          if(actual<0||cash<0||cash>Math.max(cents(i.base_open)-actual,0))throw new Error('Проверьте остаток и пропущенный РКО: одну сумму нельзя закрывать дважды');
          if(actual!==cents(i.base_open)&&!v('reason'))throw new Error('Укажите причину изменения долга');
          if(cash>0&&(!v('paid')||v('paid')>check.as_of))throw new Error('Укажите фактическую дату выдачи не позднее даты сверки');
          running=true;api.busy(true);
          await call('review_debt_item',{p_item:i.id,p_version:i.version,p_actual:decimal(actual),p_cash:decimal(cash),p_paid_on:cash>0?v('paid'):null,p_reason:v('reason')||null});
          if(live(api)){api.markSaved?.();if(button.hasAttribute('data-factual-save-next')&&navigation.next)navigation.next();else back();}
        }catch(e){if(live(api))fail(e);}finally{running=false;if(live(api))api.busy(false);}
      });
    }
    function confirmSupplier(check,s,back){
      if(s.unchecked>0)return A.toast(`Не проверено накладных: ${s.unchecked}`,true);
      const api=A.sheet({title:'Завершить поставщика',left:'Назад',onBack:back,body:`<div class="hero"><div class="who">${text(s.name)}</div></div>
        <div class="footer-note">Остаток в базе со знаком: ${text(money(s.base))}. Подтверждённый долг по накладным: ${text(money(s.actual_invoices))}.
        Остаток вне накладных в базе: ${text(money(s.residual_base))}. Это может быть аванс или другое движение.</div><div class="list">
        ${field('Остаток вне накладных по факту, со знаком',`<input data-factual-residual inputmode="text" value="${text(s.residual_actual??s.residual_base)}">`)}</div>
        <div class="footer-note">Плюс — подтверждённый аванс у поставщика; минус — долг вне проверенных накладных. Ноль вводите только если такого остатка действительно нет.</div>
        <label class="field"><input type="checkbox" data-factual-verified> Я проверил все бумажные накладные, остаток вне накладных и совпадение исходного остатка с 1С на ${text(A.fmtDate(check.as_of))}</label>
        <button class="btn blue" data-factual-finish>Подтвердить итог поставщика</button><button class="btn plain" data-factual-confirm-back>К накладным</button>`});
      bind(api,'[data-factual-confirm-back]',back);let running=false;
      bind(api,'[data-factual-finish]',async()=>{
        if(running)return;
        try{
          if(!api.body.querySelector('[data-factual-verified]').checked)throw new Error('Подтвердите полную проверку поставщика и исходного остатка 1С');
          const residual=decimal(cents(api.body.querySelector('[data-factual-residual]').value));
          running=true;api.busy(true);await call('confirm_debt_supplier',{p_check:check.id,p_rep:s.rep_id,p_version:s.version,p_residual:residual,p_base_verified:true});if(live(api)){api.markSaved?.();back();}
        }catch(e){if(live(api))fail(e);}finally{running=false;if(live(api))api.busy(false);}
      });
    }
    home();
  }
  const api={cents,decimal,plan,ready,manualSteps,invoiceFields,open};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.FactualDebt=api;
})(typeof window==='undefined'?globalThis:window);
