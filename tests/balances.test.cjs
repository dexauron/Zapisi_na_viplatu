const assert = require('node:assert/strict');
const { test } = require('node:test');
const Doc1C = require('../assets/import1c.js');
const head = ['Есть заметки', 'Код', 'Наименование', 'Задолженность', 'Полное наименование', 'Комментарий'];
const parse = (...rows) => Doc1C.parse([head, ...rows.map((r) => [-1, ...r])]);
const target = (extra = {}) => ({ id: 'a', ext_key: 'ооо пример тп тестовый', full_name: 'Тестовый', company: 'ООО Пример', doc_count: 3, balance: '-8.50', ...extra });

test('Остатки распознаются отдельно от справочника и движений', () => {
  const p = Doc1C.parse([['Тип объекта: Справочник', 'Имя объекта: Контрагенты'], head, [-1, '0001', 'ООО Пример ТП Тестовый', -8.5]]);
  assert.equal(p.info.kind, 'balances');
  assert.equal(p.balances[0].code, '0001');
  assert.equal(p.balances[0].balance_cents, -850);
  assert.equal(p.rows, undefined);
  assert.equal(Doc1C.merge([p]).length, 0);
});

test('Знак, пустое значение и явный ноль сохраняются раздельно', () => {
  const p = parse(['001', 'Первый', '-10,01'], ['002', 'Второй', '2,30'], ['003', 'Третий', null], ['004', 'Четвёртый', 0]);
  assert.deepEqual(p.balances.map((r) => r.balance_cents), [-1001, 230, null, 0]);
  assert.deepEqual(p.balance_summary, { total: 4, blank: 1, negative_count: 1, positive_count: 1, zero_count: 1, negative_cents: -1001, positive_cents: 230, net_cents: -771 });
});

test('Копейки и обе стороны долга не теряются', () => {
  assert.equal(parse(['01', 'Первый', '-1,005']).balances[0].balance_cents, -101);
  assert.equal(parse(['01', 'Первый', 0.1 + 0.2]).balances[0].balance_cents, 30);
  assert.equal(parse(['01', 'Первый', '1 234,56']).balances[0].balance_cents, 123456);
});

test('Ошибочные суммы и повторные коды не проходят молча', () => {
  assert.throws(() => parse(['001', 'Первый', 'NaN']), /неверная задолженность/);
  assert.throws(() => parse(['001', 'Первый', Infinity]), /неверная задолженность/);
  assert.throws(() => parse(['001', 'Первый', '1000000000000']), /неверная задолженность/);
  assert.throws(() => parse(['001', 'Первый', 1], ['001', 'Другой', 1]), /код контрагента повторяется/);
  assert.throws(() => parse(['', 'Первый', 1]), /нужны код и наименование/);
  assert.throws(() => Doc1C.parse([[...head, 'Задолженность'], [-1, '001', 'Первый', 1]]), /Повторяется столбец/);
});

test('Повторные наименования с разными кодами не объединяются', () => {
  assert.equal(parse(['001', 'Одинаковый', 1], ['002', 'Одинаковый', 2]).balances.length, 2);
});

test('Точное наименование даёт сравнение знаковых остатков до копейки', () => {
  const r = Doc1C.compareBalances(parse(['001', ' ООО Пример  ТП Тестовый ', -8.5]).balances, [target()]);
  assert.equal(r.items[0].status, 'equal');
  assert.equal(r.items[0].difference_cents, 0);
  const d = Doc1C.compareBalances(parse(['001', 'ООО Пример ТП Тестовый', -8.51]).balances, [target()]);
  assert.equal(d.items[0].status, 'difference');
  assert.equal(d.items[0].difference_cents, 1);
});

test('Сходное имя не считается подтверждённой связью', () => {
  const r = Doc1C.compareBalances(parse(['001', 'ООО Пример ТП Тестовыи', -8.5]).balances, [target()]);
  assert.equal(r.items[0].status, 'unmatched');
  assert.equal(r.missing.length, 1);
});

test('Неоднозначные имена и разные коды для одного контрагента требуют проверки', () => {
  const rows = parse(['001', 'ООО Пример ТП Тестовый', -8.5]).balances;
  assert.equal(Doc1C.compareBalances(rows, [target(), target({ id: 'b' })]).items[0].status, 'ambiguous');
  const duplicates = parse(['001', 'ООО Пример ТП Тестовый', -8.5], ['002', 'ООО Пример ТП Тестовый', -8.5]).balances;
  assert.deepEqual(Doc1C.compareBalances(duplicates, [target()]).items.map((r) => r.status), ['shared', 'shared']);
});

test('Пустой остаток становится нулём только по явному выбору', () => {
  const rows = parse(['001', 'ООО Пример ТП Тестовый', null]).balances;
  assert.equal(Doc1C.compareBalances(rows, [target()]).items[0].status, 'blank');
  assert.equal(Doc1C.compareBalances(rows, [target()]).items[0].calculated_cents, -850);
  const result = Doc1C.compareBalances(rows, [target()], { blankIsZero: true }).items[0];
  assert.equal(result.source_cents, 0);
  assert.equal(result.difference_cents, -850);
  assert.equal(rows[0].balance_cents, null);
});

test('Нет документов и нет строки в файле не означают нулевой долг', () => {
  const rows = parse(['001', 'ООО Пример ТП Тестовый', 0]).balances;
  assert.equal(Doc1C.compareBalances(rows, [target({ doc_count: 0, balance: '0.00' })]).items[0].status, 'no_documents');
  assert.equal(Doc1C.compareBalances([], [target()]).missing.length, 1);
});

test('Полное наименование используется только без точного основного совпадения', () => {
  const rows = parse(['001', 'Новое имя', -8.5, 'ООО Пример ТП Тестовый']).balances;
  assert.equal(Doc1C.compareBalances(rows, [target()]).items[0].status, 'equal');
  assert.throws(() => Doc1C.compareBalances(rows, [target(), target()]), /Повторяется контрагент/);
});

test('Повреждённый или слишком большой серверный остаток не даёт здоровый отчёт', () => {
  assert.throws(() => Doc1C.compareBalances([], [target({ balance: 'NaN' })]), /неверный остаток/);
  assert.throws(() => Doc1C.compareBalances([], [target({ balance: '1000000000000' })]), /неверный остаток/);
  assert.throws(() => Doc1C.compareBalances([], [target({ doc_count: -1 })]), /число документов/);
});
