// Общие рабочие компоненты. Личные черновики и настройки шифруются на устройстве.
(function () {
  'use strict';
  const A = window.App, E = A.esc;
  const actor = () => {
    const current = (A.uiClient||A.sb).session?.info?.();
    if (current) return current.user?.id || current.actor;
    if (window.APP_CONFIG.STORAGE_MODE === 'github') return null;
    try { return JSON.parse(localStorage.getItem(A.sb.auth.storageKey))?.user?.id || null; } catch { return null; }
  };
  const scope = () => { const id = actor(); if (!id) throw new Error('Войдите в учётную запись'); return (window.APP_CONFIG.GITHUB_STORE || A.sb.auth.storageKey) + ':' + id; };
  let opened;
  const db = () => opened ||= new Promise((resolve, reject) => {
    const r = indexedDB.open('sverka-private-ui', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('keys'); r.result.createObjectStore('items'); };
    r.onsuccess = () => resolve(r.result); r.onerror = () => { opened = null; reject(r.error); };
  });
  const read = async (table, key) => { const database = await db(); return new Promise((resolve, reject) => { const r = database.transaction(table).objectStore(table).get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); };
  const change = async (table, key, value) => { const database = await db(); return new Promise((resolve, reject) => { const t = database.transaction(table, 'readwrite'); if (value === undefined) t.objectStore(table).delete(key); else t.objectStore(table).put(value, key); t.oncomplete = resolve; t.onerror = t.onabort = () => reject(t.error); }); };
  const check = own => { if (scope() !== own) throw new Error('Учётная запись изменилась'); };
  let keyWork = new Map();
  async function deviceKey(own) {
    if (!keyWork.has(own)) keyWork.set(own, (async () => { let key = await read('keys', own); if (!key) { key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); try { const database=await db(); await new Promise((resolve,reject)=>{const t=database.transaction('keys','readwrite');t.objectStore('keys').add(key,own);t.oncomplete=resolve;t.onerror=t.onabort=()=>reject(t.error);}); } catch(e){const existing=await read('keys',own);if(!existing)throw e;key=existing;} } return key; })().catch(e => { keyWork.delete(own); throw e; }));
    return keyWork.get(own);
  }
  A.privateStore = {
    async get(slot) {
      const own = scope(), envelope = await read('items', own + ':' + slot); check(own); if (!envelope) return null;
      const key = await deviceKey(own), bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.iv, additionalData: new TextEncoder().encode(own + ':' + slot) }, key, envelope.data); check(own);
      return JSON.parse(new TextDecoder().decode(bytes));
    },
    async set(slot, value) {
      const own = scope(), key = await deviceKey(own), iv = crypto.getRandomValues(new Uint8Array(12)); check(own);
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(own + ':' + slot) }, key, new TextEncoder().encode(JSON.stringify(value))); check(own);
      await change('items', own + ':' + slot, { iv, data }); check(own);
    },
    async remove(slot) { const own = scope(); await change('items', own + ':' + slot); check(own); },
  };

  const baseSheet = A.sheet;
  let active, serial = 0;
  const controls = body => [...body.querySelectorAll('input,select,textarea')].filter(el => !['password', 'file', 'submit', 'button'].includes(el.type) && (el.type !== 'hidden' || ['rep_id', 'store_id', 'doc_id'].includes(el.name)));
  function capture(body) { return controls(body).map((el, i) => ({ key: el.name || el.id || '@' + i, type: el.type, value: ['checkbox', 'radio'].includes(el.type) ? el.checked : el.value })); }
  A.sheet = function (options = {}) {
    const trigger = document.activeElement, own = actor(), api = baseSheet(options), el = api.el, body = api.body;
    active = api; const close = api.close.bind(api), goBack = api.goBack.bind(api), busy = api.busy.bind(api);
    const heading = el.querySelector('h3'); heading.id = 'sheet-title-' + ++serial; if (!heading.textContent.trim()) heading.textContent = 'Карточка';
    el.setAttribute('aria-labelledby', heading.id); el.setAttribute('tabindex', '-1');
    const modal = innerWidth < 1180; el.setAttribute('aria-modal', String(modal));
    const inerted = modal ? [...document.querySelectorAll('body > header,body > main,body > nav,body > form')].filter(x => !x.inert) : [];
    for (const node of inerted) node.inert = true;
    const pageY = scrollY, hasSecret = !!body.querySelector('input[type=password]');
    const editable = !!options.draftKey || !!options.right && !!body.querySelector('input,textarea,select');
    const slot = 'draft:' + (options.draftKey || options.title || 'form');
    let initial = JSON.stringify(capture(body)), dirty = false, saving = false, timer, closed = false, revision = 0, manualDirty = false, writeWork = Promise.resolve();
    const note = document.createElement('div'); note.className = 'sheet-state'; note.setAttribute('role', 'status'); note.hidden = true; body.prepend(note);
    if (editable) el.classList.add('sheet-form');
    el.dataset.presentation = options.presentation || (editable ? 'form' : 'card'); el.dataset.size = options.size || 'large';
    const grab = el.querySelector('.grab'); grab.setAttribute('role', 'button'); grab.setAttribute('tabindex', '0'); grab.setAttribute('aria-label', 'Развернуть или свернуть панель');
    const resize = () => { el.dataset.size = el.dataset.size === 'medium' ? 'large' : 'medium'; grab.setAttribute('aria-expanded', String(el.dataset.size === 'large')); };
    grab.addEventListener('click', resize); grab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); resize(); } });
    const sameOwner = () => actor() === own;
    const saveDraft = async () => {
      if (!editable || hasSecret || !dirty || !own || !sameOwner() || options.noDraft) return false;
      const value = { fields: capture(body), extra: api.draftExtra?.(), savedAt: new Date().toISOString() };
      writeWork = writeWork.catch(() => {}).then(() => { if (!sameOwner() || closed && !dirty) return; return A.privateStore.set(slot, value); });
      await writeWork; return true;
    };
    const changed = event => {
      if ((!editable && !manualDirty) || closed) return; if (event?.target?.type === 'password') manualDirty = !!event.target.value; revision++; dirty = manualDirty || JSON.stringify(capture(body)) !== initial;
      if (!dirty) return;
      clearTimeout(timer); note.hidden = false; note.textContent = hasSecret || options.noDraft ? 'Есть несохранённые изменения' : 'Сохраняем черновик на этом устройстве…';
      timer = setTimeout(() => saveDraft().then(ok => { if (ok && !closed && !saving) note.textContent = 'Черновик сохранён на этом устройстве'; }).catch(() => { if (!closed) note.textContent = 'Черновик не сохранён. Не закрывайте форму до сохранения.'; }), 250);
    };
    body.addEventListener('input', changed); body.addEventListener('change', changed);
    api.setDirty = value => { manualDirty = value; changed(); };
    api.markSaved = () => { manualDirty = dirty = false; initial = JSON.stringify(capture(body)); clearTimeout(timer); writeWork.catch(()=>{}).then(() => {if(sameOwner())return A.privateStore.remove(slot);}).catch(() => {}); };
    api.isDirty = () => dirty;
    const restoreFocus = () => { if (active && active !== api) return; if (trigger?.isConnected && !trigger.closest('.hidden')) trigger.focus({ preventScroll: true }); if (modal && Math.abs(scrollY - pageY) > 2 && !active) window.scrollTo(0, pageY); };
    api.close = function (instant) {
      if (closed) {if(!instant)api.markSaved();return;} closed = true; clearTimeout(timer);
      // Закрытие после успешного сохранения очищает черновик; замена карточкой сохраняет его.
      if (instant && dirty) saveDraft().catch(() => {}); else if (!instant) api.markSaved();
      if (active === api) active = null; for (const node of inerted) node.inert = false; document.removeEventListener('keydown', trap); window.removeEventListener('beforeunload', unload);
      close(instant); queueMicrotask(restoreFocus);
    };
    const dismiss = fromBrowser => { if (dirty) saveDraft().catch(() => {}); goBack(fromBrowser); };
    const confirmClose = fromBrowser => {
      if (el.querySelector('.sheet-confirm')) return;
      el.style.transform = ''; const panel = document.createElement('div'); panel.className = 'sheet-confirm'; panel.setAttribute('role', 'alertdialog'); panel.setAttribute('aria-label', 'Несохранённые изменения');
      const canDraft = own && !hasSecret && !options.noDraft;
      panel.innerHTML = `<div><h3>Сохранить изменения?</h3><p>${canDraft ? 'Можно оставить черновик на этом устройстве и вернуться к нему позже.' : 'Если закрыть форму, несохранённые данные будут потеряны.'}</p>${canDraft ? '<button class="btn blue" data-choice="draft">Сохранить черновик и закрыть</button>' : ''}<button class="btn plain" data-choice="stay">Продолжить редактирование</button><button class="btn danger" data-choice="discard">Не сохранять</button><p role="status"></p></div>`;
      body.inert = true; el.append(panel); panel.querySelector('[data-choice=stay]').focus();
      panel.addEventListener('click', async e => {
        const action = e.target.closest('[data-choice]')?.dataset.choice; if (!action) return;
        if (action === 'stay') { body.inert = false; panel.remove(); return; }
        panel.querySelectorAll('button').forEach(b => b.disabled = true);
        try {
          clearTimeout(timer);
          if (action === 'draft') await saveDraft();
          else { dirty = manualDirty = false; await writeWork.catch(() => {}); if (own && !hasSecret) await A.privateStore.remove(slot).catch(() => {}); }
          body.inert = false; panel.remove(); dismiss(fromBrowser);
        } catch { panel.querySelector('[role=status]').textContent = 'Не удалось сохранить черновик. Продолжите редактирование.'; panel.querySelectorAll('button').forEach(b => b.disabled = false); }
      });
    };
    api.goBack = function (fromBrowser = false) {
      el.style.transform = '';
      if (dirty && !saving) { if (fromBrowser) history.pushState({ ...history.state, sverkaOverlay: true }, ''); confirmClose(fromBrowser); return; }
      dismiss(fromBrowser);
    };
    api.busy = value => { saving = value; busy(value); const left = el.querySelector('[data-x=left]'); left.disabled = false; left.textContent = value ? 'Скрыть' : options.left || 'Отмена'; note.hidden = !value && !dirty; if (value) note.textContent = 'Ожидаем сохранения. Окно можно скрыть — запрос продолжит выполняться.'; };
    const trap = e => {
      if (active !== api || !modal || e.key !== 'Tab') return;
      const root = el.querySelector('.sheet-confirm') || el, nodes = [...root.querySelectorAll('button,input,select,textarea,[tabindex="0"]')].filter(x => !x.disabled && !x.closest('[hidden],.hidden,[inert]') && x.type !== 'hidden' && x.style.visibility !== 'hidden');
      if (!nodes.length) { e.preventDefault(); el.focus(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    const unload = e => { if (dirty && !saving) { e.preventDefault(); e.returnValue = ''; } };
    document.addEventListener('keydown', trap); window.addEventListener('beforeunload', unload);
    requestAnimationFrame(() => { if (!closed && active === api) el.querySelector('[data-x=left]').focus({ preventScroll: true }); });
    if (editable && own && !hasSecret && !options.noDraft) {
      const before = revision;
      A.privateStore.get(slot).then(draft => {
        if (!draft || closed || before !== revision || !sameOwner()) return;
        const banner = document.createElement('div'); banner.className = 'draft-restore'; banner.innerHTML = '<span>Есть сохранённый черновик</span><button type="button" data-restore>Продолжить</button><button type="button" data-discard aria-label="Удалить черновик">✕</button>'; note.after(banner);
        banner.querySelector('[data-restore]').onclick = () => {
          const fields = controls(body);
          for (const value of draft.fields || []) { const field = fields.find((x, i) => (x.name || x.id || '@' + i) === value.key && x.type === value.type); if (field) { if (['checkbox', 'radio'].includes(field.type)) field.checked = value.value === true; else field.value = String(value.value ?? ''); } }
          for (const field of fields) field.dispatchEvent(new Event('change', { bubbles: true }));
          api.restoreExtra?.(draft.extra); dirty = true; changed(); banner.remove(); body.dispatchEvent(new CustomEvent('sverka-draft-restored', { bubbles: true }));
        };
        banner.querySelector('[data-discard]').onclick = () => { A.privateStore.remove(slot).catch(() => {}); banner.remove(); };
      }).catch(() => {});
    }
    A.recordExtras?.(api, options.record);
    return api;
  };
  A.dismissOverlays = (() => { const dismiss = A.dismissOverlays; return () => { active?.close(true); dismiss(); }; })();
  A.activeSheet = () => active;
  A.fieldError = (body, name, message) => { const input = body.querySelector(`[name="${name}"]`); if (!input) return A.toast(message, true); body.querySelectorAll('.field-error').forEach(x => x.remove()); body.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid')); const note = document.createElement('div'); note.className = 'field-error'; note.setAttribute('role', 'alert'); note.textContent = message; input.setAttribute('aria-invalid', 'true'); input.closest('.field')?.after(note); input.focus(); };
  A.confirmAction = ({ title, message, label = 'Подтвердить', danger = false }) => new Promise(resolve => {
    const api = A.sheet({ title, presentation: 'choice', size: 'medium', body: `<p class="confirm-message">${E(message)}</p><button class="btn ${danger ? 'danger' : 'blue'}" data-confirm>${E(label)}</button><button class="btn plain" data-cancel>Отмена</button>` }); let result = false; const close = api.close.bind(api); api.close = instant => { close(instant); resolve(result); }; api.body.querySelector('[data-confirm]').onclick = () => { result = true; api.goBack(); }; api.body.querySelector('[data-cancel]').onclick = () => api.goBack();
  });
})();
