-- Вымышленные документы. Итоговое исключение откатывает пользователей, записи и проверки.
create or replace function pg_temp.balance_chk(label text, actual text, expected text) returns text
language sql as $$ select label || case when actual is not distinct from expected then ' ok'
  else ' FAIL: ' || coalesce(actual, 'null') || ', ожидалось ' || coalesce(expected, 'null') end $$;

do $test$
declare
  adm uuid := gen_random_uuid(); emp uuid := gen_random_uuid(); r uuid; credit uuid; empty_rep uuid;
  j jsonb; v jsonb; before_docs jsonb; report text[] := '{}';
begin
  insert into auth.users(id, email, created_at, updated_at) values
    (adm, 'balances-admin@test.local', now(), now()), (emp, 'balances-employee@test.local', now(), now());
  insert into public.staff(user_id, login, full_name, role) values
    (adm, 'balances_admin', 'Администратор теста остатков', 'admin'),
    (emp, 'balances_employee', 'Сотрудник теста остатков', 'employee');
  insert into public.reps(full_name, ext_key) values ('Тестовый поставщик остатков', 'тестовый поставщик остатков') returning id into r;
  insert into public.reps(full_name) values ('Тестовый аванс') returning id into credit;
  insert into public.reps(full_name) values ('Тест без документов') returning id into empty_rep;
  insert into public.docs(title, kind, num, year, doc_at, rep_id, kontr, inc, dec, deleted) values
    ('Приходная накладная', 'in', 'BAL-IN-001', 2119, '2119-11-28 10:00', r, 'Тестовый поставщик остатков', 10000, 0, false),
    ('Расходный кассовый ордер', 'pay', 'BAL-PAY-001', 2119, '2119-11-28 11:00', r, 'Тестовый поставщик остатков', 0, 2000, false),
    ('Возврат поставщику', 'ret', 'BAL-RET-001', 2119, '2119-11-28 23:59:59.999999', r, 'Тестовый поставщик остатков', 0, 1500, false),
    ('Корректировка взаиморасчетов', 'other', 'BAL-ADJ-001', 2119, '2119-11-28 11:00', r, 'Тестовый поставщик остатков', 500, 100, false),
    ('Расходный кассовый ордер', 'pay', 'BAL-FUTURE-001', 2119, '2119-11-29 00:00', r, 'Тестовый поставщик остатков', 0, 50, false),
    ('Приходная накладная', 'in', 'BAL-DELETED-001', 2119, '2119-11-28 10:00', r, 'Тестовый поставщик остатков', 999, 0, true),
    ('Расходный кассовый ордер', 'pay', 'BAL-CREDIT-001', 2119, '2119-11-28 10:00', credit, 'Тестовый аванс', 0, 300, false);
  select jsonb_agg(to_jsonb(d) order by d.id) into before_docs from public.docs d where d.rep_id in (r, credit);

  perform set_config('role', 'anon', true);
  begin
    perform public.check_supplier_balances('2119-11-28');
    report := report || '01 FAIL анонимный доступ разрешён'::text;
  exception when insufficient_privilege then report := report || '01 анонимный доступ закрыт ok'::text; end;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', emp, 'role', 'authenticated')::text, true);
  begin
    perform public.check_supplier_balances('2119-11-28');
    report := report || '02 FAIL сотрудник увидел финансовые остатки'::text;
  exception when insufficient_privilege then report := report || '02 сотрудник не видит финансовые остатки ok'::text; end;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  j := public.check_supplier_balances('2119-11-28');
  select value into v from jsonb_array_elements(j->'items') where value->>'id' = r::text;
  report := report || pg_temp.balance_chk('03 приходы минус РКО, возврат и встречные движения', (v->>'balance')::numeric::text, '-6900.00');
  report := report || pg_temp.balance_chk('04 удалённый и следующий день исключены', v->>'doc_count', '4');
  report := report || pg_temp.balance_chk('05 приходных накладных', v->>'in_count', '1');
  report := report || pg_temp.balance_chk('06 расходников', v->>'pay_count', '1');
  report := report || pg_temp.balance_chk('07 возвратов', v->>'return_count', '1');
  report := report || pg_temp.balance_chk('08 корректировки не потеряны', v->>'other_count', '1');
  report := report || pg_temp.balance_chk('09 дата взята из запроса', j->>'as_of', '2119-11-28');
  select value into v from jsonb_array_elements(j->'items') where value->>'id' = credit::text;
  report := report || pg_temp.balance_chk('10 положительный остаток не обрезан нулём', (v->>'balance')::numeric::text, '300.00');
  select value into v from jsonb_array_elements(j->'items') where value->>'id' = empty_rep::text;
  report := report || pg_temp.balance_chk('11 нет документов — отдельный признак', v->>'doc_count', '0');
  begin
    perform public.check_supplier_balances(null);
    report := report || '12 FAIL пустая дата принята'::text;
  exception when invalid_parameter_value then report := report || '12 пустая дата отклоняется ok'::text; end;
  begin
    perform public.check_supplier_balances('infinity');
    report := report || '13 FAIL бесконечная дата принята'::text;
  exception when invalid_parameter_value then report := report || '13 бесконечная дата отклоняется ok'::text; end;
  report := report || pg_temp.balance_chk('14 документы не изменились', (select (jsonb_agg(to_jsonb(d) order by d.id) = before_docs)::text
    from public.docs d where d.rep_id in (r, credit)), 'true');
  perform set_config('role', 'postgres', true);
  update public.staff set active = false where user_id = adm;
  perform set_config('role', 'authenticated', true);
  begin
    perform public.check_supplier_balances('2119-11-28');
    report := report || '15 FAIL отключённый администратор получил данные'::text;
  exception when insufficient_privilege then report := report || '15 отключённый администратор не получает данные ok'::text; end;
  raise exception E'РЕЗУЛЬТАТ\n%', array_to_string(report, E'\n');
end $test$;
