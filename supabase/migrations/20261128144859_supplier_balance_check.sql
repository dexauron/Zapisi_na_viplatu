-- Сравнение контрольного файла с движениями одной SQL-командой, без постраничного смешения версий.
-- Ничего не пишет: остаток приложения = уменьшение долга минус увеличение долга.
create or replace function public.check_supplier_balances(p_as_of date) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v_items jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Сверка остатков — только для администратора' using errcode = '42501';
  end if;
  if p_as_of is null or not pg_catalog.isfinite(p_as_of) then
    raise exception 'Укажите дату остатков в файле' using errcode = '22023';
  end if;
  with totals as (
    select d.rep_id, count(*) as doc_count,
      count(*) filter (where d.kind = 'in') as in_count,
      count(*) filter (where d.kind = 'pay') as pay_count,
      count(*) filter (where d.kind = 'ret') as return_count,
      count(*) filter (where d.kind = 'other') as other_count,
      sum(d.inc) as increase, sum(d.dec) as decrease,
      sum(d.dec - d.inc) as balance, min(d.doc_at) as first_at, max(d.doc_at) as last_at
    from public.docs d
    where not d.deleted and d.doc_at < (p_as_of + 1)::timestamp
    group by d.rep_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'full_name', r.full_name,
    'company', r.company, 'ext_key', r.ext_key, 'phone', r.phone,
    'doc_count', coalesce(t.doc_count, 0), 'in_count', coalesce(t.in_count, 0),
    'pay_count', coalesce(t.pay_count, 0), 'return_count', coalesce(t.return_count, 0),
    'other_count', coalesce(t.other_count, 0),
    'increase', coalesce(t.increase, 0)::text, 'decrease', coalesce(t.decrease, 0)::text,
    'balance', coalesce(t.balance, 0)::text, 'first_at', t.first_at, 'last_at', t.last_at)
    order by r.id), '[]'::jsonb)
    into v_items
  from public.reps r left join totals t on t.rep_id = r.id;
  return jsonb_build_object('as_of', p_as_of, 'read_at', statement_timestamp(), 'items', v_items);
end $$;
revoke all on function public.check_supplier_balances(date) from public, anon;
grant execute on function public.check_supplier_balances(date) to authenticated;
comment on function public.check_supplier_balances(date) is
  'Остатки всех загруженных движений до конца даты, включая возвраты, авансы и корректировки. Только администратор; не меняет документы или выплаты. Совпадение требует одинаковой области учёта и полного набора исходных движений.';
