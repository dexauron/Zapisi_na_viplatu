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
  let selectedRep = null, showAll = false;
  page.innerHTML = `<div class="large-title">Когда моя выплата?</div>
    <div class="subtitle">Найдите себя или накладную — увидите дату записи</div>
    ${A.searchBox('q', 'Фамилия, ИП, накладная или сумма')}
    <div class="footer-note">Например: фамилия, название поставщика, 000123 или 15 000,50</div>
    <div class="toolbar"><button type="button" class="btn plain" id="schedule-self">Найти себя</button><button type="button" class="btn plain" id="schedule-all">Весь график</button></div>
    <div id="schedule-summary" role="status" aria-live="polite"></div><div id="list"></div>`;
  const $ = (id) => document.getElementById(id);
  A.bindSearch($('q'), () => { q = $('q').value; render(); });
  $('schedule-self').onclick = () => { selectedRep=null;showAll=false;q='';$('q').value='';render();$('q').focus(); };
  $('schedule-all').onclick = () => { selectedRep=null;showAll=!showAll;q='';$('q').value='';render(); };

  function plural(n) { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? 'запись' : m >= 2 && m <= 4 && (h < 12 || h > 14) ? 'записи' : 'записей'; }
  function dayTitle(d) {
    const t = A.today();
    if (d < t) return 'Прошедшие даты';
    if (d === t) return 'Сегодня';
    if (d === A.addDays(t, 1)) return 'Завтра';
    const s = new Date(d + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
    return s[0].toUpperCase() + s.slice(1);
  }

  // Сегодня → завтра → будущие даты → прошедшие (в конце). Внутри даты: ИП с 2+ записями — веткой.
  const coKey = (c) => String(c || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s.,«»"']+/g, '');
  const row = (r, child, past) => `<button class="cell ${child ? 'child' : ''}" data-rep="${r.rep_id}"><div class="main"><div class="t"><b>${A.esc(r.rep)}</b></div>
      <div class="t"><b>Дата выплаты: ${A.esc(cardDate(r.date))} · ${A.esc(A.fmtDate(r.date))}</b></div>
      <div class="s">${A.esc([child ? '' : r.company, r.invoice_no && 'Накладная № ' + r.invoice_no, r.store].filter(Boolean).join(' · ') || ' ')}</div></div>
      <div class="r"><div class="amt">${A.fmtMoney(r.amount)}</div>${A.pill(A.payView(r.status))}</div></button>`;
  function tree(items, past) {
    const nodes = new Map();
    for (const r of items) { const k = r.company ? 'c:' + coKey(r.company) : 'r:' + r.id; if (!nodes.has(k)) nodes.set(k, { co: r.company, items: [] }); nodes.get(k).items.push(r); }
    const flat = [];
    for (const n of nodes.values()) {
      if (n.co && n.items.length >= 2) flat.push({ name: n.co, n });
      else for (const r of n.items) flat.push({ name: r.rep, r });
    }
    flat.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    return flat.map((x) => (x.r ? row(x.r, false, past)
      : `<div class="tgrp"><button type="button" class="cell co-h"><div class="avatar co-ic">${A.esc(A.initials(x.n.co.replace(/^(ИП|ООО|ОАО|ЗАО|ТД)\s+/i, '')))}</div>
          <div class="main"><div class="t"><b>${A.esc(x.n.co)}</b></div><div class="s">${new Set(x.n.items.map((r) => r.rep_id)).size} торг. · ${x.n.items.length} ${plural(x.n.items.length)}</div></div>
          <div class="r"><div class="amt">${A.fmtMoney(A.sum(x.n.items))}</div></div><span class="chev">›</span></button>${x.n.items.map((r) => row(r, true, past)).join('')}</div>`)).join('');
  }
  function render() {
    $('schedule-all').textContent=showAll?'Скрыть весь график':'Весь график';
    const candidates=selectedRep?rows.filter(r=>r.rep_id===selectedRep):rows;
    const shown = A.rank(q, candidates, r => ({ names: [r.rep], companies: [r.company], numbers: [r.invoice_no], amounts: [r.amount], dates: [r.date, A.fmtDate(r.date)] }));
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
    if(A.lists&&showAll&&!q.trim()&&!selectedRep){A.lists.mount($('list'),{key:'schedule',rows:shown,query:q,group:'date',
      meta:r=>({id:r.id,supplierId:r.rep_id,representativeId:r.rep_id,supplier:r.rep,representative:r.rep,company:r.company,date:r.date,month:r.date.slice(0,7),number:r.invoice_no||'',amount:r.amount,status:A.payView(r.status).label,debt:A.toCents(r.amount),attention:r.date<A.today()}),
      renderRow:r=>row(r,false,r.date<A.today()),onPaint:root=>root.querySelectorAll('[data-rep]').forEach(c=>c.onclick=()=>card(c.dataset.rep))});return;}
    let html = q.trim() ? `<div class="search-summary" role="status">Найдено: <b>${shown.length}</b></div>` : '', sep = false;
    if (q.trim()) {
      $('list').innerHTML = html + `<div class="list search-results">${shown.map(r => row(r, false, r.date < A.today())).join('')}</div>`;
      $('list').querySelectorAll('[data-rep]').forEach(c => c.addEventListener('click', () => card(c.dataset.rep)));
      return;
    }
    for (const g of A.dayGroups(shown, (r) => r.date)) {
      if (g.past && !sep) { html += '<div class="past-sep"><span>Прошедшие даты</span></div>'; sep = true; }
      html += `<div class="section-h ${g.past ? 'red' : ''} ${g.today ? 'today' : ''}"><span>${A.esc(g.title)}</span><span>${g.items.length}</span></div><div class="list">${tree(g.items, g.past)}</div>`;
    }
    $('list').innerHTML = html;
    $('list').querySelectorAll('[data-rep]').forEach((c) => c.addEventListener('click', () => card(c.dataset.rep)));
    $('list').querySelectorAll('.co-h').forEach((h) => h.addEventListener('click', () => { h.closest('.tgrp').classList.toggle('closed'); A.haptic(); }));
  }

  function cardDate(d) {
    const t = dayTitle(d);
    return t === 'Прошедшие даты' ? A.fmtDate(d) : t === 'Сегодня' || t === 'Завтра' ? `${t}, ${A.fmtShort(d)}` : t;
  }

  // Карточка представителя: все его записи на выплату
  function card(repId) {
    const items = rows.filter((r) => r.rep_id === repId).sort((a,b)=>a.date.localeCompare(b.date));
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
