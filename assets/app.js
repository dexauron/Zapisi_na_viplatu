// Приложение сотрудников магазина и администратора
(async function () {
  const A = window.App;
  const sb = A.sb;
  const appScript = document.currentScript?.src || new URL('assets/app.js', document.baseURI).href;
  // Старая HTML-оболочка из кэша ещё не знает новых файлов. Загружаем их
  // с версией текущего app.js до запуска экранов и восстановления очереди.
  if (!window.RecordRepository || !window.RecordService || !window.LocalCopyRepository || !window.LocalCopyService) {
    const source = new URL(appScript);
    try {
      await Promise.all([['./repositories/records.js', 'RecordRepository'], ['./services/records.js', 'RecordService'], ['./repositories/local-copy.js', 'LocalCopyRepository'], ['./services/local-copy.js', 'LocalCopyService']]
        .filter(([, name]) => !window[name]).map(([filename]) => new Promise((resolve, reject) => {
          const script = document.createElement('script'), url = new URL(filename, source);
          url.search = source.search; script.src = url.href;
          script.onload = resolve; script.onerror = reject; document.head.append(script);
        })));
      if (!window.RecordRepository || !window.RecordService || !window.LocalCopyRepository || !window.LocalCopyService) throw new Error('UI_MODULE_MISSING');
    } catch {
      const message = 'Не удалось загрузить обновление. Проверьте связь и обновите страницу.';
      document.getElementById('boot')?.classList.add('hidden');
      const error = document.getElementById('boot-error');
      if (error) { error.hidden = false; error.querySelector('p').textContent = message; }
      else A.toast(message, true);
      return;
    }
  }
  const $ = (id) => document.getElementById(id);
  const E = A.esc;
  const STAFF_DOMAIN = 'staff.zapisi.app', REP_DOMAIN = 'rep.zapisi.app';

  const st = {
    me: null, tab: 'payouts', back: 'today', cal: null,
    reps: [], stores: [], orders: [], payouts: [], access: [], repUsers: [], staff: [],
    seg: { today: 'today', orders: 'wait', payouts: 'to_pay', dir: 'reps' }, q: { orders: '', payouts: '', dir: '' },
  };
  const isAdmin = () => st.me?.role === 'admin';

  const SVG = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  const TABS = [
    { id: 'today', label: 'Сегодня', icon: SVG('M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2ZM5 9v10h14V9H5Zm2 2h4v4H7v-4Z') },
    { id: 'orders', label: 'Заказы', icon: SVG('M7 4h10l1 3h3v2h-1.3l-1.6 10.2A2 2 0 0 1 16.1 21H7.9a2 2 0 0 1-2-1.8L4.3 9H3V7h3l1-3Zm-.7 5 1.6 10h8.2l1.6-10H6.3ZM8.4 6l-.3 1h7.8l-.3-1H8.4Z') },
    { id: 'payouts', label: 'Выплаты', admin: true, icon: SVG('M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm1 2v8h16V8H4Zm8 1.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM6 10h2v4H6v-4Zm10 0h2v4h-2v-4Z') },
    { id: 'sum', label: '1С', admin: true, icon: SVG('M4 20V10h3v10H4Zm6.5 0V4h3v16h-3ZM17 20v-7h3v7h-3Z') },
    { id: 'dir', label: 'Представители', icon: SVG('M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-7 14c0-3.3 3.1-5 7-5s7 1.7 7 5v1H2v-1Zm2.2-1h9.6c-.5-1.3-2.3-2-4.8-2s-4.3.7-4.8 2ZM16.5 5a3.5 3.5 0 0 1 0 7v-2a1.5 1.5 0 0 0 0-3V5Zm1.3 10c2.5.4 4.2 1.8 4.2 4v2h-3v-2c0-1.3-.6-2.4-1.2-3.1V15Z') },
    // «Ещё» внизу не показывается: его открывает кнопка с тремя чёрточками справа вверху
    { id: 'more', label: 'Ещё', top: true },
  ];

  // ---------- общие помощники ----------
  const fail = (error) => { if (error) A.toast(humanError(error), true); return !!error; };
  function humanError(e) {
    if(/^(?:IMPORT_|LOCAL_READ_)/.test(e?.code||'')&&window.SverkaGitClient)return window.SverkaGitClient.human(e).message;
    const m = e?.message || String(e);
    if (/foreign key|violates foreign/i.test(m)) return 'Нельзя удалить: есть связанные записи';
    if (/duplicate key/i.test(m)) return 'Такая запись уже есть';
    if (/Invalid login/i.test(m)) return 'Неверный логин или пароль';
    if (/banned/i.test(m)) return 'Учётная запись отключена';
    if (/row-level security/i.test(m)) return 'Недостаточно прав';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Нет связи с сервером';
    if (/expected_date/i.test(m)) return 'Дата прихода раньше даты заказа';
    return m;
  }
  const parseAmount = (v) => {
    const value = String(v).trim().replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return NaN;
    const amount = Number(value);
    return amount <= 9999999999.99 ? amount : NaN;
  };
  let repIndexSource,repIndexSize=-1,repIndex=new Map();
  const repById = (id) => {
    if(repIndexSource!==st.reps||repIndexSize!==st.reps.length){repIndexSource=st.reps;repIndexSize=st.reps.length;repIndex=new Map(st.reps.map(r=>[r.id,r]));}
    return repIndex.get(id);
  };
  const storeById = (id) => st.stores.find((s) => s.id === id);
  const coKey = (c) => String(c || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s.,«»"']+/g, '');
  const repLabel = (r) => (r ? r.full_name + (r.company ? ` · ${r.company}` : '') : '—');
  const staffName = (id) => st.staff.find((s) => s.user_id === id)?.full_name;
  const sortRu = (arr, key) => arr.sort((a, b) => String(a[key]).localeCompare(String(b[key]), 'ru'));
  const field = (label, inner, cls = '') => `<label class="field ${cls}"><span>${E(label)}</span>${inner}</label>`;
  const opts = (items, label, sel) => items.map((i) => `<option value="${i.id}" ${i.id === sel ? 'selected' : ''}>${E(label(i))}</option>`).join('');
  const info = (rows) => `<div class="list">${rows.filter(([, v]) => v != null && v !== '').map(([k, v]) =>
    `<div class="cell static"><div class="main">${E(k)}</div><div class="value" style="text-align:right;white-space:normal;max-width:62%">${E(v)}</div></div>`).join('')}</div>`;
  const btn = (id, label, cls = 'plain') => `<button class="btn ${cls}" data-act="${id}" type="button">${E(label)}</button>`;
  const onActs = (api, map) => api.body.addEventListener('click', (e) => { const a = e.target.closest('[data-act]')?.dataset.act; if (a && map[a]) map[a](); });
  async function confirmAct(text) { return window.confirm(text); }

  // ---------- вход ----------
  const invalidCredentials = (e) => e?.code === 'invalid_credentials' || /Invalid login/i.test(e?.message);
  const notFound = (e, status) => status === 404 || e?.status === 404 || /\b404\b|^not found\b/i.test(e?.message);
  function signInError(e) {
    if (invalidCredentials(e)) return 'Неверный логин или пароль';
    if (e?.code === 'user_banned' || /banned/i.test(e?.message)) return 'Учётная запись отключена';
    if (notFound(e)) return 'Сервер входа вернул ошибку 404. Сообщите администратору.';
    if (isNetErr(e)) return 'Нет связи с сервером входа. Проверьте подключение и повторите попытку.';
    if (e?.name === 'AuthUnknownError') return 'Сервер входа вернул неожиданный ответ. Сообщите администратору.';
    const status = Number.isInteger(e?.status) ? ` (HTTP ${e.status})` : '';
    return `Не удалось войти${status}. Повторите попытку или обратитесь к администратору.`;
  }
  function setLoginError(message) {
    const notice = $('login-error');
    notice.textContent = message;
    notice.hidden = !message;
  }
  function setLoginProgress(message) {
    const notice = $('login-progress');
    notice.textContent = message;
    notice.hidden = !message;
  }
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = $('l-user').value.trim().toLowerCase();
    const email = u.includes('@') ? u : `${u}@${STAFF_DOMAIN}`;
    const b = e.target.querySelector('button');
    if (b.disabled) return;
    b.disabled = true;
    setLoginError('');
    setLoginProgress('Проверяем логин и пароль…');
    const password = $('l-pass').value;
    try {
      let { error } = await sb.auth.signInWithPassword({ email, password });
      // Логин представителя открывает его кабинет на главной странице.
      if (error && invalidCredentials(error) && !u.includes('@')) {
        ({ error } = await sb.auth.signInWithPassword({ email: `${u}@${REP_DOMAIN}`, password }));
        if (!error) return location.replace('index.html');
      }
      if (error) return setLoginError(signInError(error));
      $('l-pass').value = '';
      setLoginProgress('Загружаем рабочие данные…');
      await boot();
    } catch (error) {
      setLoginError(signInError(error));
    } finally {
      b.disabled = false;
      setLoginProgress('');
    }
  });

  function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('network timeout')), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
  let bootWork = null, bootGeneration = 0, accountGeneration = 0;
  function boot() {
    if (bootWork && bootGeneration === accountGeneration) return bootWork;
    const work = bootSession(); bootWork = work; bootGeneration = accountGeneration;
    $('boot').dataset.loading = 'true';
    work.finally(() => { if (bootWork === work) { bootWork = null; delete $('boot').dataset.loading; } }).catch(() => {});
    return work;
  }
  async function bootSession() {
    $('boot-error').hidden = true;
    $('boot').classList.remove('hidden');
    const remembered = storedAccount();
    useAccount(remembered);
    const generation = accountGeneration;
    if (!navigator.onLine) {
      if (await cacheLoad()) { st.cacheStale = true; applyQueue(); showApp(); return; }
      if (remembered) return showRememberedConnectionError();
      return showLogin('Нет сети. Подключитесь к интернету, чтобы войти.');
    }

    // Медленный ответ ещё не означает обрыв связи. Продолжаем тот же запрос,
    // а свою прежнюю копию показываем с пометкой до окончания проверки входа.
    let checkingSession = true;
    const slow = setTimeout(async () => {
      if (generation !== accountGeneration) return;
      const available = remembered && await cacheLoad(() => checkingSession && generation === accountGeneration);
      if (!checkingSession || generation !== accountGeneration) return;
      if (available) { st.cacheStale = true; applyQueue(); showApp(); }
      else showBootWaiting();
    }, 6000);
    let session, sessionError;
    try {
      const result = await sb.auth.getSession();
      session = result.data.session;
      sessionError = result.error;
    } catch (error) { sessionError = error; }
    finally { checkingSession = false; clearTimeout(slow); }
    if (generation !== accountGeneration) return;
    if (!session) {
      if (sessionError && remembered && remembered === storedAccount() && isNetErr(sessionError)) {
        useAccount(remembered);
        if (await cacheLoad()) { st.cacheStale = true; applyQueue(); showApp(); return; }
        return showRememberedConnectionError();
      }
      useAccount(null);
      return showLogin(sessionError ? signInError(sessionError) : '');
    }
    try {
      useAccount(session.user.id);
      // Только после проверки своей сессии: быстрый показ собственного кэша, обновление в фоне.
      if (await cacheLoad()) { st.cacheStale = true; applyQueue(); showApp(); refresh(true); return; }
      if (!(await loadAll())) return;
      lastLoad = Date.now();
      showApp();
      if (queue.length && navigator.onLine) refresh(true);
    } catch {
      showLogin('Не удалось открыть «Сверку». Обновите страницу и повторите попытку.');
    }
  }
  function storedAccount() {
    try { return JSON.parse(localStorage.getItem(sb.auth.storageKey))?.user?.id || null; } catch { return null; }
  }
  function showApp() {
    if (!isAdmin() && (st.tab === 'payouts' || st.tab === 'sum')) st.tab = 'today';
    $('boot-error').hidden = true;
    $('boot').classList.add('hidden');
    ['nav', 'page', 'tabbar'].forEach((id) => $(id).classList.remove('hidden'));
    document.body.classList.add('app-on');
    $('login').classList.add('hidden');
    renderTabs(); render(); offlineBar();
    if(window.APP_CONFIG.GITHUB_PREVIEW)sb.status('');
  }
  function showLogin(message = '') {
    $('boot-error').hidden = true;
    $('boot').classList.add('hidden');
    ['nav', 'page', 'tabbar'].forEach((id) => $(id).classList.add('hidden'));
    document.body.classList.remove('app-on');
    setLoginError(message);
    $('login').classList.remove('hidden');
  }
  function showRememberedConnectionError() {
    $('boot').classList.add('hidden');
    $('login').classList.add('hidden');
    const box = $('boot-error');
    box.dataset.phase = 'connection';
    box.querySelector('h1').textContent = 'Вход сохранён';
    box.querySelector('p').textContent = 'Не удалось восстановить связь. Программа повторит загрузку автоматически, вход сохранён.';
    connectionAction(box);
    box.hidden = false;
  }
  function showBootWaiting() {
    $('boot').classList.add('hidden');
    const box = $('boot-error');
    box.dataset.phase = 'waiting';
    box.querySelector('h1').textContent = 'Загружаем данные…';
    box.querySelector('p').textContent = 'Ответ ещё ожидается. Программа продолжает проверять вход и загружать данные. Подождите или проверьте связь.';
    connectionAction(box); box.hidden = false;
  }
  function connectionAction(box) {
    if (box.querySelector('[data-boot-netcheck]')) return;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn plain'; button.dataset.bootNetcheck = '';
    button.textContent = 'Проверить связь'; button.onclick = netCheck; box.append(button);
  }

  // Все данные одним запросом (RPC app_bootstrap). true — данные есть (с сервера или из кэша)
  async function loadAll() {
    const owner = accountId;
    if (!owner) return false;
    if (!navigator.onLine && await cacheLoad()) { st.cacheStale = true; applyQueue(); offlineBar(); return true; }
    // Старая запись не должна удерживать получение уже доступных свежих данных.
    if (st.me && navigator.onLine) flush().catch(error => { if (window.document && owner === accountId) A.toast(humanError(error), true); });
    if (owner !== accountId) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let r;
    try { r = await sb.rpc('app_bootstrap').abortSignal(controller.signal); }
    catch (e) { r = { error: e }; }
    finally { clearTimeout(timer); }
    if (owner !== accountId) return false;
    if (r.error) {
      if (isNetErr(r.error)) {
        if (await cacheLoad()) { st.cacheStale = true; applyQueue(); offlineBar(); return true; }
        if (!st.me) { showRememberedConnectionError(); return false; }
        // Уже показанные данные остаются доступными и без записанного кэша.
        // Временный HTTP 401 GitHub не означает отзыв учётной записи магазина.
        st.cacheStale = true; offlineBar(); return true;
      }
      if (r.status === 401 || ['PGRST301', 'PGRST302', 'PGRST303'].includes(r.error.code)) { await signOutClean('Сессия истекла — войдите снова'); return false; }
      if (!st.me) {
        const details = notFound(r.error, r.status) ? ' (HTTP 404)' : '';
        showLogin(`Вход выполнен, но сервер не загрузил рабочие данные${details}. Обновите страницу, чтобы повторить загрузку.`);
        return false;
      }
      // Ошибка сервера не равна свежему ответу: сохранить экран, но отметить
      // его устаревшим и дать наблюдателю повторить чтение.
      st.cacheStale = true; offlineBar(); fail(r.error); return false;
    }
    const d = r.data || {};
    if (d.me?.user_id !== owner || !d.me.active) {
      const { data: { session } } = await withTimeout(sb.auth.getSession(), 6000);
      if (!d.me && session?.user?.email?.endsWith('@' + REP_DOMAIN)) { location.replace('index.html'); return false; }
      await signOutClean('Нет доступа: учётная запись не активна'); return false;
    }
    st.me = d.me; st.cacheStale = false; st.workspace = d.github?.workspace || {}; st.lastSync = new Date().toISOString();
    resetRange(); invoiceSearchCache.clear();
    st.reps = sortRu(d.reps || [], 'full_name'); st.stores = sortRu(d.stores || [], 'name');
    st.orders = d.orders || []; st.staff = sortRu(d.staff || [], 'full_name');
    st.payouts = d.payouts || []; st.access = d.access || []; st.repUsers = d.rep_users || [];
    st.unrec = d.unrec || null; st.open1c = d.open1c || null; st.dbMb = d.db_mb ?? null;
    await loadWorkbenchPreferences(); if(sb.optimisticWrites){const writes=await sb.optimisticWrites();if(owner!==accountId)return false;for(const w of writes)applyLocal(w,true);} applyQueue(); cacheSave(); offlineBar();
    return true;
  }
  async function signOutClean(msg) {
    const owner = accountId;
    if (owner) await localCopy.remove('copy', owner).catch(() => {});
    useAccount(null);
    await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    showLogin(msg);
  }
  const ordView = (o) => A.orderView({ status: o.status, expected: o.expected_date });

  // ---------- оболочка ----------
  function renderTabs() {
    // Закэшированная прежняя HTML-оболочка может ещё не содержать новый блок профиля.
    const profileName = $('profile-name'), profileRole = $('profile-role');
    if (profileName) profileName.textContent = st.me?.full_name || 'Мой профиль';
    if (profileRole) profileRole.textContent = isAdmin() ? 'Администратор' : 'Сотрудник';
    $('tabs').innerHTML = TABS.filter((t) => !t.top && (!t.admin || isAdmin())).map((t) =>
      `<button type="button" data-tab="${t.id}" ${st.tab === t.id ? 'aria-current="page"' : ''} ${t.id === 'dir' ? 'aria-label="Представители"' : ''} class="${st.tab === t.id ? 'on' : ''}">${t.icon}<span>${t.id === 'dir' ? '<span class="tab-long">Представители</span><span class="tab-short" aria-hidden="true">Торговые</span>' : t.label}</span>${t.id === 'today' && badgeCount() ? `<em class="tab-badge">${badgeCount()}</em>` : ''}</button>`).join('');
    const n = badgeCount();
    try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* значок на иконке поддерживается не везде */ }
  }
  function openTab(t) {
    st.scroll ||= {}; st.scroll[st.tab] = window.scrollY; st.tab = t; render(); window.scrollTo(0, st.scroll[t] || 0); saveWorkbenchPreferences();
    $('page').classList.remove('enter'); void $('page').offsetWidth; $('page').classList.add('enter');
  }
  $('tabs').addEventListener('click', (e) => {
    const t = e.target.closest('button')?.dataset.tab; if (!t) return;
    if (t === st.tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    A.haptic(); openTab(t);
  });
  // Профиль открывает «Ещё», слева появляется «Назад» на прежнюю вкладку
  $('nav-more').addEventListener('click', () => { if (st.tab === 'more') return; A.haptic(); st.back = st.tab; openTab('more'); });
  $('sidebar-profile')?.addEventListener('click', () => $('nav-more').click());
  $('nav-left').addEventListener('click', () => { if (st.tab !== 'more') return; A.haptic(); openTab(st.back || 'today'); });
  A.navScroll($('nav'));
  function createForTab() {
    if (st.tab === 'orders' || st.tab === 'today') orderForm(null, st.tab === 'today' && st.seg.today === 'cal' && st.cal?.day > A.today() ? { expected_date: st.cal.day } : {});
    else if (st.tab === 'payouts') payoutForm();
    else if (st.tab === 'dir') repForm();
  }

  function render() {
    const t = TABS.find((x) => x.id === st.tab);
    $('nav-title').textContent = t.label;
    $('page').dataset.view = st.tab;
    $('nav-more').style.visibility = st.tab === 'more' ? 'hidden' : 'visible';
    $('nav-left').textContent = st.tab === 'more' ? '\u2039 Назад' : '';
    $('nav-left').classList.toggle('hidden', st.tab !== 'more');
    ({ today: renderToday, orders: renderOrders, payouts: renderPayouts, sum: renderSummary, dir: renderDir, more: renderMore })[st.tab]();
    renderTabs();
  }
  // Каркас вкладки: заголовок, сегменты, поиск; список перерисовывается отдельно, чтобы поиск не терял фокус
  let workbenchMenuTools = null;
  function frame(title, segs, segKey, searchPh) {
    workbenchMenuTools = null;
    const createLabel = { orders: 'Новый заказ', payouts: 'Записать выплату', dir: 'Добавить представителя' }[st.tab]
      || (st.tab === 'today' && st.seg.today === 'cal' ? 'Новый заказ' : '');
    const description = { today: A.fmtDate(A.today()), orders: 'Поставки и ожидаемые визиты', payouts: 'Накладные и передача денег', dir: 'Торговые представители и их компании', sum: 'Документы и взаиморасчёты' }[st.tab];
    $('page').innerHTML = `<div class="view-head"><div><h1 class="large-title">${E(title)}</h1>${description ? `<div class="subtitle">${E(description)}</div>` : ''}</div>
      <div class="heading-actions">${createLabel ? `<button class="btn blue view-create" type="button" id="view-create" aria-label="${E(createLabel)}"><span aria-hidden="true">＋</span><span class="create-label">${E(createLabel)}</span></button>` : ''}${segKey === 'payouts' ? '<button class="context-button" id="payout-menu" type="button" aria-label="Действия с выплатами" title="Действия с выплатами">⋯</button>' : ''}</div></div>
      ${segs ? `<div class="segmented" id="seg">${segs.map(([k, l]) => `<button data-k="${k}" class="${st.seg[segKey] === k ? 'on' : ''}">${E(l)}</button>`).join('')}</div>` : ''}
      ${segKey === 'payouts' ? '<div id="payout-tabs"></div>' : ''}
      ${searchPh ? A.searchBox('q', searchPh) : ''}<div id="body"></div>`;
    if (segs) $('seg').addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.k; if (k) { st.seg[segKey] = k; render(); } });
    if (searchPh) { $('q').value = st.q[segKey] || ''; $('q').parentElement.querySelector('.clear').classList.toggle('hidden', !$('q').value);
      A.bindSearch($('q'), () => {
        const next = $('q').value;
        if (next.trim() && !(st.q[segKey] || '').trim() && ['orders', 'payouts'].includes(segKey)) st.seg[segKey] = 'all';
        st.q[segKey] = next; render.body();
      }); }
    $('view-create')?.addEventListener('click', createForTab);
    $('payout-menu')?.addEventListener('click', payoutOptions);
    mountWorkbenchViews(segKey); saveWorkbenchPreferences();
  }
  const setBody = (html) => { $('body').innerHTML = html; saveWorkbenchPreferences(); };
  // Периоды по умолчанию: заказы — неделя, выплаты — месяц, 1С — месяц, история — неделя
  st.per = { orders: A.period('week'), payouts: A.period('month'), one: A.period('month'), hist: A.period('week') };
  // При старте загружены последние 90 дней. Давний период (или поиск по всем датам) — дозагрузить с сервера и перерисовать
  const HISTORY_START = '0001-01-01';
  let loadedFrom = A.addDays(A.today(), -90), loadingFrom = null, rangeEpoch = 0, rangeFailed = false;
  async function withRange(p) {
    const r = A.periodRange(p), from = r ? r.from : HISTORY_START;
    if (from >= loadedFrom || !navigator.onLine || (loadingFrom && loadingFrom <= from)) return;
    const owner = accountId, epoch = rangeEpoch, before = loadedFrom;
    loadingFrom = from; rangeFailed = false; updateSearchScope();
    try {
      const page = async (table, col) => {
        const out = [];
        for (let i = 0; ; i += 1000) {
          const { data, error } = await sb.from(table).select('*').gte(col, from).lt(col, before).order(col).order('id').range(i, i + 999);
          if (error) throw error; out.push(...data); if (data.length < 1000) return out;
        }
      };
      const [o, p2] = await Promise.all([page('orders', 'order_date'), isAdmin() ? page('payouts', 'payout_date') : []]);
      if (owner !== accountId || epoch !== rangeEpoch) return;
      mergeRows(st.orders, o); mergeRows(st.payouts, p2); loadedFrom = from < loadedFrom ? from : loadedFrom;
      cacheSave(); rerender();
    } catch (e) { if (owner === accountId && epoch === rangeEpoch) { rangeFailed = true; if (!isNetErr(e)) A.toast(humanError(e), true); } }
    finally { if (epoch === rangeEpoch && loadingFrom === from) { loadingFrom = null; updateSearchScope(); } }
  }
  function resetRange(from = A.addDays(A.today(), -90)) { rangeEpoch++; loadedFrom = from; loadingFrom = null; rangeFailed = false; }
  const searchScope = () => !navigator.onLine ? 'Сохранённые данные · без сети' : rangeFailed
    ? 'Архив не загружен <button type="button" class="text-btn" data-history-retry>Повторить</button>'
    : loadingFrom ? 'Проверяем прошлые записи…' : loadedFrom > HISTORY_START ? 'Сохранённые записи' : 'По всем датам';
  const updateSearchScope = () => $('page').querySelectorAll('[data-search-scope]').forEach(el => { el.innerHTML = searchScope(); });
  const searchSummary = (count) => `<div class="search-summary" role="status"><span>Найдено: <b data-search-count>${count}</b></span><span data-search-scope>${searchScope()}</span></div>`;
  $('page').addEventListener('click', e => { if (e.target.closest('[data-history-retry]')) withRange(A.period('all')); });
  // Значение плитки итогов: ноль — прочерком, чтобы глаз цеплялся за непустое
  const statV = (sum) => (Number(sum) ? `<div class="v">${A.fmtMoney(sum)}</div>` : '<div class="v none">—</div>');

  // Внутри группы: ИП/компания, у которой здесь 2+ строки, — заголовок ветки и вложенные строки (по алфавиту).
  // cell(x, child) рисует строку; заголовок ветки сворачивается нажатием.
  function treeList(items, cell, keepOrder = false) {
    const nodes = new Map();
    for (const x of items) {
      const r = repById(x.rep_id), k = r?.company ? 'c:' + coKey(r.company) : 'r:' + (x.rep_id || x.id);
      if (!nodes.has(k)) nodes.set(k, { co: r?.company || null, name: r?.company || r?.full_name || '', items: [] });
      nodes.get(k).items.push(x);
    }
    const flat = [];
    for (const n of nodes.values()) {
      if (n.co && n.items.length >= 2) flat.push(n);
      else for (const x of n.items) flat.push({ name: repById(x.rep_id)?.full_name || '', items: [x] });
    }
    if (!keepOrder) flat.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    return flat.map((n) => (n.co && n.items.length >= 2
      ? `<div class="tgrp"><button type="button" class="cell co-h"><div class="avatar co-ic">${E(A.initials(n.co.replace(/^(ИП|ООО|ОАО|ЗАО|ТД)\s+/i, '')))}</div>
          <div class="main"><div class="t"><b>${E(n.co)}</b></div><div class="s">${new Set(n.items.map((x) => x.rep_id)).size} торг. · ${n.items.length} шт.</div></div>
          <div class="r"><div class="amt">${A.fmtMoney(A.sum(n.items))}</div></div><span class="chev">›</span></button>${n.items.map((x) => cell(x, true)).join('')}</div>`
      : cell(n.items[0], false))).join('');
  }
  // Секции по датам (сегодня → будущие → прошедшие) с деревом ИП в каждой; перед прошедшими — разделитель
  function dateSections(rows, dateOf, cell, opt = {}) {
    let html = '', sep = false;
    for (const g of A.dayGroups(rows, dateOf)) {
      if (g.past && !sep && opt.pastLabel !== false) { html += `<div class="past-sep"><span>${E(opt.pastLabel || 'Прошедшие')}</span></div>`; sep = true; }
      const title = (opt.title ? opt.title(g) : null) || g.title;
      html += `<div class="section-h ${g.past && opt.pastRed ? 'red' : ''} ${g.today ? 'today' : ''}"><span>${E(title)} · ${g.items.length}</span><span>${A.fmtMoney(A.sum(g.items))}</span></div>
        <div class="list">${treeList(g.items, cell)}</div>`;
    }
    return html;
  }

  // =====================================================================
  // ЗАКАЗЫ
  // =====================================================================
  function renderOrders() {
    if (!['wait', 'delivered', 'all'].includes(st.seg.orders)) st.seg.orders = 'wait';
    frame('Заказы', null, 'orders', 'ФИО, ИП, № или сумма');
    render.body = renderOrdersBody; renderOrdersBody(); withRange(st.q.orders?.trim()?A.period('all'):st.per.orders);
  }
  function orderFields(o) {
    const r = repById(o.rep_id), s = storeById(o.store_id);
    return { names: [r?.full_name], companies: [r?.company], numbers: [o.order_no], amounts: [o.amount, o.actual_amount],
      text: [s?.name, o.comment, staffName(o.created_by)], dates: [o.order_date, A.fmtDate(o.order_date)] };
  }
  function payoutFields(p) {
    const r = repById(p.rep_id);
    return { names: [r?.full_name], companies: [r?.company], numbers: [p.invoice_no], amounts: [p.amount],
      text: [p.basis, p.comment, storeById(p.store_id)?.name, A.payView(p.status).label], dates: [p.payout_date, A.fmtDate(p.payout_date)] };
  }
  function renderOrdersBody() {
    const seg = st.seg.orders, t = A.today(), q = (st.q.orders || '').trim(), P = st.per.orders, r = A.periodRange(P);
    // в выбранном периоде; ожидаемые с прошедшей датой и без даты видны всегда. Поиск — по всем датам
    const inView = (o) => !!q || !r || (o.status === 'ordered' ? !o.expected_date || o.expected_date < t || A.inPeriod(P, o.expected_date)
      : A.inPeriod(P, o.status === 'delivered' ? A.isoDay(o.delivered_at) || o.order_date : o.order_date));
    const view = st.orders.filter(inView);
    const matched = A.rank(q, view, orderFields);
    const waitAll = matched.filter((o) => o.status === 'ordered'), deliv = matched.filter((o) => o.status === 'delivered');
    // плитки итогов — они же фильтр; повторное нажатие — все заказы периода
    let rows = matched.filter(o => matchesWorkbenchFilter(o, 'orders'));
    let html = (q ? searchSummary(matched.length) : A.periodBar(P)) + `<div class="stats">
      <button class="stat ${seg === 'wait' ? 'on' : ''}" data-oseg="wait"><div class="k"><span class="dot" style="background:var(--blue)"></span>Ожидается · ${waitAll.length}</div>${statV(A.sum(waitAll))}</button>
      <button class="stat ${seg === 'delivered' ? 'on' : ''}" data-oseg="delivered"><div class="k"><span class="dot" style="background:var(--green)"></span>Пришли · ${deliv.length}</div>${statV(A.sum(deliv))}</button></div>
      ${seg !== 'all' ? `<button class="chip filter-chip" type="button" data-oseg="${seg}">${seg === 'wait' ? 'Только ожидаемые' : 'Только пришедшие'} ✕</button>` : ''}`;
    if (seg === 'wait') {
      rows = rows.filter((o) => o.status === 'ordered');
      if (!q) rows.sort((a, b) => (a.expected_date || '9999').localeCompare(b.expected_date || '9999'));
      html += q ? `<div class="list search-results">${rows.map(o => orderCell(o)).join('')}</div>` : dateSections(rows, (o) => o.expected_date, orderCell, { pastLabel: 'Просрочено', pastRed: true,
        title: (g) => (g.key === 'none' ? 'Без даты прихода' : null) });
    } else {
      if (seg === 'delivered') rows = rows.filter((o) => o.status === 'delivered');
      const dateOf = seg === 'delivered' ? (o) => A.isoDay(o.delivered_at) || o.order_date : (o) => o.order_date;
      html += q ? `<div class="list search-results">${rows.map(o => orderCell(o)).join('')}</div>` : dateSections(rows, dateOf, orderCell, { pastLabel: seg === 'delivered' ? false : 'Прошедшие' });
    }
    if (!rows.length) html += A.emptyState(q ? 'Ничего не найдено' : seg === 'wait' ? 'Нет ожидаемых заказов' : 'Заказов за период нет',
      q ? 'Проверьте ФИО, ИП, номер или сумму' : 'Выберите другой период или нажмите «Новый заказ»');
    setBody(html);
    A.bindPeriod($('body'), () => st.per.orders, (np) => { st.per.orders = np; renderOrdersBody(); withRange(np); });
    if (q) withRange(A.period('all'));
    $('body').querySelectorAll('[data-oseg]').forEach((b) => b.addEventListener('click', () => {
      A.haptic(); st.seg.orders = st.seg.orders === b.dataset.oseg ? 'all' : b.dataset.oseg; renderOrdersBody();
    }));
    $('body').querySelectorAll('.cell[data-id]').forEach((c) => c.addEventListener('click', () => orderDetail(c.dataset.id)));
    mountWorkbenchTable('orders', rows);
  }
  // «пришло 4 870 ₽ (−130 ₽)» — сумма приходной накладной из 1С рядом с заказанной
  function actualNote(o) {
    if (o.actual_amount == null) return '';
    const d = A.toCents(o.actual_amount) - A.toCents(o.amount);
    return `пришло ${A.fmtMoney(o.actual_amount)}${d ? ` (${d > 0 ? '+' : '−'}${A.fmtMoney(Math.abs(d) / 100)})` : ''}`;
  }
  function orderCell(o, child = false) {
    const r = repById(o.rep_id), v = ordView(o);
    const when = [o.order_no && '№ ' + o.order_no, A.orderWhen({ status: o.status, expected: o.expected_date, delivered_at: o.delivered_at }), actualNote(o), child ? '' : r?.company].filter(Boolean).join(' · ');
    const q = st.q[st.tab] || '';
    return `<button class="cell ${child === true ? 'child' : ''}" data-id="${o.id}"><div class="main"><div class="t"><b>${A.mark(r?.full_name || '—', q)}</b></div>
      <div class="s">${o._pending ? '<span class="pending">● синхронизируется</span> ' : ''}${E(when)}</div></div><div class="r"><div class="amt">${A.fmtMoney(o.amount)}</div>${A.pill(v)}</div></button>`;
  }

  function orderDetail(id) {
    const o = st.orders.find((x) => x.id === id); if (!o) return;
    const r = repById(o.rep_id), s = storeById(o.store_id), v = ordView(o);
    const acts = [];
    if (o.status === 'ordered') acts.push(btn('arrived', 'Отметить: пришёл', 'green'));
    if (o.status === 'ordered' && o.expected_date >= A.today()) acts.push(btn('remind', 'Напомнить в календаре'));
    acts.push(btn('edit', 'Изменить'));
    if (o.status === 'ordered') acts.push(btn('cancel', 'Отменить заказ', 'red'));
    else acts.push(btn('reopen', 'Вернуть в «Ожидается»'));
    if (isAdmin()) acts.push(btn('delete', 'Удалить', 'red'));
    const api = A.sheet({ record: {entity:'orders',id}, title: 'Заказ', left: 'Закрыть', body: `
      <div class="hero"><div class="amount">${A.fmtMoney(o.amount)}</div><div class="who">${E(repLabel(r))}</div>${A.pill(v)}</div>
      <div class="section-h"><span>Детали</span></div>
      ${info([['Магазин', s?.name], ['№ заказа', o.order_no], ['Дата заказа', A.fmtDate(o.order_date)],
        ['Ожидаемый приход', o.expected_date ? `${A.fmtDate(o.expected_date)} (${A.relDay(o.expected_date)})` : 'не указан'],
        ['Пришёл', A.fmtDate(o.delivered_at)], ['По накладной 1С', actualNote(o).replace(/^пришло /, '')], ['Комментарий', o.comment]])}
      ${acts.join('')}
      <div class="section-h"><span>История</span></div><div id="hist">${info([['Записал', `${staffName(o.created_by) || '—'}, ${A.fmtDate(o.created_at)}`]])}</div>` });
    loadHistory({ entity_id: id }, api.body.querySelector('#hist'));
    const setStatus = (status, msg) => { api.close(); changeStatus('orders', id, status, msg); };
    onActs(api, {
      arrived: () => setStatus('delivered', 'Отмечено: пришёл'),
      cancel: () => setStatus('cancelled', 'Заказ отменён'),
      reopen: () => setStatus('ordered', 'Заказ снова ожидается'),
      remind: () => ics(`Заказ: ${r?.full_name || ''}`, o.expected_date, `Должен прийти заказ на ${A.fmtMoney(o.amount)}${o.order_no ? ', № ' + o.order_no : ''}.`),
      edit: () => orderForm(o),
      delete: () => { api.close(); deleteWithUndo('orders', id, 'Заказ удалён'); },
    });
  }

  // Подбор ТП/магазина с возможностью создать новый прямо из формы
  const NEW = '__new__';
  const multiStore = () => st.stores.length > 1;
  // Представитель: строка поиска с подсказками, как в поисковике (см. A.rank)
  const repFields = (r) => ({ names: [r.full_name], companies: [r.company], phones: [r.phone] });
  function recentReps(n) {
    const seen = new Set(), out = [];
    const rows = [...st.orders, ...st.payouts].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    for (const x of rows) {
      if (seen.has(x.rep_id)) continue; seen.add(x.rep_id);
      const r = repById(x.rep_id); if (r?.active) out.push(r);
      if (out.length >= n) break;
    }
    return out;
  }
  function repPicker(repId) {
    const r = repById(repId);
    return `<div class="rp">
        <input type="hidden" name="rep_id" value="${E(repId || '')}">
        <button type="button" class="field rp-val ${r ? '' : 'hidden'}"><span>Представитель</span><b>${E(r ? repLabel(r) : '')}</b></button>
        <label class="field rp-q ${r ? 'hidden' : ''}"><span>Представитель</span><input name="rep_q" type="search" placeholder="Имя, фамилия, компания"
          autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>
        <div class="rp-res"></div>
      </div>
      <div class="hidden" data-new="rep">${field('ФИО', '<input name="new_rep_name" placeholder="Иванов Иван">')}${field('Компания', '<input name="new_rep_company" placeholder="необязательно">')}${field('Телефон', '<input name="new_rep_phone" type="tel" placeholder="необязательно">')}</div>`;
  }
  function bindRepPicker(f, onRep = null) {
    const box = f.querySelector('.rp'); if (!box) return;
    const hid = box.querySelector('[name=rep_id]'), val = box.querySelector('.rp-val'), qrow = box.querySelector('.rp-q');
    const inp = qrow.querySelector('input'), res = box.querySelector('.rp-res'), newBox = f.querySelector('[data-new=rep]');
    let prev = hid.value, list = [];
    const draw = () => {
      const q = inp.value.trim();
      const pool = st.reps.filter((r) => r.active);
      list = q ? A.rank(q, pool, repFields).slice(0, 8) : recentReps(6);
      res.innerHTML = (!q && list.length ? '<div class="rp-h">Недавние</div>' : '')
        + list.map((r) => `<button type="button" class="cell rp-item" data-rid="${r.id}"><div class="main">
            <div class="t">${A.mark(r.full_name, q)}</div>${r.company || r.phone ? `<div class="s">${A.mark([r.company, r.phone].filter(Boolean).join(' · '), q)}</div>` : ''}</div></button>`).join('')
        + (q && !list.length ? '<div class="rp-h">Не найдено</div>' : '')
        + `<button type="button" class="cell rp-item rp-new" data-rid="${NEW}"><div class="main"><div class="t">＋ Новый представитель${q ? ` «${E(q)}»` : ''}</div></div></button>`;
      res.classList.remove('hidden');
    };
    const choose = (id) => {
      hid.value = id; res.innerHTML = ''; onRep?.(id);
      newBox.classList.toggle('hidden', id !== NEW);
      if (id === NEW) {
        const n = newBox.querySelector('[name=new_rep_name]');
        if (!n.value) n.value = inp.value.trim().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
        val.querySelector('b').textContent = 'Новый'; qrow.classList.add('hidden'); val.classList.remove('hidden');
        n.focus(); return;
      }
      val.querySelector('b').textContent = repLabel(repById(id));
      qrow.classList.add('hidden'); val.classList.remove('hidden'); A.haptic();
      // дальше — сумма: клавиатура откроется сразу (действие пользователя)
      f.querySelector('[name=amount]')?.focus();
    };
    // повторное открытие: прежний выбор вернётся, если ничего не выбрать
    val.addEventListener('click', () => {
      prev = hid.value; hid.value = ''; newBox.classList.add('hidden'); val.classList.add('hidden'); onRep?.(null); qrow.classList.remove('hidden');
      inp.value = ''; inp.focus(); draw();
    });
    inp.addEventListener('focus', draw);
    let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 60); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (inp.value.trim() && list[0]) choose(list[0].id); } });
    // нажатие на подсказку не должно сначала убирать фокус и прятать список
    for (const ev of ['pointerdown', 'mousedown']) res.addEventListener(ev, (e) => { if (e.target.closest('.rp-item')) e.preventDefault(); });
    res.addEventListener('click', (e) => { const b = e.target.closest('.rp-item'); if (b) choose(b.dataset.rid); });
    inp.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement === inp || inp.value.trim()) return;
      res.innerHTML = '';
      if (prev && repById(prev) && !hid.value) { hid.value = prev; qrow.classList.add('hidden'); val.classList.remove('hidden'); onRep?.(prev); }
    }, 150));
  }
  // Магазин: выбор только если их больше одного; иначе подставляется единственный
  function storePicker(storeId) {
    if (!multiStore()) return `<input type="hidden" name="store_id" value="${storeId || st.stores[0]?.id || ''}">`;
    return `${field('Магазин', `<select name="store_id"><option value="">—</option>${opts(st.stores, (s) => s.name, storeId)}<option value="${NEW}">＋ Новый…</option></select>`)}
      <div class="hidden" data-new="store">${field('Название', '<input name="new_store_name" placeholder="Магазин">')}</div>`;
  }
  function bindPickers(api, onRep = null) {
    const f = api.body; bindRepPicker(f, onRep);
    for (const [sel, key] of [['store_id', 'store']]) {
      f.querySelector(`select[name=${sel}]`)?.addEventListener('change', (e) => {
        const box = f.querySelector(`[data-new=${key}]`); box.classList.toggle('hidden', e.target.value !== NEW);
        if (e.target.value === NEW) box.querySelector('input').focus();
      });
    }
  }
  async function resolvePickers(f) {
    const val = (n) => f.querySelector(`[name=${n}]`)?.value.trim();
    let rep_id = val('rep_id'), store_id = val('store_id') || null;
    if (!rep_id) throw new Error('Выберите представителя');
    if ((rep_id === NEW || store_id === NEW) && !navigator.onLine) throw new Error('Новый представитель или магазин добавляется только при наличии сети');
    if (rep_id === NEW) {
      if (!val('new_rep_name')) throw new Error('Укажите ФИО нового представителя');
      const { data, error } = await sb.from('reps').insert({ full_name: val('new_rep_name'), company: val('new_rep_company') || null, phone: val('new_rep_phone') || null }).select().single();
      if (error) throw error; st.reps.push(data); sortRu(st.reps, 'full_name'); rep_id = data.id;
      if (isAdmin()) { const a = await sb.from('rep_access').select('*').eq('rep_id', data.id).single(); if (a.data) st.access.push(a.data); }
    }
    if (store_id === NEW) {
      if (!val('new_store_name')) throw new Error('Укажите название магазина');
      const { data, error } = await sb.from('stores').insert({ name: val('new_store_name') }).select().single();
      if (error) throw error; st.stores.push(data); sortRu(st.stores, 'name'); store_id = data.id;
    }
    return { rep_id, store_id };
  }

  function orderForm(o = null, preset = {}) {
    const t = A.today();
    const lastStore = o ? o.store_id : (localStorage.getItem('lastStore') || '');
    const api = A.sheet({
      draftKey: 'orders:' + (o?.id || 'new'), title: o ? 'Изменить заказ' : 'Новый заказ', right: { label: o ? 'Сохранить' : 'Добавить', onClick: (api) => save(api) },
      body: `<div class="list" style="margin-top:8px">${repPicker(o?.rep_id || preset.rep_id)}
          ${field('Сумма, ₽', `<input name="amount" inputmode="decimal" placeholder="0,00" value="${o ? String(o.amount).replace('.', ',') : ''}" required>`)}
          ${field('Придёт', `<input name="expected_date" type="date" value="${o ? o.expected_date || '' : preset.expected_date || A.addDays(t, 1)}">`)}
        </div>
        <div class="chips" id="chips">${[['Завтра', 1], ['+2 дня', 2], ['+3 дня', 3], ['Неделя', 7], ['Без даты', null]].map(([l, n]) => `<button type="button" class="chip" data-d="${n}">${l}</button>`).join('')}</div>
        <button class="btn plain" type="button" data-act="more" style="background:none;margin-top:10px;padding:8px">Ещё поля</button>
        <div id="extra" class="hidden"><div class="list">
          ${storePicker(o ? o.store_id : (lastStore && storeById(lastStore) ? lastStore : null))}
          ${field('№ заказа', `<input name="order_no" placeholder="необязательно" value="${E(o?.order_no || '')}">`)}
          ${field('Дата заказа', `<input name="order_date" type="date" value="${o?.order_date || t}" required>`)}
          <label class="field"><textarea name="comment" placeholder="Комментарий: что заказали, условия">${E(o?.comment || '')}</textarea></label>
        </div></div>
        <button class="btn blue" type="button" data-act="save">${o ? 'Сохранить' : 'Записать заказ'}</button>`,
    });
    api.expectedUpdatedAt = o?.updated_at;
    const f = api.body; bindPickers(api);
    const exp = f.querySelector('[name=expected_date]');
    const marks = () => f.querySelectorAll('.chip').forEach((c) => {
      const n = c.dataset.d; const base = f.querySelector('[name=order_date]').value || t;
      c.classList.toggle('on', n === 'null' ? !exp.value : exp.value === A.addDays(base, +n));
    });
    f.querySelector('#chips').addEventListener('click', (e) => {
      const n = e.target.closest('.chip')?.dataset.d; if (n == null) return;
      exp.value = n === 'null' ? '' : A.addDays(f.querySelector('[name=order_date]').value || t, +n); marks();
    });
    exp.addEventListener('change', marks); f.querySelector('[name=order_date]').addEventListener('change', marks); marks();
    const showExtra = () => { f.querySelector('#extra').classList.remove('hidden'); f.querySelector('[data-act=more]').classList.add('hidden'); };
    if (o && (o.order_no || o.comment || o.order_date !== t || multiStore())) showExtra();
    onActs(api, { save: () => save(api), more: showExtra });
    if (!o && !preset.rep_id) setTimeout(() => { const q = f.querySelector('[name=rep_q]'); if (q && !window.matchMedia('(pointer: coarse)').matches) q.focus(); }, 350);

    async function save(api) {
      const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
      const amount = parseAmount(v('amount'));
      if (!(amount > 0)) return A.fieldError(f, 'amount', 'Укажите положительную сумму с точностью до копеек');
      if (v('expected_date') && v('expected_date') < v('order_date')) return A.fieldError(f, 'expected_date', 'Дата прихода раньше даты заказа');
      api.busy(true);
      try {
        const p = await resolvePickers(f);
        const row = { ...p, amount, order_no: v('order_no') || null, order_date: v('order_date'), expected_date: v('expected_date') || null, comment: v('comment') || null };
        const r = await write('orders', o ? 'update' : 'insert', o?.id, row, {expectedUpdatedAt:api.expectedUpdatedAt});
        st.orders.sort((a, b) => b.order_date.localeCompare(a.order_date) || (b.created_at || '').localeCompare(a.created_at || ''));
        if (row.store_id) localStorage.setItem('lastStore', row.store_id);
        api.close(); A.toast(saveNotice(r, o ? 'Сохранено' : 'Заказ записан'));
        if (st.tab === 'orders') render.body(); else render();
      } catch (e) { api.busy(false); if(e.code==='40001'&&e.latest) A.conflictPanel(api,e); else A.toast(humanError(e), true); }
    }
  }

  // =====================================================================
  // ВЫПЛАТЫ (админ)
  // =====================================================================
  function payoutViewRows() {
    const q = (st.q.payouts || '').trim(), P = st.per.payouts, today = A.today(), range = A.periodRange(P);
    const date = p => p.status === 'paid' ? A.isoDay(p.paid_at) || p.payout_date : p.payout_date;
    return A.rank(q, st.payouts.filter(p => q || !range || (p.status !== 'paid' && p.payout_date < today) || A.inPeriod(P, date(p))), payoutFields);
  }
  function payoutOptions() {
    const matched = payoutViewRows(), open = matched.filter(p => p.status !== 'paid'), paid = matched.filter(p => p.status === 'paid');
    const rows = matched.filter(p => (st.seg.payouts === 'all' || (st.seg.payouts === 'to_pay' ? p.status !== 'paid' : p.status === st.seg.payouts)) && matchesWorkbenchFilter(p, 'payouts'));
    const reserved = A.sum(matched.filter(p => p.status === 'reserved').map(p => ({ amount: p.reserved_amount })));
    const api = A.sheet({ title: 'Выплаты — итоги и фильтры', size: 'medium', body: `
      <div class="section-h">Итоги периода и поиска</div>
      ${info([['К выдаче', A.fmtMoney(A.sum(open))], ['В том числе отложено', A.fmtMoney(reserved)], ['Выдано', A.fmtMoney(A.sum(paid))]])}
      <p class="footer-note">Отложенные деньги входят в сумму, ожидающую выдачи.</p>
      <div class="section-h">Период</div>${A.periodBar(st.per.payouts)}
      <button class="btn plain" data-all-payouts>Все статусы</button>
      <button class="btn plain" id="pay-xls" ${rows.length ? '' : 'disabled'}>Выгрузить в Excel · ${rows.length}</button>` });
    const refresh = () => { if (st.tab === 'payouts') renderPayoutsBody(); else saveWorkbenchPreferences(); };
    A.bindPeriod(api.body, () => st.per.payouts, np => { st.per.payouts = np; api.close(); refresh(); withRange(np); });
    api.body.querySelector('[data-all-payouts]').onclick = () => { st.seg.payouts = 'all'; api.close(); refresh(); };
    api.body.querySelector('#pay-xls').onclick = () => A.toExcel(`Выплаты ${st.q.payouts?.trim() ? 'поиск' : A.periodLabel(st.per.payouts)}`,
      ['Дата', 'Поставщик', 'ИП / компания', '№ накладной', 'Сумма', 'Статус', 'Деньги выданы', 'Получил', 'Основание', 'Комментарий', 'Отложено по РКО'],
      rows.map(p => { const r = repById(p.rep_id); return [p.payout_date, r?.full_name || '', r?.company || '', p.invoice_no || '', Number(p.amount), A.payView(p.status).label, A.isoDay(p.paid_at), A.isoDay(p.received_at), p.basis || '', p.comment || '', Number(p.reserved_amount || 0)]; }),
      [11, 28, 24, 14, 12, 11, 11, 11, 20, 24, 16]);
  }
  function renderPayouts() {
    if (!['all', 'to_pay', 'reserved', 'paid'].includes(st.seg.payouts)) st.seg.payouts = 'all';
    frame('Выплаты', null, 'payouts', 'ФИО, ИП, № или сумма');
    render.body = renderPayoutsBody; renderPayoutsBody(); withRange(st.q.payouts?.trim()?A.period('all'):st.per.payouts);
  }
  function renderPayoutsBody() {
    const seg = st.seg.payouts, q0 = (st.q.payouts || '').trim();
    const isPaid = (p) => p.status === 'paid';
    // Каждый статус имеет собственный фильтр; резерв остаётся в активных записях по всем датам.
    const matched = payoutViewRows();
    const rows = matched.filter((p) => (seg === 'all' || (seg === 'to_pay' ? !isPaid(p) : p.status === seg)) && matchesWorkbenchFilter(p, 'payouts'));
    const open = matched.filter((p) => !isPaid(p)), reserved = matched.filter((p) => p.status === 'reserved'), paidM = matched.filter(isPaid);
    $('payout-tabs').innerHTML = `<div class="payout-status-tabs" role="group" aria-label="Статус выплат">${[
      ['to_pay', 'К выдаче', open.length, A.sum(open)], ['reserved', 'Отложено', reserved.length, A.sum(reserved.map(p => ({ amount: p.reserved_amount })))], ['paid', 'Выдано', paidM.length, A.sum(paidM)]
    ].map(([key, label, count, amount]) => `<button class="stat ${seg === key ? 'on' : ''}" type="button" data-seg="${key}" aria-pressed="${seg === key}"><span class="k">${label} <span class="status-count">${count}</span></span><span class="v sr-only">${A.fmtMoney(amount)}</span></button>`).join('')}</div>`;
    let html = q0 ? searchSummary(matched.length) : `<div class="payout-period-note"><span>${E(A.periodLabel(st.per.payouts))}${seg === 'all' ? ' · все статусы' : ''}</span><button class="text-btn" data-payout-options>Итоги и фильтры</button></div>`;
    const q = (st.q.payouts || '').trim();
    if (q) html += '<div id="inv-found"></div>';
    setBody(html);
    $('body').querySelector('[data-payout-options]')?.addEventListener('click', payoutOptions);
    if (q) withRange(A.period('all'));
    $('payout-tabs').querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => {
      A.haptic(); st.seg.payouts = st.seg.payouts === b.dataset.seg ? 'all' : b.dataset.seg; renderPayoutsBody();
    }));
    bindCells($('body')); mountWorkbenchTable('payouts', rows);
    if (q) findInvoices(q, rows.length, matched);
  }
  // В текстовом поиске используется тот же подбор поставщика, что во всех списках.
  // Сервер проверяет номера и суммы по всему архиву, а не только по незакрытым накладным.
  let findSeq = 0, findController = null;
  const invoiceSearchCache = new Map();
  async function findInvoices(q, localCount, localPays = [], limit = 40) {
    const seq = ++findSeq, box = $('inv-found'), parsed = A.searchQuery(q);
    findController?.abort();
    if (!box) return;
    if (parsed.invalid) { box.innerHTML = localCount ? '' : A.emptyState('Уточните запрос', 'Введите ФИО, ИП, номер накладной или сумму'); return; }
    if (!navigator.onLine) { box.innerHTML = '<div class="search-notice">Накладные 1С доступны с интернетом. Сейчас поиск работает по сохранённым записям.</div>'; return; }
    const filter = { query: q, has_text: !!parsed.text,
      rep_ids: parsed.text ? A.rank(parsed.text, st.reps, repFields).map(r => r.id).slice(0, 5000) : [],
      terms: parsed.numbers, exclude_ids: [...new Set(localPays.map(p => p.doc_id).filter(Boolean))].slice(0, 5000) };
    if (filter.has_text && !filter.rep_ids.length) { box.innerHTML = localCount ? '' : A.emptyState('Ничего не найдено', 'Проверьте ФИО, название ИП, номер или сумму'); return; }
    const cacheKey = JSON.stringify([accountId, filter, limit]), cached = invoiceSearchCache.get(cacheKey);
    box.innerHTML = '<div style="margin-top:18px">' + A.skeleton(2) + '</div>';
    findController = new AbortController();
    let result;
    try { result = cached && Date.now() - cached.at < 15000 ? { data: cached.data } : await sb.rpc('search_invoices', { p_filter: filter, p_limit: limit }).abortSignal(findController.signal); }
    catch (error) { result = { error }; }
    const { data: response, error } = result;
    if (seq !== findSeq || !box.isConnected) return;
    if (error) { box.innerHTML = `<div class="search-notice" role="status">${isNetErr(error) ? 'Не удалось проверить архив накладных. Сохранённые записи показаны выше.' : E(humanError(error))}<button type="button" class="text-btn" id="inv-retry">Повторить</button></div>`; box.querySelector('#inv-retry')?.addEventListener('click', () => findInvoices(q, localCount, localPays, limit)); return; }
    if (invoiceSearchCache.size >= 20) invoiceSearchCache.delete(invoiceSearchCache.keys().next().value);
    invoiceSearchCache.set(cacheKey, { at: Date.now(), data: response });
    const data = response?.items || [], total = response?.total || data.length;
    const count = $('body').querySelector('[data-search-count]'); if (count) count.textContent = String(localCount + total);
    if (!data.length) { box.innerHTML = localCount ? '' : A.emptyState('Ничего не найдено', 'Измените ФИО, название ИП, номер или сумму'); return; }
    box.innerHTML = `<div class="section-h"><span>Накладные 1С</span><span>${data.length < total ? `${data.length} из ${total}` : total}</span></div><div class="list search-results">${data.map((d) => {
      const r = repById(d.rep_id), open = Number(d.open) > 0;
      const state = d.pay_status ? A.payView(d.pay_status) : open ? { label: 'Не оплачено в 1С', c: 'orange' } : { label: 'Оплачено в 1С', c: 'green' };
      // Закрытая по 1С накладная также может ждать фактической выдачи наличных.
      const acts = d.pay_id ? `<button class="chip" data-inv-open="${d.id}">Открыть запись</button>` : `<button class="chip" data-inv-rec="${d.id}">Записать выплату</button>`;
      return `<div class="cell inv" data-inv="${d.id}"><div class="main"><div class="t"><b>${A.mark(r?.full_name || '—', q)}</b></div>
          ${r?.company ? `<div class="s">${A.mark(r.company, q)}</div>` : ''}<div class="s">${A.mark([A.docNo({ ...d, kind: 'in' }), A.fmtShort(d.at.slice(0, 10)), open ? 'не оплачено ' + A.fmtMoney(d.open) : ''].filter(Boolean).join(' · '), q)}</div>
          <div class="inv-acts">${acts}</div></div>
        <div class="r"><div class="amt">${A.fmtMoney(d.inc)}</div>${A.pill(state)}</div></div>`;
    }).join('')}</div>${data.length < total ? limit < 200 ? '<button type="button" class="btn plain" id="inv-more">Показать ещё</button>' : '<div class="footer-note">Уточните запрос, чтобы сузить список накладных.</div>' : ''}`;
    const byId = new Map(data.map((d) => [d.id, d]));
    box.querySelectorAll('[data-inv-rec]').forEach((b) => b.addEventListener('click', () => {
      const d = byId.get(b.dataset.invRec);
      payoutForm(null, { rep_id: d.rep_id, doc_id: d.id, amount: Number(d.open) > 0 ? Number(d.open) : Number(d.inc), invoice_no: d.in_no || '' });
    }));
    box.querySelectorAll('[data-inv-open]').forEach((b) => b.addEventListener('click', () => openInvoicePayout(byId.get(b.dataset.invOpen))));
    box.querySelector('#inv-more')?.addEventListener('click', () => findInvoices(q, localCount, localPays, Math.min(200, limit + 40)));
  }
  async function openInvoicePayout(d) {
    if (!d.pay_id) return;
    try {
      if (!st.payouts.some((p) => p.id === d.pay_id)) {
        const { data, error } = await sb.from('payouts').select('*').eq('id', d.pay_id).single();
        if (error) throw error;
        st.payouts.push(data);
      }
      payoutDetail(d.pay_id);
    } catch (e) { A.toast(humanError(e), true); }
  }
  // Строка выплаты: кружок подтверждает фактическую выдачу; резерв показывается отдельной подписью
  const payNote = (p) => [p.invoice_no && '№ ' + p.invoice_no, p.basis, p.status === 'reserved' && Number(p.reserved_amount) < Number(p.amount) ? 'отложено ' + A.fmtMoney(p.reserved_amount) + ' из ' + A.fmtMoney(p.amount) : null].filter(Boolean).join(' · ');
  function payoutCell(p, sub, warn = '', child = false) {
    const r = repById(p.rep_id), paid = p.status === 'paid';
    if (!warn && p.link_review_required) warn = 'Проверьте накладную';
    if (sub === true || sub === false) { child = sub; sub = undefined; } // вызов из treeList: (x, child)
    if (sub === undefined) sub = [p.basis, p.status === 'reserved' && Number(p.reserved_amount) > 0 ? 'Отложено ' + A.fmtMoney(p.reserved_amount) : ''].filter(Boolean).join(' · ');
    return `<button class="cell pay ${paid ? 'paid' : ''} ${child ? 'child' : ''}" data-pay="${p.id}">
      ${isAdmin() ? `<span class="tick" data-tick role="checkbox" aria-checked="${paid}" aria-label="${paid ? 'Отменить выдачу' : 'Деньги выданы'}"></span>` : ''}
      <div class="main"><div class="t"><b>${A.mark(p.invoice_no ? '№ ' + p.invoice_no : 'Без номера', st.q[st.tab] || '')}</b></div>
      <div class="pay-supplier">${A.mark(r?.full_name || '—', st.q[st.tab] || '')}${r?.company && !child ? ' · ' + A.mark(r.company, st.q[st.tab] || '') : ''}</div>
      <div class="s">${p._pending ? '<span class="pending">● синхронизируется</span> ' : ''}${A.mark(sub ?? [A.fmtShort(p.payout_date), payNote(p)].filter(Boolean).join(' · '), st.q[st.tab] || '')}${paid && p.received_at ? ' · <span class="got">получил ✓</span>' : ''}${warn ? ` <span class="warn">${E(warn)}</span>` : ''}</div></div>
      <div class="r"><div class="amt">${A.fmtMoney(p.amount)}</div>${A.pill(A.payView(p.status))}<div class="pay-date">${paid ? 'Выдано ' : 'Запись '}${E(A.fmtDate(paid ? A.isoDay(p.paid_at) || p.payout_date : p.payout_date))}</div></div></button>`;
  }
  async function togglePaid(id, cell) {
    const p = st.payouts.find((x) => x.id === id); if (!p) return;
    A.haptic();
    if (p.status === 'paid') await changeStatus('payouts', id, 'to_pay', 'Отметка о выдаче отменена');
    else await changeStatus('payouts', id, 'paid', 'Деньги выданы');
    // строка в открытой карточке не перерисовывается вместе со страницей — обновить на месте
    if (cell?.isConnected) {
      const paid = p.status === 'paid';
      cell.classList.toggle('paid', paid);
      cell.querySelector('[data-tick]')?.setAttribute('aria-checked', String(paid));
      const pill = cell.querySelector('.pill'); if (pill) pill.outerHTML = A.pill(A.payView(p.status));
    }
  }
  // Переходы из любых списков: заказ, выплата
  function bindCells(root) {
    if(A.lists&&!root.closest('.list-workspace')&&(root.id==='rtab'||root.id==='body'&&!['orders','payouts'].includes(st.tab))){
      [...root.querySelectorAll('.list')].filter(list=>!list.closest('.list-workspace,.work-table-wrap')).forEach((list,n)=>{
        const native=[...list.querySelectorAll('.cell[data-id],.cell[data-pay]')],rows=native.map(el=>{const kind=el.dataset.pay?'payouts':'orders',row=(kind==='payouts'?st.payouts:st.orders).find(r=>r.id===(el.dataset.pay||el.dataset.id));return row?{...row,_kind:kind,_html:el.outerHTML}:null;}).filter(Boolean);if(!rows.length)return;
        const label=list.previousElementSibling?.textContent?.split('·')[0]?.trim()||String(n);
        A.lists.mount(list,{key:'sections.'+st.tab+'.'+root.id+'.'+label,rows,group:'supplier',query:st.q[st.tab]||'',renderRow:r=>r._html,onPaint:bindCells,
          meta:r=>{const rep=repById(r.rep_id),date=r.payout_date||r.expected_date||r.order_date,paid=r._kind==='payouts'&&r.status==='paid';return {id:r._kind+':'+r.id,supplierId:r.rep_id,representativeId:r.rep_id,supplier:repLabel(rep),representative:rep?.full_name,company:rep?.company,date,month:date?.slice(0,7),number:r.invoice_no||r.order_no||'',amount:r.amount,status:r._kind==='payouts'?A.payView(r.status).label:ordView(r).label,attention:!!r.link_review_required||!paid&&date<A.today(),...(r._kind==='payouts'?{debt:paid?0:A.toCents(r.amount),reserved:A.toCents(r.reserved_amount),paid:paid?A.toCents(r.amount):0}:{})};}});
      });
    }
    root.querySelectorAll('.cell[data-id]').forEach(c=>c.onclick=()=>orderDetail(c.dataset.id));
    root.querySelectorAll('.cell[data-pay]').forEach(c=>c.onclick=e=>{if(e.target.closest('[data-tick]')){e.stopPropagation();togglePaid(c.dataset.pay,c);return;}payoutDetail(c.dataset.pay);});
  }
  function payoutDetail(id) {
    const p = st.payouts.find((x) => x.id === id); if (!p) return;
    const paid = p.status === 'paid';
    const api = A.sheet({ record: {entity:'payouts',id}, title: 'Выплата', left: 'Закрыть', body: `
      <div class="hero"><div class="amount ${paid ? 'paid' : ''}">${A.fmtMoney(p.amount)}</div><div class="who">${E(repLabel(repById(p.rep_id)))}</div>${A.pill(A.payView(p.status))}</div>
      ${paid && !p.paid_by && !p.received_at ? '<div class="footer-note warn">Отметка создана в прежней версии. Проверьте фактическую выдачу. Если деньги ещё у вас, нажмите «Отменить выдачу».</div>' : ''}
      ${p.link_review_required ? '<div class="footer-note warn">Накладная изменилась. Проверьте запись; автоматический подбор другой накладной остановлен.</div>' : ''}
      <div class="section-h"><span>Детали</span></div>
      ${info([['№ накладной', p.invoice_no], ['Дата записи', A.fmtDate(p.payout_date)], ['Магазин', storeById(p.store_id)?.name], ['Основание', p.basis], ['Деньги выданы', A.fmtDate(p.paid_at)], ['Отложено по РКО', Number(p.reserved_amount) > 0 ? A.fmtMoney(p.reserved_amount) : null], ['Отложено с', A.fmtDate(p.reserved_at)], ['Выдал', staffName(p.paid_by)], ['Представитель получил', p.received_at ? A.fmtDate(p.received_at) : (paid ? 'ещё не подтвердил' : null)], ['Комментарий', p.comment]])}
      ${paid ? btn('st_to_pay', 'Отменить выдачу') : btn('st_paid', 'Деньги выданы', 'green')}${p.status !== 'paid' && p.payout_date >= A.today() ? btn('remind', 'Напомнить в календаре') : ''}${!paid ? btn('edit', 'Изменить') + btn('delete', 'Удалить', 'red') : ''}
      ${payoutReviews().some((w) => w.id === id) ? btn('reviewed', 'Прежняя отметка проверена') : ''}
      <div class="section-h"><span>История</span></div><div id="hist"></div>` });
    api.el.classList.add('payout-detail');
    const detail = document.createElement('div'), history = document.createElement('div'), documents = document.createElement('div');
    detail.dataset.payoutPane = 'details'; history.dataset.payoutPane = 'history'; documents.dataset.payoutPane = 'documents';
    const hero = api.body.querySelector('.hero'), hist = api.body.querySelector('#hist'), extras = api.body.querySelector('.record-extras');
    // Сведения, вложения и история используют существующие обработчики карточки.
    for (const node of [...api.body.children]) if (node !== hero && node !== extras) {
      (node === hist || node === hist?.previousElementSibling ? history : detail).append(node);
    }
    history.insertAdjacentHTML('afterbegin', A.payoutTimeline(p));
    if (extras) documents.append(extras); else documents.innerHTML = '<p class="footer-note">Прикрепление документов доступно в общем хранилище магазина.</p>';
    const tabs = document.createElement('div'); tabs.className = 'detail-tabs'; tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'Содержимое выплаты');
    tabs.innerHTML = [['details','Сведения'],['documents','Документы'],['history','История']].map(([key,label]) => `<button type="button" data-payout-pane-button="${key}" aria-pressed="${key === 'details'}">${label}</button>`).join('');
    hero.after(tabs, detail, documents, history); documents.hidden = history.hidden = true;
    tabs.onclick = event => { const key = event.target.closest('[data-payout-pane-button]')?.dataset.payoutPaneButton; if (!key) return; [detail, documents, history].forEach(pane => { pane.hidden = pane.dataset.payoutPane !== key; }); tabs.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.payoutPaneButton === key))); };
    loadHistory({ entity_id: id }, api.body.querySelector('#hist'));
    if (p.doc_id) {
      const box = document.createElement('div'); detail.prepend(box);
      const loadDocument = async () => {
        box.innerHTML = '<p class="footer-note" role="status">Загружаем накладную 1С…</p>';
        try {
          const { data: d, error } = await sb.from('docs').select('*').eq('id', p.doc_id).maybeSingle();
          if (!api.el.isConnected || api.closed) return;
          if (error) throw error;
          box.innerHTML = d ? `<div class="section-h"><span>Накладная в 1С</span></div>${info([['Накладная', A.docNo({ ...d, kind: 'in' })],
            ['Дата в 1С', A.fmtDate(A.isoDay(d.doc_at))], ['Сумма', A.fmtMoney(d.inc)],
            ['В 1С', d.deleted ? 'удалена' : Number(d.open_amount) > 0 ? `не оплачено ${A.fmtMoney(d.open_amount)}` : 'оплачена']])}
            ${paid && Number(d.open_amount) > 0 && !d.deleted ? '<div class="footer-note warn">Выдача подтверждена вручную. В 1С по накладной остаётся долг.</div>' : ''}` : '<p class="footer-note">Связанная накладная не найдена. Запись на выплату сохранена.</p>';
        } catch {
          if (!api.el.isConnected || api.closed) return;
          box.innerHTML = '<p class="footer-note" role="status">Не удалось прочитать накладную 1С. Запись на выплату сохранена.</p><button class="btn plain" data-payout-doc-retry>Повторить загрузку накладной</button>';
          box.querySelector('[data-payout-doc-retry]').onclick = loadDocument;
        }
      };
      loadDocument();
    }
    const map = {
      remind: () => ics(`Выплата: ${repById(p.rep_id)?.full_name || ''}`, p.payout_date, `Выплатить ${A.fmtMoney(p.amount)}${payNote(p) ? ' — ' + payNote(p) : ''}.`),
      edit: () => payoutForm(p),
      delete: () => { api.close(); deleteWithUndo('payouts', id, 'Выплата удалена'); },
      st_paid: () => { api.close(); changeStatus('payouts', id, 'paid', 'Деньги выданы'); },
      st_to_pay: () => { api.close(); changeStatus('payouts', id, 'to_pay', 'Отметка о выдаче отменена'); },
      reviewed: () => { finishPayoutReview(id); api.close(); },
    };
    onActs(api, map);
  }
  function payoutForm(p = null, preset = {}) {
    const api = A.sheet({
      draftKey: 'payouts:' + (p?.id || 'new'), title: p ? 'Изменить выплату' : 'Новая выплата', right: { label: p ? 'Сохранить' : 'Добавить', onClick: (a) => save(a) },
      body: `<div class="section-h"><span>Кому</span></div><div class="list">${repPicker(p?.rep_id || preset.rep_id)}${storePicker(p?.store_id)}</div>
        <div id="inv1c"></div>
        <div class="section-h"><span>Выплата</span></div><div class="list">
          ${field('Сумма, ₽', `<input name="amount" inputmode="decimal" placeholder="0,00" value="${p ? String(p.amount).replace('.', ',') : preset.amount ? String(preset.amount).replace('.', ',') : ''}">`)}
          <input type="hidden" name="doc_id" value="${E(p?.doc_id || preset.doc_id || '')}">
          ${field('№ накладной', `<input name="invoice_no" placeholder="необязательно" maxlength="64" autocomplete="off" autocorrect="off" spellcheck="false" value="${E(p?.invoice_no || preset.invoice_no || '')}">`)}
          ${field('Дата выплаты', `<input name="payout_date" type="date" value="${p?.payout_date || preset.payout_date || A.today()}">`)}
          <div class="cell static"><div class="main">Статус</div>${A.pill(A.payView(p?.status || 'to_pay'))}</div>
          ${field('Основание', `<input name="basis" placeholder="бонус, акция" value="${E(p?.basis || '')}">`)}
        </div>
        <div class="section-h"><span>Комментарий</span></div><div class="list"><label class="field"><textarea name="comment">${E(p?.comment || '')}</textarea></label></div>
        <button class="btn blue" type="button" data-act="save">${p ? 'Сохранить' : 'Добавить'}</button>`,
    });
    api.expectedUpdatedAt = p?.updated_at;
    const f = api.body; onActs(api, { save: () => save(api) });
    // Долг поставщика по 1С прямо в форме. Новая запись — можно отметить несколько накладных:
    // сохранится по записи на каждую (у каждой своя сумма и №), так сверка с 1С остаётся точной.
    const box1c = f.querySelector('#inv1c'); let seq1c = 0, all1c = false, data1c = [];
    const picked = new Set(p?.doc_id || preset.doc_id ? [p?.doc_id || preset.doc_id] : []);
    api.draftExtra = () => ({ picked: [...picked] });
    api.restoreExtra = extra => { picked.clear(); for (const id of extra?.picked || []) if (/^[a-f0-9-]{36}$/i.test(id)) picked.add(id); docRep = f.querySelector('[name=rep_id]').value || null; load1c(docRep); };
    const amountIn = f.querySelector('[name=amount]'), noIn = f.querySelector('[name=invoice_no]'), docIn = f.querySelector('[name=doc_id]');
    let docRep = picked.size ? (p?.rep_id || preset.rep_id) : null;
    const applyPicked = () => {
      const sel = data1c.filter((d) => picked.has(d.id));
      const multi = sel.length > 1;
      docIn.value = sel.length === 1 ? sel[0].id : '';
      if (sel.length) {
        amountIn.value = String(sel.reduce((a, d) => a + A.toCents(d.open_amount), 0) / 100).replace('.', ',');
        noIn.value = sel.map((d) => d.in_no || 'б/н').join(', ');
        if (sel.length === 1 && !sel[0].in_no) noIn.value = '';
      } else {
        amountIn.value = '';
        noIn.value = '';
      }
      amountIn.readOnly = multi; noIn.readOnly = multi;
      amountIn.closest('.field').classList.toggle('ro', multi); noIn.closest('.field').classList.toggle('ro', multi);
    };
    async function load1c(repId) {
      const my = ++seq1c; box1c.innerHTML = ''; data1c = [];
      if (!repId || repId === NEW || !isAdmin() || !navigator.onLine) return;
      const { data, error } = await sb.from('docs').select('id,in_no,doc_at,inc,open_amount')
        .eq('rep_id', repId).eq('kind', 'in').eq('deleted', false).gt('open_amount', 0).order('doc_at');
      if (my !== seq1c || error || !data?.length || !box1c.isConnected) return;
      data1c = data;
      const linked = new Set(st.payouts.filter((x) => x.doc_id && x.id !== p?.id).map((x) => x.doc_id));
      const days = (d) => daysSince(d.doc_at);
      const draw = () => {
        const list = all1c ? data : data.slice(0, 5);
        const sel = data.filter((d) => picked.has(d.id)), selSum = sel.reduce((a, d) => a + A.toCents(d.open_amount), 0) / 100;
        box1c.innerHTML = `<div class="section-h"><span>Долг по 1С · ${data.length} накл.</span><span>${A.fmtMoney(data.reduce((a, d) => a + A.toCents(d.open_amount), 0) / 100)}</span></div>
          <div class="list">${list.map((d) => `<button type="button" class="cell inv-pick ${picked.has(d.id) ? 'on' : ''}" data-doc="${d.id}" ${linked.has(d.id) ? 'disabled' : ''}>
            <span class="pick-ic"></span><div class="main"><div class="t">${E(A.docNo({ ...d, kind: 'in' }))}</div>
            <div class="s">${E(A.fmtShort(d.doc_at.slice(0, 10)))} · <span class="${A.ageCls(days(d))}">${days(d)} дн.</span>${linked.has(d.id) ? ' · есть запись' : ''}</div></div>
            <div class="r"><div class="amt">${A.fmtMoney(d.open_amount)}</div></div></button>`).join('')}
          ${data.length > list.length ? `<button type="button" class="cell action" data-all>Показать все ${data.length}</button>` : ''}
          ${!p && data.length > 1 ? `<button type="button" class="cell action" data-pickall>${sel.length === data.filter((d) => !linked.has(d.id)).length ? 'Снять все' : 'Выбрать все'}</button>` : ''}</div>
          <div class="footer-note">${sel.length > 1 ? `Выбрано ${sel.length} накл. на ${A.fmtMoney(selSum)} — сохранится ${sel.length} записи, по одной на накладную.`
            : p ? 'Нажмите накладную — подставятся сумма и номер.' : 'Нажмите накладную — подставятся сумма и номер. Можно выбрать несколько.'}</div>`;
      };
      draw();
      box1c.onclick = (e) => {
        if (e.target.closest('[data-all]')) { all1c = true; draw(); return; }
        if (e.target.closest('[data-pickall]')) {
          const free = data.filter((d) => !linked.has(d.id)), allOn = free.every((d) => picked.has(d.id));
          picked.clear(); if (!allOn) { free.forEach((d) => picked.add(d.id)); all1c = true; }
          docRep = picked.size ? f.querySelector('[name=rep_id]').value : null;
          A.haptic(); applyPicked(); draw(); return;
        }
        const b = e.target.closest('[data-doc]'); if (!b || b.disabled) return;
        const id = b.dataset.doc;
        A.haptic();
        if (picked.has(id)) picked.delete(id);
        else { if (p) picked.clear(); picked.add(id); } // у существующей записи — одна накладная
        docRep = picked.size ? f.querySelector('[name=rep_id]').value : null;
        applyPicked(); draw();
      };
    }
    // накладные привязаны к поставщику: сменили поставщика — выбор снимается
    bindPickers(api, (id) => { if (id && docRep && id !== docRep) { picked.clear(); docRep = null; applyPicked(); } load1c(id); });
    if (p?.rep_id || preset.rep_id) load1c(p?.rep_id || preset.rep_id);
    async function save(api) {
      const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
      const amount = parseAmount(v('amount'));
      if (!(amount > 0)) return A.fieldError(f, 'amount', 'Укажите положительную сумму с точностью до копеек');
      if (!v('payout_date')) return A.fieldError(f, 'payout_date', 'Укажите дату выплаты');
      api.busy(true);
      try {
        const pk = await resolvePickers(f);
        const many = !p ? data1c.filter((d) => picked.has(d.id)) : [];
        if (many.length > 1) {
          // по записи на каждую накладную
          let off = false, pending = false, total = 0, done = 0, err = null;
          for (const d of many) {
            const one = { ...pk, amount: Number(d.open_amount), invoice_no: d.in_no || null, doc_id: d.id, payout_date: v('payout_date'), basis: v('basis') || null, comment: v('comment') || null };
            try { const r = await write('payouts', 'insert', null, one); off = off || r.offline; pending = pending || r.pending; }
            catch (e) { err = e; break; }
            done++; total += A.toCents(d.open_amount);
            picked.delete(d.id);
            if (st.unrec?.n > 0) { st.unrec.n--; st.unrec.sum = Math.max(0, st.unrec.sum - Number(d.open_amount)); }
          }
          st.payouts.sort((a, b) => b.payout_date.localeCompare(a.payout_date));
          if (err) { // часть сохранена — не дублируем её при повторе: выбор оставшихся сохраняется
            api.busy(false); applyPicked(); render();
            return A.toast(`Сохранено ${done} из ${many.length}. ${humanError(err)}`, true);
          }
          api.close(); A.toast(`Записей: ${done} на ${A.fmtMoney(total / 100)}` + (pending || off ? ' · на устройстве, ожидают подтверждения' : '')); render();
          preset.after?.();
          return;
        }
        const row = { ...pk, amount, invoice_no: v('invoice_no') || null, doc_id: v('doc_id') || null, payout_date: v('payout_date'), basis: v('basis') || null, comment: v('comment') || null };
        const r = await write('payouts', p ? 'update' : 'insert', p?.id, row, {expectedUpdatedAt:api.expectedUpdatedAt});
        st.payouts.sort((a, b) => b.payout_date.localeCompare(a.payout_date));
        api.close(); A.toast(saveNotice(r)); render();
        if (row.doc_id && st.unrec?.n > 0 && !p) { st.unrec.n--; st.unrec.sum = Math.max(0, st.unrec.sum - amount); }
        preset.after?.();
      } catch (e) { api.busy(false); if(e.code==='40001'&&e.latest) A.conflictPanel(api,e); else A.toast(humanError(e), true); }
    }
  }

  // =====================================================================
  // СПРАВОЧНИК
  // =====================================================================
  function renderDir() {
    st.seg.dir = 'reps';
    frame('Представители', null, 'dir', 'ФИО, ИП или телефон');
    render.body = renderDirBody; renderDirBody();
  }
  // Компания или ИП → её торговые (как дерево). Ключ — название без регистра, точек и пробелов.
  const siblingsOf = (r) => (r.company ? st.reps.filter((x) => x.id !== r.id && coKey(x.company) === coKey(r.company)) : []);
  // Список: ИП с двумя и более торговыми — раскрывающаяся строка; остальные — как есть. Порциями при прокрутке.
  function renderDirBody() {
    const q = st.q.dir;
    st.dirOpen = st.dirOpen || new Set();
    const ranked = A.rank(q, st.reps, repFields).filter(r => st.workFilter?.dir !== 'favorites' || st.favorites?.includes(r.id));
    if (!ranked.length) { setBody(A.emptyState(q ? 'Ничего не найдено' : 'Представителей нет', q ? '' : 'Нажмите «+», чтобы добавить')); return; }
    const waiting = waitingMap();
    if(A.lists){
      setBody('<div data-dir-list></div>');
      A.lists.mount($('body').querySelector('[data-dir-list]'),{key:'app.dir',rows:ranked,query:q,group:'company',
        meta:r=>({id:r.id,supplierId:r.id,representativeId:r.id,supplier:r.full_name,representative:r.full_name,company:r.company||'Без компании',status:r.active?'Активен':'Отключён',attention:!!waiting.get(r.id)}),
        renderRow:r=>repCell(r,false,waiting),onPaint:root=>root.querySelectorAll('[data-rep]').forEach(b=>b.onclick=()=>repDetail(b.dataset.rep))});
      return;
    }
    // все торговые каждой компании (для числа в строке ИП), найденные — в порядке поиска
    const allBy = new Map();
    for (const r of st.reps) if (r.company && r.active) { const k = coKey(r.company); if (!allBy.has(k)) allBy.set(k, []); allBy.get(k).push(r); }
    const nodes = []; const seen = new Map();
    for (const r of ranked.filter((x) => x.active)) {
      const k = r.company ? coKey(r.company) : null;
      if (k && (allBy.get(k)?.length || 0) >= 2) {
        if (!seen.has(k)) { const node = { co: r.company, k, kids: [] }; seen.set(k, node); nodes.push(node); }
        seen.get(k).kids.push(r);
      } else nodes.push({ rep: r });
    }
    // без поиска — по алфавиту (ИП по названию, торговый по имени); с поиском — по похожести
    const label = (n) => n.co || n.rep.full_name;
    if (!q) nodes.sort((x, y) => label(x).localeCompare(label(y), 'ru'));
    const nodeHtml = (n) => {
      if (n.rep) return repCell(n.rep, false, waiting);
      const open = !!q || st.dirOpen.has(n.k), all = allBy.get(n.k) || n.kids, kids = q ? n.kids : all;
      const wait = all.reduce((a, r) => a + (waiting.get(r.id) || 0), 0);
      return `<button class="cell co ${open ? 'open' : ''}" data-co="${E(n.k)}"><div class="avatar co-ic">${E(A.initials(n.co.replace(/^(ИП|ООО|ОАО|ЗАО|ТД)\s+/i, '')))}</div>
          <div class="main"><div class="t"><b>${A.mark(n.co, q)}</b></div><div class="s">${all.length} торговых${q && kids.length < all.length ? ` · найдено ${kids.length}` : ''}</div></div>
          ${wait ? `<div class="r"><span class="pill c-blue">ждём ${wait}</span></div>` : ''}<span class="chev">›</span></button>`
        + (open ? kids.map((r) => repCell(r, true, waiting)).join('') : '');
    };
    const off = ranked.filter((r) => !r.active);
    const coCount = nodes.filter((n) => n.co).length;
    setBody(`<div class="section-h"><span>${q ? 'Найдено' : 'Поставщики'} · ${ranked.length - off.length}</span>${coCount ? `<span>ИП и компаний: ${coCount}</span>` : ''}</div><div class="list" data-g="0"></div>`
      + (off.length ? `<div class="section-h"><span>Отключённые · ${off.length}</span></div><div class="list" data-g="1"></div>` : '') + '<div id="more-sentinel" style="height:1px"></div>');
    const boxes = [{ el: $('body').querySelector('[data-g="0"]'), list: nodes, html: nodeHtml, shown: 0 }];
    if (off.length) boxes.push({ el: $('body').querySelector('[data-g="1"]'), list: off, html: (r) => repCell(r, false, waiting), shown: 0 });
    const step = (n) => {
      for (const b of boxes) {
        if (b.shown >= b.list.length) continue;
        const next = b.list.slice(b.shown, b.shown + n); b.shown += next.length;
        b.el.insertAdjacentHTML('beforeend', next.map(b.html).join('')); n -= next.length;
        if (n <= 0) return true;
      }
      return boxes.some((b) => b.shown < b.list.length);
    };
    step(60);
    const sentinel = $('more-sentinel');
    if (boxes.some((b) => b.shown < b.list.length) && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((en) => { if (en[0].isIntersecting && !step(150)) io.disconnect(); }, { rootMargin: '800px' });
      io.observe(sentinel);
    } else while (step(500)) { /* старые браузеры: всё сразу */ }
    if (!renderDirBody.bound) {
      renderDirBody.bound = true;
      $('page').addEventListener('click', (e) => {
        if (st.tab !== 'dir') return;
        const co = e.target.closest('[data-co]');
        if (co) {
          // раскрыть/свернуть на месте, без перерисовки всего списка
          const k = co.dataset.co, open = !co.classList.contains('open');
          if (open) st.dirOpen.add(k); else st.dirOpen.delete(k);
          A.haptic(); co.classList.toggle('open', open);
          let nx = co.nextElementSibling; while (nx && nx.classList.contains('child')) { const x = nx; nx = nx.nextElementSibling; x.remove(); }
          if (open) {
            const kids = st.reps.filter((r) => r.active && coKey(r.company) === k).sort((x, y) => x.full_name.localeCompare(y.full_name, 'ru'));
            const w = waitingMap();
            co.insertAdjacentHTML('afterend', kids.map((r) => repCell(r, true, w)).join(''));
          }
          return;
        }
        const c = e.target.closest('[data-rep]'); if (c) repDetail(c.dataset.rep);
      });
    }
  }
  function waitingMap() {
    const m = new Map();
    for (const o of st.orders) if (o.status === 'ordered') m.set(o.rep_id, (m.get(o.rep_id) || 0) + 1);
    return m;
  }
  // Строка торгового; child — внутри ветки ИП (компания уже видна в заголовке ветки)
  function repCell(r, child, waiting = null) {
    const n = (waiting || waitingMap()).get(r.id) || 0;
    return `<button class="cell ${child ? 'child' : ''}" data-rep="${r.id}">${A.av(r.full_name)}
      <div class="main"><div class="t"><b>${E(r.full_name)}</b></div>${(() => { const sub = (child ? [r.phone] : [r.company, r.phone]).filter(Boolean).join(' · ');
        return sub ? `<div class="s">${E(sub)}</div>` : ''; })()}</div>
      ${n ? `<div class="r"><span class="pill c-blue">ждём ${n}</span></div>` : ''}</button>`;
  }


  const repLink = (rep) => { const t = st.access.find((a) => a.rep_id === rep.id)?.token; return t ? new URL('index.html', location.href).href.split('#')[0] + '#' + t : null; };
  const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');

  // Документы 1С: «ПФ0000040007665» → «40007665»
  const shortNum = (n) => String(n || '').replace(/^\D+/, '').replace(/^0+(?=\d)/, '') || String(n || '');
  const DOC_LABEL = { in: 'Приход', pay: 'Оплата', ret: 'Возврат' };
  const docLabel = (d) => DOC_LABEL[d.kind] || d.title;
  // WhatsApp: номер из карточки (8… → 7…) или без номера — пользователь выберет чат сам
  const sendWA = (phone, text) => window.open(`https://wa.me/${String(phone || '').split(',')[0].replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  const daysSince = (at) => Math.max(0, Math.round((new Date(A.today() + 'T12:00:00') - new Date(String(at).slice(0, 10) + 'T12:00:00')) / 864e5));
  // Выгрузка карточки поставщика в Excel: заказы, выплаты и документы 1С — каждое своим блоком
  function repExcel(r, ords, pays, docs) {
    const rows = [];
    for (const o of ords) rows.push(['Заказ', o.order_date, o.order_no || '', Number(o.amount), ordView(o).label, o.expected_date || '', o.comment || '']);
    for (const p of pays) rows.push(['Выплата', p.payout_date, p.invoice_no || '', Number(p.amount), A.payView(p.status).label, A.isoDay(p.paid_at), p.comment || p.basis || '']);
    for (const d of docs || []) if (!d.deleted) rows.push([docLabel(d), d.at.slice(0, 10), d.in_no || shortNum(d.num), Number(d.inc) || -Number(d.dec),
      d.kind === 'in' ? (Number(d.open) > 0 ? 'Не оплачено ' + A.fmtMoney(d.open) : 'Оплачено') : '', '', d.comment || '']);
    if (!rows.length) return A.toast('Нечего выгружать', true);
    A.toExcel(`${r.full_name} ${A.fmtDate(A.today())}`, ['Вид', 'Дата', '№', 'Сумма', 'Статус', 'Срок / оплачено', 'Комментарий'], rows, [12, 11, 14, 13, 22, 14, 30]);
  }
  function mergeRows(list, rows) {
    const have = new Set(list.map((x) => x.id));
    for (const x of rows || []) if (!have.has(x.id)) list.push(x);
  }
  function repDetail(id, tab = null, initialQuery = '') {
    const r = repById(id); if (!r) return;
    let ords, wait, pays, unpaid, docs = null, debt = null, docsError = null, docQuery = initialQuery, docIndex = new Map(), historySeq = 0;
    const historyOwner=accountId;
    const recount = () => {
      ords = st.orders.filter((o) => o.rep_id === id).sort((a, b) => b.order_date.localeCompare(a.order_date));
      wait = ords.filter((o) => o.status === 'ordered');
      pays = st.payouts.filter((p) => p.rep_id === id).sort((a, b) => b.payout_date.localeCompare(a.payout_date));
      unpaid = pays.filter((p) => p.status !== 'paid');
    };
    recount();
    // открыть вкладку, где есть данные: заказы → выплаты → документы 1С
    if (!tab) tab = ords.length ? 'orders' : isAdmin() && pays.length ? 'payouts' : isAdmin() && r.ext_key ? 'docs' : 'orders';
    const phone1 = (r.phone || '').split(',')[0].trim();
    const tabs = () => [['orders', `Заказы · ${ords.length}`], ...(isAdmin() ? [['payouts', `Выплаты · ${pays.length}`], ['docs', '1С']] : []), ['history', 'История']];
    let acts = '';
    if (isAdmin()) {
      const ru = st.repUsers.find((u) => u.rep_id === id);
      acts = `<div class="list" style="margin-top:24px"><button class="cell more-row" data-act="access"><div class="main"><div class="t">Доступ и управление</div>
        <div class="s">${E(['личная ссылка', ru ? 'логин ' + ru.login + (ru.active ? '' : ' (отключён)') : 'без логина', r.active ? '' : 'отключён'].filter(Boolean).join(' · '))}</div></div><span class="chev">›</span></button></div>`;
    }
    const statsHtml = () => `
        <div class="stat" style="cursor:default"><div class="k"><span class="dot" style="background:var(--blue)"></span>Ожидается · ${wait.length}</div>${statV(A.sum(wait))}</div>
        ${isAdmin() ? (debt != null
          ? `<div class="stat" style="cursor:default"><div class="k"><span class="dot" style="background:var(--orange)"></span>Долг по 1С</div>${statV(debt)}</div>`
          : `<div class="stat" style="cursor:default"><div class="k"><span class="dot" style="background:var(--orange)"></span>Не оплачено · ${unpaid.length}</div>${statV(A.sum(unpaid))}</div>`)
          : `<div class="stat" style="cursor:default"><div class="k"><span class="dot" style="background:var(--green)"></span>Пришло · ${ords.filter((o) => o.status === 'delivered').length}</div><div class="v">${A.fmtMoney(A.sum(ords.filter((o) => o.status === 'delivered')))}</div></div>`}`;
    const api = A.sheet({ record: {entity:'reps',id}, title: r.full_name, left: 'Закрыть', body: `
      <div class="hero">${A.av(r.full_name, 'width:72px;height:72px;font-size:26px;margin:0 auto 10px;border-radius:24px')}
        <div style="font-size:23px;font-weight:720;letter-spacing:-.02em">${E(r.full_name)}</div><div class="who">${E([r.company, phone1].filter(Boolean).join(' · ') || 'Торговый представитель')}${r.active ? '' : ' · отключён'}</div></div>
      <div class="quick" style="--qn:${1 + isAdmin() + !!phone1 + isAdmin()};margin:16px 0 4px">
        <button class="qbtn" data-act="order"><span class="qi">${QI.order}</span><span>Заказ</span></button>
        ${isAdmin() ? `<button class="qbtn" data-act="payout"><span class="qi">${QI.pay}</span><span>Выплата</span></button>` : ''}
        ${phone1 ? `<button class="qbtn" data-act="call"><span class="qi">${QI.call}</span><span>Звонок</span></button>` : ''}
        ${isAdmin() ? `<button class="qbtn" data-act="xls"><span class="qi">${QI.xls}</span><span>В Excel</span></button>` : ''}
      </div>
      <div class="stats" id="rstats" style="margin-top:10px">${statsHtml()}</div>
      ${siblingsOf(r).length ? `<div class="section-h"><span>${E(r.company)} · ещё ${siblingsOf(r).length}</span></div>
        <div class="chips sib">${siblingsOf(r).sort((x, y) => x.full_name.localeCompare(y.full_name, 'ru')).map((x) => `<button type="button" class="chip" data-sib="${x.id}">${E(x.full_name)}</button>`).join('')}</div>` : ''}
      <div class="segmented" id="rseg"></div>
      <div id="rtab"></div>
      ${acts}` });
    const box = api.body.querySelector('#rtab');
    let cur = tab;
    const drawSeg = () => { api.body.querySelector('#rseg').innerHTML = tabs().map(([k, l]) => `<button data-k="${k}" class="${k === cur ? 'on' : ''}">${E(l)}</button>`).join(''); };
    drawSeg();
    const docById = () => docIndex;
    function payWarn(x) {
      const d = x.doc_id && docs ? docById().get(x.doc_id) : null;
      return d && x.status === 'paid' && !d.deleted && Number(d.open) > 0 ? 'в 1С не оплачено' : '';
    }
    function showTab(k) {
      cur = k; drawSeg();
      if (k === 'history') { box.innerHTML = A.skeleton(5, true); loadHistory({ rep_id: id }, box); return; }
      if (k === 'docs') { box.innerHTML = docsHtml(); bindDocs(); return; }
      const rows = k === 'orders' ? ords : pays;
      if (!rows.length) { box.innerHTML = A.emptyState(k === 'orders' ? 'Заказов нет' : 'Выплат нет'); return; }
      let html = '';
      for (const [ym, items] of A.groupBy(rows, (x) => (k === 'orders' ? x.order_date : x.payout_date).slice(0, 7))) {
        html += `<div class="section-h"><span>${A.fmtMonth(ym)}</span><span>${A.fmtMoney(A.sum(items.filter((x) => x.status !== 'cancelled')))}</span></div><div class="list">`
          + items.map((x) => (k === 'orders' ? orderRow(x) : payoutCell(x, [A.fmtShort(x.payout_date), payNote(x)].filter(Boolean).join(' · '), payWarn(x)))).join('') + '</div>';
      }
      box.innerHTML = html; bindCells(box);
    }
    // Вкладка «1С»: что не оплачено и вся история документов
    function docRow(d) {
      const link = st.payouts.find((p) => p.doc_id === d.id);
      const money = d.kind === 'in' || Number(d.inc) > 0 ? A.fmtMoney(d.inc) : '−' + A.fmtMoney(d.dec);
      const openIn = d.kind === 'in' && !d.deleted && Number(d.open) > 0, age = openIn ? daysSince(d.at) : 0;
      const sub = E([A.fmtShort(d.at.slice(0, 10)),
        d.deleted ? 'удалён в 1С' : d.kind === 'in' ? (openIn ? `не оплачено ${A.fmtMoney(d.open)}` : 'оплачено') : d.article].filter(Boolean).join(' · '))
        + (openIn ? ` · <span class="${A.ageCls(age)}">${age} дн.</span>` : '');
      const pill = openIn ? A.pill(link ? A.payView(link.status) : { label: 'Нет записи', c: 'orange' }) : '';
      return `<button class="cell doc ${d.deleted ? 'deleted' : ''} k-${d.kind}" data-doc="${d.id}">${A.docIcon(d.kind)}<div class="main">
        <div class="t">${E(docTitle(d))}</div><div class="s">${sub}</div></div>
        <div class="r"><div class="amt">${money}</div>${pill}</div></button>`;
    }
    // «Приход № 36», «Приход б/н», «Оплата накладной № 36», «Возврат»
    function docTitle(d) {
      const basis = d.kind !== 'in' && d.basis_id ? docById().get(d.basis_id) : null;
      if (basis) return `${docLabel(d)} накладной ${A.docNo(basis)}`;
      return `${docLabel(d)} ${A.docNo(d)}`.trim();
    }
    function docsHtml() {
      if(docsError)return A.emptyState('Не удалось загрузить документы 1С',humanError(docsError))+'<button type="button" class="btn plain" data-doc-retry>Повторить загрузку</button>';
      if (!docs) return A.skeleton(6);
      if (!docs.length) return A.emptyState('Документов 1С нет', 'Загрузите выгрузки 1С: ☰ → «Загрузить из 1С»');
      let html = window.Act ? '<button class="btn plain" type="button" data-act="act" style="margin:4px 0 0">Акт сверки · PDF</button>' : '';
      if(A.lists)return html+`<label class="field"><span>Найти документ</span><input type="search" data-doc-query placeholder="Номер, сумма или дата" value="${E(docQuery)}"></label><div data-doc-list></div>`;
      const open = docs.filter((d) => d.kind === 'in' && !d.deleted && Number(d.open) > 0).sort((a, b) => a.at.localeCompare(b.at));
      html += '';
      if (open.length) {
        html += `<div class="section-h"><span>Не оплачено · ${open.length}</span><span>${A.fmtMoney(open.reduce((a, d) => a + A.toCents(d.open), 0) / 100)}</span></div>
          <div class="list">${open.map(docRow).join('')}</div>`;
      }
      const shown = docs.slice(0, 300);
      for (const [ym, items] of A.groupBy(shown, (d) => d.at.slice(0, 7))) {
        const inc = items.filter((d) => !d.deleted).reduce((a, d) => a + A.toCents(d.inc), 0) / 100;
        html += `<div class="section-h"><span>${A.fmtMonth(ym)}</span><span>приход ${A.fmtMoney(inc)}</span></div><div class="list">${items.map(docRow).join('')}</div>`;
      }
      if (docs.length > shown.length) html += `<div class="footer-note">Показаны последние ${shown.length} документов из ${docs.length}.</div>`;
      return html;
    }
    function bindDocs() {
      const bind=root=>root.querySelectorAll('[data-doc]').forEach(c=>c.onclick=()=>docSheet(docById().get(c.dataset.doc)));
      const retry=box.querySelector('[data-doc-retry]');if(retry)retry.onclick=loadRepHistory;
      const host=box.querySelector('[data-doc-list]');if(!host){bind(box);return;}
      const paint=()=>{const rows=A.rank(docQuery,docs,d=>({names:[r.full_name,d.title,d.comment],companies:[r.company],numbers:[d.num,d.in_no],amounts:[d.inc,d.dec,d.open],dates:[d.at.slice(0,10)]}));A.lists.mount(host,{key:'rep.documents',rows,query:docQuery,group:'month',renderRow:docRow,onPaint:bind,meta:d=>({id:d.id,supplierId:id,representativeId:id,supplier:r.full_name,representative:r.full_name,company:r.company,date:d.at.slice(0,10),month:d.at.slice(0,7),number:d.in_no||d.num,amount:Number(d.inc)||Number(d.dec),status:d.deleted?'Удалён':docLabel(d),attention:!d.deleted&&d.kind==='in'&&Number(d.open)>0,...(d.kind==='in'&&!d.deleted?{debt:A.toCents(d.open)}:{})})});};
      let searchTimer;paint();box.querySelector('[data-doc-query]').oninput=e=>{docQuery=e.target.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(host.isConnected)paint();},180);};
    }
    function docSheet(d) {
      if (!d) return;
      const link = st.payouts.find((p) => p.doc_id === d.id), basis = d.basis_id ? docById().get(d.basis_id) : null;
      const canRecord = d.kind === 'in' && !d.deleted && Number(d.open) > 0 && !link;
      const a2 = A.sheet({ title: docLabel(d), record: {entity:'docs',id:d.id}, left: 'Назад', onBack: () => repDetail(id, 'docs'), body: `
        <div class="hero"><div class="amount">${A.fmtMoney(Number(d.inc) || Number(d.dec))}</div><div class="who">${E(docTitle(d))}</div>
          ${d.deleted ? A.pill({ label: 'Удалён в 1С', c: 'red' }) : d.kind === 'in' ? A.pill(Number(d.open) > 0 ? { label: `Не оплачено ${A.fmtMoney(d.open)}`, c: 'orange' } : { label: 'Оплачено', c: 'green' }) : ''}</div>
        <div class="section-h"><span>Из 1С</span></div>
        ${info([['Дата', A.fmtDate(d.at.slice(0, 10)) + ' ' + d.at.slice(11, 16)], ['Входящий №', d.kind === 'in' ? d.in_no || 'нет (ручная накладная)' : d.in_no],
          ['В розничных ценах', d.retail != null ? A.fmtMoney(d.retail) : null],
          ['Оплатить до', d.pay_due ? A.fmtDate(d.pay_due) : null], ['Статья', d.article], ['Касса', d.cash],
          ['По накладной', basis ? `${A.docNo(basis)} от ${A.fmtShort(basis.at.slice(0, 10))}` : null], ['Комментарий', d.comment],
          ['Номер в 1С', shortNum(d.num)]])}
        ${canRecord ? btn('record', 'Записать на выплату', 'blue') : ''}${link ? btn('openpay', 'Открыть запись на выплату') : ''}` });
      onActs(a2, {
        record: () => payoutForm(null, { rep_id: id, doc_id: d.id, amount: Number(d.open), invoice_no: d.in_no || '',
          payout_date: d.pay_due && d.pay_due >= A.today() ? d.pay_due : A.today(), after: () => setTimeout(() => repDetail(id, 'docs'), 350) }),
        openpay: () => payoutDetail(link.id),
      });
    }
    api.body.querySelector('#rseg').addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.k; if (k) showTab(k); });
    api.body.querySelector('.sib')?.addEventListener('click', (e) => { const b = e.target.closest('[data-sib]'); if (b) { A.haptic(); repDetail(b.dataset.sib, cur); } });
    showTab(tab);
    // Вся история поставщика и документы 1С — по запросу (стартовая загрузка берёт только свежее)
    async function loadRepHistory(){
      const seq=++historySeq;docsError=null;if(!docs&&cur==='docs')showTab('docs');
      const {data,error}=await sb.rpc('rep_history',{p_rep:id});
      if(seq!==historySeq||historyOwner!==accountId||!api.el.isConnected)return;
      if(error||!data){docsError=error||new Error('Сервер не вернул историю документов');if(cur==='docs')showTab('docs');return;}
      mergeRows(st.orders, data.orders); if (data.payouts) mergeRows(st.payouts, data.payouts);
      docs = data.docs || []; debt = data.debt != null && docs.length ? Number(data.debt) : null;
      docIndex=new Map(docs.map(d=>[d.id,d]));
      recount(); api.body.querySelector('#rstats').innerHTML = statsHtml(); showTab(cur);
    }
    if(navigator.onLine)loadRepHistory();else{docsError=new Error('Нет сети. Подключитесь к интернету и повторите загрузку');if(cur==='docs')showTab('docs');}
    onActs(api, {
      order: () => orderForm(null, { rep_id: id }),
      payout: () => payoutForm(null, { rep_id: id }),
      act: () => {
        if (!docs) return;
        const byId = docById(), store = st.stores.length === 1 ? `магазином «${st.stores[0].name}»` : 'магазином';
        window.Act.open({ party: [r.company, r.full_name].filter(Boolean).join(' · '), store,
          docs: docs.map((d) => { const bs = d.basis_id && byId.get(d.basis_id);
            return { ...d, basisNo: bs ? (bs.in_no ? '№ ' + bs.in_no : 'от ' + A.fmtDate(bs.at.slice(0, 10))) : '' }; }) });
      },
      call: () => (location.href = 'tel:' + phone1.replace(/[^\d+]/g, '')),
      access: () => accessSheet(id),
      xls: () => repExcel(r, ords, pays, docs),
    });
  }

  // Доступ и управление представителем: ссылка, логин и пароль, данные, отключение
  function accessSheet(id) {
    const r = repById(id); if (!r) return;
    const ru = st.repUsers.find((u) => u.rep_id === id), phone1 = (r.phone || '').split(',')[0].trim();
    const api = A.sheet({ title: r.full_name, left: '\u2039 Карточка', body: `
      <div class="section-h"><span>Личная ссылка</span></div><div class="list">
        <button class="cell action" data-act="copy">Скопировать ссылку</button>
        <button class="cell action" data-act="wa">Отправить в WhatsApp</button>
        <button class="cell action" data-act="open">Открыть кабинет</button>
        <button class="cell action" data-act="regen">Выдать новую ссылку</button></div>
      <div class="section-h"><span>Вход по логину и паролю</span></div><div class="list">${ru
        ? `<div class="cell static"><div class="main">Логин</div><div class="value">${E(ru.login)}${ru.active ? '' : ' · отключён'}</div></div>
          <button class="cell action" data-act="acc_pass">Сменить пароль</button>
          <button class="cell ${ru.active ? 'danger' : 'action'}" data-act="acc_toggle">${ru.active ? 'Отключить вход' : 'Включить вход'}</button>
          <button class="cell danger" data-act="acc_del">Удалить вход</button>`
        : '<button class="cell action" data-act="acc_new">Создать логин и пароль</button>'}</div>
      <div class="footer-note">По желанию. Представитель видит только своё: заказы, записи, накладные, оплаты, возвраты, долг. Ссылка продолжает работать.</div>
      <div class="section-h"><span>Управление</span></div><div class="list">
        <button class="cell action" data-act="edit">Изменить данные</button>
        <button class="cell ${r.active ? 'danger' : 'action'}" data-act="toggle">${r.active ? 'Отключить доступ' : 'Включить доступ'}</button>
        <button class="cell danger" data-act="delete">Удалить</button></div>` });
    api.el.querySelector('[data-x=left]').addEventListener('click', () => setTimeout(() => repDetail(id), 330));
    const link = () => repLink(r);
    const update = async (patch, msg) => {
      const { data, error } = await sb.from('reps').update(patch).eq('id', id).select().single(); if (fail(error)) return;
      Object.assign(r, data); A.toast(msg); api.close(); render();
    };
    onActs(api, {
      copy: async () => { try { await navigator.clipboard.writeText(link()); A.toast('Ссылка скопирована'); } catch { window.prompt('Скопируйте ссылку', link()); } },
      wa: () => sendWA(phone1, `${r.full_name}, здесь ваши заказы и выплаты: ${link()}`),
      open: () => window.open(link(), '_blank', 'noopener'),
      regen: async () => {
        if (!(await confirmAct('Старая ссылка перестанет работать. Выдать новую?'))) return;
        const { data, error } = await sb.from('rep_access').update({ token: newToken() }).eq('rep_id', id).select().single(); if (fail(error)) return;
        const a = st.access.find((x) => x.rep_id === id); if (a) a.token = data.token; else st.access.push(data);
        A.toast('Новая ссылка готова — отправьте её');
      },
      edit: () => repForm(r),
      acc_new: () => repAccountForm(r, () => setTimeout(() => accessSheet(id), 300)),
      acc_pass: () => repAccountForm(r, null, st.repUsers.find((u) => u.rep_id === id)),
      acc_toggle: async () => {
        const ru = st.repUsers.find((u) => u.rep_id === id); if (!ru) return;
        if (ru.active && !(await confirmAct(`Отключить вход «${ru.login}»? Ссылка продолжит работать.`))) return;
        try { const d = await staffCall({ action: 'rep_update', rep_id: id, active: !ru.active }); Object.assign(ru, d.rep_user);
          A.toast(ru.active ? 'Вход включён' : 'Вход отключён'); setTimeout(() => accessSheet(id), 50); }
        catch (e) { A.toast(e.message, true); }
      },
      acc_del: async () => {
        const ru = st.repUsers.find((u) => u.rep_id === id); if (!ru) return;
        if (!(await confirmAct(`Удалить вход «${ru.login}»? Заказы и выплаты останутся, ссылка продолжит работать.`))) return;
        try { await staffCall({ action: 'rep_delete', rep_id: id }); st.repUsers = st.repUsers.filter((u) => u.rep_id !== id);
          A.toast('Вход удалён'); setTimeout(() => accessSheet(id), 50); }
        catch (e) { A.toast(e.message, true); }
      },
      toggle: () => update({ active: !r.active }, r.active ? 'Доступ отключён' : 'Доступ включён'),
      delete: async () => {
        if (!(await confirmAct(`Удалить «${r.full_name}»?`))) return;
        const { error } = await sb.from('reps').delete().eq('id', id); if (fail(error)) return;
        st.reps = st.reps.filter((x) => x.id !== id); api.close(); A.toast('Удалено'); render();
      },
    });
  }
  // Заказ в карточке представителя: имя не повторяем, показываем дату и срок
  function orderRow(o) {
    const v = ordView(o);
    const when = [A.orderWhen({ status: o.status, expected: o.expected_date, delivered_at: o.delivered_at }), actualNote(o)].filter(Boolean).join(' · ');
    return `<button class="cell" data-id="${o.id}"><div class="main"><div class="t">Заказ от ${E(A.fmtShort(o.order_date))}${o.order_no ? ' · № ' + E(o.order_no) : ''}</div>
      <div class="s">${E(when)}</div></div><div class="r"><div class="amt">${A.fmtMoney(o.amount)}</div>${A.pill(v)}</div></button>`;
  }
  function repForm(r = null) {
    const api = A.sheet({ draftKey: 'reps:' + (r?.id || 'new'), title: r ? 'Изменить' : 'Новый представитель', right: { label: 'Сохранить', onClick: (a) => save(a) }, body: `
      <div class="section-h"><span>Данные</span></div><div class="list">
        ${field('ФИО', `<input name="full_name" value="${E(r?.full_name || '')}" placeholder="обязательно">`)}
        ${field('Компания', `<input name="company" value="${E(r?.company || '')}" placeholder="поставщик / дистрибьютор">`)}
        ${field('Телефон', `<input name="phone" type="tel" value="${E(r?.phone || '')}" placeholder="+7…">`)}</div>
      <button class="btn blue" type="button" data-act="save">${r ? 'Сохранить' : 'Добавить'}</button>` });
    onActs(api, { save: () => save(api) });
    async function save(api) {
      const v = (n) => api.body.querySelector(`[name=${n}]`).value.trim();
      if (!v('full_name')) return A.toast('Укажите ФИО', true);
      const row = { full_name: v('full_name'), company: v('company') || null, phone: v('phone') || null };
      api.busy(true);
      const q = r ? sb.from('reps').update(row).eq('id', r.id) : sb.from('reps').insert(row);
      const { data, error } = await q.select().single(); api.busy(false); if (fail(error)) return;
      if (r) Object.assign(r, data); else { st.reps.push(data); if (isAdmin()) { const a = await sb.from('rep_access').select('*').eq('rep_id', data.id).single(); if (a.data) st.access.push(a.data); } }
      sortRu(st.reps, 'full_name'); api.close(); A.toast('Сохранено'); render();
    }
  }
  function storeForm(s = null) {
    const canEdit = !s || isAdmin();
    const api = A.sheet({ draftKey: 'stores:' + (s?.id || 'new'), title: s ? 'Магазин' : 'Новый магазин', left: canEdit ? 'Отмена' : 'Закрыть', right: canEdit ? { label: 'Готово', onClick: (a) => save(a) } : null, body: `
      <div class="section-h"><span>Данные</span></div><div class="list">
        ${field('Название', `<input name="name" value="${E(s?.name || '')}" ${canEdit ? '' : 'readonly'}>`)}
        ${field('Адрес', `<input name="address" value="${E(s?.address || '')}" ${canEdit ? '' : 'readonly'} placeholder="необязательно">`)}</div>
      ${canEdit ? btn('save', s ? 'Сохранить' : 'Добавить', 'blue') : ''}${s && isAdmin() ? btn('delete', 'Удалить', 'red') : ''}` });
    onActs(api, {
      save: () => save(api),
      delete: async () => {
        if (!(await confirmAct(`Удалить «${s.name}»?`))) return;
        const { error } = await sb.from('stores').delete().eq('id', s.id); if (fail(error)) return;
        st.stores = st.stores.filter((x) => x.id !== s.id); api.close(); A.toast('Удалено'); render();
      },
    });
    async function save(api) {
      const v = (n) => api.body.querySelector(`[name=${n}]`).value.trim();
      if (!v('name')) return A.toast('Укажите название', true);
      const row = { name: v('name'), address: v('address') || null };
      api.busy(true);
      const q = s ? sb.from('stores').update(row).eq('id', s.id) : sb.from('stores').insert(row);
      const { data, error } = await q.select().single(); api.busy(false); if (fail(error)) return;
      if (s) Object.assign(s, data); else st.stores.push(data);
      sortRu(st.stores, 'name'); api.close(); A.toast('Сохранено'); render();
    }
  }

  // =====================================================================
  // ЕЩЁ: профиль, сотрудники, выход
  // =====================================================================
  function renderMore() {
    frame('Настройки и инструменты', null, null, null);
    render.body = renderMore;
    const roleName = (s) => (s.role === 'admin' ? 'Администратор' : 'Сотрудник');
    let html = '<div class="list"><button class="cell action" data-work-guide>Как работать со Сверкой</button><button class="cell action" data-work-attention>Требует внимания</button><button class="cell action" data-work-operations>Сохранение изменений</button></div>';
    if (isAdmin()) {
      html += `<div class="section-h"><span>Сотрудники</span></div><div class="list">` + st.staff.map((s) =>
        `<button class="cell" data-staff="${s.user_id}">${A.av(s.full_name)}<div class="main"><div class="t">${E(s.full_name)}${s.user_id === st.me.user_id ? ' <span class="value">· вы</span>' : ''}</div>
          <div class="s">${E(s.login)} · ${roleName(s)}${s.active ? '' : ' · отключён'}</div></div></button>`).join('')
        + `<button class="cell action" data-act-add>＋ Добавить сотрудника</button></div>
        <div class="section-h"><span>${st.stores.length > 1 ? 'Магазины' : 'Магазин'}</span></div><div class="list">`
        + st.stores.map((s) => `<button class="cell" data-store="${s.id}"><div class="main"><div class="t">${E(s.name)}</div>${s.address ? `<div class="s">${E(s.address)}</div>` : ''}</div></button>`).join('')
        + `<button class="cell action" data-act-store>＋ Добавить магазин</button></div>
        <div class="section-h"><span>Контроль</span></div><div class="list">
          <button class="cell action" data-act-history>История изменений</button></div>
        <div class="section-h"><span>Общая ссылка для представителей</span></div><div class="list">
          <button class="cell action" data-shared="copy">Скопировать ссылку</button>
          <button class="cell action" data-shared="wa">Отправить в WhatsApp</button>
          <button class="cell action" data-shared="open">Открыть</button>
          <button class="cell action" data-shared="reset">Выдать новую ссылку</button></div>
        <div class="footer-note">Одна ссылка для всех: кто и на какое число записан на выплату. Выплаченные не видны. Новая ссылка отключает старую.</div>
        ${window.APP_CONFIG.STORAGE_MODE !== 'github' && st.dbMb != null ? `<div class="section-h"><span>Место</span></div><div class="list"><div class="cell static"><div class="main">База данных</div>
          <div class="value" style="color:var(--${st.dbMb >= 400 ? 'red' : 'label2'})">${st.dbMb} МБ из 500</div></div></div>
          ${st.dbMb >= 400 ? '<div class="footer-note warn">База почти заполнена — сообщите, чтобы перенести старые документы в архив.</div>' : ''}` : ''}`;
    } else {
      html += `<div class="list" style="margin-top:12px"><div class="cell static">${A.av(st.me.full_name)}
        <div class="main"><div class="t"><b>${E(st.me.full_name)}</b></div><div class="s">${E(st.me.login)} · ${roleName(st.me)}</div></div></div></div>`;
    }
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone) {
      html += `<div class="section-h"><span>На iPhone</span></div><div class="list"><div class="cell static"><div class="main"><div class="s" style="white-space:normal">
        Safari → «Поделиться» → «На экран Домой». Приложение откроется без адресной строки, как обычное.</div></div></div></div>`;
    }
    html += `<div class="section-h"><span>Связь</span></div><div class="list"><button class="cell action" id="netcheck">Проверить связь</button></div>
      <div class="footer-note">Проверьте доступность сайта и хранилища, если данные не обновляются.</div>
      <p class="footer-note"><a href="recovery.html">Скачать сохранённые записи в Excel</a></p>
      <p class="footer-note"><a href="data.html">Как хранятся данные</a></p>`;
    html += `<div class="section-h"><span>Оформление</span></div><div class="segmented" id="theme">${[['light', 'Светлое'], ['dark', 'Тёмное'], ['auto', 'Как в системе']]
      .map(([k, l]) => `<button data-k="${k}" class="${A.getTheme() === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="section-h"><span>Размер текста</span></div><div class="segmented" id="fz">${[['n', 'Обычный'], ['l', 'Крупный'], ['xl', 'Очень крупный']]
      .map(([k, l]) => `<button data-k="${k}" class="${A.getFz() === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="list" style="margin-top:24px"><button class="cell danger" id="logout">Выйти</button></div>`;
    setBody(html);
    $('body').querySelectorAll('[data-store]').forEach((c) => c.addEventListener('click', () => storeForm(storeById(c.dataset.store))));
    $('body').querySelector('[data-act-store]')?.addEventListener('click', () => storeForm());
    $('body').querySelector('[data-act-history]')?.addEventListener('click', () => historySheet());
    $('body').querySelectorAll('[data-shared]').forEach((c) => c.addEventListener('click', () => sharedLink(c.dataset.shared)));
    $('body').querySelectorAll('[data-staff]').forEach((c) => c.addEventListener('click', () => staffForm(st.staff.find((s) => s.user_id === c.dataset.staff))));
    $('body').querySelector('[data-act-add]')?.addEventListener('click', () => staffForm());
    $('netcheck').addEventListener('click', netCheck);
    if(isAdmin()) { const registry=document.createElement('button');registry.className='btn plain';registry.textContent='Подготовить выплаты на день';registry.onclick=()=>preparationRegistry();$('body').prepend(registry); }
    $('body').querySelector('[data-work-guide]')?.addEventListener('click', A.openGuide);
    $('body').querySelector('[data-work-attention]')?.addEventListener('click', openAttention);
    $('body').querySelector('[data-work-operations]')?.addEventListener('click', A.openOperations);
    $('theme').addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.k; if (k) { A.haptic(); A.setTheme(k); renderMore(); } });
    $('fz').addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.k; if (k) { A.haptic(); A.setFz(k); renderMore(); } });
    $('logout').addEventListener('click', async () => {
      const owner = accountId;
      const { error } = await sb.auth.signOut({ scope: 'local' });
      if (fail(error)) return;
      if (owner) await localCopy.remove('copy', owner).catch(() => {});
      useAccount(null); showLogin();
    });
  }


  // =====================================================================
  // ЗАПИСЬ ДАННЫХ: работа без сети, кэш, отмена действия
  // =====================================================================
  const QKEY = 'sverka-queue', CKEY = window.APP_CONFIG.GITHUB_PREVIEW?'sverka-cache-preview:'+window.APP_CONFIG.GITHUB_STORE:'sverka-cache';
  // crypto.randomUUID нет в старых iOS/Android — запасной вариант на getRandomValues
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const isNetErr = (e) => !navigator.onLine || e?.retryable === true || e?.status === 0 || e?.name === 'AbortError' ||
    /Failed to fetch|NetworkError|Load failed|network|fetch|AbortError|aborted/i.test(e?.message || String(e || ''));
  let accountId = null, queue = [], queueBlocked = false, queueWork = Promise.resolve(), queueReady = Promise.resolve(), queueReadFailed = false, reviewItems = [];
  let cacheWriteFailed = false, cacheCopyExists = false, cacheCopyAt = null;
  let cacheSerial = 0;
  const queueKey = (owner) => `${QKEY}:${sb.auth.storageKey}:${owner}`;
  const localCopy = A.localCopy = window.LocalCopyService.create({project:sb.auth.storageKey,repository:window.LocalCopyRepository.create({project:sb.auth.storageKey,currentOwner:storedAccount,normalizeCopy:window.LocalCopyService.normalize,
    legacy:(slot,owner)=>slot==='copy'?CKEY:queueKey(owner)+(slot==='review'?':payout-review':'')})});
  const payoutReviews = () => accountId ? reviewItems : [];
  async function prepareQueue(items, owner) {
    const { ready, review } = A.reviewPayoutQueue(items);
    if (!review.length) return items;
    const prior = await localCopy.read('review', owner) || [];
    const byId = new Map([...prior, ...review].map((w) => [w.id, w]));
    // Сначала сохраняем исходные команды; только после этого убираем неподтверждённый статус.
    const reviews = [...byId.values()];
    await localCopy.write('review', owner, reviews);
    if (owner === accountId) reviewItems = reviews;
    await saveQueue(ready, owner);
    return ready;
  }
  async function finishPayoutReview(id) {
    const owner = accountId;
    try {
      const reviews = payoutReviews().filter((w) => w.id !== id);
      await localCopy.write('review', owner, reviews);
      if (owner !== accountId) return;
      reviewItems = reviews;
      offlineBar();
    } catch { A.toast('Не удалось сохранить результат проверки на устройстве', true); }
  }
  function payoutQueueReview() {
    const items = payoutReviews();
    const api = A.sheet({ title: 'Проверить прежние отметки', left: 'Закрыть', body:
      '<div class="footer-note">Старая версия сохранила отметки без сети. Проверьте фактическую выдачу денег и подтвердите её в записи.</div><div class="list">' +
      items.map((w) => { const p = st.payouts.find((x) => x.id === w.id); return `<button class="cell action" data-review="${E(w.id)}">${E(p ? repLabel(repById(p.rep_id)) + ' · ' + A.fmtMoney(p.amount) : 'Прежняя запись — проверить после обновления')}</button>`; }).join('') + '</div>' });
    api.body.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', () => {
      if (!st.payouts.some((p) => p.id === b.dataset.review)) return A.toast('Запись не загружена. Обновите список и проверьте её в истории', true);
      payoutDetail(b.dataset.review);
    }));
  }
  function useAccount(owner) {
    if (owner === accountId) return;
    accountGeneration++;
    resetRange(); findController?.abort(); findSeq++; invoiceSearchCache.clear();
    if (accountId) {
      A.dismissOverlays();
      $('page').textContent = '';
      for (const pending of pendingDeletes.values()) clearTimeout(pending.timer);
      pendingDeletes.clear();
      st.tab = 'payouts';
      st.one = { stats: null, rows: null, view: 'reps', flt: 'all', limit: 150, seq: st.one.seq + 1 };
    }
    accountId = owner; st.me = null; st.lastSync = null; queue = []; queueBlocked = false; queueReadFailed = false; reviewItems = []; cacheSerial++;
    cacheWriteFailed = false; cacheCopyExists = false; cacheCopyAt = null; offlineBar();
    clearTimeout(preferenceTimer); st.workbenchLoaded = false; st.workspace = {}; st.favorites = []; st.scroll = {}; st.workFilter = {}; st.tableMode = {};
    st.q = { orders: '', payouts: '', dir: '' }; st.seg = { today: 'today', orders: 'wait', payouts: 'to_pay', dir: 'reps' }; st.per = { orders: A.period('week'), payouts: A.period('month'), one: A.period('month'), hist: A.period('week') };
    queueReady = owner ? loadOwnerQueue(owner).catch(() => { if (owner === accountId) { queueReadFailed = queueBlocked = true; offlineBar(); } }) : Promise.resolve();
  }
  async function loadOwnerQueue(owner) {
    const saved = await localCopy.read('queue', owner);
    const reviews = await localCopy.read('review', owner);
    if (owner !== accountId) return;
    reviewItems = reviews || [];
    if (saved) { const ready = await prepareQueue(saved, owner); if (owner === accountId) queue = ready; return; }
    // Старая очередь переносится только при совпадении сохранённой учётной записи.
    try {
      const cache = await localCopy.read('copy', owner), raw = localStorage.getItem(QKEY), legacy = JSON.parse(raw || 'null');
      if (owner === accountId && cacheMatches(cache) && Array.isArray(legacy) && legacy.length) {
        await saveQueue(legacy, owner);
        const ready = await prepareQueue(legacy, owner);
        if (owner !== accountId) return;
        queue = ready;
        if (localStorage.getItem(QKEY) === raw) localStorage.removeItem(QKEY);
      }
    } catch { /* исходная очередь остаётся доступной после освобождения места */ }
  }
  async function saveQueue(items, owner) {
    try { await localCopy.write('queue', owner, items); }
    catch { throw new Error('Не удалось сохранить очередь на устройстве. Освободите место и повторите действие.'); }
    if (owner === accountId) { queue = items; offlineBar(); }
  }
  function withQueue(owner, run) {
    const ready = queueReady;
    const work = async () => { await ready;
      if (owner !== accountId) throw new Error('Учётная запись изменилась');
      if (queueReadFailed) { await loadOwnerQueue(owner); queueReadFailed = false; }
      return navigator.locks ? navigator.locks.request(queueKey(owner), run) : run(); };
    const next = queueWork.then(work);
    queueWork = next.catch(() => {});
    return next;
  }
  const listOf = (table) => (table === 'orders' ? st.orders : st.payouts);
  const cacheMatches = (cache) => accountId && cache?.me?.user_id === accountId &&
    (!cache.project || cache.project === sb.auth.storageKey);

  const records = new window.RecordService.Records({
    repository: window.RecordRepository.create(sb),
    currentOwner: () => accountId,
    record: (table, id) => listOf(table).find(row => row.id === id),
  });
  const send = (w, owner, options) => records.send(w, owner, options);
  // Местное отражение изменения (до ответа сервера или без сети)
  function applyLocal(w, pending) {
    const list = listOf(w.table);
    if (w.op === 'delete') { const i = list.findIndex((x) => x.id === w.id); if (i >= 0) list.splice(i, 1); return; }
    let row = list.find((x) => x.id === w.id);
    if (!row) {
      const now = new Date().toISOString();
      row = { id: w.id, status: w.table === 'orders' ? 'ordered' : 'to_pay', created_at: now, updated_at: now, created_by: st.me?.user_id, ...w.row };
      list.unshift(row);
    } else { if(pending&&w.table==='payouts'&&row.status==='paid')return;Object.assign(row,w.row); }
    if (w.row.status === 'delivered' && !row.delivered_at) row.delivered_at = new Date().toISOString();
    if (w.row.status && w.row.status !== 'delivered') row.delivered_at = null;
    if (w.row.status === 'paid' && !row.paid_at) row.paid_at = new Date().toISOString();
    if (w.table === 'payouts' && w.row.status && w.row.status !== 'paid') { row.paid_at = null; row.received_at = null; }
    row._pending = pending;
  }
  function applyServerWrite(w, data) {
    if (!data) { applyLocal(w, false); return; }
    const list = listOf(w.table);
    const row = list.find((x) => x.id === w.id);
    if (row) { Object.assign(row, data); delete row._pending; }
    else list.unshift(data);
  }
  const saveNotice = (r, confirmed = 'Сохранено') => r.local || r.offline
    ? 'На устройстве · ожидает подтверждения общей базы'
    : r.pending ? 'Запрос отправлен · синхронизируется' : confirmed;
  // Записать: сразу на сервер; без сети — в очередь, отправится сама
  async function write(table, op, id, row = {}, options = {}) {
    const owner = accountId;
    if (!owner) throw new Error('Войдите в учётную запись');
    const w = { table, op, id: id || uuid(), row, queue_version: 2, ...(op === 'update' && (options.expectedUpdatedAt || listOf(table).find(x => x.id === id)?.updated_at) ? {expectedUpdatedAt: options.expectedUpdatedAt || listOf(table).find(x => x.id === id)?.updated_at} : {}) };
    return withQueue(owner, async () => {
      if (owner !== accountId) throw new Error('Сессия изменилась. Войдите в ту же учётную запись.');
      if(listOf(table).find(x=>x.id===w.id)?._pending)throw new Error('Эта запись ещё синхронизируется. Можно продолжать работу с другими записями.');
      await flushQueue(owner);
      if (owner !== accountId) throw new Error('Сессия изменилась. Войдите в ту же учётную запись.');
      if (!queue.length && navigator.onLine) {
        try {
          const data = await send(w, owner,{background:true});
          if (owner === accountId) {
            if(data?._queued)applyLocal(w,true);else applyServerWrite(w, data);
            cacheSave();
          }
          return { id: w.id, offline: false, pending:!!data?._queued, local:!!data?._local };
        } catch (e) { if (!isNetErr(e)) throw e; }
      }
      if (queueBlocked || owner !== accountId) throw new Error('Очередь изменений не отправлена. Проверьте связь и обновите список.');
      await saveQueue([...queue, w], owner);
      applyLocal(w, true); cacheSave();
      return { id: w.id, offline: true };
    });
  }
  function flush() {
    const owner = accountId;
    return owner ? withQueue(owner, () => flushQueue(owner)) : Promise.resolve(0);
  }
  async function flushQueue(owner) {
    if (owner !== accountId) return 0;
    try { const ready = await prepareQueue(await localCopy.read('queue', owner) || queue, owner); if (owner !== accountId) return 0; queue = ready; }
    catch { if (owner === accountId) { queueBlocked = true; if (window.document) A.toast('Не удалось прочитать или сохранить очередь. Не очищайте данные сайта', true); } return 0; }
    let sent = 0;
    // Передаём небольшими порциями: новая запись не ждёт всю прежнюю очередь.
    while (sent < 4 && queue.length && navigator.onLine && owner === accountId) {
      const items = queue;
      try {
        const data = await send(items[0], owner, {background:true});
        await saveQueue(items.slice(1), owner);
        if (owner === accountId) { if(data?._queued)applyLocal(items[0],true);else applyServerWrite(items[0], data); cacheSave(); queueBlocked = false; }
        sent++;
      }
      catch (e) {
        if (owner === accountId && !isNetErr(e) && !queueBlocked) {
          queueBlocked = true;
          A.toast('Не удалось отправить изменение: ' + humanError(e), true);
        }
        break;
      }
    }
    if (sent && owner === accountId && queue.length && !queueBlocked) setTimeout(() => { if(owner===accountId)flush().catch(e=>A.toast(humanError(e),true)); },0);
    return sent;
  }
  function applyQueue() {
    // Даже при переполненном хранилище прежняя очередь не изображает неподтверждённую выдачу.
    for (const w of A.reviewPayoutQueue(queue).ready) applyLocal(w, true);
  }
  async function cacheSave() {
    if (!accountId || st.me?.user_id !== accountId) return;
    const owner = accountId, serial = ++cacheSerial;
    try {
      const savedAt = new Date().toISOString();
      await localCopy.write('copy', owner, { project: sb.auth.storageKey, savedAt, lastSync: st.lastSync || null, historyFrom: loadedFrom, me: st.me, reps: st.reps, stores: st.stores, orders: st.orders, payouts: st.payouts, access: st.access, repUsers: st.repUsers, staff: st.staff, unrec: st.unrec, open1c: st.open1c, dbMb: st.dbMb });
      if (owner !== accountId || serial !== cacheSerial) return true;
      cacheWriteFailed = false; cacheCopyExists = true; cacheCopyAt = savedAt;
    } catch {
      if (owner !== accountId || serial !== cacheSerial) return false;
      cacheWriteFailed = true; cacheCopyExists = false; cacheCopyAt = null;
      // Прежняя копия остаётся доступной; её дату нельзя выдавать за свежую.
      try {
        const saved = await localCopy.read('copy', owner);
        if (owner !== accountId || serial !== cacheSerial) return false;
        if (cacheMatches(saved) && saved.me.active === true && ['admin','employee'].includes(saved.me.role)) { cacheCopyExists = true; cacheCopyAt = saved.savedAt || null; }
      } catch { /* предупреждение сохраняется и при отказе чтения */ }
    }
    offlineBar(); return !cacheWriteFailed;
  }
  async function cacheLoad(valid = () => true) {
    const owner = accountId;
    if (!owner) return false;
    try {
      await queueReady;
      const c = await localCopy.read('copy', owner);
      if (owner !== accountId || !valid()) return false;
      if (!cacheMatches(c)) return false;
      Object.assign(st, c);
      resetRange(typeof c.historyFrom === 'string' && (c.historyFrom === HISTORY_START || /^\d{4}-\d\d-\d\d$/.test(c.historyFrom)) && c.historyFrom <= A.today() ? c.historyFrom : undefined);
      return true;
    } catch { return false; }
  }
  // Полоска «нет сети»
  function offlineBar() {
    if (!window.document) return;
    let bar = $('offline');
    if (!bar) { bar = document.createElement('div'); bar.id = 'offline'; bar.className = 'offline-bar'; bar.setAttribute('role','status'); document.body.append(bar); }
    const off = !navigator.onLine, n = queue.length;
    const reviews = payoutReviews().length;
    const connection = off ? (n ? `Нет сети · не отправлено: ${n}. Отправится само` : cacheWriteFailed && !cacheCopyExists ? 'Нет сети · показаны данные открытого экрана' : 'Нет сети · показаны сохранённые данные')
      : n ? (queueBlocked ? `Не удалось отправить изменений: ${n}` : `Ожидают отправки: ${n}`) : reviews ? `Проверить прежние отметки выдачи: ${reviews}` : st.cacheStale ? 'Показаны сохранённые данные · обновите перед сверкой' : '';
    const stamp = cacheWriteFailed && cacheCopyAt && Number.isFinite(Date.parse(cacheCopyAt)) ? new Date(cacheCopyAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}) : 'дата неизвестна';
    const copy = !cacheWriteFailed ? '' : cacheCopyExists
      ? `Копия на устройстве не обновлена. Аварийный Excel использует прежнюю копию: ${stamp}. Освободите место и повторите обновление`
      : 'Копия на устройстве не сохранена. Аварийный Excel пока недоступен. Освободите место и повторите обновление';
    let legacyQueue = false; try { legacyQueue = !!localStorage.getItem(QKEY); } catch { /* предупреждение о недоступной очереди показывается отдельно */ }
    const protection = queueReadFailed ? 'Не удалось прочитать местную очередь. Не очищайте данные сайта' : localCopy.warning(accountId) || legacyQueue ? 'Часть прежних сведений ещё не защищена: перенос не завершён. Исходные данные сохранены; не очищайте данные сайта' : '';
    bar.textContent = [connection, copy, protection].filter(Boolean).join(' · ');
    bar.onclick = reviews && isAdmin() ? payoutQueueReview : st.cacheStale ? () => updates.tick(true) : null;
    bar.classList.toggle('show', !!(st.me && (off || n || reviews || st.cacheStale || cacheWriteFailed || protection)));
  }
  window.addEventListener('online', async () => { offlineBar(); if (!st.me && storedAccount()) { await boot(); return; } await refresh(true); offlineBar(); });
  window.addEventListener('offline', offlineBar);

  // Выдача денег подтверждается только онлайн: неопределённый результат нельзя ставить в очередь.
  const issuingPayouts = new Set();
  async function issuePayout(row, paid) {
    if (issuingPayouts.has(row.id)) return;
    const owner = accountId, expected = row.updated_at;
    let requestSent = false;
    issuingPayouts.add(row.id);
    try {
      if (!isAdmin()) throw new Error('Выдачу подтверждает только администратор');
      if (!navigator.onLine || row._pending || !expected) throw new Error('Для подтверждения выдачи подключитесь к сети и дождитесь сохранения записи');
      const question = paid
        ? `Подтвердить передачу денег: ${repLabel(repById(row.rep_id))}, ${A.fmtMoney(row.amount)}? Нажимайте после фактической выдачи.`
        : `Отменить отметку о выдаче ${A.fmtMoney(row.amount)}: ${repLabel(repById(row.rep_id))}?${row.received_at ? ' Представитель уже подтвердил получение.' : ''} Запись снова будет ожидать выдачи.`;
      if (!(await confirmAct(question))) return;
      await withQueue(owner, async () => {
        await flushQueue(owner);
        if (queue.length || owner !== accountId) throw new Error('Дождитесь отправки изменений и обновите список');
        const { data: { session }, error: sessionError } = await sb.auth.getSession();
        if (sessionError) throw sessionError;
        if (session?.user.id !== owner || owner !== accountId) throw new Error('Сессия изменилась. Обновите страницу');
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
        let result;
        try {
          requestSent = true;
          result = await sb.rpc('set_payout_paid', { p_id: row.id, p_paid: paid, p_expected_updated_at: expected })
            .setHeader('Authorization', `Bearer ${session.access_token}`).abortSignal(ctl.signal);
        } finally { clearTimeout(timer); }
        if (result.error) throw result.error;
        if (!result.data || result.data.id !== row.id) throw new Error('Сервер не подтвердил изменение. Обновите список');
        if (owner !== accountId) return;
        applyServerWrite({ table: 'payouts', id: row.id }, result.data);
        await finishPayoutReview(row.id);
        cacheSave(); rerender(); A.haptic();
        A.toast(paid ? 'Деньги выданы' : 'Отметка о выдаче отменена');
      });
    } catch (e) {
      A.toast(requestSent && isNetErr(e) ? 'Ответ о выдаче не получен. Обновите список и проверьте статус перед повторным действием.' : humanError(e), true);
      if (e.code === '40001' && owner === accountId) await refresh(true);
    } finally { issuingPayouts.delete(row.id); }
  }
  // Статусы заказов допускают очередь и отмену; выдача денег — отдельную защищённую команду.
  async function changeStatus(table, id, status, msg) {
    const row = listOf(table).find((x) => x.id === id); if (!row) return;
    if (table === 'payouts') return issuePayout(row, status === 'paid');
    const prev = row.status;
    try {
      const r = await write(table, 'update', id, { status });
      rerender();
      A.toast(r.offline ? msg + ' · отправится при появлении сети' : msg, false, { label: 'Вернуть', run: async () => {
        try { await write(table, 'update', id, { status: prev }); rerender(); A.haptic(); } catch (e) { A.toast(humanError(e), true); }
      } });
    } catch (e) { A.toast(humanError(e), true); }
  }
  // Удаление с отсрочкой 5 секунд: можно вернуть
  const pendingDeletes = new Map();
  function deleteWithUndo(table, id, label) {
    const list = listOf(table), i = list.findIndex((x) => x.id === id); if (i < 0) return;
    const [row] = list.splice(i, 1); rerender();
    const timer = setTimeout(() => commitDelete(table, id, row, i), 5000);
    pendingDeletes.set(id, { table, row, i, timer });
    A.toast(label, false, { label: 'Вернуть', run: () => {
      const p = pendingDeletes.get(id); if (!p) return;
      clearTimeout(p.timer); pendingDeletes.delete(id); listOf(table).splice(Math.min(p.i, listOf(table).length), 0, p.row); rerender(); A.haptic();
    } });
  }
  async function commitDelete(table, id, row, i) {
    const owner = accountId;
    pendingDeletes.delete(id);
    try { await write(table, 'delete', id); }
    catch (e) {
      if (owner !== accountId) return;
      const list = listOf(table);
      if (!list.some((item) => item.id === id)) list.splice(Math.min(i, list.length), 0, row);
      rerender(); A.toast(humanError(e), true);
    }
  }
  // Закрыли вкладку раньше 5 секунд — удаление всё равно выполняется
  window.addEventListener('pagehide', () => { for (const [id, p] of pendingDeletes) { clearTimeout(p.timer); commitDelete(p.table, id, p.row, p.i); } });
  function rerender() { if (!st.me) return; (render.body || render)(); renderTabs(); }

  // ---------- проверка связи ----------
  $('login-check').addEventListener('click', netCheck);
  async function netCheck() {
    const api = A.sheet({ title: 'Проверка связи', left: 'Закрыть', body: '<div class="list" id="nc" style="margin-top:8px"></div><div class="footer-note" id="ncn"></div>' });
    const box = api.body.querySelector('#nc'), note = api.body.querySelector('#ncn'), rows = [];
    const row = (k, v, ok) => `<div class="cell static"><div class="main">${E(k)}</div><div class="value" style="text-align:right;color:var(--${ok == null ? 'label2' : ok ? 'green' : 'red'})">${E(v)}</div></div>`;
    const show = (extra = '') => { box.innerHTML = rows.join('') + extra; };
    const kb = (n) => Math.max(1, Math.round(n / 1024)) + ' КБ', sec = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' с';
    async function measure(url, opts = {}) {
      const t0 = performance.now(), ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
      let got = 0, status;
      try {
        const r = await fetch(url, { ...opts, signal: ctl.signal, cache: 'no-store' });
        status = r.status;
        const rd = r.body?.getReader();
        if (rd) for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; }
        return { ok: r.ok, status, got, ms: performance.now() - t0 };
      } catch { return { ok: false, status, got, ms: performance.now() - t0, interrupted: true }; } finally { clearTimeout(to); }
    }
    // разовый сбой (например, сразу после включения/выключения VPN) — повторить один раз
    const measure2 = async (url, opts) => { const m = await measure(url, opts); if (m.ok) return m; const r = await measure(url, opts); r.retried = true; return r; };
    const res = (m) => m.ok ? `HTTP ${m.status}, ${kb(m.got)} за ${sec(m.ms)}`
      : m.status && !m.interrupted ? `HTTP ${m.status}` : m.got ? `Ответ оборвался на ${kb(m.got)}` : `Нет ответа (${sec(m.ms)})`;
    rows.push(row('Интернет', navigator.onLine ? 'есть' : 'нет', navigator.onLine));
    show(row('Сайт (GitHub)', 'проверяю…'));
    const site = await measure2(new URL('app.html', location.href).href);
    rows.push(row('Сайт (GitHub)', res(site), site.ok));
    if (window.APP_CONFIG.STORAGE_MODE === 'github') {
      show(row('Хранилище (GitHub)', 'проверяю…'));
      const head = await measure2(`https://api.github.com/repos/${window.APP_CONFIG.GITHUB_REPO}/git/ref/heads/github-data`);
      rows.push(row('Хранилище (GitHub)', res(head), head.ok));
      if (!st.me) {
        show();
        note.textContent = head.ok ? 'Хранилище отвечает. Если войти не удаётся, сообщите администратору текст ошибки на форме входа.'
          : 'Хранилище недоступно. Передайте администратору результаты этой проверки.';
        return;
      }
      show(row('Рабочие данные', 'проверяю…'));
      const started = performance.now();
      try {
        const { data, error } = await sb.rpc('app_bootstrap');
        if (error) throw error;
        if (!data?.me) throw new Error('Не получен профиль пользователя');
        rows.push(row('Рабочие данные', `Получены за ${sec(performance.now() - started)}`, true));
        note.textContent = 'Рабочие данные получены из GitHub.';
      } catch (error) {
        rows.push(row('Рабочие данные', humanError(error), false));
        note.textContent = 'Рабочие данные загрузить не удалось. Передайте администратору результаты этой проверки.';
      }
      show();
      return;
    }
    show(row('Сервер входа', 'проверяю…'));
    const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
    const small = await measure2(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_KEY } });
    rows.push(row('Сервер входа', res(small), small.ok));
    if (!st.me) {
      show();
      note.textContent = small.ok ? 'Сервер отвечает. Если войти не удаётся, сообщите администратору текст ошибки на форме входа.'
        : 'Сервер входа недоступен. Передайте администратору результаты этой проверки.';
      return;
    }
    show(row('База: все данные', 'проверяю…'));
    const session = await sb.auth.getSession().catch(() => null);
    const token = session?.data.session?.access_token;
    const big = await measure2(`${SUPABASE_URL}/rest/v1/rpc/app_bootstrap`, { method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token || SUPABASE_KEY}`, 'Content-Type': 'application/json' }, body: '{}' });
    rows.push(row('База: все данные', res(big), big.ok)); show();
    note.textContent = big.ok ? 'Рабочие данные дошли полностью.'
      : 'Рабочие данные загрузить не удалось. Передайте администратору результаты этой проверки.';
  }

  // ---------- быстрые действия свайпом по строке ----------
  const quickStatus = changeStatus;
  function swipeActions(cell) {
    if (cell.dataset.id) {
      const o = st.orders.find((x) => x.id === cell.dataset.id);
      if (!o || o.status !== 'ordered') return o ? [{ label: 'Ожидается', color: 'blue', run: () => quickStatus('orders', o.id, 'ordered', 'Заказ снова ожидается') }] : [];
      return [{ label: 'Пришёл', color: 'green', run: () => quickStatus('orders', o.id, 'delivered', 'Отмечено: пришёл') },
        { label: 'Отменить', color: 'red', run: () => quickStatus('orders', o.id, 'cancelled', 'Заказ отменён') }];
    }
    const p = st.payouts.find((x) => x.id === cell.dataset.pay);
    if (!p || !isAdmin()) return [];
    if (p.status === 'paid') return [{ label: 'Отменить выдачу', color: 'gray', run: () => quickStatus('payouts', p.id, 'to_pay', 'Отметка о выдаче отменена') }];
    return [{ label: 'Деньги выданы', color: 'green', run: () => quickStatus('payouts', p.id, 'paid', 'Деньги выданы') }];
  }
  A.swipeRows($('page'), swipeActions);
  // Ветка ИП в списках сворачивается/разворачивается нажатием на заголовок
  document.addEventListener('click', (e) => {
    const h = e.target.closest('.co-h'); if (!h) return;
    h.closest('.tgrp')?.classList.toggle('closed'); A.haptic();
  });
  A.pullToRefresh(() => refresh(true, true));


  // =====================================================================
  // 1С (админ): всё по документам 1С в одном месте — долг и его возраст, приход и оплаты по месяцам,
  // неоплаченные накладные (по поставщикам / по накладным), загрузка, выгрузка в Excel, удаление за период
  // =====================================================================
  const AGE = [['a', 'до 30 дней', 'var(--age1)'], ['b', '31–60 дней', 'var(--age2)'], ['c', '61–90 дней', 'var(--age3)'], ['d', 'больше 90', 'var(--age4)']];
  const MON = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const shortMoney = (v) => { const n = Math.abs(Number(v) || 0);
    return n >= 1e6 ? (n / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' млн' : n >= 1e3 ? Math.round(n / 1e3).toLocaleString('ru-RU') + ' тыс' : String(Math.round(n)); };
  st.one = { stats: null, rows: null, view: 'reps', flt: 'all', limit: 150, seq: 0 };
  // Открыть «1С» сразу на нужном фильтре (например, из итогов загрузки — «без записи»)
  function openOneC(flt = 'all') { st.one.flt = flt; st.one.limit = 150; openTab('sum'); }
  function renderSummary() {
    frame('1С', null, 'sum', 'Поставщик, № накладной, сумма');
    $('body').innerHTML = `<div id="one-top"></div><div id="one-list">${A.skeleton(6)}</div>
      <div class="section-h"><span>Данные 1С</span></div><div class="list">
        <button class="cell action" data-one="all-docs">Все загруженные документы</button>
        <button class="cell action" data-one="import">Загрузить из 1С</button>
        <button class="cell action" data-one="factual">Фактические долги по бумажным накладным</button>
        <button class="cell action" data-one="registers">Причины возвратов и списаний</button>
        <button class="cell action" data-one="xls">Выгрузить в Excel</button>
        <button class="cell danger" data-one="purge">Удалить загруженное за период</button></div>
      <div class="footer-note">Справочник, списки документов, ведомость взаиморасчётов и отчёты по причинам можно выбрать одновременно.
        Повторная загрузка обновляет изменения, копий не будет.</div>`;
    $('body').addEventListener('click', oneClick);
    render.body = drawOneList;
    drawOneList.qs = !!(st.q.sum || '').trim(); drawOneTop(); drawOneList();
    if (!navigator.onLine) { if (!st.one.rows) $('one-list').innerHTML = A.emptyState('Нет сети', 'Подключитесь к интернету и повторите загрузку') + '<button type="button" class="btn plain" data-one="retry">Повторить загрузку</button>'; return; }
    const my = ++st.one.seq;
    Promise.all([sb.rpc('summary_stats'), sb.rpc('open_invoices')]).then(([a, b]) => {
      if (my !== st.one.seq || st.tab !== 'sum' || !$('one-list')) return;
      if (a.error || b.error) { $('one-list').innerHTML = A.emptyState('Не удалось загрузить данные 1С', humanError(a.error || b.error)) + '<button type="button" class="btn plain" data-one="retry">Повторить загрузку</button>'; return; }
      st.one.stats = a.data; st.one.rows = b.data || []; drawOneTop(); drawOneList();
    });
  }
  // Верх: сколько не оплачено и как давно, приход и оплаты по месяцам (при поиске скрыт)
  function drawOneTop() {
    const box = $('one-top'), d = st.one.stats; if (!box) return;
    if ((st.q.sum || '').trim() || !d) { box.innerHTML = ''; return; }
    const ag = d.aging || {}, total = Number(d.open?.sum || 0);
    const bar = AGE.map(([k, , c]) => { const v = Number(ag[k]?.sum || 0); return v > 0 ? `<span style="flex:${v};background:${c}" title="${A.fmtMoney(v)}"></span>` : ''; }).join('');
    let html = `<div class="kpi">
        <div class="lbl">Не оплачено по накладным</div>
        <div class="big">${A.fmtMoney(total)}</div>
        ${total ? `<div class="agebar" role="img" aria-label="Возраст долга">${bar}</div>
        <div class="age-legend">${AGE.map(([k, l, c]) => `<div><i style="background:${c}"></i><span><span class="t">${l}</span>
          <b>${A.fmtMoney(ag[k]?.sum || 0)}</b></span></div>`).join('')}</div>` : ''}
        <div class="footer-note" style="margin:12px 0 0">${Number(d.open?.n || 0).toLocaleString('ru-RU')} накл. без расходника${d.debt != null ? ` · по взаиморасчётам ${A.fmtMoney(d.debt)}` : ''}</div>
      </div>`;
    const months = (d.months || []).slice(-12);
    if (months.length) {
      const W = 340, H = 168, top = 8, base = 140, left = 34;
      const max = Math.max(1, ...months.flatMap((m) => [Number(m.in), Number(m.pay)]));
      const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); const f = max / p; return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => x >= f) || 10) * p; })();
      const y = (v) => base - (Number(v) / nice) * (base - top);
      const slot = (W - left) / months.length, bw = Math.max(4, Math.min(12, (slot - 8) / 2));
      const rbar = (x, v, cls) => { const yy = y(v), h = base - yy; if (h < 0.5) return '';
        const r = Math.min(3, h, bw / 2); return `<path class="${cls}" d="M${x},${base}V${yy + r}Q${x},${yy} ${x + r},${yy}H${x + bw - r}Q${x + bw},${yy} ${x + bw},${yy + r}V${base}Z"/>`; };
      const grid = [0, 0.5, 1].map((f) => `<line x1="${left}" x2="${W}" y1="${y(nice * f)}" y2="${y(nice * f)}"/><text class="ax" x="${left - 6}" y="${y(nice * f) + 4}" text-anchor="end">${f ? shortMoney(nice * f) : '0'}</text>`).join('');
      const marks = months.map((m, i) => { const cx = left + slot * i + slot / 2, mo = Number(m.m.slice(5)) - 1;
        return `<rect class="hit" data-m="${i}" x="${left + slot * i}" y="${top}" width="${slot}" height="${H - top}" rx="6"/>
          ${rbar(cx - bw - 1, m.in, 'bar-in')}${rbar(cx + 1, m.pay, 'bar-pay')}
          <text class="ax" x="${cx}" y="${base + 16}" text-anchor="middle">${MON[mo]}</text>`; }).join('');
      html += `<div class="section-h"><span>Приход и оплаты по месяцам</span></div>
        <div class="chart"><div class="legend"><span><i style="background:var(--c-in)"></i>Пришло</span><span><i style="background:var(--c-pay)"></i>Оплачено</span></div>
          <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Приход и оплаты по месяцам"><g class="grid">${grid}</g>${marks}</svg>
          <div class="footer-note" style="margin:6px 4px 0">Нажмите на месяц — цифры за него появятся выше.</div></div>`;
    }
    // «За период»: пришло, оплачено, возвраты — по выбранному дню, неделе, месяцу или своему периоду
    const perHtml = `<div class="section-h"><span>За период</span></div>${A.periodBar(st.per.one)}<div id="one-per">${A.skeleton(1)}</div>`;
    const at = html.indexOf('<div class="section-h"><span>Приход и оплаты');
    html = at < 0 ? html + perHtml : html.slice(0, at) + perHtml + html.slice(at);
    box.innerHTML = html;
    A.bindPeriod(box, () => st.per.one, (np) => { st.per.one = np; drawOneTop(); });
    const P = st.per.one, sel = P.k === 'month' ? P.a.slice(0, 7) : null;
    box.querySelectorAll('.hit').forEach((h) => h.classList.toggle('on', months[Number(h.dataset.m)]?.m === sel));
    box.querySelector('svg')?.addEventListener('click', (e) => {
      const h = e.target.closest('.hit'); if (!h) return;
      A.haptic(); st.per.one = A.period('month', months[Number(h.dataset.m)].m + '-01'); drawOneTop();
    });
    const r = A.periodRange(P) || { from: '2000-01-01', to: A.today() }, my = ++drawOneTop.seq;
    sb.rpc('docs_stats', { p_from: r.from, p_to: r.to }).then(({ data, error }) => {
      const el = $('one-per'); if (!el || my !== drawOneTop.seq) return;
      if (error) { el.innerHTML = `<div class="footer-note warn">${E(humanError(error))}</div>`; return; }
      const v = (k) => Number(data?.[k]?.sum || 0), n = (k) => Number(data?.[k]?.n || 0);
      const diff = v('in') - v('pay') - v('ret');
      el.innerHTML = `<div class="per-card">
        <span>Пришло${n('in') ? ` · ${n('in').toLocaleString('ru-RU')} накл.` : ''}</span><em>${A.moneyOrDash(v('in'))}</em>
        <span>Оплачено${n('pay') ? ` · ${n('pay').toLocaleString('ru-RU')}` : ''}</span><em>${A.moneyOrDash(v('pay'))}</em>
        <span>Возвраты${n('ret') ? ` · ${n('ret').toLocaleString('ru-RU')}` : ''}</span><em>${A.moneyOrDash(v('ret'))}</em>
        <span class="tot">${!diff ? 'Долг не изменился' : diff > 0 ? 'Долг вырос на' : 'Долг уменьшился на'}</span><em class="tot">${A.moneyOrDash(Math.abs(diff))}</em></div>`;
    });
  }
  drawOneTop.seq = 0;
  // Неоплаченные накладные: фильтр «все / без записи», вид «по поставщикам / по накладным», поиск — строкой вверху
  const oneRows = () => (st.one.rows || []).filter((d) => st.one.flt === 'all' || !d.rec);
  const openSum = (rows) => rows.reduce((a, d) => a + A.toCents(d.open), 0) / 100;
  function drawOneList() {
    // верх перерисовывается только когда поиск начался или закончился (при поиске он скрыт)
    const qs = !!(st.q.sum || '').trim(); if (qs !== drawOneList.qs) { drawOneList.qs = qs; drawOneTop(); }
    const box = $('one-list'); if (!box || !st.one.rows) return;
    const all = st.one.rows, norec = all.filter((d) => !d.rec), rows = oneRows(), q = (st.q.sum || '').trim(), { view, limit } = st.one;
    const docFields = d => { const r = repById(d.rep_id); return { names: [r?.full_name], companies: [r?.company], numbers: [d.in_no, d.num], amounts: [d.open, d.inc], dates: [d.at?.slice(0, 10)] }; };
    const matchedRows = A.rank(q, rows, docFields);
    let html = `<div class="section-h"><span>Не оплачено</span><span>${A.fmtMoney(openSum(rows))}</span></div>
      <div class="segmented" data-g="flt">${[['all', `Все · ${all.length}`], ['norec', `Без записи · ${norec.length}`]]
        .map(([k, l]) => `<button data-f="${k}" class="${st.one.flt === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="segmented" data-g="view" style="margin-top:-4px">${[['reps', 'По поставщикам'], ['docs', 'По накладным']]
        .map(([k, l]) => `<button data-v="${k}" class="${view === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    if(!A.lists){
    if (view === 'reps') {
      const groups = [...A.groupBy(matchedRows, (d) => d.rep_id).entries()].map(([rid, items]) => ({ rid, items, sum: openSum(items), first: items[0] }));
      if (!q) groups.sort((a, b) => b.sum - a.sum);
      const list = groups;
      const mx = Math.max(1, ...groups.slice(0, 1).map((g) => g.sum));
      const supRow = (g, child) => {
        const r = repById(g.rid), dd = daysSince(g.first.at);
        return `<button class="cell ${child ? 'child' : ''}" data-rep="${g.rid}">${child ? '' : A.av(r?.full_name || '?')}<div class="main"><div class="t"><b>${E(r?.full_name || '—')}</b></div>
          <div class="s">${g.items.length} накл. · <span class="${A.ageCls(dd)}">${dd} дн.</span>${child || !r?.company ? '' : ' · ' + E(r.company)}</div>
          ${!q && !child ? `<div class="meter"><i style="width:${Math.max(3, Math.round((g.sum / mx) * 100))}%"></i></div>` : ''}</div>
          <div class="r"><div class="amt">${A.fmtMoney(g.sum)}</div></div></button>`;
      };
      // ветка ИП стоит по общей сумме своих торговых, а не по первому из них
      if (!q) {
        const coSum = new Map();
        for (const g of list) { const c = repById(g.rid)?.company; if (c) coSum.set(coKey(c), (coSum.get(coKey(c)) || 0) + g.sum); }
        const key = (g) => { const c = repById(g.rid)?.company; return c ? coSum.get(coKey(c)) : g.sum; };
        list.sort((a, b) => key(b) - key(a) || b.sum - a.sum);
      }
      const items = list.slice(0, limit).map((g) => ({ rep_id: g.rid, amount: g.sum, g }));
      html += list.length ? `<div class="list">${q ? items.map((x) => supRow(x.g, false)).join('') : treeList(items, (x, c) => supRow(x.g, c), true)}</div>` : A.emptyState('Ничего не найдено');
      if (list.length > limit) html += '<button class="btn plain" type="button" data-more>Показать ещё</button>';
    } else {
      const list = matchedRows;
      html += list.length ? `<div class="list">${list.slice(0, limit).map((d) => {
        const r = repById(d.rep_id), dd = daysSince(d.at);
        return `<button class="cell" data-rep="${d.rep_id}">${A.docIcon('in')}<div class="main"><div class="t"><b>${E(r?.full_name || '—')}</b></div>
          <div class="s">${E([A.docNo({ ...d, kind: 'in' }), A.fmtShort(d.at.slice(0, 10))].join(' · '))} · <span class="${A.ageCls(dd)}">${dd} дн.</span></div></div>
          <div class="r"><div class="amt">${A.fmtMoney(d.open)}</div>${A.pill(d.rec ? A.payView(d.rec) : { label: 'Нет записи', c: 'orange' })}</div></button>`;
      }).join('')}</div>` : A.emptyState('Ничего не найдено');
      if (list.length > limit) html += '<button class="btn plain" type="button" data-more>Показать ещё</button>';
    }
    }
    box.innerHTML = html;
    if(A.lists){const host=document.createElement('div');box.append(host);A.lists.mount(host,{key:'app.invoices',rows:matchedRows,query:q,group:view==='reps'?'supplier':'date',
      renderRow:d=>{const r=repById(d.rep_id);return `<button class="cell" data-rep="${E(d.rep_id)}"><div class="main"><b>${E(r?.full_name||'—')}</b><div class="s">${E(A.docNo({...d,kind:'in'}))} · ${E(A.fmtShort(d.at.slice(0,10)))}</div></div><div class="r"><div class="amt">${A.fmtMoney(d.open)}</div>${A.pill(d.rec?A.payView(d.rec):{label:'Нет записи',c:'orange'})}</div></button>`;},
      meta:d=>{const r=repById(d.rep_id);return {id:d.id,supplierId:d.rep_id,representativeId:d.rep_id,supplier:r?.full_name,representative:r?.full_name,company:r?.company,date:d.at.slice(0,10),month:d.at.slice(0,7),number:d.in_no||d.num,amount:d.open,status:d.rec?A.payView(d.rec).label:'Без записи',debt:A.toCents(d.open),attention:!d.rec};}});}
  }
  function oneClick(e) {
    if (st.tab !== 'sum') return;
    const f = e.target.closest('[data-f]'); if (f) { st.one.flt = f.dataset.f; st.one.limit = 150; A.haptic(); drawOneList(); return; }
    const v = e.target.closest('[data-v]'); if (v) { st.one.view = v.dataset.v; st.one.limit = 150; A.haptic(); drawOneList(); return; }
    if (e.target.closest('[data-more]')) { st.one.limit += 300; drawOneList(); return; }
    const a = e.target.closest('[data-one]')?.dataset.one;
    if (a === 'retry') return renderSummary();
    if (a === 'all-docs') return allDocuments();
    if (a === 'import') return import1C();
    if (a === 'factual') return window.FactualDebt.open({ A, sb, owner: () => isAdmin() ? st.me.user_id : null, history: (id) => repDetail(id, 'docs') });
    if (a === 'registers') return showRegisterReports();
    if (a === 'purge') return purge1C();
    if (a === 'xls') return oneExcel();
    const c = e.target.closest('[data-rep]'); if (c) repDetail(c.dataset.rep, 'docs');
  }
  // Одна выгрузка вместо двух: неоплаченные накладные, возраст долга и месяцы — листами одного файла
  async function readAllDocuments(progress=()=>{}){
    const owner=accountId;
    if(typeof sb.documents==='function'){const rows=await sb.documents();if(owner!==accountId)throw new Error('Учётная запись изменилась');progress(rows.length);return rows;}
    const docs=[];
    for(let offset=0;;offset+=1000){
      const {data,error}=await sb.from('docs').select('*').order('id').range(offset,offset+999);
      if(error)throw error;if(owner!==accountId)throw new Error('Учётная запись изменилась');
      docs.push(...data);progress(docs.length);if(data.length<1000)return docs;
    }
  }
  function allDocuments(){
    const owner=accountId,api=A.sheet({title:'Все документы 1С',presentation:'page',noDraft:true,body:`<p class="footer-note">Здесь доступны все загруженные документы, включая оплаченные накладные. Основной экран 1С показывает неоплаченные.</p><label class="field"><span>Найти документ</span><input type="search" data-archive-query placeholder="Поставщик, ИП, номер, сумма или дата"></label><label class="field"><span>Документы</span><select data-archive-kind><option value="all">Все действующие</option><option value="in">Накладные</option><option value="pay">Оплаты</option><option value="ret">Возвраты</option><option value="deleted">Помеченные удалёнными в 1С</option></select></label><div data-archive-list>${A.skeleton(5)}</div>`});
    const host=api.body.querySelector('[data-archive-list]');let docs=[],searchTimer;
    const valid=()=>owner===accountId&&api.el.isConnected;
    const paint=()=>{
      if(!valid())return;const query=api.body.querySelector('[data-archive-query]').value,kind=api.body.querySelector('[data-archive-kind]').value;
      const rows=A.rank(query,docs.filter(d=>kind==='deleted'?d.deleted:!d.deleted&&(kind==='all'||d.kind===kind)),d=>{const r=repById(d.rep_id);return {names:[r?.full_name,d.kontr,d.title],companies:[r?.company],numbers:[d.num,d.in_no],amounts:[d.inc,d.dec,d.open_amount],dates:[d.doc_at?.slice(0,10)]};});
      A.lists.mount(host,{key:'all.documents',rows,query,renderRow:d=>{const r=repById(d.rep_id);return `<button class="cell" data-archive-doc="${E(d.id)}"><div class="main"><b>${E(r?.full_name||d.kontr||'Поставщик')}</b><div class="s">${E(d.title)} · ${E(d.in_no||d.num)} · ${E(A.fmtDate(d.doc_at.slice(0,10)))}</div></div><div class="r">${A.fmtMoney(Number(d.inc)||Number(d.dec))}</div></button>`;},meta:d=>{const r=repById(d.rep_id);return {id:d.id,supplierId:d.rep_id,supplier:r?.full_name||d.kontr,company:r?.company,date:d.doc_at.slice(0,10),number:d.in_no||d.num,amount:Number(d.inc)||Number(d.dec),status:d.deleted?'Удалён в 1С':d.kind==='in'?(Number(d.open_amount)>0?'Не оплачен':'Оплачен'):d.title};}});
    };
    const load=async()=>{host.innerHTML=A.skeleton(5);try{docs=await readAllDocuments(n=>{if(valid())host.textContent='Загружено документов: '+n;});paint();}catch(e){if(valid()){host.innerHTML=A.emptyState('Не удалось загрузить документы',humanError(e))+'<button type="button" class="btn plain" data-archive-retry>Повторить загрузку</button>';host.querySelector('[data-archive-retry]').onclick=load;}}};
    api.body.querySelector('[data-archive-query]').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(paint,180);};api.body.querySelector('[data-archive-kind]').onchange=paint;
    host.addEventListener('click',e=>{const id=e.target.closest('[data-archive-doc]')?.dataset.archiveDoc,d=docs.find(d=>d.id===id);if(d)repDetail(d.rep_id,'docs',d.in_no||d.num);});load();
  }
  function oneExcel() {
    const d = st.one.stats || {}, rows = oneRows();
    if (!st.one.rows) return A.toast('Данные ещё загружаются', true);
    A.toExcel(`1С ${A.fmtDate(A.today())}`, [
      { name: 'Не оплачено', head: ['Поставщик', 'ИП / компания', '№ накладной', 'Дата', 'Дней', 'Не оплачено', 'Запись'], widths: [28, 24, 14, 11, 7, 13, 10],
        rows: rows.map((x) => { const r = repById(x.rep_id); return [r?.full_name || '', r?.company || '', x.in_no || '', x.at.slice(0, 10), daysSince(x.at), Number(x.open), x.rec ? A.payView(x.rec).label : 'Нет']; }) },
      { name: 'Возраст долга', head: ['Срок', 'Накладных', 'Сумма'], widths: [16, 12, 16],
        rows: AGE.map(([k, l]) => [l, Number(d.aging?.[k]?.n || 0), Number(d.aging?.[k]?.sum || 0)]) },
      { name: 'По месяцам', head: ['Месяц', 'Пришло', 'Оплачено', 'Возвраты'], widths: [10, 16, 16, 14],
        rows: (d.months || []).map((m) => [m.m, Number(m.in), Number(m.pay), Number(m.ret)]) },
    ]);
  }
  // =====================================================================
  // СЕГОДНЯ и КАЛЕНДАРЬ
  // =====================================================================
  const QI = {
    order: SVG('M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z'),
    pay: SVG('M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm1 2v8h16V8H4Zm8 1.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z'),
    call: SVG('M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.6a1 1 0 0 1-.25 1l-2.2 2.2Z'),
    cal: SVG('M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2ZM5 9v10h14V9H5Z'),
    doc: SVG('M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm7 1.5V9h5.5L13 3.5ZM8 13h8v2H8v-2Zm0 4h8v2H8v-2Z'),
    upload: SVG('M11 16V7.8l-3.6 3.6L6 10l6-6 6 6-1.4 1.4L13 7.8V16h-2Zm-7 2h16v2H4v-2Z'),
    xls: SVG('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v4h6V5H5Zm8 0v4h6V5h-6Zm-8 6v8h6v-8H5Zm8 0v8h6v-8h-6Z'),
  };
  const lateOrders = () => { const t=A.today(); return st.orders.filter((o) => o.status === 'ordered' && o.expected_date && o.expected_date < t); };
  const ordersOn = (d) => st.orders.filter((o) => o.status === 'ordered' && o.expected_date === d);
  const duePayouts = () => { const t=A.today(); return isAdmin() ? st.payouts.filter((p) => p.status !== 'paid' && p.payout_date <= t) : []; };
  const payoutsOn = (d) => (isAdmin() ? st.payouts.filter((p) => p.payout_date === d) : []);
  function badgeCount() { return st.me ? lateOrders().length + ordersOn(A.today()).length + duePayouts().length : 0; }
  const weekday = (d) => { const x = new Date(d + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }); return x[0].toUpperCase() + x.slice(1); };

  function renderToday() {
    frame('Сегодня', [['today', 'Список'], ['cal', 'Календарь']], 'today', 'ФИО, ИП, № или сумма');
    render.body = () => ((st.q.today || '').trim() ? renderTodaySearch() : st.seg.today === 'cal' ? renderCalendar() : renderTodayBody());
    render.body();
  }
  // Один поиск на «Сегодня»: поставщики, записи на выплату, заказы и накладные 1С
  function renderTodaySearch() {
    const q = st.q.today.trim(), w = waitingMap();
    const allReps = A.rank(q, st.reps.filter((r) => r.active), repFields);
    const allPays = isAdmin() ? A.rank(q, st.payouts, payoutFields) : [];
    const allOrders = A.rank(q, st.orders, orderFields);
    const reps = allReps.slice(0, 8), pays = allPays.slice(0, 15), ords = allOrders.slice(0, 15);
    const more = (key, total, shown) => total > shown ? `<button type="button" class="btn plain search-more" data-search-more="${key}">Показать все · ${total}</button>` : '';
    let html = searchSummary(allReps.length + allPays.length + allOrders.length);
    if (reps.length) html += `<div class="section-h"><span>Представители</span><span>${allReps.length}</span></div><div class="list search-results">${reps.map((r) => repCell(r, false, w)).join('')}</div>${more('dir', allReps.length, reps.length)}`;
    if (pays.length) html += `<div class="section-h"><span>Записи на выплату</span><span>${allPays.length}</span></div><div class="list search-results">${pays.map((p) => payoutCell(p)).join('')}</div>${more('payouts', allPays.length, pays.length)}`;
    if (ords.length) html += `<div class="section-h"><span>Заказы</span><span>${allOrders.length}</span></div><div class="list search-results">${ords.map(o => orderCell(o)).join('')}</div>${more('orders', allOrders.length, ords.length)}`;
    const local = allReps.length + allPays.length + allOrders.length;
    if (isAdmin()) html += '<div id="inv-found"></div>';
    else if (!local) html = A.emptyState('Ничего не найдено', 'Измените запрос');
    setBody(html); bindCells($('body'));
    $('body').querySelectorAll('[data-rep]').forEach((c) => c.addEventListener('click', () => repDetail(c.dataset.rep)));
    $('body').querySelectorAll('[data-search-more]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.searchMore; st.q[key] = q;
      if (key === 'orders' || key === 'payouts') st.seg[key] = 'all';
      openTab(key);
    }));
    if (isAdmin()) findInvoices(q, local, allPays);
    withRange(A.period('all'));
  }
  function quickActions() {
    const b = (k, ic, l) => `<button class="qbtn" data-q="${k}"><span class="qi">${QI[ic]}</span><span>${l}</span></button>`;
    const list = isAdmin() ? [b('order', 'order', 'Новый заказ'), b('payout', 'pay', 'Новая выплата')] : [b('order', 'order', 'Новый заказ')];
    return `<div class="quick" style="--qn:${list.length}">${list.join('')}</div>`;
  }
  function bindQuick(root) {
    root.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
      const q = b.dataset.q;
      if (q === 'order') orderForm(); else if (q === 'payout') payoutForm();
    }));
  }
  // «Чек дня»: главное за день одной полосой, как кассовая лента; строка ведёт к своему разделу
  function daySlip({ today, dueToday, tomO, tomP, late, dueLate }) {
    const row = (k, label, v, n, cls = '') => `<button type="button" class="slip-row ${cls} ${v ? '' : 'zero'}" data-go="${k}">
      <span class="k">${E(label)}</span><span class="lead"></span>${n ? `<span class="n">${E(n)}</span>` : ''}<span class="v">${v ? A.fmtMoney(v) : '—'}</span></button>`;
    const cnt = (a, one, few, many) => { const n = a.length; if (!n) return ''; const m10 = n % 10, m100 = n % 100;
      return `${n} ${m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`; };
    const zak = (a) => cnt(a, 'заказ', 'заказа', 'заказов'), zap = (a) => cnt(a, 'запись', 'записи', 'записей');
    let rows = row('s-in', 'Придут сегодня', A.sum(today), zak(today));
    if (isAdmin()) rows += row('s-pay', 'Выплатить сегодня', A.sum(dueToday), zap(dueToday));
    rows += row('s-tom', 'Завтра', A.sum(tomO) + (isAdmin() ? A.sum(tomP) : 0), [zak(tomO), isAdmin() ? zap(tomP) : ''].filter(Boolean).join(', '));
    const lateSum = A.sum(late) + A.sum(dueLate);
    rows += row('s-late', 'Просрочено', lateSum, [zak(late), zap(dueLate)].filter(Boolean).join(', '), lateSum ? 'red' : '');
    const o = isAdmin() ? st.open1c || st.unrec : null;
    if (o?.n) rows += `<div class="slip-total">${row('debt', 'Долг по 1С', o.sum, `${Number(o.n).toLocaleString('ru-RU')} накл.`)}</div>`;
    return `<div class="slip"><div class="slip-head"><b>${E(weekday(A.today()))}</b><span>${E(st.me.full_name || '')}</span></div>${rows}</div>`;
  }
  function renderTodayBody() {
    const t = A.today(), t1 = A.addDays(t, 1);
    const late = lateOrders(), today = ordersOn(t), due = duePayouts().sort((a, b) => a.payout_date.localeCompare(b.payout_date));
    const tomO = ordersOn(t1), tomP = payoutsOn(t1).filter((p) => p.status !== 'paid');
    const sec = (title, items, cells, cls = '', id = '') => (items.length ? `<div class="section-h ${cls}" ${id ? `id="${id}"` : ''}><span>${E(title)}</span><span>${A.fmtMoney(A.sum(items))}</span></div><div class="list">${cells}</div>` : '');
    // сначала сегодня, потом завтра, просроченное — в конце
    const dueToday = due.filter((p) => p.payout_date === t), dueLate = due.filter((p) => p.payout_date < t);
    let html = daySlip({ today, dueToday, tomO, tomP, late, dueLate }) + quickActions();
    const oc = orderCell, pcell = (x, c) => payoutCell(x, [x.payout_date < t ? 'было на ' + A.fmtShort(x.payout_date) : '', payNote(x), c ? '' : repById(x.rep_id)?.company].filter(Boolean).join(' · ') || 'выплата', '', c);
    html += sec(`Придут сегодня · ${today.length}`, today, treeList(today, oc), 'today', 's-in');
    html += sec(`Выплатить сегодня · ${dueToday.length}`, dueToday, treeList(dueToday, pcell), 'today', 's-pay');
    if (!today.length && !dueToday.length && !late.length && !dueLate.length) {
      html += `<div class="empty"><div class="done-mark">✓</div><div class="big">На сегодня всё</div>Просроченных заказов${isAdmin() ? ' и выплат' : ''} нет</div>`;
    }
    html += sec(`Завтра придут · ${tomO.length}`, tomO, treeList(tomO, oc), '', 's-tom');
    html += sec(`Завтра выплатить · ${tomP.length}`, tomP, treeList(tomP, pcell), '', tomO.length ? '' : 's-tom');
    if (late.length || dueLate.length) html += '<div class="past-sep red" id="s-late"><span>Просрочено</span></div>';
    html += sec(`Заказы не пришли · ${late.length}`, late, treeList(late, oc), 'red');
    html += sec(`Выплаты не сделаны · ${dueLate.length}`, dueLate, treeList(dueLate, pcell), 'red');
    setBody(html); bindCells($('body')); bindQuick($('body'));
    $('body').querySelector('.slip')?.addEventListener('click', (e) => {
      const k = e.target.closest('[data-go]')?.dataset.go; if (!k) return;
      A.haptic();
      if (k === 'debt') return openOneC();
      const el = $(k);
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 60, behavior: 'smooth' });
      else if (k === 's-tom') { st.seg.today = 'cal'; const d1 = A.addDays(A.today(), 1); st.cal = { ym: d1.slice(0, 7), day: d1 }; render(); }
    });
  }

  function renderCalendar() {
    const t = A.today();
    st.cal = st.cal || { ym: t.slice(0, 7), day: t };
    const [y, m] = st.cal.ym.split('-').map(Number);
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7, dim = new Date(y, m, 0).getDate();
    const cells = Math.ceil((offset + dim) / 7) * 7;
    let grid = '';
    for (let i = 0; i < cells; i++) {
      const n = i - offset + 1;
      if (n < 1 || n > dim) { grid += '<div class="cal-day empty"></div>'; continue; }
      const d = `${st.cal.ym}-${String(n).padStart(2, '0')}`;
      const o = st.orders.filter((x) => x.expected_date === d && x.status !== 'cancelled');
      const p = payoutsOn(d);
      const dots = [
        o.some((x) => x.status === 'ordered') && `<i style="background:var(--${d < t ? 'red' : 'blue'})"></i>`,
        (o.some((x) => x.status === 'delivered') || p.some((x) => x.status === 'paid')) && '<i style="background:var(--green)"></i>',
        p.some((x) => x.status !== 'paid') && `<i style="background:var(--${d < t ? 'red' : 'gray'})"></i>`,
      ].filter(Boolean).join('');
      grid += `<button class="cal-day ${d === t ? 'today' : ''} ${d === st.cal.day ? 'sel' : ''}" data-d="${d}"><span>${n}</span><b>${dots}</b></button>`;
    }
    const d = st.cal.day;
    const dayOrders = st.orders.filter((x) => x.expected_date === d && x.status !== 'cancelled');
    const dayPays = payoutsOn(d);
    let list = '';
    if (dayOrders.length) list += `<div class="section-h"><span>Заказы · ${dayOrders.length}</span><span>${A.fmtMoney(A.sum(dayOrders))}</span></div><div class="list">${treeList(dayOrders, orderCell)}</div>`;
    if (dayPays.length) list += `<div class="section-h"><span>Выплаты · ${dayPays.length}</span><span>${A.fmtMoney(A.sum(dayPays))}</span></div><div class="list">${treeList(dayPays, (x, c) => payoutCell(x, [c ? '' : repById(x.rep_id)?.company, payNote(x)].filter(Boolean).join(' · ') || A.payView(x.status).label, '', c))}</div>`;
    if (!list) list = `<div class="empty" style="padding:28px 16px">${d >= t ? 'На этот день ничего нет' : 'В этот день ничего не было'}</div>`;
    setBody(`<div class="cal list">
        <div class="cal-head"><button class="nav-btn" data-m="-1" aria-label="Предыдущий месяц">‹</button>
          <b>${E(A.fmtMonth(st.cal.ym))}</b>
          <button class="nav-btn right" data-m="1" aria-label="Следующий месяц">›</button></div>
        <div class="cal-grid wd">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((x) => `<div>${x}</div>`).join('')}</div>
        <div class="cal-grid">${grid}</div>
        <div class="cal-legend"><span><i style="background:var(--blue)"></i>придёт заказ</span>${isAdmin() ? '<span><i style="background:var(--gray)"></i>выплата</span>' : ''}<span><i style="background:var(--green)"></i>готово</span><span><i style="background:var(--red)"></i>просрочено</span></div>
      </div>
      <div class="section-h" style="margin-top:20px"><span>${E(weekday(d))}</span>${d !== t ? '<button class="link-btn" data-m="0">Сегодня</button>' : ''}</div>${list}`);
    $('body').querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => { A.haptic(); st.cal.day = b.dataset.d; renderCalendar(); }));
    A.swipeX($('body').querySelector('.cal'), () => $('body').querySelector('[data-m="1"]').click(), () => $('body').querySelector('[data-m="-1"]').click());
    $('body').querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
      const k = +b.dataset.m;
      if (!k) { st.cal = { ym: t.slice(0, 7), day: t }; return renderCalendar(); }
      const nd = new Date(y, m - 1 + k, 1); st.cal.ym = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}`;
      st.cal.day = st.cal.ym === t.slice(0, 7) ? t : `${st.cal.ym}-01`; renderCalendar();
    }));
    bindCells($('body'));
  }

  // =====================================================================
  // ИСТОРИЯ ИЗМЕНЕНИЙ
  // =====================================================================
  const FIELD = { amount: 'сумма', expected_date: 'приход', order_date: 'дата заказа', order_no: '№', comment: 'комментарий', status: 'статус',
    payout_date: 'дата выплаты', basis: 'основание', invoice_no: '№ накладной', reserved_amount: 'отложено по РКО', reserved_at: 'дата резерва', paid_by: 'выдал администратор', received_at: 'получено представителем', inc: 'приход', dec: 'расход', deleted: 'удалён в 1С', kontr: 'контрагент', full_name: 'ФИО', company: 'компания', phone: 'телефон', active: 'доступ',
    store_id: 'магазин', rep_id: 'представитель', name: 'название', address: 'адрес', ext_key: 'ключ 1С', title: 'название сверки', note: 'комментарий сверки' };
  function fmtVal(k, v) {
    if (v == null || v === '') return '—';
    if (k === 'amount' || k === 'inc' || k === 'dec') return A.fmtMoney(v);
    if (k === 'deleted') return v ? 'да' : 'нет';
    if (/date$/.test(k)) return A.fmtShort(v);
    if (/_at$/.test(k)) return A.fmtDate(v);
    if (k === 'status') return A.ORD[v]?.label || A.payView(v).label;
    if (k === 'active') return v ? 'включён' : 'отключён';
    if (k === 'rep_id') return repById(v)?.full_name || '—';
    if (k === 'store_id') return storeById(v)?.name || '—';
    return String(v);
  }
  // Одна строка истории: кто → что сделал → с чем
  function histText(e) {
    const d = e.data || {}, ch = e.changes || {};
    const who = staffName(e.user_id) || (e.user_id ? 'Сотрудник' : e.changes?.received_at ? 'Представитель' : 'Система');
    const repName = repById(e.rep_id)?.full_name || d.full_name || '';
    const subj = e.entity === 'orders' ? `заказ ${repName ? '«' + repName + '», ' : ''}${A.fmtMoney(d.amount)}`
      : e.entity === 'payouts' ? `выплату ${repName ? '«' + repName + '», ' : ''}${A.fmtMoney(d.amount)}`
      : e.entity === 'reps' ? `представителя «${d.full_name || ''}»` : e.entity === 'stores' ? `магазин «${d.name || ''}»`
      : e.entity === 'docs' ? `${(d.title || 'документ').toLowerCase()} ${d.in_no ? '№ ' + d.in_no : 'от ' + A.fmtDate(String(d.doc_at || '').slice(0, 10))}${d.kontr ? ' («' + d.kontr + '»)' : ''}` : '';
    if (e.entity === 'debt_checks') {
      const labels = { review: 'проверил накладную в сверке', confirm: 'подтвердил поставщика в сверке', edit: 'изменил сверку', delete: 'удалил сверку', restore: 'восстановил сверку' };
      return { who, what: `${labels[e.action] || 'изменил сверку'} «${d.title || ''}»` };
    }
    let what;
    if (e.action === 'import') what = d.kind === 'docs' ? `загрузил документы 1С${(d.files || []).length ? ': ' + d.files.map((f) => f.kind).join(', ') : ''}${d.deleted ? ', удалено в 1С ' + d.deleted : ''}`
      : `загрузил справочник из 1С: новых ${d.added}, изменено ${d.updated}${d.deactivated ? ', отключено ' + d.deactivated : ''}`;
    else if (e.action === 'purge') what = `удалил документы 1С (${(d.kinds || []).map((k) => (KIND1C.find((x) => x[0] === k) || [k, k])[1].toLowerCase()).join(', ')}) за ${A.fmtDate(d.from)} – ${A.fmtDate(d.to)}: ${Number(d.n || 0).toLocaleString('ru-RU')} шт. на ${A.fmtMoney(d.sum)}`;
    else if (e.action === 'insert') what = (e.entity === 'orders' ? 'записал ' : 'добавил ') + subj;
    else if (e.action === 'delete') what = 'удалил ' + subj;
    else if (ch.status && Object.keys(ch).length === 1) {
      const nv = ch.status[1];
      what = e.entity === 'orders' ? (nv === 'delivered' ? `отметил: пришёл ${subj}` : nv === 'cancelled' ? `отменил ${subj}` : `вернул в ожидание ${subj}`)
        : `${subj}: ${fmtVal('status', ch.status[0])} → ${fmtVal('status', nv)}`;
    } else if (ch.active && Object.keys(ch).length === 1) what = `${ch.active[1] ? 'включил' : 'отключил'} доступ: ${repName}`;
    else what = `изменил ${subj}: ` + Object.entries(ch).map(([k, [a, b]]) => `${FIELD[k] || k} ${fmtVal(k, a)} → ${fmtVal(k, b)}`).join(', ');
    return { who, what };
  }
  const HIST_ICON = { insert: ['＋', 'blue'], update: ['✎', 'gray'], delete: ['✕', 'red'], import: ['⇣', 'green'] };
  function histCells(rows) {
    return rows.map((e) => {
      const { who, what } = histText(e); const [ic, c] = HIST_ICON[e.action] || ['•', 'gray'];
      const time = new Date(e.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      return `<div class="cell static"><div class="hist-ic c-${c}">${ic}</div><div class="main"><div class="t wrap"><b>${E(who)}</b> ${E(what)}</div>
        <div class="s">${time}</div></div></div>`;
    }).join('');
  }
  function histGrouped(rows) {
    let html = '';
    for (const [day, items] of A.groupBy(rows, (e) => new Date(e.at).toLocaleDateString('sv-SE'))) {
      const t = A.today(); const label = day === t ? 'Сегодня' : day === A.addDays(t, -1) ? 'Вчера' : weekday(day);
      html += `<div class="section-h"><span>${E(label)}</span></div><div class="list">${histCells(items)}</div>`;
    }
    return html || A.emptyState('Изменений пока нет');
  }
  async function loadHistory(filter, box, limit = 100, range = null) {
    // 'fill' — старые отметки «пустое поле заполнено из 1С»: не изменения, не показываем
    let q = sb.from('audit_log').select('*').neq('action', 'fill').order('at', { ascending: false }).limit(limit);
    if (range) q = q.gte('at', new Date(range.from + 'T00:00:00').toISOString()).lt('at', new Date(A.addDays(range.to, 1) + 'T00:00:00').toISOString());
    for (const [k, v] of Object.entries(filter)) q = Array.isArray(v) ? q.in(k, v) : q.eq(k, v);
    const { data, error } = await q;
    if (!box.isConnected) return;
    if (error) { box.innerHTML = A.emptyState('Не удалось загрузить историю'); return; }
    if (!data.length && range) { box.innerHTML = A.emptyState('За период изменений нет', 'Выберите другой период'); return; }
    if(A.lists){A.lists.mount(box,{key:'history',rows:data,group:'date',renderRow:e=>histCells([e]),meta:e=>{const r=repById(e.rep_id),d=e.data||{};return {id:e.id,supplierId:e.rep_id||e.entity_id,representativeId:e.rep_id||e.entity_id,supplier:r?.full_name||d.full_name||d.kontr||'Общие события',representative:r?.full_name,company:r?.company,date:e.at.slice(0,10),month:e.at.slice(0,7),number:d.invoice_no||d.order_no||d.in_no||'',amount:d.amount,status:e.action,attention:e.action==='delete'};}});}else box.innerHTML = filter.entity_id ? (data.length ? `<div class="list">${histCells(data.slice().reverse())}</div>` : '') : histGrouped(data);
  }
  function historySheet() {
    const api = A.sheet({ title: 'История изменений', left: 'Закрыть', body: `
      <div class="segmented" id="hseg" style="margin-top:8px"><button data-k="all" class="on">Все</button><button data-k="orders">Заказы</button><button data-k="payouts">Выплаты</button><button data-k="reps">Справочник</button><button data-k="docs">1С</button><button data-k="debt_checks">Сверки</button></div>
      <div id="hper"></div><div id="hbox">${A.skeleton(8, true)}</div>` });
    const box = api.body.querySelector('#hbox'), perBox = api.body.querySelector('#hper');
    let cur = 'all';
    const drawPer = () => { perBox.innerHTML = A.periodBar(st.per.hist); A.bindPeriod(perBox, () => st.per.hist, (np) => { st.per.hist = np; drawPer(); show(cur); }); };
    const show = (k) => {
      cur = k;
      api.body.querySelectorAll('#hseg button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
      box.innerHTML = A.skeleton(8, true);
      loadHistory(k === 'all' ? {} : { entity: k === 'reps' ? ['reps', 'stores', 'import'] : k }, box, 1000, A.periodRange(st.per.hist));
    };
    drawPer();
    api.body.querySelector('#hseg').addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.k; if (k) show(k); });
    show('all');
  }

  // Напоминание: событие в календаре телефона на 9:00 нужного дня
  function ics(title, date, desc) {
    const d = date.replace(/-/g, ''), stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const esc = (x) => String(x).replace(/[\\,;]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
    const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sverka//RU', 'BEGIN:VEVENT', `UID:${uuid()}@sverka`, `DTSTAMP:${stamp}`,
      `DTSTART:${d}T090000`, `DTEND:${d}T091500`, `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(desc)}`, `URL:${location.href.split('#')[0]}`,
      'BEGIN:VALARM', 'TRIGGER:-PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/calendar' })); a.download = `napominanie-${date}.ics`;
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    A.toast('Откройте файл — событие добавится в календарь с напоминанием в 9:00');
  }

  // ---------- общая ссылка: график записей на выплату для всех ТП ----------
  async function sharedLink(act) {
    if (act === 'reset' && !(await confirmAct('Старая общая ссылка перестанет работать. Выдать новую?'))) return;
    const { data: token, error } = await sb.rpc('shared_link_token', { p_reset: act === 'reset' });
    if (fail(error)) return;
    const base = new URL('list.html', location.href).href.split('#')[0];
    const url = base + '#' + token;
    // «Открыть» — с меткой from=app: на странице появится кнопка «Назад» в приложение.
    // Скопированная и отправленная в WhatsApp ссылка остаётся без метки: представителю возвращаться некуда.
    if (act === 'open') window.open(base + '?from=app#' + token, '_blank', 'noopener');
    else if (act === 'wa') sendWA('', 'Записи на выплату: ' + url);
    else {
      try { await navigator.clipboard.writeText(url); A.toast(act === 'reset' ? 'Новая ссылка скопирована' : 'Ссылка скопирована'); }
      catch { window.prompt('Скопируйте ссылку', url); }
    }
  }

  // ---------- загрузка справочника представителей из 1С ----------
  const loadXLSX = () => A.loadXLSX();
  function read1CFile(file) {
    const url = new URL('import1c-worker.js', appScript);
    url.search = new URL(appScript).search;
    return new Promise((resolve, reject) => {
      const worker = new Worker(url);
      const done = () => { clearTimeout(timer); worker.terminate(); };
      const fail = (message) => { done(); reject(new Error(message)); };
      const timer = setTimeout(() => fail('Чтение файла заняло больше двух минут. Попробуйте выгрузку за меньший период.'), 120000);
      worker.onmessage = ({ data }) => {
        if (data.error) return fail(data.error);
        done();
        resolve(data.parsed);
      };
      worker.onerror = () => fail('Не удалось запустить модуль чтения Excel. Обновите страницу.');
      worker.onmessageerror = () => fail('Браузер не смог получить данные прочитанного файла.');
      try { worker.postMessage(file); }
      catch { fail('Браузер не смог открыть выбранный файл.'); }
    });
  }
  // Загрузка выгрузок 1С: справочник контрагентов + документы (несколько файлов за раз)
  const FILE_KIND = { kontr: 'Контрагенты', vzaimo: 'Взаиморасчёты с контрагентами' };
  const reportPeriod = (from, to) => from && to ? `${A.fmtDate(from)} – ${A.fmtDate(to)}` : '';
  const importCount = (n) => Number(n ?? 0).toLocaleString('ru-RU');
  const importLine = (label, value) => `<div class="cell static"><div class="main">${E(label)}</div><div class="value">${E(value)}</div></div>`;
  const BALANCE_STATUS = { equal: 'Суммы совпали', difference: 'Есть разница', blank: 'В файле сумма не указана',
    unmatched: 'Контрагент не найден', ambiguous: 'Несколько совпадений', shared: 'Разные коды совпали с одним контрагентом', no_documents: 'Нет документов для расчёта' };
  function checkSupplierBalances(file) {
    if (!isAdmin()) return;
    const owner = st.me.user_id;
    const api = A.sheet({ title: 'Проверка долгов', presentation: 'page', noDraft: true, left: 'Закрыть', body: `
      <div class="footer-note">${E(file.name)} · ${importCount(file.balances.length)} контрагентов.
        В файле нет даты остатков. Укажите дату, на которую он сформирован.</div>
      <div class="list">${field('Дата остатков в файле', '<input id="balance-date" type="date" required aria-label="Дата остатков в файле">')}</div>
      <label class="field"><input id="balance-zero" type="checkbox"> В этой выгрузке пустая задолженность означает ноль</label>
      <div class="footer-note">Сравниваются остатки по всем загруженным документам до конца выбранного дня.
        Нужны та же фирма и валюта, начальные остатки, приходы, оплаты, возвраты и корректировки.
        Ручная запись на выплату не считается оплатой.</div>
      <button class="btn blue" type="button" data-act="balance-check">Проверить по документам</button>
      <div id="balance-result" aria-live="polite"></div>` });
    const f = api.body, dateInput = f.querySelector('#balance-date'), zeroInput = f.querySelector('#balance-zero'), box = f.querySelector('#balance-result');
    let snapshot = null, comparison = null, sequence = 0, query = '', view = 'issues', limit = 100;
    const validOwner = () => f.isConnected && st.me?.user_id === owner && isAdmin();
    const amount = (cents) => cents == null ? 'Не указано' : A.fmtMoney(cents / 100);
    const invalidate = () => { sequence++; snapshot = null; comparison = null; box.innerHTML = ''; };
    dateInput.addEventListener('change', invalidate);
    zeroInput.addEventListener('change', () => { if (snapshot && validOwner()) update(); });
    function update() {
      comparison = window.Doc1C.compareBalances(file.balances, snapshot.items, { blankIsZero: zeroInput.checked });
      limit = 100;
      draw();
    }
    function draw() {
      const counts = comparison.counts;
      box.innerHTML = `<div class="section-h"><span>На ${E(A.fmtDate(snapshot.as_of))}</span></div><div class="list">
        ${importLine('Суммы совпали', importCount(counts.equal))}
        ${importLine('Есть разница', importCount(counts.difference))}
        ${importLine('Нужно проверить', importCount(file.balances.length - (counts.equal || 0) - (counts.difference || 0)))}
        ${importLine('Только в документах', importCount(comparison.missing.length))}</div>
        <div class="footer-note">Совпадение сумм не подтверждает фактический долг. Разница сама по себе не является оплатой или основанием расходника.
          Пустые суммы ${zeroInput.checked ? 'считаются нулём по вашему выбору' : 'оставлены неизвестными'}.
          Сопоставление выполнено по точному наименованию; код из файла сохранён в результате.</div>
        <div class="list">${field('Поиск', `<input id="balance-search" type="search" aria-label="Поиск в проверке долгов" placeholder="Код, ФИО, ИП или сумма" value="${E(query)}">`)}
          ${field('Показать', `<select id="balance-view" aria-label="Фильтр проверки долгов"><option value="issues"${view === 'issues' ? ' selected' : ''}>Расхождения и вопросы</option>
            <option value="all"${view === 'all' ? ' selected' : ''}>Все строки файла</option><option value="missing"${view === 'missing' ? ' selected' : ''}>Только в документах</option></select>`)}</div>
        <div id="balance-rows"></div><button class="btn plain" type="button" data-act="balance-export">Весь результат в Excel</button>`;
      box.querySelector('#balance-search').addEventListener('input', (event) => { query = event.target.value; limit = 100; drawRows(); });
      box.querySelector('#balance-view').addEventListener('change', (event) => { view = event.target.value; limit = 100; drawRows(); });
      drawRows();
    }
    function drawRows() {
      const rowsBox = box.querySelector('#balance-rows');
      const search = query.replace(/−/g, '-').replace(/(^|\s)-(?=\d)/g, '$1');
      if (view === 'missing') {
        const rows = A.rank(search, comparison.missing, (r) => ({ names: [r.full_name], companies: [r.company], phones: [r.phone] }));
        rowsBox.innerHTML = `<div class="section-h"><span>Нет строки в файле · ${importCount(rows.length)}</span></div>` + (rows.length ? rows.slice(0, limit).map((r) =>
          `<div class="list"><div class="cell static"><div class="main"><div class="t wrap">${E(repLabel(r))}</div>
            <div class="s">Отсутствие строки не означает нулевой долг</div></div></div>
            ${importLine('По документам', amount(r.balance_cents))}
            <button class="cell action" type="button" data-balance-rep="${E(r.id)}">Открыть историю 1С</button></div>`).join('') : A.emptyState('Таких контрагентов нет'))
          + (rows.length > limit ? '<button class="btn plain" type="button" data-balance-more>Показать ещё</button>' : '');
        return;
      }
      const source = comparison.items.filter((r) => view === 'all' || r.status !== 'equal');
      const rows = A.rank(search, source, (r) => ({ names: [r.name, r.full_name, r.target?.full_name], companies: [r.target?.company],
        phones: [r.target?.phone], numbers: [r.code], amounts: [r.source_cents, r.calculated_cents].filter((v) => v != null).map((v) => Math.abs(v) / 100) }));
      rowsBox.innerHTML = `<div class="section-h"><span>Найдено · ${importCount(rows.length)}</span></div>` + (rows.length ? rows.slice(0, limit).map((r) =>
        `<details class="list" style="margin:8px 0"><summary class="cell"><div class="main"><div class="t wrap">${E(r.name)}</div>
          <div class="s wrap">Код ${E(r.code)} · ${E(BALANCE_STATUS[r.status])}</div></div><span class="chev" aria-hidden="true">⌄</span></summary>
          ${importLine('По файлу 1С', amount(r.source_cents))}${importLine('По документам', amount(r.calculated_cents))}
          ${r.difference_cents != null ? importLine('Документы минус файл', amount(r.difference_cents)) : ''}
          ${r.target ? importLine('Документов', importCount(r.target.doc_count)) + importLine('Приходов / оплат / возвратов', [r.target.in_count, r.target.pay_count, r.target.return_count].map(importCount).join(' / '))
            + `<button class="cell action" type="button" data-balance-rep="${E(r.target.id)}">Открыть историю 1С</button>` : ''}
          ${r.candidates.length > 1 ? '<div class="footer-note">Нужно уточнить связь с контрагентом. Автоматическая корректировка не подготовлена.</div>' : ''}</details>`).join('') : A.emptyState('Расхождений по этому отбору нет'))
        + (rows.length > limit ? '<button class="btn plain" type="button" data-balance-more>Показать ещё</button>' : '');
    }
    f.addEventListener('click', (event) => {
      if (event.target.closest('[data-balance-more]') && comparison && validOwner()) { limit += 100; drawRows(); return; }
      const id = event.target.closest('[data-balance-rep]')?.dataset.balanceRep;
      if (id && validOwner()) repDetail(id, 'docs');
    });
    onActs(api, {
      'balance-check': async () => {
        if (!validOwner()) return;
        if (!dateInput.value || !dateInput.checkValidity()) { dateInput.reportValidity(); return; }
        const id = ++sequence, asOf = dateInput.value;
        snapshot = null; comparison = null;
        box.innerHTML = '<div class="footer-note" role="status">Проверяем загруженные документы…</div>';
        api.busy(true);
        try {
          const { data, error } = await sb.rpc('check_supplier_balances', { p_as_of: asOf });
          if (!validOwner() || id !== sequence) return;
          if (error) throw error;
          if (data?.as_of !== asOf || !Array.isArray(data.items)) throw new Error('Получен неполный ответ проверки остатков');
          snapshot = data; update();
        } catch (e) {
          if (validOwner() && id === sequence) {
            snapshot = null; comparison = null;
            box.innerHTML = A.emptyState('Проверка не выполнена', /check_supplier_balances/.test(e.message || '')
              ? 'Для этой проверки требуется обновить базу приложения.' : humanError(e));
          }
        } finally { api.busy(false); }
      },
      'balance-export': async () => {
        if (!comparison || !validOwner()) return;
        const rows = comparison.items.map((r) => [snapshot.as_of, r.code, r.name, r.full_name || null,
          r.source_cents == null ? null : r.source_cents / 100, r.calculated_cents == null ? null : r.calculated_cents / 100,
          r.difference_cents == null ? null : r.difference_cents / 100, BALANCE_STATUS[r.status], r.target?.doc_count ?? null]);
        for (const r of comparison.missing) rows.push([snapshot.as_of, null, repLabel(r), null, null, r.balance_cents / 100, null, 'Нет строки в файле', r.doc_count]);
        try { await A.toExcel(`Проверка остатков ${snapshot.as_of}`, [{ name: 'Проверка',
          head: ['Дата остатков', 'Код контрагента 1С', 'Наименование', 'Полное наименование', 'Остаток в файле 1С',
            'Остаток по документам', 'Документы минус файл', 'Результат проверки', 'Документов'], rows }]); }
        catch (e) { A.toast(humanError(e), true); }
      },
    });
  }
  async function showRegisterReports() {
    const api = A.sheet({ title: 'Причины возвратов и списаний', left: 'Закрыть', body: A.skeleton(3) });
    const { data, error } = await sb.from('one_c_register_reports').select('id,kind,period_start,period_end,row_count,summary')
      .order('period_end', { ascending: false }).order('period_start', { ascending: false }).order('kind').limit(100);
    if (error) {
      api.body.innerHTML = A.emptyState('Не удалось открыть отчёты', humanError(error));
      return;
    }
    if (!data.length) {
      api.body.innerHTML = A.emptyState('Отчётов пока нет', 'Добавьте выгрузки через «Загрузить из 1С»');
      return;
    }
    api.body.innerHTML = data.map((r) => `<details class="list" style="margin:8px 0"><summary class="cell">
        <div class="main"><div class="t">${E(window.Doc1C.registers[r.kind].title)}</div>
        <div class="s">${E(reportPeriod(r.period_start, r.period_end))} · ${importCount(r.row_count)} строк</div></div>
        <div class="r">${E(A.fmtMoney(r.summary.total.cost / 100))}</div><span class="chev" aria-hidden="true">⌄</span></summary>
        ${r.summary.reasons.map((reason) => `<div class="cell static"><div class="main"><div class="t">${E(reason.reason || 'Без указанной причины')}</div>
          <div class="s">${importCount(reason.movements)} записей</div></div><div class="r">${E(A.fmtMoney(reason.cost / 100))}</div></div>`).join('')}
        <button class="cell action" type="button" data-report="${E(r.id)}">Строки отчёта в Excel</button></details>`).join('');
    api.body.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-report]');
      if (!button || button.disabled) return;
      const info = data.find((r) => r.id === button.dataset.report);
      button.disabled = true;
      try {
        const { data: report, error: readError } = await sb.from('one_c_register_reports').select('rows').eq('id', info.id).single();
        if (readError) throw readError;
        const unpack = (n, scale) => n == null ? null : n / scale;
        const returns = info.kind === 'returns_by_reason';
        await A.toExcel(`${window.Doc1C.registers[info.kind].title} ${reportPeriod(info.period_start, info.period_end)}`, [{
          name: 'Регистр', head: ['Номенклатура', 'Склад', 'Причина', 'Контрагент', ...(returns ? ['Договор'] : []),
            'Количество', 'Себестоимость', 'Приходная сумма (регл.)', 'Приходная сумма (упр.)', 'Розничная сумма', 'Записей'],
          rows: report.rows.map((r) => [r.item, r.warehouse, r.reason, r.supplier, ...(returns ? [r.contract] : []),
            unpack(r.quantity, 1000), unpack(r.cost, 100), unpack(r.receipt, 100), unpack(r.managementReceipt, 100), unpack(r.retail, 100), r.movements]),
        }]);
      } catch (e) { A.toast(humanError(e), true); }
      finally { button.disabled = false; }
    });
  }
  function import1C() {
    const api = A.sheet({ title: 'Загрузка из 1С', presentation: 'page', noDraft: true, left: 'Закрыть', body: `
      <div class="footer-note" style="margin:12px 4px">Для списка документов или справочника в 1С выберите «Ещё» → «Вывести список» и сохраните в Excel.
        Ведомость взаиморасчётов и регистры причин сохраните в Excel вместе с итогами. Можно выбрать несколько файлов сразу.</div>
      <input type="file" id="imp-file" accept=".xls,.xlsx" multiple class="hidden">
      <div data-pending-import></div>
      <button class="btn blue" type="button" data-act="pick">Выбрать файлы</button>
      <div id="imp-preview"></div>` });
    const f = api.body, input = f.querySelector('#imp-file'), box = f.querySelector('#imp-preview');
    const pick = f.querySelector('[data-act=pick]');
    let parsed = [], groups = [], reports = [], review = [], docStats = new Map(), running = false;
    const line = importLine, n = importCount;
    const batchProgress=job=>{const el=f.querySelector('#imp-progress');if(el&&!api.closed){const done=job.operations.slice(0,job.next).reduce((sum,op)=>sum+op.groups.reduce((n,g)=>n+g.rows.length,0),0);el.textContent=`Подтверждено документов: ${n(done)} из ${n(job.rows)}. Можно закрыть окно. После открытия программы загрузка продолжится.`;}};
    async function pendingImport(){
      if(!sb.pendingImport||api.closed)return;const area=f.querySelector('[data-pending-import]');
      try{const job=await sb.pendingImport();if(api.closed)return;
        area.innerHTML=job?.status==='pending'?`<p class="footer-note">Продолжается предыдущая загрузка: ${E(job.files.map(x=>x.name).join(', '))}. Сохранено документов: ${n(job.confirmedRows||0)} из ${n(job.rows)}. Файлы повторно выбирать не нужно.</p><button class="btn plain" data-import-resume>Продолжить и показать результат</button>`:'';
        if(job&&['rejected','needs_review'].includes(job.status))area.innerHTML=`<p class="footer-note warn">Предыдущая загрузка остановлена: ${E(humanError({code:job.failure,message:job.failure}))}. Сохранённые документы остаются в базе.</p>`;
        const resume=area.querySelector('[data-import-resume]');if(resume)resume.onclick=async()=>{if(running)return;running=true;api.busy(true);box.innerHTML='<div id="imp-progress" class="footer-note">Продолжаем загрузку…</div>';try{const done=await sb.resumeImport({progress:batchProgress});if(api.closed)return;const totals=done.results.reduce((sum,r)=>({added:sum.added+(r.added||0),updated:sum.updated+(r.updated||0),same:sum.same+(r.same||0)}),{added:0,updated:0,same:0});box.innerHTML='<div class="section-h"><span>Загрузка завершена</span></div><div class="list">'+line('Новых документов',n(totals.added))+line('Изменилось',n(totals.updated))+line('Без изменений',n(totals.same))+'</div>';area.innerHTML='';api.markSaved?.();if(await loadAll()){lastLoad=Date.now();render();}}catch(e){if(!api.closed){box.innerHTML=A.emptyState('Загрузка сохранена для продолжения',humanError(e));pendingImport();}}finally{running=false;api.busy(false);}};
      }catch(e){if(!api.closed)area.innerHTML=`<p class="footer-note warn">${E(humanError(e))}</p>`;}
    }
    pendingImport();
    const balanceButtons = () => parsed.map((p, i) => p.balances
      ? `<button class="btn plain" type="button" data-balance-file="${i}">Проверить остатки · ${E(p.name)}</button>` : '').join('');
    f.addEventListener('click', (event) => {
      const i = event.target.closest('[data-balance-file]')?.dataset.balanceFile;
      if (i != null && !running && parsed[Number(i)]?.balances) checkSupplierBalances(parsed[Number(i)]);
    });
    onActs(api, { pick: () => input.click(), run: () => run(), diff: async () => {
      const b=f.querySelector('[data-act=diff]');if(!b||running)return;b.disabled=true;
      try{const owner=accountId;const docs=await readAllDocuments(n=>{if(!api.closed)b.textContent='Сравниваем: прочитано '+n+' документов';});if(owner!==accountId||api.closed)return;A.mountImportDiff(f.querySelector('#imp-diff'),window.SverkaImportDiff.compare(groups,docs));b.textContent='Обновить сравнение';}
      catch(e){A.toast(humanError(e),true);}finally{b.disabled=false;}
    }});
    input.addEventListener('change', async () => {
      const files = [...input.files]; input.value = ''; if (!files.length) return;
      if (running) return;
      pick.disabled = true;
      box.innerHTML = '<div class="spinner" style="margin:24px auto"></div><div class="footer-note" role="status"></div>';
      const status = box.querySelector('[role=status]');
      parsed = []; groups = []; reports = []; review = []; docStats = new Map();
      let filename = '';
      try {
        for (const [index, file] of files.entries()) {
          filename = file.name;
          status.textContent = `Читаем файл ${index + 1} из ${files.length} · ${filename}`;
          const p = await read1CFile(file);
          p.name = filename;
          if (p.info.kind === 'kontr') {
            p.diff = window.RepImport.diff(p.reps, st.reps);
          }
          parsed.push(p); api.setDirty?.(true);
        }
        filename = '';
        ({ groups, stats: docStats, review } = window.Doc1C.prepareDocs(parsed.filter((p) => p.rows)));
        reports = window.Doc1C.mergeReports(parsed);
      } catch (e) {
        parsed = []; groups = []; reports = [];
        box.innerHTML = A.emptyState('Импорт остановлен', [filename, e.message || 'Не удалось прочитать файл'].filter(Boolean).join(' · '));
        return;
      } finally { pick.disabled = false; }
      const canImport = groups.length || reports.length || parsed.some((p) => p.reps?.length);
      box.innerHTML = parsed.map((p) => {
        if (p.info.kind === 'balances') return `<div class="section-h"><span>${E(p.name)}</span></div><div class="list">
          ${line('Вид', 'Контрольные остатки по контрагентам')}${line('Контрагентов', n(p.balance_summary.total))}
          ${line('Отрицательные / положительные', `${n(p.balance_summary.negative_count)} / ${n(p.balance_summary.positive_count)}`)}
          ${line('Пустая задолженность', n(p.balance_summary.blank))}</div><div class="footer-note">Этот файл используется для сравнения с документами.
            Он не создаёт приходы, расходники или отметки оплаты.</div>`;
        if (p.info.kind === 'kontr') return `<div class="section-h"><span>${E(p.name)}</span></div><div class="list">${line('Вид', 'Контрагенты')}
          ${line('В файле', p.reps.length)}${line('Новых', p.diff.added.length)}${line('Изменится', p.diff.updated.length)}</div>`;
        if (!p.info.kind) return `<div class="section-h"><span>${E(p.name)}</span></div><div class="footer-note warn">Формат выгрузки 1С не распознан.</div>`;
        if (p.report) return `<div class="section-h"><span>${E(p.name)}</span></div><div class="list">
          ${line('Вид', p.info.object)}${line('Период', reportPeriod(p.info.from, p.info.to))}
          ${line('Строк в отчёте', n(p.report.row_count))}${line('Себестоимость по 1С', A.fmtMoney(p.report.summary.total.cost / 100))}</div>`;
        const stats = docStats.get(p);
        const missing = p.missingAmounts || [];
        const inc = p.rows.reduce((a, r) => a + A.toCents(r.inc), 0) / 100, dec = p.rows.reduce((a, r) => a + A.toCents(r.dec), 0) / 100;
        return `<div class="section-h"><span>${E(p.name)}</span></div><div class="list">${line('Вид', FILE_KIND[p.info.kind] || p.info.object)}
          ${line('Период', reportPeriod(p.info.from || p.scope.from, p.info.to || p.scope.to))}
          ${line('Строк с документами', n(p.rows.length))}
          ${inc ? line('Приход в файле', A.fmtMoney(inc)) : ''}${dec ? line('Оплаты и возвраты в файле', A.fmtMoney(dec)) : ''}
          ${p.otherOperations ? line('Прочие операции РКО', n(p.otherOperations)) : ''}
          ${p.skipped ? line('Пропущено строк документов', n(p.skipped)) : ''}
          ${stats?.recovered ? line('Сумма найдена в ведомости', n(stats.recovered)) : ''}
          ${stats?.unconfirmed ? line('Пропущено без движения в ведомости', n(stats.unconfirmed)) : ''}
          ${stats?.blank ? line('Пропущено без суммы', n(stats.blank)) : ''}</div>
          ${missing.length ? `<div class="footer-note warn">Пустая сумма в строках ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' и далее' : ''}.</div>` : ''}
          ${p.skipped || missing.length ? '<div class="footer-note">Для этого списка отключена отметка отсутствующих документов как удалённых.</div>' : ''}`;
      }).join('') + (review.length?`<details class="footer-note warn" data-import-review><summary>Документы для проверки · ${n(review.length)}</summary><div data-import-review-rows></div><button class="btn plain" data-import-review-more>Показать ещё</button></details>`:'') + (canImport ? `<div class="footer-note">${n(groups.reduce((sum, g) => sum + g.rows.length, 0))} уникальных документов к загрузке.
          При повторной загрузке программа обновит документы и отчёты за тот же период.</div>${groups.length ? '<button class="btn plain" type="button" data-act="diff">Сравнить документы построчно</button><div id="imp-diff"></div>' : ''}<button class="btn blue" type="button" data-act="run">Загрузить после проверки</button>
          <div id="imp-progress" class="footer-note" style="text-align:center"></div>` : balanceButtons());
      if(review.length){let limit=100;const paintReview=()=>{f.querySelector('[data-import-review-rows]').innerHTML=review.slice(0,limit).map(x=>`<div><b>${E(x.row.title)} ${E(x.row.num)}</b> · ${E(x.row.kontr)} · ${E(A.fmtDate(x.row.at.slice(0,10)))}<br>${x.reason==='missing_amount'?'В файле и ведомости нет суммы. Документ не загружается, сумма не подставляется.':x.reason==='partial_statement'?'Нет в неполной ведомости. Будет загружен с суммой из списка; сверьте проведение в 1С, итог может отличаться от ведомости.':'Нет движения в полной части ведомости за этот день. Проверьте проведение документа в 1С.'}</div>`).join('');f.querySelector('[data-import-review-more]').hidden=review.length<=limit;};paintReview();f.querySelector('[data-import-review-more]').onclick=()=>{limit+=100;paintReview();};}
      f.querySelector('[data-act=pick]').textContent = 'Выбрать другие файлы';
      f.querySelector('[data-act=pick]').className = 'btn plain';
    });
    async function run() {
      if (running || !parsed.length) return;
      running = true;
      const runOwner=accountId,checkOwner=()=>{if(runOwner!==accountId)throw new Error('Учётная запись изменилась. Загрузка остановлена.');};
      const prog = f.querySelector('#imp-progress'), say = (t) => { prog.textContent = t; };
      api.busy(true);
      const res = { added: 0, updated: 0, same: 0, reps_added: 0 }; let fin = null, repsRes = null;
      try {
        if (reports.length) {
          checkOwner();
          say('Отчёты по причинам…');
          const imported_at = new Date().toISOString();
          const { error } = await sb.from('one_c_register_reports').upsert(reports.map((r) => ({ ...r, imported_at })),
            { onConflict: 'kind,period_start,period_end', defaultToNull: false });
          if (error) throw error;
        }
        for (const p of parsed.filter((x) => x.info.kind === 'kontr')) {
          checkOwner();
          say('Справочник контрагентов…');
          const { data, error } = await sb.rpc('import_reps', { p_rows: p.reps, p_deactivate_missing: false }); if (error) throw error;
          repsRes = data;
        }
        const docFiles = parsed.filter((x) => x.info.kind === 'list' || x.info.kind === 'vzaimo');
        if(groups.length&&typeof sb.importDocuments==='function'){
          checkOwner();
          say('Подготавливаем и сохраняем загрузку…');
          const job=await sb.importDocuments({groups,scopes:docFiles.map(x=>x.scope).filter(x=>x.from),files:docFiles.map(x=>({name:x.name,kind:x.info.object,rows:x.rows.length}))},{progress:batchProgress});
          for(const result of job.results){for(const k of Object.keys(res))res[k]+=result[k]||0;if(result.finish)fin=result.finish;}
        }else if (groups.length) {
          const total = groups.reduce((a, g) => a + g.rows.length, 0);
          const imp = uuid(); let done = 0;
          for (const g of groups) {
            for (let i = 0; i < g.rows.length; i += 2000) {
              checkOwner();
              say(`Документы: ${done.toLocaleString('ru-RU')} из ${total.toLocaleString('ru-RU')}…`);
              const { data, error } = await sb.rpc('import_docs', { p_import: imp, p_fields: g.fields, p_rows: g.rows.slice(i, i + 2000) });
              if (error) throw error;
              for (const k of Object.keys(res)) res[k] += data[k] || 0;
              done += Math.min(2000, g.rows.length - i);
            }
          }
          say('Проверка удалённых в 1С…');
          checkOwner();
          const { data, error } = await sb.rpc('finish_import', { p_import: imp, p_scopes: docFiles.map((x) => x.scope).filter((x) => x.from),
            p_files: docFiles.map((x) => ({ name: x.name, kind: x.info.object, rows: x.rows.length })) });
          if (error) throw error;
          fin = { ...data, orders: 0, payouts_linked: 0, payouts_reserved: 0 };
          // сверка пачками по 100 поставщиков — каждый запрос короткий
          const reps = data.reps || [];
          const bulk=!!sb.reconcileMany&&sb.session?.current?.bootstrap?.github?.bulkReconcile;
          const batchSize=bulk?5000:100;
          for (let i = 0; i < reps.length; i += batchSize) {
            checkOwner();
            say(`Сверка с заказами и записями: ${i} из ${reps.length} поставщиков. Ожидаем подтверждения…`);
            const r = bulk?await sb.reconcileMany(reps.slice(i,i+batchSize)):await sb.rpc('reconcile', { p_reps: reps.slice(i,i+batchSize) }); if (r.error) throw r.error;
            for (const k of ['orders', 'payouts_linked', 'payouts_reserved']) fin[k] += r.data[k] || 0;
          }
        }
      } catch (e) {
        running = false; api.busy(false);
        say(sb.importDocuments?'Загрузка остановлена. Сохранённые пакеты не потеряны. Проверьте сообщение об ошибке.':'Загрузка прервана. Принятые пакеты сохранены. Повторите импорт этого набора файлов.');
        pendingImport();
        return A.toast(humanError(e), true);
      }
      if(runOwner!==accountId)return;
      if (await loadAll()) { lastLoad = Date.now(); render(); }
      box.innerHTML = `<div class="section-h"><span>Готово</span></div><div class="list">
          ${reports.length ? line('Отчётов по причинам загружено', n(reports.length)) : ''}
          ${repsRes ? line('Контрагентов добавлено / обновлено', `${n(repsRes.added)} / ${n(repsRes.updated)}`) : ''}
          ${fin ? line('Новых документов', n(res.added)) + line('Изменилось', n(res.updated)) + line('Без изменений', n(res.same))
            + (fin.deleted ? line('Удалены в 1С (помечены)', n(fin.deleted), 'red') : '')
            + (res.reps_added ? line('Новых поставщиков', n(res.reps_added)) : '')
            + line('Заказов отмечено «Пришёл»', n(fin.orders)) + line('Записей связано с накладными', n(fin.payouts_linked))
            + line('Записей «Деньги отложены» по расходникам', n(fin.payouts_reserved)) : ''}</div>
        ${fin?.not_deleted?.length ? `<div class="footer-note warn">Похоже, файл неполный (${E(fin.not_deleted.join('; '))}) — отсутствующие документы не помечены удалёнными.</div>` : ''}
        ${reports.length ? btn('registers', 'Открыть отчёты по причинам') : ''}
        ${st.unrec?.n ? `<button class="btn plain" type="button" data-act="unrec">Накладные без записи · ${st.unrec.n}</button>` : ''}${balanceButtons()}`;
      onActs(api, { unrec: () => { api.close(); openOneC('norec'); }, registers: () => { api.close(); showRegisterReports(); } });
      f.querySelector('[data-act=pick]').classList.add('hidden');
      api.markSaved?.(); api.busy(false);
      running = false;
    }
  }
  function importReps() {
    const api = A.sheet({ title: 'Обновить из 1С', left: 'Закрыть', body: `
      <div class="footer-note" style="margin:12px 4px">В 1С: Справочник «Контрагенты» → «Ещё» → «Вывести список» → сохранить в Excel.
        Строки вида «ООО Компания ТП Иванов Иван» разделятся на компанию и представителя.</div>
      <input type="file" id="imp-file" accept=".xls,.xlsx,.csv" class="hidden">
      <button class="btn blue" type="button" data-act="pick">Выбрать файл</button>
      <div id="imp-preview"></div>` });
    const f = api.body, input = f.querySelector('#imp-file');
    let rows = null;
    onActs(api, {
      pick: () => input.click(),
      run: async () => {
        const off = f.querySelector('#imp-off')?.checked || false;
        api.busy(true);
        const { data, error } = await sb.rpc('import_reps', { p_rows: rows, p_deactivate_missing: off });
        if (error) { api.busy(false); return fail(error); }
        await loadAll(); lastLoad = Date.now();
        api.close(); render();
        A.toast(`Добавлено ${data.added}, обновлено ${data.updated}` + (data.deactivated ? `, отключено ${data.deactivated}` : ''));
      },
    });
    input.addEventListener('change', async () => {
      const file = input.files[0]; if (!file) return;
      const box = f.querySelector('#imp-preview');
      box.innerHTML = '<div class="spinner" style="margin:24px auto"></div>';
      try {
        await loadXLSX();
        const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const aoa = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false });
        rows = window.RepImport.parseRows(aoa);
        if (!rows.length) throw new Error('В файле нет ни одного контрагента');
        const d = window.RepImport.diff(rows, st.reps);
        const line = (k, v) => `<div class="cell static"><div class="main">${E(k)}</div><div class="value">${v}</div></div>`;
        box.innerHTML = `<div class="section-h"><span>${E(file.name)}</span></div><div class="list">
            ${line('В файле', rows.length)}${line('Новых', d.added.length)}${line('Изменится', d.updated.length)}${line('Без изменений', d.same)}</div>
          ${d.added.length ? `<div class="section-h"><span>Новые, первые ${Math.min(5, d.added.length)}</span></div><div class="list">${d.added.slice(0, 5).map((r) =>
            `<div class="cell static"><div class="main"><div class="t">${E(r.full_name)}</div><div class="s">${E([r.company, r.phone].filter(Boolean).join(' · ') || '—')}</div></div></div>`).join('')}</div>` : ''}
          ${d.missing.length ? `<div class="list" style="margin-top:12px"><label class="field"><span style="width:auto;flex:1">Отключить тех, кого нет в файле (${d.missing.length})</span><input type="checkbox" id="imp-off"></label></div>
            <div class="footer-note">Их ссылки перестанут работать. Записи о заказах и выплатах сохранятся.</div>` : ''}
          <button class="btn blue" type="button" data-act="run" ${d.added.length || d.updated.length || d.missing.length ? '' : 'disabled'}>Обновить справочник</button>`;
        f.querySelector('[data-act=pick]').textContent = 'Выбрать другой файл';
        f.querySelector('[data-act=pick]').className = 'btn plain';
      } catch (e) { rows = null; box.innerHTML = ''; A.toast(e.message, true); }
      input.value = '';
    });
  }

  // Логин представителя: из имени латиницей (можно поправить)
  const LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
    р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const loginFrom = (name) => String(name || '').toLowerCase().split(/\s+/).slice(0, 2).join('.')
    .replace(/[а-яё]/g, (c) => LAT[c] ?? '').replace(/[^a-z0-9.]/g, '').replace(/\.+/g, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'tp';
  const genPass = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => (b % 10)).join('') + Math.random().toString(36).slice(2, 6);
  function repAccountForm(r, onDone, ru = null) {
    const site = new URL('./', location.href).href;
    const api = A.sheet({ title: ru ? 'Новый пароль' : 'Вход для представителя', left: 'Отмена', right: { label: ru ? 'Сохранить' : 'Создать', onClick: (a) => save(a) }, body: `
      <div class="section-h"><span>${E(r.full_name)}</span></div><div class="list">
        ${field('Логин', `<input name="login" value="${E(ru ? ru.login : loginFrom(r.full_name))}" ${ru ? 'readonly' : ''} autocapitalize="none" spellcheck="false">`)}
        ${field('Пароль', `<input name="password" type="text" autocomplete="new-password" value="${genPass()}">`)}
      </div>
      <button class="btn plain" type="button" data-act="gen">Другой пароль</button>
      <div class="footer-note">Вход: ${E(site)} — логин и пароль. Представитель увидит только свои заказы, записи на выплату, накладные, оплаты, возвраты и долг. Пароль после сохранения не показывается — отправьте его сразу. Новый вход доступен после подтверждения создания сервером.</div>` });
    const f = api.body; const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
    onActs(api, { gen: () => { f.querySelector('[name=password]').value = genPass(); } });
    async function save(a) {
      const login = v('login').toLowerCase(), password = v('password');
      if (!/^[a-z0-9._-]{3,32}$/.test(login)) return A.toast('Логин: 3–32 символа, латиница, цифры, . _ -', true);
      if (password.length < 6) return A.toast('Пароль не короче 6 символов', true);
      a.busy(true);
      try {
        if (ru) await staffCall({ action: 'rep_update', rep_id: r.id, password });
        else { const d = await staffCall({ action: 'rep_create', rep_id: r.id, login, password }); st.repUsers.push(d.rep_user); cacheSave(); }
      } catch (e) { a.busy(false); return A.toast(e.message, true); }
      a.close();
      const text = `${r.full_name}, ваш кабинет: ${site}\nЛогин: ${login}\nПароль: ${password}`;
      const phone = (r.phone || '').split(',')[0].replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7');
      const done = A.sheet({ title: 'Готово', right: { label: 'Закрыть', onClick: (x) => { x.close(); onDone?.(); } }, body: `
        <div class="list"><div class="cell static"><div class="main" style="white-space:pre-wrap">${E(text)}</div></div></div>
        ${btn('copy', 'Скопировать', 'blue')}${phone ? btn('wa', 'Отправить в WhatsApp') : ''}
        <div class="footer-note">Пароль больше не показывается. Забудет — нажмите «Сменить пароль».</div>` });
      onActs(done, {
        copy: async () => { try { await navigator.clipboard.writeText(text); A.toast('Скопировано'); } catch { window.prompt('Скопируйте', text); } },
        wa: () => sendWA(phone, text),
      });
    }
  }

  // ---------- 1С: удалить загруженные документы за период ----------
  const KIND1C = [['in', 'Приходы'], ['pay', 'Расходники (оплаты)'], ['ret', 'Возвраты'], ['other', 'Прочее']];
  function purge1C() {
    const sel = new Set();
    let stats = {}, seq = 0, per = A.period('month');   // по умолчанию — текущий месяц
    const api = A.sheet({ title: 'Удалить из 1С', left: 'Отмена', body: `
      <div class="section-h"><span>Период документов</span></div><div id="pper"></div>
      <div class="section-h"><span>Что удалить</span></div><div class="list" id="pk"></div>
      <div id="pmsg"></div>
      <button class="btn red" type="button" data-act="go" disabled>Удалить</button>
      <div class="footer-note">Документы стираются из базы полностью. Записи на выплату и заказы останутся — у них снимется только связь с удалёнными накладными.
        Повторная загрузка того же файла вернёт документы.</div>` });
    const f = api.body, v = (n) => (A.periodRange(per) || {})[n === 'from' ? 'from' : 'to'];
    const drawPer = () => { const b = f.querySelector('#pper'); b.innerHTML = A.periodBar(per, { noAll: true });
      A.bindPeriod(b, () => per, (np) => { per = np; drawPer(); load(); }); };
    const total = () => KIND1C.filter(([k]) => sel.has(k)).reduce((a, [k]) => ({ n: a.n + (stats[k]?.n || 0), sum: a.sum + Number(stats[k]?.sum || 0) }), { n: 0, sum: 0 });
    const draw = () => {
      f.querySelector('#pk').innerHTML = KIND1C.map(([k, l]) => `<button type="button" class="cell inv-pick ${sel.has(k) ? 'on' : ''}" data-k="${k}" ${stats[k]?.n ? '' : 'disabled'}>
        <span class="pick-ic"></span><div class="main"><div class="t">${l}</div><div class="s">${stats[k]?.n ? `${Number(stats[k].n).toLocaleString('ru-RU')} шт. · ${stats[k].reps} поставщ.` : 'нет за период'}</div></div>
        <div class="r"><div class="amt">${stats[k]?.n ? A.fmtMoney(stats[k].sum) : ''}</div></div></button>`).join('');
      const tt = total(), go = f.querySelector('[data-act=go]');
      go.disabled = !tt.n; go.textContent = tt.n ? `Удалить ${tt.n.toLocaleString('ru-RU')} док. на ${A.fmtMoney(tt.sum)}` : 'Удалить';
    };
    const load = async () => {
      const my = ++seq, from = v('from'), to = v('to');
      if (!from || !to || to < from) { stats = {}; return draw(); }
      f.querySelector('#pk').innerHTML = '<div class="skel-row"><div class="sk-m"><i style="width:50%"></i><i style="width:30%"></i></div><i class="sk-r"></i></div>'.repeat(4);
      const { data, error } = await sb.rpc('docs_stats', { p_from: from, p_to: to });
      if (my !== seq) return;
      if (fail(error)) { stats = {}; return draw(); }
      stats = data || {}; for (const k of [...sel]) if (!stats[k]?.n) sel.delete(k);
      draw();
    };
    drawPer();
    f.querySelector('#pk').addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b || b.disabled) return;
      A.haptic(); sel.has(b.dataset.k) ? sel.delete(b.dataset.k) : sel.add(b.dataset.k); draw();
    });
    onActs(api, { go: async () => {
      const tt = total(), kinds = [...sel], from = v('from'), to = v('to');
      const names = KIND1C.filter(([k]) => sel.has(k)).map(([, l]) => l.toLowerCase()).join(', ');
      if (!tt.n || !(await confirmAct(`Удалить ${tt.n} док. (${names}) за ${A.fmtDate(from)} – ${A.fmtDate(to)}? Это необратимо.`))) return;
      api.busy(true);
      const msg = f.querySelector('#pmsg'), say = (x) => { msg.innerHTML = x ? `<div class="footer-note">${E(x)}</div>` : ''; };
      let done = 0, sum = 0; const reps = new Set();
      try {
        for (let guard = 0; guard < 100; guard++) {
          say(`Удаление: ${done.toLocaleString('ru-RU')} из ${tt.n.toLocaleString('ru-RU')}…`);
          const { data, error } = await sb.rpc('delete_docs', { p_from: from, p_to: to, p_kinds: kinds, p_done: done, p_done_sum: sum });
          if (error) throw error;
          done += data.deleted; sum += Number(data.sum || 0); (data.reps || []).forEach((x) => reps.add(x));
          if (!data.more) break;
        }
        const list = [...reps];
        for (let i = 0; i < list.length; i += 100) {
          say(`Пересчёт долгов: ${Math.min(i + 100, list.length)} из ${list.length} поставщиков…`);
          const r = await sb.rpc('reconcile', { p_reps: list.slice(i, i + 100) }); if (r.error) throw r.error;
        }
      } catch (e) {
        api.busy(false); say('');
        if (/delete_docs|function .* does not exist|PGRST202/i.test(e.message + (e.code || ''))) return A.toast('Удаление ещё не включено в базе — нужен шаг администратора базы', true);
        return A.toast(humanError(e) + (done ? ` (удалено ${done})` : ''), true);
      }
      await loadAll(); lastLoad = Date.now(); render();
      api.close(); A.toast(`Удалено документов: ${done.toLocaleString('ru-RU')}`);
    } });
    load();
  }

  async function staffCall(payload) {
    const { data, error } = await sb.functions.invoke('staff-admin', { body: payload });
    if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
    return data;
  }
  function staffForm(s = null) {
    const self = s?.user_id === st.me.user_id;
    const api = A.sheet({ title: s ? 'Сотрудник' : 'Новый сотрудник', right: { label: 'Готово', onClick: (a) => save(a) }, body: `
      <div class="section-h"><span>Учётная запись</span></div><div class="list">
        ${field('Имя', `<input name="full_name" value="${E(s?.full_name || '')}" placeholder="Как подписывать записи">`)}
        ${field('Логин', `<input name="login" value="${E(s?.login || '')}" ${s ? 'readonly' : ''} autocapitalize="none" spellcheck="false" placeholder="латиница: ivan">`)}
        ${field(s ? 'Новый пароль' : 'Пароль', `<input name="password" type="text" autocomplete="new-password" placeholder="${s ? 'не менять' : 'не короче 6'}">`)}
        ${field('Роль', `<select name="role" ${self ? 'disabled' : ''}><option value="employee">Сотрудник</option><option value="admin" ${s?.role === 'admin' ? 'selected' : ''}>Администратор</option></select>`)}
      </div>
      ${!s ? `<button class="btn plain" type="button" data-act="gen">Сгенерировать пароль</button>` : ''}
      <button class="btn blue" type="button" data-act="save">${s ? 'Сохранить' : 'Создать'}</button>
      ${s && !self ? btn('toggle', s.active ? 'Отключить вход' : 'Включить вход', s.active ? 'red' : 'plain') + btn('remove', 'Удалить сотрудника', 'red') : ''}
      <div class="footer-note">Передайте сотруднику логин и пароль лично после подтверждения сохранения. Новый вход доступен после подтверждения создания сервером. Пароль после сохранения не показывается.</div>` });
    const f = api.body; const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
    onActs(api, {
      save: () => save(api),
      gen: () => { f.querySelector('[name=password]').value = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => (b % 10)).join('') + Math.random().toString(36).slice(2, 6); },
      remove: async () => {
        if (!(await confirmAct(`Удалить «${s.full_name}»? Его записи останутся, автор в них станет пустым.`))) return;
        api.busy(true);
        try { await staffCall({ action: 'delete', user_id: s.user_id }); st.staff = st.staff.filter((x) => x.user_id !== s.user_id); api.close(); A.toast('Сотрудник удалён'); render(); }
        catch (e) { api.busy(false); A.toast(e.message, true); }
      },
      toggle: async () => {
        api.busy(true);
        try { const d = await staffCall({ action: 'update', user_id: s.user_id, active: !s.active }); Object.assign(s, d.staff); api.close(); A.toast(s.active ? 'Вход включён' : 'Вход отключён'); render(); }
        catch (e) { api.busy(false); A.toast(e.message, true); }
      },
    });
    async function save(api) {
      api.busy(true);
      try {
        if (s) {
          const payload = { action: 'update', user_id: s.user_id, full_name: v('full_name') };
          if (!self) payload.role = v('role');
          if (v('password')) payload.password = v('password');
          const d = await staffCall(payload);
          if(d.reauthRequired){api.close();await signOutClean('Пароль изменён. Войдите с новым паролем.');return;}
          if (d.staff) Object.assign(s, d.staff);
          if (self) st.me.full_name = s.full_name;
        } else {
          const d = await staffCall({ action: 'create', login: v('login'), full_name: v('full_name'), password: v('password'), role: v('role') });
          st.staff.push(d.staff); sortRu(st.staff, 'full_name');
        }
        api.close(); A.toast('Сохранено'); render();
      } catch (e) { api.busy(false); A.toast(e.message, true); }
    }
  }

  // ---------- автообновление: данные меняют несколько сотрудников с разных устройств ----------
  let lastLoad = 0, refreshing = false;
  async function refresh(force = false, byUser = false, quiet = false) {
    if (!st.me || refreshing || document.hidden) return false;
    if (!force && Date.now() - lastLoad < 15000) return false;
    if (document.querySelector('.sheet')) return false;                       // открыта форма — не мешаем
    if (!byUser && document.activeElement?.matches('input, textarea, select')) return false; // идёт ввод
    refreshing = true;
    const y = window.scrollY;
    try {
      if (await loadAll()) { if (st.cacheStale) { if (byUser) A.toast('Данные пока не обновлены. Повторите после восстановления связи', true); return false; } lastLoad = Date.now(); if (!st.me || document.querySelector('.sheet') || document.activeElement?.matches('input, textarea, select')) return false; render(); window.scrollTo(0, y); if (byUser) A.toast('Обновлено'); return true; }
      return false;
    } finally { refreshing = false; }
  }
  const updates = A.watchUpdates({client:sb,scope:()=>accountId,
    // Ожидающие команды отражаются в loadAll поверх свежего набора. Они не
    // блокируют повтор чтения, если сеть оборвалась без события offline/online.
    blocked:()=>!!bootWork||refreshing||!!document.querySelector('.sheet')||!!document.activeElement?.matches('input, textarea, select'),
    stale:()=>!st.me||st.cacheStale,
    read:async()=>null,apply:async()=>{
      // Как в каталоге: не ждём события online, если Wi-Fi есть, но первый
      // ответ хранилища оборвался. Наблюдатель сам повторяет сохранённый вход.
      if (!st.me) { await boot(); return !!st.me && !st.cacheStale; }
      return refresh(true,false,true);
    }});



  // ---------- персональное рабочее место ----------
  let preferenceTimer;
  function saveWorkbenchPreferences() {
    if (!st.me || !st.workbenchLoaded) return;
    const owner=accountId;clearTimeout(preferenceTimer);preferenceTimer=setTimeout(()=>{
      if(owner!==accountId)return;
      A.privateStore.set('workbench',{tab:st.tab,q:st.q,seg:st.seg,per:st.per,workFilter:st.workFilter||{},tableMode:st.tableMode||{},favorites:st.favorites||[],scroll:st.scroll||{}}).catch(()=>{});
    },400);
  }
  async function loadWorkbenchPreferences(){
    if(st.workbenchLoaded)return;st.workbenchLoaded=true;const owner=accountId;
    st.workFilter={};st.tableMode={orders:innerWidth>=1180,payouts:false};st.favorites=[];st.scroll={};
    try{const value=await A.privateStore.get('workbench');if(owner!==accountId||!value)return;
      for(const key of ['q','seg','per','workFilter','tableMode','scroll'])if(value[key]&&typeof value[key]==='object'&&!Array.isArray(value[key]))st[key]={...st[key],...value[key]};
      st.favorites=Array.isArray(value.favorites)?value.favorites.filter(id=>/^[a-f0-9-]{36}$/i.test(id)):[];
      if(['today','orders','dir','more',...(isAdmin()?['payouts','sum']:[])].includes(value.tab))st.tab=value.tab;
    }catch{}
  }
  function matchesWorkbenchFilter(row,key){
    const filter=st.workFilter?.[key];
    if(filter==='favorites')return st.favorites?.includes(row.rep_id);
    if(filter==='late')return key==='payouts'?row.status!=='paid'&&row.payout_date<A.today():row.status==='ordered'&&row.expected_date&&row.expected_date<A.today();
    if(filter==='unreceived')return row.status==='paid'&&!row.received_at;
    if(filter==='review')return !!row.link_review_required;
    return true;
  }
  function mountWorkbenchViews(key){
    if(!['orders','payouts','dir'].includes(key))return;
    const get=()=>({q:st.q[key]||'',seg:st.seg[key],per:st.per[key],filter:st.workFilter?.[key]||'all',list:A.lists?.get('app.'+key)});
    const apply=value=>{if(value.list)A.lists?.set('app.'+key,value.list);st.workFilter||={};st.workFilter[key]=value.filter||'all';st.q[key]=value.q||'';if(value.seg)st.seg[key]=value.seg;if(value.per)st.per[key]=value.per;render();if(value.per)withRange(value.per);saveWorkbenchPreferences();};
    const common=[{label:'Все записи',value:{filter:'all',seg:'all'}},{label:'Избранные поставщики',value:{filter:'favorites',seg:'all'}}];
    const builtins=key==='dir'?common.map(x=>({...x,value:{...x.value,seg:'reps'}})):[...common,{label:'Просроченные',value:{filter:'late',seg:'all',per:A.period('all')}},...(key==='payouts'?[{label:'Готовлю выплаты',value:{filter:'all',seg:'to_pay',list:{group:'date',sub:'supplier',density:'compact',closed:[],attention:false}}},{label:'Выданы, получение не подтверждено',value:{filter:'unreceived',seg:'paid',per:A.period('all')}},{label:'Проверить связь с накладной',value:{filter:'review',seg:'all',per:A.period('all')}}]:[])];
    workbenchMenuTools = A.savedViews($('body')||$('page'),{key,get,apply,builtins});
  }
  function mountWorkbenchTable(key,rows){
    const columns=[{key:'rep',label:'Поставщик',required:true,value:r=>repLabel(repById(r.rep_id))},{key:'date',label:key==='payouts'?'Дата выплаты':'Ожидается',value:r=>key==='payouts'?r.payout_date:r.expected_date||r.order_date,format:A.fmtDate},{key:'number',label:'№ документа',value:r=>r.invoice_no||r.order_no||'—'},{key:'amount',label:'Сумма',required:true,money:true,value:r=>A.toCents(r.amount),format:v=>A.fmtMoney(v/100)},{key:'status',label:'Состояние',value:r=>key==='payouts'?A.payView(r.status).label:A.orderView({status:r.status,expected:r.expected_date}).label},{key:'comment',label:'Комментарий',value:r=>r.comment||''}];
    if(st.tableMode?.[key]){A.mountWorkTable($('body'),{key,rows,columns,open:key==='payouts'?payoutDetail:orderDetail,registry:key==='payouts'?preparationRegistry:null});return;}
    const body=$('body'),old=[...body.querySelectorAll('.list')].filter(el=>el.querySelector(key==='payouts'?'[data-pay]':'[data-id]'));
    old.forEach(el=>{if(el.previousElementSibling?.classList.contains('section-h'))el.previousElementSibling.remove();el.remove();});
    body.querySelectorAll('.past-sep').forEach(el=>el.hidden=true);
    const host=document.createElement('div');body.append(host);
    const menuTools=workbenchMenuTools;
    A.lists.mount(host,{key:'app.'+key,rows,query:st.q[key]||'',moneyLabels:key==='payouts'?{debt:'К выдаче'}:{},group:key==='payouts'?'date':'supplier',columns:st.tableMode?.[key]?columns:null,
      menuTools,compactSummary:key==='payouts',
      meta:r=>{const rep=repById(r.rep_id),date=key==='payouts'?r.payout_date:r.expected_date||r.order_date,paid=key==='payouts'&&r.status==='paid';return {id:r.id,supplierId:r.rep_id,representativeId:r.rep_id,supplier:repLabel(rep),representative:rep?.full_name,company:rep?.company,date,month:date?.slice(0,7),number:r.invoice_no||r.order_no||'',amount:r.amount,status:key==='payouts'?A.payView(r.status).label:ordView(r).label,attention:!!r.link_review_required||!paid&&date<A.today(),...(key==='payouts'?{debt:paid?0:A.toCents(r.amount),reserved:A.toCents(r.reserved_amount),paid:paid?A.toCents(r.amount):0}:{})};},
      renderRow:key==='payouts'?r=>payoutCell(r,false):r=>orderCell(r,false),onPaint:bindCells,
      open:key==='payouts'?payoutDetail:orderDetail,registry:key==='payouts'?preparationRegistry:null});
  }
  function preparationRegistry(selected){
    if(!isAdmin())return;let rows=(selected||st.payouts).filter(p=>p.status!=='paid');let day=A.today();
    const api=A.sheet({title:'Реестр подготовки выплат',presentation:'page',body:'<div data-registry></div>'});
    const draw=()=>{const items=selected?rows:rows.filter(p=>p.payout_date===day),total=A.sum(items),reserved=items.reduce((n,p)=>n+A.toCents(p.reserved_amount),0)/100;
      api.body.querySelector('[data-registry]').innerHTML=`<p class="footer-note">Подготовка денег не означает выдачу. Этот реестр не меняет статусы выплат.</p>${!selected?`<label class="field"><span>День выплаты</span><input type="date" data-day value="${E(day)}"></label>`:''}<div class="stats"><div class="stat"><div class="k">Запланировано</div>${statV(total)}</div><div class="stat"><div class="k">Отложено по РКО</div>${statV(reserved)}</div><div class="stat"><div class="k">Осталось подготовить</div>${statV(Math.max(0,total-reserved))}</div></div><div class="list">${items.map(p=>`<div class="cell static"><div class="main"><b>${E(repLabel(repById(p.rep_id)))}</b><div class="s">${E(p.invoice_no||'Без номера')} · ${E(p.basis||'')}</div></div><div class="r">${A.fmtMoney(p.amount)}<div class="s">отложено ${A.fmtMoney(p.reserved_amount)}</div></div></div>`).join('')||A.emptyState('Нет активных выплат на этот день')}</div><button class="btn blue" data-export-registry ${items.length?'':'disabled'}>Выгрузить реестр в Excel</button>`;
      api.body.querySelector('[data-day]')?.addEventListener('change',e=>{day=e.target.value;draw();});api.body.querySelector('[data-export-registry]').onclick=()=>A.toExcel('Подготовка выплат '+day,['Дата','Поставщик','Компания','Накладная','Сумма','Отложено','Осталось подготовить'],items.map(p=>{const r=repById(p.rep_id);return[p.payout_date,r?.full_name||'',r?.company||'',p.invoice_no||'',Number(p.amount),Number(p.reserved_amount||0),Math.max(0,A.toCents(p.amount)-A.toCents(p.reserved_amount))/100]}));};draw();
  }
  function openAttention(){
    const t=A.today(),groups=[];
    const late=st.orders.filter(o=>o.status==='ordered'&&o.expected_date&&o.expected_date<t);if(late.length)groups.push({title:'Поставки просрочены',kind:'orders',rows:late});
    if(isAdmin()){const unpaid=st.payouts.filter(p=>p.status!=='paid'&&p.payout_date<t),received=st.payouts.filter(p=>p.status==='paid'&&!p.received_at),review=st.payouts.filter(p=>p.link_review_required);if(unpaid.length)groups.push({title:'Выплаты просрочены',kind:'payouts',rows:unpaid});if(received.length)groups.push({title:'Ожидают подтверждения получения',kind:'payouts',rows:received});if(review.length)groups.push({title:'Нужно проверить накладную',kind:'payouts',rows:review});}
    const api=A.sheet({title:'Требует внимания',body:`<button class="btn plain" data-pending>Проверить сохранение изменений</button>${groups.map(g=>`<div class="section-h"><span>${E(g.title)}</span><span>${g.rows.length}</span></div><div class="list">${g.rows.slice(0,100).map(r=>`<button class="cell" data-attention="${g.kind}" data-record-id="${E(r.id)}"><div class="main"><b>${E(repLabel(repById(r.rep_id)))}</b><div class="s">${E(r.invoice_no||r.order_no||'Без номера')}</div></div><span>${A.fmtMoney(r.amount)}</span></button>`).join('')}</div>`).join('')||A.emptyState('Нет записей, требующих проверки')}`});api.body.querySelector('[data-pending]').onclick=A.openOperations;api.body.addEventListener('click',e=>{const b=e.target.closest('[data-attention]');if(b)(b.dataset.attention==='orders'?orderDetail:payoutDetail)(b.dataset.recordId);});
  }
  A.workbench={
    data:()=>({me:st.me,workspace:st.workspace||{},favorites:st.favorites||[],tableMode:st.tableMode||{}}),
    toggleFavorite:id=>{st.favorites||=[];st.favorites=st.favorites.includes(id)?st.favorites.filter(x=>x!==id):[...st.favorites,id];saveWorkbenchPreferences();},
    toggleTable:key=>{st.tableMode||={};st.tableMode[key]=!st.tableMode[key];render();saveWorkbenchPreferences();},
    openRecord:record=>{if(!st.me)return;if(record.entity==='orders')orderDetail(record.id);else if(record.entity==='payouts'&&isAdmin())payoutDetail(record.id);else if(record.entity==='reps')repDetail(record.id);else if(['debt_checks','docs'].includes(record.entity)&&isAdmin()){const api=A.sheet({title:record.entity==='docs'?'Обсуждение документа':'Документы сверки',body:'',record});}},
    refreshWorkspace:async()=>{const own=accountId,{data,error}=await sb.rpc('app_bootstrap');if(error)throw error;if(own!==accountId)throw Error('Учётная запись изменилась');st.workspace=data.github?.workspace||{};},
    localOperations:()=>queue.map(w=>({label:({insert:'Добавление',update:'Изменение',delete:'Удаление'})[w.op]+' '+(w.table==='payouts'?'выплаты':'заказа'),status:queueBlocked?'needs_review':'pending',createdAt:w.created_at||'',error:queueBlocked?'Проверьте связь и обновите список':null})),
  };
  window.addEventListener('scroll',()=>{if(st.me&&!document.querySelector('.sheet')){st.scroll||={};st.scroll[st.tab]=scrollY;saveWorkbenchPreferences();}},{passive:true});
  $('nav-more').insertAdjacentHTML('beforebegin','<button class="nav-btn work-icon" id="nav-attention" aria-label="Требует внимания" title="Требует внимания">!</button><button class="nav-btn work-icon" id="nav-operations" aria-label="Сохранение изменений" title="Сохранение изменений">↻</button>');
  $('nav-attention').onclick=openAttention;$('nav-operations').onclick=A.openOperations;

  // ---------- офлайн-оболочка ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const register=()=>{const url=new URL('../sw.js',appScript);url.search=new URL(appScript).search;navigator.serviceWorker.register(url.href).catch(()=>{});};
    if(document.readyState==='complete')register();else window.addEventListener('load',register,{once:true});
  }

  // ---------- старт ----------
  sb.auth.onAuthStateChange((ev, session) => {
    if (!accountId) return;
    if (ev === 'SIGNED_OUT') { useAccount(null); showLogin(); }
    else if (ev === 'SIGNED_IN' && st.me && session?.user.id !== accountId) {
      useAccount(null); showLogin();
      setTimeout(boot, 0);
    }
  });
  boot();
})();

