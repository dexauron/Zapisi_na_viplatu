// Общая ссылка для всех торговых представителей: кто и на какое число записан на выплату (только невыплаченные)
(async function () {
  const A = window.App;
  const page = document.getElementById('page');
  A.navScroll(document.getElementById('nav'));
  document.getElementById('nav-title').textContent = 'Записи на выплату';

  // Страницу открыли из приложения («Ещё» → «Открыть»). На телефоне приложение идёт без адресной
  // строки браузера, поэтому вернуться назад нечем — даём свою кнопку.
  // По ссылке из WhatsApp метки нет и кнопки не будет: представителю возвращаться некуда.
  if (new URLSearchParams(location.search).get('from') === 'app') {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'nav-btn';
    back.textContent = '\u2039 Назад';
    back.addEventListener('click', () => { location.href = 'app.html'; });
    document.querySelector('#nav .nav-inner').firstElementChild.replaceWith(back);
  }

  const token = (location.hash.replace(/^#/, '') || new URLSearchParams(location.search).get('t') || '').trim();
  const fail = (t, s) => (page.innerHTML = A.emptyState(t, s));
  if (!token) return fail('Ссылка неполная', 'Попросите администратора прислать ссылку.');

  const { data, error } = await A.sb.rpc('get_payout_schedule', { p_token: token });
  if (error) return ['ACCESS_DENIED','PROFILE_UNLOCK_FAILED','GITHUB_404','INVALID_ACCESS'].includes(error.code)?fail('Ссылка недействительна','Ссылка заменена или скопирована не полностью. Запросите актуальную ссылку в магазине.'):fail('Не удалось открыть график','Проверьте интернет и повторите позже.');
  if (!data) return fail('Ссылка недействительна', 'Ссылка заменена. Обратитесь к администратору.');

  let rows = data;
  let q = '';
  let selectedRep = null, showAll = false, dateOrder = 'asc';
  const closedCompanies=new Set();
  page.innerHTML = `<div class="large-title">Когда моя выплата?</div>
    <div class="subtitle">Найдите себя или накладную — увидите дату записи</div>
    ${A.searchBox('q', 'Фамилия, ИП, накладная или сумма')}
    <div class="footer-note">Например: фамилия, название поставщика, 000123 или 15 000,50</div>
    <div class="toolbar"><button type="button" class="btn plain" id="schedule-self">Найти себя</button><button type="button" class="btn plain" id="schedule-all">Весь график</button></div>
    <label class="field"><span>Порядок дат</span><select id="schedule-date-order"><option value="asc">Сначала ранние — от первого числа</option><option value="desc">Сначала поздние — с конца</option></select></label>
    <div id="schedule-summary" role="status" aria-live="polite"></div><div id="list"></div>`;
  const $ = (id) => document.getElementById(id);
  A.bindSearch($('q'), () => { q = $('q').value; render(); });
  $('schedule-self').onclick = () => { selectedRep=null;showAll=false;q='';$('q').value='';render();$('q').focus(); };
  $('schedule-all').onclick = () => { selectedRep=null;showAll=!showAll;q='';$('q').value='';render(); };
  $('schedule-date-order').onchange = e => { dateOrder=e.target.value==='desc'?'desc':'asc';render(); };

  function plural(n) { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? 'запись' : m >= 2 && m <= 4 && (h < 12 || h > 14) ? 'записи' : 'записей'; }
  function dayTitle(d) {
    const t = A.today();
    if (d < t) return 'Прошедшие даты';
    if (d === t) return 'Сегодня';
    if (d === A.addDays(t, 1)) return 'Завтра';
    const s = new Date(d + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
    return s[0].toUpperCase() + s.slice(1);
  }

  // Группа — ИП/компания; её накладные следуют в выбранном порядке дат.
  const row = r => `<button class="cell" data-rep="${A.esc(r.rep_id)}"><div class="main"><div class="t"><b>${A.esc(r.rep)}</b></div>
      <div class="t"><b>Дата выплаты: ${A.esc(cardDate(r.date))}</b></div>
      <div class="s">${A.esc([r.invoice_no && 'Накладная № ' + r.invoice_no,r.store].filter(Boolean).join(' · ') || ' ')}</div></div>
      <div class="r"><div class="amt">${A.fmtMoney(r.amount)}</div>${A.pill(A.payView(r.status))}</div></button>`;
  function tree(items) {
    return A.lists.groupRows(items,r=>({id:r.id,supplierId:r.rep_id,supplier:r.rep,company:r.company}),'company').map(g=>
      `<details data-schedule-company="${A.esc(g.key)}" ${q.trim()||!closedCompanies.has(g.key)?'open':''}><summary class="cell"><div class="main"><b>${A.esc(g.label)}</b><div class="s">${g.rows.length} ${plural(g.rows.length)} · свернуть / развернуть</div></div><div class="amt">${A.fmtMoney(A.sum(g.rows))}</div></summary><div class="list">${g.rows.map(row).join('')}</div></details>`).join('');
  }
  function render() {
    $('schedule-all').textContent=showAll?'Скрыть весь график':'Весь график';
    const candidates=selectedRep?rows.filter(r=>r.rep_id===selectedRep):rows;
    const shown = A.lists.sortDates(A.rank(q, candidates, r => ({ names: [r.rep], companies: [r.company], numbers: [r.invoice_no], amounts: [r.amount], dates: [r.date, A.fmtDate(r.date)] })),r=>r,dateOrder);
    const summary=$('schedule-summary');summary.innerHTML='';
    if(!q.trim()&&!selectedRep&&!showAll){$('list').innerHTML=A.emptyState('Найдите свою запись','Введите фамилию, поставщика, номер накладной или сумму. Весь график можно открыть отдельно.');return;}
    if(selectedRep){
      const nearest=candidates.filter(r=>r.date>=A.today()).sort((a,b)=>a.date.localeCompare(b.date))[0];
      summary.innerHTML=`<div class="hero"><div class="who">${A.esc(candidates[0]?.rep||'Представитель')}</div><div class="t"><b>${nearest?'Ближайшая запись: '+A.esc(A.fmtDate(nearest.date)):'Будущих дат записи нет'}</b></div></div>`;
    }
    summary.innerHTML+=`<div class="search-summary">Найдено: <b>${shown.length} ${plural(shown.length)}</b></div>`;
    if(q.trim()&&!selectedRep){
      const reps=new Map();for(const r of shown)if(!reps.has(r.rep_id))reps.set(r.rep_id,r);
      if(reps.size){const picker=document.createElement('div');picker.className='list';picker.innerHTML=`<div class="section-h"><span>Выберите себя · ${reps.size}</span></div>`+[...reps.values()].slice(0,30).map(r=>`<button type="button" class="cell" data-pick-rep="${A.esc(r.rep_id)}"><div class="main"><b>${A.esc(r.rep)}</b><div class="s">${A.esc(r.company||'')}</div></div><span class="chev">›</span></button>`).join('')+(reps.size>30?'<div class="footer-note">Уточните фамилию или поставщика, чтобы сократить список.</div>':'');summary.append(picker);picker.querySelectorAll('[data-pick-rep]').forEach(b=>b.onclick=()=>{selectedRep=b.dataset.pickRep;q='';$('q').value='';render();});}
    }
    if (!shown.length) { $('list').innerHTML = A.emptyState(q ? 'Никого не нашли' : 'Записей нет', q ? 'Измените запрос' : 'Новые записи появятся здесь'); return; }
    $('list').innerHTML=tree(shown);
    $('list').querySelectorAll('[data-schedule-company]').forEach(d=>d.addEventListener('toggle',()=>{if(d.isConnected&&!q.trim())d.open?closedCompanies.delete(d.dataset.scheduleCompany):closedCompanies.add(d.dataset.scheduleCompany);}));
    $('list').querySelectorAll('[data-rep]').forEach(c=>c.addEventListener('click',()=>card(c.dataset.rep)));
  }

  function cardDate(d) {
    const t = dayTitle(d);
    return `${A.fmtDate(d)}${t==='Сегодня'||t==='Завтра'?' · '+t:''}`;
  }

  // Карточка представителя: все его записи на выплату
  function card(repId) {
    const items = A.lists.sortDates(rows.filter((r) => r.rep_id === repId),r=>r,dateOrder);
    const r0 = items[0];
    if(!r0)return;
    A.sheet({ title: 'Записи', left: 'Закрыть', body: `
      <div class="hero">${A.av(r0.rep, 'width:64px;height:64px;font-size:24px;margin:0 auto 8px;border-radius:22px')}
        <div style="font-size:20px;font-weight:700">${A.esc(r0.rep)}</div><div class="who">${A.esc(r0.company || '')}</div>
        <div class="amount" style="font-size:28px;margin-top:8px">${A.fmtMoney(A.sum(items))}</div></div>
      <div class="section-h"><span>Записи на выплату · ${items.length}</span></div>
      <div class="list">${items.map((r) => `<div class="cell static"><div class="main"><div class="t">${A.esc(cardDate(r.date))}</div>
        <div class="s">${A.esc([r.invoice_no && 'Накладная № ' + r.invoice_no, r.basis, r.store].filter(Boolean).join(' · ') || ' ')}</div></div>
        <div class="r"><div class="amt">${A.fmtMoney(r.amount)}</div>${A.pill(A.payView(r.status))}</div></div>`).join('')}</div>` });
  }

  render();
  const updates=A.watchUpdates({client:A.sb,scope:()=>A.sb.session?(A.sb.session.info()?.actor||A.sb.session.current?.profile?.id):token,
    blocked:()=>!!document.querySelector('.sheet'),
    read:async()=>{const r=await A.sb.rpc('get_payout_schedule',{p_token:token});if(r.error)throw r.error;if(!r.data)throw Error('Нет доступа');return r.data;},
    apply:next=>{const y=window.scrollY;rows=next;render();window.scrollTo(0,y);}});
  A.pullToRefresh(()=>updates.tick(true));

})();
