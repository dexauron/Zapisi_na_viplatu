(function () {
  const commonScript = document.currentScript?.src || new URL('assets/common.js', document.baseURI || window.location?.href || 'http://localhost/').href;
  const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
  const authTokenUrl = new URL(`${SUPABASE_URL}/auth/v1/token`);
  const authLogoutUrl = new URL(`${SUPABASE_URL}/auth/v1/logout`);
  const clientOptions = { global: { fetch: async (input, init) => {
    const target = new URL(typeof input === 'object' && 'url' in input ? input.url : input);
    const isTokenRequest = target.pathname === authTokenUrl.pathname;
    if (target.origin !== authTokenUrl.origin || (!isTokenRequest && target.pathname !== authLogoutUrl.pathname)) return fetch(input, init);
    const controller = new AbortController();
    const signal = init?.signal;
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(input, { ...init, signal: controller.signal });
      // HTML-страница ошибки не разбирается SDK, и HTTP-статус теряется.
      if (isTokenRequest && response.status === 404 && !/\bjson\b/i.test(response.headers.get('content-type') || '')) {
        return new Response('{"message":"Not Found"}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      }
      if (!response.body) return response;
      // Дедлайн действует и после заголовков, пока читается тело ответа.
      const body = await response.arrayBuffer();
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  } } };
  // Страницы по ссылке (кабинет ТП, общий график) всегда работают как гость: даже если в этом браузере
  // выполнен вход в приложение, сохранённая сессия сотрудника не должна подменять доступ по ссылке.
  const githubMode = window.APP_CONFIG.STORAGE_MODE === 'github';
  const sb = githubMode ? new window.SverkaGitClient.Client(window.APP_CONFIG,{anon:!!window.APP_ANON}) : window.APP_ANON
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { ...clientOptions, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    : window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, clientOptions);
  // Кабинет представителя по логину: обычная сессия (на странице со ссылкой основной клиент — анонимный)
  let repSb = null;
  const repClient = () => repSb || (repSb = window.APP_ANON ? (githubMode ? new window.SverkaGitClient.Client(window.APP_CONFIG) : window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, clientOptions)) : sb);

  // ---------- форматирование ----------
  const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 2 });
  const fmtMoney = (v) => money.format(Number(v || 0));
  const toCents = (v) => Math.round(Number(v || 0) * 100);
  const sum = (rows) => rows.reduce((a, r) => a + toCents(r.amount), 0) / 100; // в копейках — без ошибок float
  const STORE_TZ = 'Europe/Moscow';
  // Настройка формата заметно дороже самого вывода даты в длинном списке.
  const isoFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: STORE_TZ });
  const dateFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: STORE_TZ });
  const shortFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
  const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
  const dateText = (format, d) => Number.isNaN(d.getTime()) ? 'Invalid Date' : format.format(d);
  const today = () => dateText(isoFormat, new Date());
  const isoDay = (d) => !d ? '' : /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dateText(isoFormat, new Date(d));
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fmtDate = (d) => (d ? dateText(dateFormat, new Date(isoDay(d) + 'T12:00:00Z')) : '');
  const fmtShort = (d) => (d ? dateText(shortFormat, new Date(d + 'T12:00:00')).replace('.', '') : '');
  const fmtMonth = (ym) => { const s = dateText(monthFormat, new Date(ym + '-01T12:00:00')); return s[0].toUpperCase() + s.slice(1).replace(' г.', ''); };
  const relDay = (d) => {
    if (!d) return '';
    const diff = Math.round((new Date(d + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
    if (diff === 0) return 'сегодня'; if (diff === 1) return 'завтра'; if (diff === -1) return 'вчера';
    return fmtShort(d);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const norm = (s) => String(s ?? '').toLowerCase().replace(/ё/g, 'е');

  // Общий движок используется всеми списками и подбором представителя.
  const { canon, matches, rank, mark } = window.SverkaSearch;
  const searchQuery = window.SverkaSearch.parse;
  const searchScore = window.SverkaSearch.score;
  const searchAmount = window.SverkaSearch.amountCents;

  // ---------- статусы ----------
  // Расходник подтверждает резерв, фактическую выдачу отдельно подтверждает администратор.
  const PAY = {
    to_pay: { label: 'Запись', c: 'orange' },
    reserved: { label: 'Деньги отложены', c: 'blue' },
    paid: { label: 'Деньги выданы', c: 'green' },
  };
  const payView = (s) => Object.hasOwn(PAY, s) ? PAY[s] : PAY.to_pay;
  // Старые офлайн-отметки нельзя автоматически превратить в подтверждённую выдачу.
  // Остальные поля сохраняются; исходные команды возвращаются для отдельной ручной проверки.
  function reviewPayoutQueue(items) {
    const review = [], ready = [];
    for (const w of items) {
      if (w.table === 'payouts' && w.op === 'delete' && w.queue_version !== 2) { review.push(w); continue; }
      if (w._payoutReviewMigrated || w.table !== 'payouts' || !w.row || !Object.hasOwn(w.row, 'status')) { ready.push(w); continue; }
      review.push(w);
      const row = { ...w.row };
      for (const k of ['status', 'paid_at', 'paid_by', 'received_at', 'reserved_at', 'reserved_amount']) delete row[k];
      if (w.op === 'insert') row.status = 'to_pay';
      if (w.op !== 'update' || Object.keys(row).length) ready.push({ ...w, row, _payoutReviewMigrated: true });
    }
    return { ready, review };
  }
  // Номер накладной для людей — входящий номер поставщика. У ручных накладных его нет: «б/н».
  // Внутренний номер 1С (ПФ…) в списках не показывается — только в подробностях документа.
  const docNo = (d) => (d?.in_no ? '№ ' + d.in_no : d?.kind === 'in' ? 'б/н' : '');
  const ORD = {
    ordered: { label: 'Ожидается', c: 'blue' },
    delivered: { label: 'Пришёл', c: 'green' },
    cancelled: { label: 'Отменён', c: 'gray' },
  };
  // Отображаемый статус заказа с учётом даты прихода
  function orderView(o) {
    if (o.status === 'ordered' && o.expected) {
      if (o.expected < today()) return { label: 'Просрочен', c: 'red', key: 'late' };
      if (o.expected === today()) return { label: 'Сегодня', c: 'gray', key: 'today' };
    }
    return { ...ORD[o.status], key: o.status };
  }
  // Одна короткая фраза о сроке заказа для строки списка
  function orderWhen(o) {
    if (o.status === 'cancelled') return 'отменён';
    if (o.status === 'delivered') return 'пришёл ' + relDay(isoDay(o.delivered_at));
    if (!o.expected) return 'без даты прихода';
    const late = Math.round((new Date(today() + 'T12:00:00') - new Date(o.expected + 'T12:00:00')) / 864e5);
    return late > 0 ? `просрочен на ${late} дн.` : 'приход ' + relDay(o.expected);
  }
  // ---------- порядок дат: сегодня → завтра → будущие → прошедшие (свежие сначала) ----------
  // Прошедшие старше 14 дней собираются по месяцам. dateOf(x) → 'ГГГГ-ММ-ДД' или пусто.
  function dayGroups(rows, dateOf) {
    const t = today(), t1 = addDays(t, 1), y = addDays(t, -1), t14 = addDays(t, -14);
    const keyOf = (d) => (!d ? 'none' : d >= t14 ? d : 'm' + d.slice(0, 7));
    const map = new Map();
    for (const x of rows) { const k = keyOf(dateOf(x)); if (!map.has(k)) map.set(k, []); map.get(k).push(x); }
    const rank = (k) => (k === t ? 0 : k === 'none' ? 2 : k[0] !== 'm' && k > t ? 1 : 3);
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const title = (k) => {
      if (k === 'none') return 'Без даты';
      if (k[0] === 'm') return fmtMonth(k.slice(1));
      if (k === t) return 'Сегодня'; if (k === t1) return 'Завтра'; if (k === y) return 'Вчера';
      return cap(new Date(k + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }));
    };
    return [...map.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === 1 ? a.localeCompare(b) : b.localeCompare(a)))
      .map(([k, items]) => ({ key: k, title: title(k), items, past: rank(k) === 3, today: k === t }));
  }
  // Месяцы в том же порядке: текущий → будущие → прошедшие
  function monthOrder(a, b) {
    const m = today().slice(0, 7), r = (x) => (x === m ? 0 : x > m ? 1 : 2);
    return r(a) - r(b) || (r(a) === 1 ? a.localeCompare(b) : b.localeCompare(a));
  }

  const pill = (v) => `<span class="pill c-${v.c}">${esc(v.label)}</span>`;

  // ---------- группировка ----------
  function groupBy(rows, keyFn) {
    const m = new Map();
    for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  }

  // ---------- тост ----------
  let toastEl, toastT;
  // action = { label: 'Вернуть', run } — кнопка отмены, тост держится 5 секунд
  function toast(text, err = false, action = null) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; document.body.append(toastEl); }
    toastEl.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    toastEl.classList.toggle('err', err); toastEl.classList.toggle('has-action', !!action);
    if (action) toastEl.querySelector('button').addEventListener('click', () => { toastEl.classList.remove('show'); clearTimeout(toastT); action.run(); }, { once: true });
    requestAnimationFrame(() => toastEl.classList.add('show'));
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), action ? 5000 : err ? 4000 : 2200);
  }

  // ---------- лист снизу ----------
  let current = null;
  function dismissOverlays() {
    current?.close(true);
    clearTimeout(toastT);
    if (toastEl) { toastEl.classList.remove('show'); toastEl.textContent = ''; }
  }
  window.addEventListener('popstate', () => { if (current) current.goBack(true); });
  function sheet({ title = '', left = 'Отмена', right = null, body = '', onMount, onBack }) {
    if (current) current.close(true);
    if (!history.state?.sverkaOverlay) history.pushState({ ...history.state, sverkaOverlay: true }, '');
    const back = document.createElement('div'); back.className = 'sheet-back';
    const el = document.createElement('div'); el.className = 'sheet'; el.setAttribute('role', 'dialog');
    el.innerHTML = `<div class="sheet-bar"><div class="grab"></div>
        <button class="nav-btn" data-x="left">${esc(left || '')}</button><h3>${esc(title)}</h3>
        <button class="nav-btn right done" data-x="right">${esc(right?.label || '')}</button></div>
      <div class="sheet-body">${body}</div>`;
    document.body.append(back, el);
    // на широком экране лист — панель справа: список слева листается и нажимается
    const wide = window.innerWidth >= 1180;
    if (!wide) document.body.style.overflow = 'hidden';
    document.body.classList.add('sheet-on');
    requestAnimationFrame(() => { back.classList.add('open'); el.classList.add('open'); });
    const api = {
      el, closed: false, body: el.querySelector('.sheet-body'),
      close(instant) {
        api.closed = true;
        if (current === api) { current = null; document.body.classList.remove('sheet-on'); }
        document.removeEventListener('keydown', onKey);
        document.body.style.overflow = '';
        back.classList.remove('open'); el.classList.remove('open');
        if(instant){back.remove();el.remove();}
        else setTimeout(() => { back.remove(); el.remove(); }, 320);
      },
      goBack(fromBrowser = false) {
        if (current !== api) return;
        api.close(true);
        if (onBack) onBack();
        else if (!fromBrowser && history.state?.sverkaOverlay) history.back();
      },
      busy(on) { el.querySelectorAll('button').forEach((b) => (b.disabled = on)); },
    };
    back.addEventListener('click', () => api.goBack());
    const onKey = (e) => { if (e.key === 'Escape' && current === api) api.goBack(); };
    document.addEventListener('keydown', onKey);
    el.querySelector('[data-x=left]').addEventListener('click', () => api.goBack());
    const rb = el.querySelector('[data-x=right]');
    if (right) rb.addEventListener('click', () => right.onClick(api)); else rb.style.visibility = 'hidden';
    // Лист тянется пальцем вниз (за шапку или когда содержимое прокручено до верха) и закрывается
    let y0 = null, t0 = 0, dy = 0, drag = false;
    const bodyEl = el.querySelector('.sheet-body');
    el.addEventListener('touchstart', (e) => {
      if (window.innerWidth >= 760) return;
      const onBar = e.target.closest('.sheet-bar');
      if (!onBar && bodyEl.scrollTop > 0) return;
      if (e.target.closest('input, textarea, select')) return;
      y0 = e.touches[0].clientY; t0 = Date.now(); dy = 0; drag = false;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      dy = e.touches[0].clientY - y0;
      if (!drag && dy > 8 && (e.target.closest('.sheet-bar') || bodyEl.scrollTop <= 0)) { drag = true; el.style.transition = 'none'; }
      if (drag) { e.preventDefault(); el.style.transform = `translateY(${Math.max(0, dy)}px)`; back.style.opacity = String(Math.max(0, 1 - dy / 500)); }
    }, { passive: false });
    el.addEventListener('touchend', () => {
      if (y0 == null) return;
      const fast = dy / Math.max(1, Date.now() - t0) > 0.5;
      el.style.transition = ''; back.style.opacity = '';
      if (drag && (dy > 140 || (fast && dy > 40))) { el.style.transform = 'translateY(100%)'; haptic(); api.goBack(); }
      else el.style.transform = '';
      y0 = null; drag = false;
    });
    current = api;
    onMount && onMount(api);
    return api;
  }

  // ---------- оформление: light | dark | auto ----------
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('theme', t); } catch { /* приватный режим */ }
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0e1420' : '#f5f7fa');
  }
  const getTheme = () => document.documentElement.dataset.theme || 'light';

  // ---------- отклик: короткая вибрация (Android); на iPhone браузер её не поддерживает ----------
  function haptic(ms = 8) { try { navigator.vibrate?.(ms); } catch { /* нет поддержки */ } }

  // ---------- свайп строки влево: действия как в «Почте» iOS ----------
  // getActions(cell) → [{ label, color, run }]; полный свайп выполняет первое действие
  function swipeRows(root, getActions) {
    let cell = null, layer = null, x0 = 0, y0 = 0, dx = 0, mode = null, width = 0, acts = [];
    const close = (c) => { if (!c) return; c.style.transition = 'transform .25s'; c.style.transform = ''; c._open = false;
      setTimeout(() => { c.parentElement?.querySelector('.swipe-layer')?.remove(); c.style.transition = ''; }, 260); };
    root.addEventListener('touchstart', (e) => {
      const c = e.target.closest('.cell[data-id], .cell[data-pay]');
      root.querySelectorAll('.cell').forEach((x) => { if (x._open && x !== c) close(x); });
      if (!c) return;
      acts = getActions(c) || []; if (!acts.length) return;
      cell = c; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = c._open ? -width : 0; mode = null;
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (!cell) return;
      const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
      if (!mode) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; mode = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'; }
      if (mode !== 'x') return;
      e.preventDefault();
      if (!layer || !layer.isConnected) {
        cell.parentElement.style.position = 'relative';
        layer = document.createElement('div'); layer.className = 'swipe-layer';
        layer.style.top = cell.offsetTop + 'px'; layer.style.height = cell.offsetHeight + 'px';
        layer.innerHTML = acts.map((a, i) => `<button data-i="${i}" style="background:var(--${a.color})">${esc(a.label)}</button>`).join('');
        cell.parentElement.insertBefore(layer, cell);
        layer.addEventListener('click', (ev) => { const i = ev.target.closest('[data-i]')?.dataset.i; if (i != null) { haptic(); acts[i].run(); close(cell); } });
        width = 88 * acts.length;
      }
      dx = Math.min(0, (cell._open ? -width : 0) + mx);
      cell.style.transition = 'none'; cell.style.transform = `translateX(${dx}px)`;
      layer.classList.toggle('full', dx < -cell.offsetWidth * 0.6);
    }, { passive: false });
    root.addEventListener('touchend', () => {
      if (!cell) return;
      const c = cell; cell = null;
      if (mode !== 'x') return;
      c.style.transition = 'transform .25s';
      if (dx < -c.offsetWidth * 0.6) { haptic(12); c.style.transform = 'translateX(-100%)'; setTimeout(() => { acts[0].run(); close(c); }, 200); }
      else if (dx < -width / 2) { c.style.transform = `translateX(${-width}px)`; c._open = true; }
      else close(c);
      // после свайпа не открывать карточку
      const block = (ev) => { ev.stopImmediatePropagation(); ev.preventDefault(); };
      c.addEventListener('click', block, { capture: true, once: true });
      setTimeout(() => c.removeEventListener('click', block, { capture: true }), 400);
    });
  }

  // ---------- «потянуть вниз, чтобы обновить» ----------
  function pullToRefresh(onRefresh) {
    const ind = document.createElement('div'); ind.className = 'ptr'; ind.innerHTML = '<div class="ptr-spin"></div>'; document.body.append(ind);
    let y0 = null, dy = 0, busy = false;
    document.addEventListener('touchstart', (e) => {
      if (busy || window.scrollY > 0 || document.querySelector('.sheet') || e.target.closest('.tabbar, .cal')) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0 || window.scrollY > 0) { ind.style.transform = ''; return; }
      const d = Math.min(90, dy * 0.5);
      ind.style.opacity = String(Math.min(1, d / 60)); ind.style.transform = `translate(-50%, ${d}px) rotate(${d * 4}deg)`;
      ind.classList.toggle('ready', d >= 60);
    }, { passive: true });
    document.addEventListener('touchend', async () => {
      if (y0 == null) return; y0 = null;
      if (dy * 0.5 >= 60) {
        busy = true; haptic(); ind.classList.add('spin'); ind.style.transform = 'translate(-50%, 60px)';
        try { await onRefresh(); } finally { busy = false; }
      }
      ind.classList.remove('spin', 'ready'); ind.style.transform = ''; ind.style.opacity = '0';
    });
  }

  // ---------- горизонтальный свайп по элементу (календарь: месяцы) ----------
  function swipeX(el, onLeft, onRight) {
    let x0 = null, y0 = 0;
    el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { haptic(); (dx < 0 ? onLeft : onRight)(); }
    });
  }

  // ---------- шапка: заголовок появляется при прокрутке ----------
  function navScroll(nav) {
    const on = () => nav.classList.toggle('scrolled', window.scrollY > 40);
    window.addEventListener('scroll', on, { passive: true }); on();
  }

  const ICON = {
    search: '<svg viewBox="0 0 24 24"><path d="M10 2a8 8 0 0 1 6.32 12.9l5.39 5.4-1.41 1.41-5.4-5.39A8 8 0 1 1 10 2Zm0 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z"/></svg>',
  };
  function searchBox(id, placeholder = 'Поиск') {
    return `<div class="search" role="search">${ICON.search}<input id="${id}" type="search" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" maxlength="160" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search">
      <button class="clear hidden" type="button" aria-label="Очистить">✕</button></div>`;
  }
  function bindSearch(input, onChange) {
    const clear = input.parentElement.querySelector('.clear');
    let t, composing = false;
    const run = () => { clearTimeout(t); clear.classList.toggle('hidden', !input.value); if (input.isConnected) onChange(); };
    input.addEventListener('compositionstart', () => { composing = true; clearTimeout(t); });
    input.addEventListener('compositionend', () => { composing = false; run(); });
    input.addEventListener('input', () => { clear.classList.toggle('hidden', !input.value); clearTimeout(t); if (!composing) t = setTimeout(run, 140); });
    input.addEventListener('keydown', e => {
      if (e.isComposing || composing) return;
      if (e.key === 'Enter') { e.preventDefault(); run(); }
      if (e.key === 'Escape') { e.preventDefault(); input.value = ''; clear.classList.add('hidden'); run(); }
    });
    clear.addEventListener('click', () => { input.value = ''; clear.classList.add('hidden'); onChange(); input.focus(); });
  }
  document.addEventListener?.('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.body?.classList.contains('sheet-on')) {
      const input = document.getElementById('q'); if (input) { e.preventDefault(); input.focus(); input.select(); }
    }
  });

  function emptyState(title, text = '') { return `<div class="empty"><div class="big">${esc(title)}</div>${esc(text)}</div>`; }

  // ---------- оформление: аватар с тоном по имени, заготовки строк, значки документов, возраст долга ----------
  const HUES = [222, 258, 290, 330, 12, 34, 152, 188];
  const hue = (name) => { let h = 0; for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0; return HUES[h % HUES.length]; };
  const av = (name, style = '') => `<div class="avatar" style="--h:${hue(name)};${style}">${esc(initials(name))}</div>`;
  const skeleton = (n = 5, avatar = false) => `<div class="list skel-list" aria-busy="true" aria-label="Загрузка">${Array.from({ length: n }, (_, i) =>
    `<div class="skel-row">${avatar ? '<i class="sk-a"></i>' : ''}<div class="sk-m"><i style="width:${58 - (i % 3) * 12}%"></i><i style="width:${34 + (i % 2) * 14}%"></i></div><i class="sk-r"></i></div>`).join('')}</div>`;
  const DOC_IC = {
    in: 'M12 3v10.2l3.6-3.6 1.4 1.4-6 6-6-6 1.4-1.4 3.6 3.6V3h2ZM4 19h16v2H4v-2Z',
    pay: 'M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm1 2v8h16V8H4Zm8 1.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
    ret: 'M9.5 5 4 10.5 9.5 16l1.4-1.4L7.8 11.5H15a4 4 0 0 1 0 8h-3v2h3a6 6 0 0 0 0-12H7.8l3.1-3.1L9.5 5Z',
    other: 'M5 11h14v2H5v-2Zm0-5h14v2H5V6Zm0 10h9v2H5v-2Z',
  };
  const docIcon = (kind) => `<div class="dk ${DOC_IC[kind] ? kind : 'other'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${DOC_IC[kind] || DOC_IC.other}"/></svg></div>`;
  const ageCls = (days) => (days > 60 ? 'age-3' : days > 30 ? 'age-2' : '');
  const moneyOrDash = (v, has = true) => (has && Number(v) ? fmtMoney(v) : '—');
  // Размер текста: обычный / крупный / очень крупный (сохраняется на устройстве)
  const setFz = (v) => { document.documentElement.dataset.fz = v; try { localStorage.setItem('fz', v); } catch { /* */ } };
  const getFz = () => document.documentElement.dataset.fz || 'n';
  try { const fz = localStorage.getItem('fz'); if (fz) document.documentElement.dataset.fz = fz; } catch { /* */ }
  // Выгрузка таблицы в Excel (SheetJS грузится только при первой выгрузке)
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((ok, bad) => {
      const el = document.createElement('script'); el.src = 'vendor/xlsx.core.min.js';
      el.onload = ok; el.onerror = () => bad(new Error('Не удалось загрузить модуль Excel'));
      document.head.append(el);
    });
  }
  // ---------- выбор периода: день / неделя / месяц / всё / свой ----------
  // p = { k: 'day'|'week'|'month'|'all'|'custom', a: дата-якорь, from, to }. range(p) → { from, to } или null (всё время)
  const PERIOD_KINDS = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё']];
  const monday = (d) => { const x = new Date(d + 'T12:00:00'); return addDays(d, -((x.getDay() + 6) % 7)); };
  const monthEnd = (d) => { const [y, m] = d.split('-').map(Number); return new Date(y, m, 0).toLocaleDateString('sv-SE'); };
  function periodRange(p) {
    if (!p || p.k === 'all') return null;
    if (p.k === 'custom') return { from: p.from, to: p.to };
    if (p.k === 'day') return { from: p.a, to: p.a };
    if (p.k === 'week') { const f = monday(p.a); return { from: f, to: addDays(f, 6) }; }
    const f = p.a.slice(0, 8) + '01'; return { from: f, to: monthEnd(f) };
  }
  const period = (k = 'month', a = today()) => ({ k, a });
  const inPeriod = (p, d) => { const r = periodRange(p); return !r || (!!d && d.slice(0, 10) >= r.from && d.slice(0, 10) <= r.to); };
  function periodLabel(p) {
    const r = periodRange(p), t = today();
    if (!r) return 'Всё время';
    if (p.k === 'day') return (r.from === t ? 'Сегодня, ' : r.from === addDays(t, -1) ? 'Вчера, ' : '') + new Date(r.from + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    if (p.k === 'month') return fmtMonth(r.from.slice(0, 7));
    const a = new Date(r.from + 'T12:00:00'), b = new Date(r.to + 'T12:00:00');
    const sameM = r.from.slice(0, 7) === r.to.slice(0, 7), sameY = r.from.slice(0, 4) === r.to.slice(0, 4);
    const tail = sameY && r.to.slice(0, 4) === t.slice(0, 4) ? '' : ' ' + r.to.slice(0, 4);
    if (p.k === 'week' && sameM) return `${a.getDate()}–${b.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}${tail}`;
    return `${fmtShort(r.from)} – ${fmtShort(r.to)}${tail}`;
  }
  function periodShift(p, dir) {
    if (p.k === 'day') return { ...p, a: addDays(p.a, dir) };
    if (p.k === 'week') return { ...p, a: addDays(p.a, 7 * dir) };
    if (p.k === 'month') { const [y, m] = p.a.split('-').map(Number); return { ...p, a: new Date(y, m - 1 + dir, 1, 12).toLocaleDateString('sv-SE') }; }
    return p;
  }
  // Разметка: переключатель вида + строка «‹ Ноябрь 2026 ›»; нажатие на подпись — свой период (две даты)
  function periodBar(p, opts = {}) {
    const kinds = PERIOD_KINDS.filter(([k]) => !(opts.noAll && k === 'all'));
    const r = periodRange(p), cur = !r || (today() >= r.from && today() <= r.to);
    return `<div class="per" data-per>
      <div class="segmented per-k">${kinds.map(([k, l]) => `<button type="button" data-pk="${k}" class="${p.k === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="per-nav">${p.k === 'all' || p.k === 'custom' ? '<span class="per-arr"></span>' : '<button type="button" class="per-arr" data-pd="-1" aria-label="Раньше">‹</button>'}
        <button type="button" class="per-l ${cur ? '' : 'away'}" data-pc>${esc(periodLabel(p))}</button>
        ${p.k === 'all' || p.k === 'custom' ? '<span class="per-arr"></span>' : '<button type="button" class="per-arr" data-pd="1" aria-label="Позже">›</button>'}</div>
      <div class="per-custom hidden"><label>С <input type="date" data-pf value="${r?.from || ''}"></label><label>По <input type="date" data-pt value="${r?.to || today()}"></label>
        <button type="button" class="chip on" data-pok>Показать</button></div>
    </div>`;
  }
  // Привязка: onChange(новый p) — экран перерисовывает себя. Нажатие на выбранный вид — вернуться к текущему дню/неделе/месяцу
  function bindPeriod(root, get, onChange) {
    const box = root.querySelector('[data-per]'); if (!box) return;
    box.addEventListener('click', (e) => {
      const p = get();
      const k = e.target.closest('[data-pk]')?.dataset.pk;
      if (k) { haptic(); return onChange(k === p.k || k === 'all' ? period(k) : { k, a: k === 'custom' ? today() : p.k === 'custom' || p.k === 'all' ? today() : p.a }); }
      const d = e.target.closest('[data-pd]')?.dataset.pd;
      if (d) { haptic(); return onChange(periodShift(p, Number(d))); }
      if (e.target.closest('[data-pc]')) { box.querySelector('.per-custom').classList.toggle('hidden'); return; }
      if (e.target.closest('[data-pok]')) {
        let f = box.querySelector('[data-pf]').value, t = box.querySelector('[data-pt]').value;
        if (!f || !t) return toast('Укажите обе даты', true);
        if (t < f) [f, t] = [t, f];
        haptic(); onChange({ k: 'custom', a: t, from: f, to: t });
      }
    });
  }

  // toExcel(имя, заголовки, строки, ширины) — один лист; toExcel(имя, [{ name, head, rows, widths }, …]) — несколько листов
  let excelService;
  function loadExcelService() {
    if(window.ExcelService)return Promise.resolve();
    if(!excelService)excelService=new Promise((resolve,reject)=>{
      const el=document.createElement('script'),url=new URL('services/excel.js',commonScript);url.search=new URL(commonScript).search;el.src=url.href;
      const timer=setTimeout(()=>{el.remove();reject(new Error('Не удалось загрузить модуль Excel. Откройте аварийную выгрузку из профиля.'));},12000);
      el.onload=()=>{clearTimeout(timer);window.ExcelService?resolve():reject(new Error('Модуль Excel недоступен'));};
      el.onerror=()=>{clearTimeout(timer);el.remove();reject(new Error('Модуль Excel недоступен. Откройте аварийную выгрузку из профиля.'));};document.head.append(el);
    }).catch(e=>{excelService=null;throw e;});
    return excelService;
  }
  async function toExcel(fileName, head, rows, widths) {
    try { await loadExcelService(); } catch (e) { toast(e.message, true); return; }
    const sheets = head.length && typeof head[0] === 'object' && head[0].head ? head : [{ name: 'Лист1', head, rows, widths }];
    const file=await window.ExcelService.create(sheets),url=URL.createObjectURL(file.blob),a=document.createElement('a');
    a.href=url;a.download=fileName.replace(/[\\/:*?"<>|]+/g,' ')+'.'+file.extension;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),300000);
    toast(file.extension==='xml'?'Подготовлен запасной формат Excel (.xml)':'Файл Excel подготовлен');
  }

  window.App = { sb, repClient, fmtMoney, toCents, sum, today, isoDay, addDays, fmtDate, fmtShort, fmtMonth, relDay, esc, initials, matches, rank, mark, canon, searchQuery, searchScore, searchAmount,
    PAY, payView, reviewPayoutQueue, docNo, ORD, dayGroups, monthOrder, orderView, orderWhen, pill, groupBy, toast, sheet, dismissOverlays, haptic, swipeRows, pullToRefresh, swipeX, setTheme, getTheme, navScroll, searchBox, bindSearch, emptyState, ICON,
    hue, av, skeleton, docIcon, ageCls, moneyOrDash, setFz, getFz, loadXLSX, toExcel,
    period, periodRange, periodLabel, periodShift, periodBar, bindPeriod, inPeriod };
})();
