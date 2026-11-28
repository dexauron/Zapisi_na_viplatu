// Проверка реального окна загрузки и сверки на вымышленных данных. Денежные операции не выполняются.
const assert = require('node:assert/strict');
const { fixture, server } = require('./ui-payouts.cjs');
const Doc1C = require('../assets/import1c.js');
const ids = ['77777777-7777-4777-8777-777777777771', '77777777-7777-4777-8777-777777777772',
  '77777777-7777-4777-8777-777777777773', '77777777-7777-4777-8777-777777777774'];
const names = ['Первый тестовый поставщик', 'Второй тестовый поставщик', 'Третий тестовый поставщик', 'Четвёртый тестовый поставщик'];
const targets = names.map((name, i) => ({ id: ids[i], full_name: name, ext_key: name.toLowerCase(), company: null,
  balance: ['-8.50', '7.50', '0.00', '-2.00'][i], doc_count: 3, in_count: 1, pay_count: 1, return_count: 1, active: true }));
const control = Doc1C.parse([
  ['Код', 'Наименование', 'Задолженность', 'Полное наименование'],
  ['0001', names[0], -8.5], ['0002', names[1], 5], ['0003', names[2], null],
]);
const large = Doc1C.parse([['Код', 'Наименование', 'Задолженность'], ...Array.from({ length: 150 }, (_, i) => ['L' + String(i).padStart(4, '0'), 'Тестовый контрагент ' + i, -i])]);
const invoice = Doc1C.parse([
  ['Тип объекта: Документ', 'Имя объекта: Приходная накладная'],
  ['Приходная накладная', 'Контрагент', 'Сумма'],
  ['Приходная накладная UI-BAL-1 от 20.11.2026 10:00', names[0], 8.5],
]);
const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks++; };

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port, windows = [];
  try {
    const requests = [], writes = [];
    const f = await fixture(base, '/app.html', 390, { reps: targets, state: { balanceError: false },
      async respond(url, init, state) {
        const rpc = url.pathname.split('/rpc/')[1];
        if (rpc === 'check_supplier_balances') {
          const p = JSON.parse(init.body); requests.push(p);
          if (state.balanceError) return new Response(JSON.stringify({ message: 'Failed to fetch' }), { status: 503 });
          return json({ as_of: p.p_as_of, items: targets });
        }
        if (['import_docs', 'import_reps', 'finish_import', 'reconcile'].includes(rpc)) {
          writes.push(rpc);
          return json(rpc === 'finish_import' ? { reps: [], deleted: 0 } : { added: 1, updated: 0, same: 0, reps_added: 0 });
        }
      },
    });
    windows.push(f.dom.window);
    const w = f.dom.window, { doc, click, until } = f;
    w.Worker = class {
      postMessage(file) { w.setTimeout(() => this.onmessage?.({ data: { parsed: JSON.parse(JSON.stringify(file.name === 'control.xls' ? control : file.name === 'large.xls' ? large : invoice)) } }), 0); }
      terminate() {}
    };
    await until(() => doc.querySelector('#tabs [data-tab=sum]'));
    click('#tabs [data-tab=sum]'); click('[data-one=import]');
    const choose = (files) => {
      const input = doc.querySelector('#imp-file');
      Object.defineProperty(input, 'files', { configurable: true, value: files.map((name) => new w.File(['fixture'], name)) });
      input.dispatchEvent(new w.Event('change', { bubbles: true }));
    };
    choose(['control.xls']); await until(() => doc.querySelector('[data-balance-file]'));
    ok(!doc.querySelector('[data-act=run]'), 'Контрольный файл не предлагает записать остаток как движение');
    ok(doc.querySelector('#imp-preview').textContent.includes('Пустая задолженность'), 'Пустые суммы видны в предпросмотре');
    click('[data-balance-file]');
    click('[data-act=balance-check]');
    ok(requests.length === 0, 'Без даты контрольного остатка запрос не отправлен');
    const setDate = (value) => { const input = doc.querySelector('#balance-date'); input.value = value; input.dispatchEvent(new w.Event('change', { bubbles: true })); };
    setDate('2026-11-20'); click('[data-act=balance-check]');
    await until(() => doc.querySelector('#balance-rows'));
    ok(requests[0].p_as_of === '2026-11-20', 'В запросе указан выбранный день');
    ok(doc.querySelector('#balance-rows').textContent.includes(names[1]), 'Расхождение показано');
    ok(!doc.querySelector('#balance-rows').textContent.includes(names[0]), 'Совпавшая сумма скрыта отбором вопросов');
    ok(doc.querySelector('#balance-rows').textContent.includes('В файле сумма не указана'), 'Пустое значение не объявлено нулём');
    ok(doc.querySelector('#balance-result').textContent.includes('не является оплатой'), 'Разница не выдаётся за основание РКО');
    const filter = doc.querySelector('#balance-view'); filter.value = 'all'; filter.dispatchEvent(new w.Event('change', { bubbles: true }));
    const search = doc.querySelector('#balance-search'); search.value = '0001'; search.dispatchEvent(new w.Event('input', { bubbles: true }));
    ok(doc.querySelector('#balance-rows').textContent.includes(names[0]) && !doc.querySelector('#balance-rows').textContent.includes(names[1]), 'Поиск по коду сохраняет ведущие нули');
    search.value = '−8,50'; search.dispatchEvent(new w.Event('input', { bubbles: true }));
    ok(doc.querySelector('#balance-rows').textContent.includes(names[0]), 'Скопированная отрицательная сумма тоже находится');
    let exported;
    w.App.toExcel = async (name, sheets) => { exported = { name, sheets }; };
    click('[data-act=balance-export]');
    await until(() => exported);
    ok(exported.sheets[0].rows.length === 4, 'В экспорт входит весь результат и контрагент только из документов');
    ok(exported.sheets[0].rows[0][1] === '0001', 'Код в экспорте остаётся строкой');
    ok(exported.sheets[0].rows[2][4] === null, 'Неизвестная сумма в Excel остаётся пустой');
    const zero = doc.querySelector('#balance-zero'); zero.checked = true; zero.dispatchEvent(new w.Event('change', { bubbles: true }));
    click('[data-act=balance-export]');
    await until(() => exported.sheets[0].rows[2][4] === 0);
    ok(control.balances[2].balance_cents === null, 'Явный выбор нуля не переписывает исходный файл');
    ok(writes.length === 0 && f.state.calls === 0, 'Сверка и экспорт не меняют справочник, документы или выплаты');
    setDate('2026-11-21');
    ok(!doc.querySelector('[data-act=balance-export]'), 'Смена даты убирает устаревший результат');
    f.state.balanceError = true; click('[data-act=balance-check]');
    await until(() => doc.querySelector('#balance-result').textContent.includes('Проверка не выполнена'));
    ok(!doc.querySelector('[data-act=balance-export]'), 'Ошибка сервера не превращается в пустой успешный отчёт');
    f.state.balanceError = false; click('[data-act=balance-check]');
    await until(() => doc.querySelector('#balance-rows'));
    ok(requests.length === 3, 'После ошибки проверку можно повторить');
    click('.sheet:last-of-type [data-x=left]');
    await until(() => !doc.querySelector('#balance-date'));
    click('[data-one=import]');
    choose(['control.xls', 'invoices.xls']);
    await until(() => doc.querySelector('[data-act=run]'));
    ok(!doc.querySelector('[data-balance-file]'), 'В совместном наборе сначала предлагается загрузить документы');
    click('[data-act=run]');
    await until(() => doc.querySelector('[data-balance-file]'));
    ok(writes.includes('import_docs') && !writes.includes('import_reps'), 'Список остатков не превращается в справочник или дополнительные движения');
    click('[data-balance-file]');
    ok(doc.querySelector('#balance-date'), 'После загрузки документов контрольный файл можно проверить');
    click('.sheet:last-of-type [data-x=left]'); await until(() => !doc.querySelector('#balance-date'));
    click('[data-one=import]'); choose(['large.xls']); await until(() => doc.querySelector('[data-balance-file]'));
    click('[data-balance-file]'); setDate('2026-11-20'); click('[data-act=balance-check]');
    await until(() => doc.querySelector('[data-balance-more]'));
    ok(doc.querySelectorAll('#balance-rows details').length === 100, 'Большой список открывается порцией');
    click('[data-balance-more]');
    ok(doc.querySelectorAll('#balance-rows details').length === 150, 'Следующая порция доступна');
    const largeSearch = doc.querySelector('#balance-search'); largeSearch.value = 'L0149'; largeSearch.dispatchEvent(new w.Event('input', { bubbles: true }));
    ok(doc.querySelectorAll('#balance-rows details').length === 1, 'Поиск охватывает весь файл, а не только первую порцию');
    click('[data-act=balance-export]');
    await until(() => exported.sheets[0].rows.length > 100);
    ok(exported.sheets[0].rows.filter((r) => r[1] != null).length === 150, 'Экспорт не ограничен видимой порцией и поиском');
    ok(f.errors.length === 0, f.errors.join('; '));
    console.log('ok: ' + checks + ' проверок окна сверки остатков');
  } finally {
    for (const w of windows) try { w.close(); } catch {}
    server.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
