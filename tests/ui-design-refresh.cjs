// Рабочий интерфейс: проверки на вымышленных данных, без обращения к общей базе.
'use strict';
const assert = require('node:assert/strict');
const { fixture, server, adm, rep, ids } = require('./ui-payouts.cjs');
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port, windows = [];
  try {
    for (const width of [320, 390, 1280]) {
      const f = await fixture(base, '/app.html', width); windows.push(f.dom.window);
      const { doc, click, until, state } = f;
      await until(() => doc.querySelector('[data-list-toggle]'));
      const A = f.dom.window.App;
      assert.equal(doc.querySelector('#page').dataset.view, 'payouts', 'Первый экран администратора — накладные выплат');
      assert.equal(doc.querySelector('.payout-status-tabs [data-seg=to_pay]').getAttribute('aria-pressed'), 'true');
      assert.equal(doc.querySelectorAll('[data-pay]').length, 2, 'Открыты ожидающие выплаты, резерв включён');
      assert.ok(!doc.querySelector('.work-table'), 'На компьютере тоже сначала список накладных');
      assert.equal(doc.querySelector('[data-pay] .t').textContent.trim(), '№ RES-1');
      assert.ok(!doc.querySelector('[data-select-page]'), 'Массовый выбор открывается отдельным действием');
      const q = doc.querySelector('#q');
      q.focus(); q.value = 'RES-1'; q.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
      await until(() => doc.querySelectorAll('[data-pay]').length === 1);
      assert.equal(doc.activeElement, q, 'Поиск сохраняет фокус');
      assert.ok(doc.querySelector('[data-mode]'), 'Таблица и подборки остаются доступны после поиска');
      q.value = ''; q.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
      await until(() => doc.querySelectorAll('[data-pay]').length === 3);
      click('[data-list-view] summary');
      assert.ok(doc.querySelector('[data-list-view]').open);
      doc.querySelector('[data-list-pref=group]').dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.querySelector('[data-list-view]').open, false);
      assert.equal(doc.activeElement, doc.querySelector('[data-list-view] summary'));
      click('#payout-menu');
      assert.match(A.activeSheet().body.textContent, /К выдаче200,00/);
      assert.match(A.activeSheet().body.textContent, /В том числе отложено100,00/);
      assert.match(A.activeSheet().body.textContent, /Отложенные деньги входят/);
      let exported;
      A.toExcel = (name, head, rows) => { exported = { head, rows }; };
      click('#pay-xls'); assert.equal(exported.head.length, 11); assert.equal(exported.rows.length, 3);
      assert.equal(exported.rows.find(row => row[3] === 'RES-1')[10], 100, 'Excel содержит сумму резерва, без подмены суммой выплаты');
      assert.equal(exported.rows.find(row => row[3] === 'RES-1')[4], 150);
      A.dismissOverlays();
      click('[data-pay="' + ids[0] + '"]');
      assert.equal(A.activeSheet().body.querySelector('[data-payout-pane=details]').hidden, false);
      click('[data-payout-pane-button=history]');
      assert.equal(A.activeSheet().body.querySelector('[data-payout-pane=history]').hidden, false);
      assert.ok(A.activeSheet().body.querySelector('[data-payout-pane=details]').hidden);
      click('[data-payout-pane-button=documents]');
      assert.equal(A.activeSheet().body.querySelector('[data-payout-pane=documents]').hidden, false);
      A.dismissOverlays();
      if (width === 1280) {
        click('#payout-menu'); const options = A.activeSheet();
        click('#tabs [data-tab=orders]'); options.body.querySelector('[data-all-payouts]').click();
        assert.equal(doc.querySelector('#page').dataset.view, 'orders', 'Открытое меню выплат не ломает другой раздел');
      }
      assert.equal(state.calls, 0, 'Просмотр, экспорт, поиск и настройка вида не меняют выдачу денег');
      assert.deepEqual(f.errors, []); f.dom.window.close();
    }
    let reads = 0;
    const linked = await fixture(base, '/app.html', 390, {
      pays: [{ id: ids[0], rep_id: rep, amount: 150, status: 'reserved', reserved_amount: 100, payout_date: '2026-11-20', invoice_no: '00079018', doc_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }],
      respond(url) {
        if (url.pathname === '/rest/v1/docs') return ++reads === 1 ? json({ message: 'fixture read failure' }, 400) : json({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', num: '00079018', doc_at: null, inc: 150, open_amount: 150 });
      },
    }); windows.push(linked.dom.window);
    await linked.until(() => linked.doc.querySelector('[data-pay]')); linked.click('[data-pay]');
    await linked.until(() => linked.doc.querySelector('[data-payout-doc-retry]'));
    assert.match(linked.doc.querySelector('[data-payout-pane=details]').textContent, /Запись на выплату сохранена/);
    linked.click('[data-payout-doc-retry]');
    await linked.until(() => linked.doc.querySelector('[data-payout-pane=details]').textContent.includes('Накладная в 1С'));
    assert.ok(linked.doc.querySelector('[data-payout-pane=details]').textContent.includes('00079018'));
    assert.ok(!linked.doc.querySelector('[data-payout-pane=details]').textContent.includes('Invalid Date'));
    assert.equal(reads, 2); assert.equal(linked.state.calls, 0); assert.deepEqual(linked.errors, []);
    linked.dom.window.App.dismissOverlays();
    const A = linked.dom.window.App, get = A.privateStore.get; let resolveColumns;
    A.privateStore.get = key => key === 'columns:audit-late' ? new Promise(resolve => { resolveColumns = resolve; }) : get(key);
    const host = linked.doc.createElement('div'); linked.doc.body.append(host);
    A.mountWorkTable(host, { key: 'audit-late', rows: [{ id: 'fixture', name: 'Запись', comment: 'Пояснение' }], columns: [{ key: 'name', label: 'Имя', required: true, value: row => row.name }, { key: 'comment', label: 'Комментарий', value: row => row.comment }], open() {} });
    const optional = host.querySelector('[data-column=comment]'); optional.checked = false; optional.dispatchEvent(new linked.dom.window.Event('change', { bubbles: true }));
    resolveColumns(['name', 'comment']); await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.querySelector('[data-column=comment]').checked, false, 'Поздний ответ настроек не отменяет новый выбор колонок');
    A.privateStore.get = get;
    const employee = await fixture(base, '/app.html', 390, { respond(url) { if (url.pathname.endsWith('/rpc/app_bootstrap')) return json({ me: { user_id: adm, role: 'staff', active: true, full_name: 'Тестовый сотрудник' }, reps: [], stores: [], orders: [], payouts: [], staff: [], access: [], rep_users: [], unrec: { n: 0, sum: 0 }, open1c: { n: 0, sum: 0 } }); } }); windows.push(employee.dom.window);
    await employee.until(() => employee.doc.querySelector('#tabs [data-tab=orders]'));
    assert.equal(employee.doc.querySelector('#page').dataset.view, 'today');
    assert.ok(!employee.doc.querySelector('#tabs [data-tab=payouts]')); assert.ok(!employee.doc.querySelector('#tabs [data-tab=sum]'));
    assert.deepEqual(employee.errors, []);
    // В прежнем HTML нет нового блока профиля. Удаляем его до выполнения нового app.js.
    const legacy = await fixture(base, '/app.html', 390, { setup(w) {
      w.document.addEventListener('load', event => {
        if (event.target.tagName === 'SCRIPT' && event.target.src.endsWith('/assets/act.js')) w.document.querySelector('#sidebar-profile')?.remove();
      }, true);
    } }); windows.push(legacy.dom.window);
    await legacy.until(() => legacy.doc.querySelector('[data-list-toggle]'));
    assert.equal(legacy.doc.querySelector('#sidebar-profile'), null);
    assert.equal(legacy.doc.querySelector('#nav').classList.contains('hidden'), false, 'Новый код запускается с прежней HTML-оболочкой из кэша');
    assert.equal(legacy.doc.querySelectorAll('[data-pay]').length, 2); assert.equal(legacy.state.calls, 0); assert.deepEqual(legacy.errors, []);
    console.log('Design refresh DOM PASS: 3 widths, default invoice list, search focus, durable menus, export, panes, role isolation, document retry/null date, late preferences, legacy cached shell, zero financial writes');
  } finally { windows.forEach(window => window.close()); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
