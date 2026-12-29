// Кабинет торгового представителя: только свои заказы, выплаты и документы 1С —
// по персональной ссылке (#токен) или по логину и паролю, которые выдал администратор
(async function () {
  const A = window.App;
  const page = document.getElementById('page');
  A.navScroll(document.getElementById('nav'));

  // Токен — в #фрагменте ссылки (не уходит на сервер и в логи); ?t= — запасной вариант
  const token = (location.hash.replace(/^#/, '') || new URLSearchParams(location.search).get('t') || '').trim();
  const fail = (t, s, extra = '') => (page.innerHTML = A.emptyState(t, s) + extra);
  const REP_DOMAIN = 'rep.zapisi.app', STAFF_DOMAIN = 'staff.zapisi.app';
  // По ссылке — анонимно, как раньше; по логину — своя сессия (общая с приложением сотрудников на этом устройстве)
  const rb = token ? A.sb : A.repClient();
  A.uiClient=rb;
  let data, error;
  const temporary = e => e?.retryable === true || window.SverkaGitSession?.isTemporaryReadError?.(e) === true || e?.status === 0 || ['AbortError','TimeoutError','NetworkError'].includes(e?.name) || !e?.code && /fetch|network|timeout|load failed/i.test(e?.message || '');
  function connectionFailure(remembered) {
    fail(remembered ? 'Вход сохранён' : 'Нет связи', 'Не удалось получить подтверждение доступа. Повторите после восстановления связи.', '<button class="btn blue" id="rep-retry" type="button">Повторить</button>');
    document.getElementById('rep-retry').onclick = () => location.reload();
  }
  if (token) {
    ({ data, error } = await A.sb.rpc('get_rep_data', { p_token: token }));
    if (error) return ['ACCESS_DENIED','PROFILE_UNLOCK_FAILED','GITHUB_404','INVALID_ACCESS'].includes(error.code) ? fail('Ссылка недействительна', 'Доступ отключён, ссылка изменена или скопирована не полностью. Запросите личную ссылку в магазине.') : fail('Не удалось открыть кабинет', error.status===403||error.status===429?'Сервис временно ограничил запросы. Подождите и обновите страницу.':'Проверьте интернет и обновите страницу.');
    if (!data) return fail('Ссылка недействительна', 'Доступ отключён или ссылка заменена. Обратитесь к администратору.');
  } else {
    let session = null, sessionError;
    try { const result = await rb.auth.getSession(); session = result.data.session; sessionError = result.error; } catch (e) { sessionError = e; }
    if (!session && temporary(sessionError)) { let remembered = false; try { remembered = !!localStorage.getItem(rb.auth.storageKey); } catch {} return connectionFailure(remembered); }
    if (!session) return loginForm();
    if(session.user?.email?.endsWith('@'+STAFF_DOMAIN)) return fail('Это кабинет представителя','Вы вошли как сотрудник магазина.','<a class="btn blue" href="app.html">Открыть приложение</a>');
    ({ data, error } = await rb.rpc('my_rep_data'));
    if (error) {
      if (temporary(error)) return connectionFailure(true);
      if (['PGRST301','PGRST302','PGRST303','ACCESS_DENIED','SESSION_EXPIRED','SESSION_REQUIRED'].includes(error.code) || !error.code && /JWT|token|401/i.test(error.message || '')) { await rb.auth.signOut({ scope: 'local' }).catch(() => {}); return loginForm(); }
      return connectionFailure(true);
    }
    if (!data) {
      if (session.user?.email?.endsWith('@' + STAFF_DOMAIN) || !session.user?.email?.endsWith('@' + REP_DOMAIN)) {
        return fail('Это кабинет представителя', 'Вы вошли как сотрудник магазина.', '<a class="btn blue" href="app.html" style="display:block;text-align:center;text-decoration:none;margin:0 16px">Открыть приложение</a>');
      }
      await rb.auth.signOut({ scope: 'local' }).catch(() => {});
      return loginForm('Вход отключён. Обратитесь в магазин.');
    }
    const nb = document.querySelectorAll('#nav .nav-btn')[1];
    if (nb) {
      nb.outerHTML = '<button class="nav-btn right" id="rep-out" type="button">Выйти</button>';
      document.getElementById('rep-out').addEventListener('click', async () => {
        if (!window.confirm('Выйти из кабинета?')) return;
        try {
          const { error } = await rb.auth.signOut({ scope: 'local' });
          if (error) throw error;
          location.reload();
        } catch { A.toast('Не удалось выйти. Проверьте связь и повторите.', true); }
      });
    }
  }

  function loginForm(msg = '') {
    document.getElementById('nav-title').textContent = 'Вход';
    page.innerHTML = `
      <form class="login" id="rl" autocomplete="on" style="padding-top:24px">
        <img class="logo" src="assets/icon.svg" alt="">
        <h1>Сверка</h1>
        <p>Кабинет торгового представителя</p>
        <div class="list">
          <label class="field"><span>Логин</span><input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
          <label class="field"><span>Пароль</span><input name="password" type="password" autocomplete="current-password" required></label>
        </div>
        <button class="btn blue" type="submit">Войти</button>
        <p class="footer-note" style="text-align:center;margin-top:14px">${A.esc(msg || 'Логин и пароль выдаёт магазин. Можно открыть и личную ссылку из сообщения.')}</p>
        <p class="footer-note" style="text-align:center"><a href="data.html">Как хранятся данные</a></p>
      </form>`;
    document.getElementById('rl').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, b = f.querySelector('button'), u = f.elements.namedItem('login').value.trim().toLowerCase();
      if (b.disabled) return;
      b.disabled = true;
      try {
        const { error } = await rb.auth.signInWithPassword({ email: u.includes('@') ? u : `${u}@${REP_DOMAIN}`, password: f.elements.namedItem('password').value });
        if (error) throw error;
        location.reload();
      } catch (error) {
        A.toast(error.code === 'invalid_credentials' || /Invalid login/i.test(error.message) ? 'Неверный логин или пароль'
          : /banned/i.test(error.message) ? 'Вход отключён. Обратитесь в магазин.'
          : error.status === 404 ? 'Сервер входа вернул ошибку 404. Сообщите в магазин.'
          : temporary(error) ? 'Нет связи с сервером входа' : 'Не удалось войти. Повторите попытку.', true);
      } finally { b.disabled = false; }
    });
  }

  let orders = data.orders.map((o) => ({ ...o, view: A.orderView(o) }));
  let payouts = data.payouts;
  // Документы 1С за полгода: приходы, оплаты, возвраты
  const shortNum = (n) => String(n || '').replace(/^\D+/, '').replace(/^0+(?=\d)/, '') || String(n || '');
  const DOC = { in: 'Накладная', pay: 'Оплата', ret: 'Возврат' };
  let docs = (data.docs || []).map((d) => ({ ...d, date: d.at.slice(0, 10),
    view: d.kind === 'in' ? (Number(d.open) > 0 ? { label: 'Не оплачено', c: 'orange' } : { label: 'Оплачено', c: 'green' })
      : d.kind === 'pay' ? { label: 'Оплата', c: 'green' } : d.kind === 'ret' ? { label: 'Возврат', c: 'orange' } : { label: 'Прочее', c: 'gray' } }));
  // Акт сверки: документы есть за полгода, долг до них = общий долг по 1С минус их сумма
  let actBase = data.debt != null ? Number(data.debt) - docs.reduce((a, d) => a + Number(d.inc || 0) - Number(d.dec || 0), 0) : 0;
  const openAct = () => window.Act.open({ party: [data.rep.company, data.rep.full_name].filter(Boolean).join(' · '),
    docs: docs.filter((d) => d.inc != null), base: actBase, minDate: docs.reduce((m, d) => (!m || d.date < m ? d.date : m), null) });
  const actual = (o) => {
    if (o.actual == null) return '';
    const d = A.toCents(o.actual) - A.toCents(o.amount);
    return `пришло ${A.fmtMoney(o.actual)}${d ? ` (${d > 0 ? '+' : '−'}${A.fmtMoney(Math.abs(d) / 100)})` : ''}`;
  };
  // Период по умолчанию — текущий месяц. Ожидаемые заказы и неоплаченные записи видны всегда; поиск — по всем датам
  const st = { tab: 'orders', filter: null, q: '', per: A.period('month') };
  const inPer = (d) => !!st.q || A.inPeriod(st.per, d);
  const vOrders = () => orders.filter((o) => o.status === 'ordered' || inPer(A.isoDay(o.delivered_at) || o.date));
  const vPayouts = () => payouts.filter((p) => p.status !== 'paid' || inPer(A.isoDay(p.paid_at) || p.date));
  const vDocs = () => docs.filter((d) => inPer(d.date));
  document.getElementById('nav-title').textContent = data.rep.full_name;
  document.title = data.rep.full_name;

  page.innerHTML = `
    <div class="large-title">${A.esc(data.rep.full_name)}</div>
    <div class="subtitle">${A.esc([data.shop ? `Магазин «${data.shop}»` : '', data.rep.company].filter(Boolean).join(' · ') || 'Торговый представитель')}</div>
    <div class="segmented" id="seg"><button data-t="orders" class="on">Заказы · ${orders.length}</button><button data-t="payouts">Выплаты · ${payouts.length}</button>${docs.length ? `<button data-t="docs">Накладные · ${docs.length}</button>` : ''}</div>
    ${A.searchBox('q', 'Магазин, №, сумма, комментарий')}
    <div id="per"></div>
    <div class="stats" id="stats"></div>
    <div id="list"></div>
    <p class="footer-note" style="text-align:center"><a href="data.html">Хранение данных и права пользователя</a></p>`;

  const $ = (id) => document.getElementById(id);
  $('seg').addEventListener('click', (e) => {
    const t = e.target.closest('button')?.dataset.t; if (!t || t === st.tab) return;
    st.tab = t; st.filter = null;
    $('seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    render();
  });
  A.bindSearch($('q'), () => { const next = $('q').value; if (next.trim() && !st.q.trim()) st.filter = null; st.q = next; render(); });
  const orderFields = o => ({ numbers: [o.order_no], amounts: [o.amount, o.actual], text: [o.store, o.comment, o.view.label], dates: [o.date, A.fmtDate(o.date)] });
  const payoutFields = p => ({ numbers: [p.invoice_no], amounts: [p.amount], text: [p.store, p.basis, p.comment, A.payView(p.status).label], dates: [p.date, A.fmtDate(p.date), A.fmtDate(p.paid_at)] });
  const docFields = d => ({ numbers: [d.num, shortNum(d.num), d.in_no], amounts: [d.amount, d.open], text: [DOC[d.kind] || d.title], dates: [d.date, A.fmtDate(d.date)] });
  function renderPer() {
    $('per').innerHTML = st.q.trim() ? '' : A.periodBar(st.per);
    A.bindPeriod($('per'), () => st.per, (np) => { st.per = np; st.filter = null; render(); });
  }

  function statsDef() {
    if (st.tab === 'orders') {
      const os = A.rank(st.q, vOrders(), orderFields), by = (k) => os.filter((o) => (k === 'wait' ? o.status === 'ordered' : o.view.key === k));
      return [
        ['wait', 'Ожидается', 'blue', by('wait')],
        ['late', 'Просрочено', 'red', by('late')],
        ['delivered', 'Пришло', 'green', by('delivered')],
        [null, 'Все заказы', 'gray', os.filter((o) => o.status !== 'cancelled')],
      ];
    }
    if (st.tab === 'docs') {
      const ds = A.rank(st.q, vDocs(), docFields);
      return [
        ['in', 'Приход', 'blue', ds.filter((d) => d.kind === 'in')],
        ['pay', 'Оплаты по 1С', 'green', ds.filter((d) => d.kind === 'pay')],
        ['ret', 'Возвраты', 'orange', ds.filter((d) => d.kind === 'ret')],
        ...(data.debt != null ? [[null, 'Долг по 1С', 'gray', [], Math.max(0, Number(data.debt))]] : []),
      ];
    }
    const ps = A.rank(st.q, vPayouts(), payoutFields);
    return [
      ['to_pay', 'Ожидают выдачи', 'orange', ps.filter((p) => p.status !== 'paid')],
      ['reserved', 'Деньги отложены', 'blue', ps.filter((p) => p.status === 'reserved'), A.sum(ps.filter((p) => p.status === 'reserved').map((p) => ({ amount: p.reserved_amount })))],
      ['paid', 'Деньги выданы', 'green', ps.filter((p) => p.status === 'paid')],
    ];
  }
  function renderStats() {
    $('stats').innerHTML = statsDef().map(([k, label, c, rows, value]) => `
      <button class="stat ${st.filter === k && k ? 'on' : ''}" data-k="${k ?? ''}">
        <div class="k"><span class="dot" style="background:var(--${c})"></span>${label}${value == null ? ' · ' + rows.length : ''}</div>
        <div class="v">${A.fmtMoney(value ?? A.sum(rows))}</div></button>`).join('');
    $('stats').querySelectorAll('.stat').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.k || null; st.filter = st.filter === k ? null : k; render();
    }));
  }

  function rowsNow() {
    if (st.tab === 'orders') {
      return A.rank(st.q, vOrders(), orderFields).filter((o) => !st.filter || (st.filter === 'wait' ? o.status === 'ordered' : o.view.key === st.filter));
    }
    if (st.tab === 'docs') {
      return A.rank(st.q, vDocs(), docFields).filter(d => !st.filter || d.kind === st.filter);
    }
    return A.rank(st.q, vPayouts(), payoutFields).filter((p) => !st.filter || (st.filter === 'to_pay' ? p.status !== 'paid' : p.status === st.filter))
      .map((p) => ({ ...p, date: p.status === 'paid' ? A.isoDay(p.paid_at) || p.date : p.date }));
  }

  function renderList() {
    const rows = rowsNow();
    const actBtn = st.tab === 'docs' && window.Act && docs.some((d) => d.inc != null) ? '<button class="btn plain" type="button" id="act" style="margin:0 0 4px">Акт сверки · PDF</button>' : '';
    if (!rows.length) { $('list').innerHTML = actBtn + A.emptyState(st.q ? 'Ничего не найдено' : 'За период записей нет', st.q ? 'Поиск идёт по всем датам' : 'Выберите другой период'); $('act')?.addEventListener('click', openAct); return; }
    let html = actBtn + (st.q.trim() ? `<div class="search-summary" role="status">Найдено: <b>${rows.length}</b><span>По всем датам</span></div>` : '');
    // сегодня/текущий месяц — первыми, затем будущие, прошедшие — в конце (новые сверху)
    const t = A.today(), rk = (d) => (d === t ? 0 : d > t ? 1 : 2);
    const byDay = (a, b) => rk(a.date.slice(0, 10)) - rk(b.date.slice(0, 10)) || (rk(a.date.slice(0, 10)) === 1 ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
    const months = st.q.trim() ? [[null, rows]] : [...A.groupBy([...rows].sort(byDay), (r) => r.date.slice(0, 7))].sort((a, b) => A.monthOrder(a[0], b[0]));
    for (const [ym, items] of months) {
      html += (ym ? `<div class="section-h"><span>${A.fmtMonth(ym)}</span><span>${A.fmtMoney(A.sum(items))}</span></div>` : '') + '<div class="list search-results">';
      for (const r of items) {
        if (st.tab === 'orders') {
          html += cell(r.id, r.store || 'Заказ от ' + A.fmtShort(r.date), [A.orderWhen(r), actual(r)].filter(Boolean).join(' · '), r.amount, r.view);
        } else if (st.tab === 'docs') {
          html += cell(r.id, `${DOC[r.kind] || r.title} ${A.docNo(r)}`.trim(),
            [A.fmtShort(r.date), r.kind === 'in' && Number(r.open) > 0 ? `не оплачено ${A.fmtMoney(r.open)}` : ''].filter(Boolean).join(' · '), r.amount, r.view, 'doc', A.docIcon(r.kind));
        } else {
          html += cell(r.id, r.invoice_no ? 'Накладная № ' + r.invoice_no : r.basis || 'Выплата',
            [A.fmtShort(r.date), r.invoice_no && r.basis, r.status === 'paid' ? (r.received_at ? 'получено ✓' : 'подтвердите получение') : ''].filter(Boolean).join(' · '),
            r.amount, A.payView(r.status), r.status === 'paid' ? 'pay paid' : 'pay');
        }
      }
      html += '</div>';
    }
    $('list').innerHTML = html;
    $('list').querySelectorAll('.cell').forEach((c) => c.addEventListener('click', () => detail(c.dataset.id)));
    if(A.lists){
      const html=new Map([...$('list').querySelectorAll('.cell[data-id]')].map(el=>[el.dataset.id,el.outerHTML]));
      $('list').innerHTML=actBtn+'<div data-rep-list></div>';
      A.lists.mount($('list').querySelector('[data-rep-list]'),{key:'rep.'+st.tab,rows,query:st.q,group:'month',
        meta:r=>({id:r.id,supplierId:data.rep.id,representativeId:data.rep.id,supplier:data.rep.full_name,representative:data.rep.full_name,company:data.rep.company,date:r.date,month:r.date.slice(0,7),number:r.invoice_no||r.order_no||r.in_no||r.num||'',amount:r.amount,status:r.view?.label||A.payView(r.status).label,attention:st.tab==='orders'?r.status==='ordered'&&r.expected<A.today():st.tab==='docs'?r.kind==='in'&&Number(r.open)>0:r.status!=='paid',...(st.tab==='payouts'?{debt:r.status==='paid'?0:A.toCents(r.amount),paid:r.status==='paid'?A.toCents(r.amount):0}:st.tab==='docs'&&r.kind==='in'?{debt:A.toCents(r.open)}:{})}),
        renderRow:r=>html.get(r.id),onPaint:root=>root.querySelectorAll('.cell[data-id]').forEach(c=>c.onclick=()=>detail(c.dataset.id))});
    }
    $('act')?.addEventListener('click', openAct);
  }
  const cell = (id, t, s, amount, view, cls = '', icon = '') => `<button class="cell ${cls}" data-id="${id}">${icon}
    <div class="main"><div class="t"><b>${A.mark(t, st.q)}</b></div><div class="s">${A.mark(s, st.q)}</div></div>
    <div class="r"><div class="amt">${A.fmtMoney(amount)}</div>${A.pill(view)}</div></button>`;

  const info = (rows) => `<div class="list">${rows.filter(([, v]) => v).map(([k, v]) =>
    `<div class="cell static"><div class="main">${A.esc(k)}</div><div class="value" style="text-align:right;white-space:normal">${A.esc(v)}</div></div>`).join('')}</div>`;

  function detail(id) {
    if (st.tab === 'docs') {
      const d = docs.find((x) => x.id === id);
      A.sheet({ title: DOC[d.kind] || d.title, left: 'Закрыть', body: `
        <div class="hero"><div class="amount">${A.fmtMoney(d.amount)}</div><div class="who">${A.pill(d.view)}</div></div>
        <div class="section-h"><span>Детали</span></div>
        ${info([['Документ', `${DOC[d.kind] || d.title} ${A.docNo(d)}`.trim()], ['Дата', A.fmtDate(d.date)],
          ['Не оплачено', d.kind === 'in' && Number(d.open) > 0 ? A.fmtMoney(d.open) : null]])}` });
      return;
    }
    if (st.tab === 'orders') {
      const o = orders.find((x) => x.id === id);
      A.sheet({ title: 'Заказ', left: 'Закрыть', body: `
        <div class="hero"><div class="amount">${A.fmtMoney(o.amount)}</div><div class="who">${A.pill(o.view)}</div></div>
        <div class="section-h"><span>Детали</span></div>
        ${info([['Магазин', o.store], ['№ заказа', o.order_no], ['Дата заказа', A.fmtDate(o.date)],
          ['Ожидаемый приход', A.fmtDate(o.expected)], ['Пришёл', A.fmtDate(o.delivered_at)], ['По накладной', actual(o).replace(/^пришло /, '')], ['Комментарий', o.comment]])}` });
    } else {
      const p = payouts.find((x) => x.id === id);
      const canConfirm = p.status === 'paid' && !p.received_at;
      const api = A.sheet({ title: 'Выплата', left: 'Закрыть', body: `
        <div class="hero"><div class="amount ${p.status === 'paid' ? 'paid' : ''}">${A.fmtMoney(p.amount)}</div><div class="who">${A.pill(A.payView(p.status))}</div></div>
        <div class="section-h"><span>Детали</span></div>
        ${p.status === 'reserved' ? '<div class="footer-note">Деньги ожидают получения. Запись остаётся активной до выдачи.</div>' : ''}
        ${info([['№ накладной', p.invoice_no], ['Дата', A.fmtDate(p.date)], ['Магазин', p.store], ['Основание', p.basis],
          ['Отложено по расходнику', Number(p.reserved_amount) > 0 ? A.fmtMoney(p.reserved_amount) : null], ['Деньги выданы', A.fmtDate(p.paid_at)],
          ['Вы получили', p.received_at ? A.fmtDate(p.received_at) : null], ['Комментарий', p.comment]])}
        ${canConfirm ? `<button class="btn green" type="button" id="got">Получил ${A.esc(A.fmtMoney(p.amount))}</button>
          <div class="footer-note">Нажмите, когда деньги у вас: магазин увидит подтверждение.</div>` : ''}` });
      api.body.querySelector('#got')?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        const { data: at, error: err } = token ? await A.sb.rpc('confirm_receipt', { p_token: token, p_id: p.id })
          : await rb.rpc('my_confirm_receipt', { p_id: p.id });
        if (err || !at) { e.target.disabled = false; return A.toast(err ? 'Нет связи — попробуйте ещё раз' : 'Не удалось подтвердить', true); }
        p.received_at = at; A.haptic(); api.close(); A.toast('Получение подтверждено'); render();
      });
    }
  }

  function render() { renderPer(); renderStats(); renderList(); }
  render();

  const blocked=()=>!!document.querySelector('.sheet')||!!document.activeElement?.matches('input, textarea, select');
  async function loadFresh(){
    const r=token?await rb.rpc('get_rep_data',{p_token:token}):await rb.rpc('my_rep_data');
    if(r.error)throw r.error;if(!r.data)throw Error('Нет доступа');return r.data;
  }
  const updates=A.watchUpdates({client:rb,scope:()=>rb.session?(rb.session.info()?.actor||rb.session.current?.profile?.id):(token||'rep-session'),blocked,read:loadFresh,apply:next=>{
    const y=window.scrollY;data=next;
    orders=(data.orders||[]).map(o=>({...o,view:A.orderView(o)}));payouts=data.payouts||[];
    docs=(data.docs||[]).map(d=>({...d,date:d.at.slice(0,10),view:d.kind==='in'?(Number(d.open)>0?{label:'Не оплачено',c:'orange'}:{label:'Оплачено',c:'green'}):d.kind==='pay'?{label:'Оплата',c:'green'}:d.kind==='ret'?{label:'Возврат',c:'orange'}:{label:'Прочее',c:'gray'}}));
    actBase=data.debt!=null?Number(data.debt)-docs.reduce((a,d)=>a+Number(d.inc||0)-Number(d.dec||0),0):0;
    document.getElementById('nav-title').textContent=data.rep.full_name;document.title=data.rep.full_name;
    page.querySelector('.large-title').textContent=data.rep.full_name;
    page.querySelector('.subtitle').textContent=[data.shop?`Магазин «${data.shop}»`:'',data.rep.company].filter(Boolean).join(' · ')||'Торговый представитель';
    $('seg').innerHTML=[['orders','Заказы',orders.length],['payouts','Выплаты',payouts.length],['docs','Накладные',docs.length]].map(([key,title,n])=>`<button data-t="${key}" class="${st.tab===key?'on':''}">${title} · ${n}</button>`).join('');
    render();window.scrollTo(0,y);
  }});
  A.pullToRefresh(()=>updates.tick(true));

})();
