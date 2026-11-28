-- Инвентаризация бумажных долгов. Только решения оператора; документы и выплаты не меняются.
create table public.debt_checks (
  id uuid primary key,
  title text not null check (length(btrim(title)) between 1 and 120),
  as_of date not null check (isfinite(as_of)),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create table public.debt_check_suppliers (
  check_id uuid not null references public.debt_checks(id),
  rep_id uuid not null references public.reps(id),
  base_balance numeric not null,
  invoice_total numeric not null,
  source_hash text not null,
  residual_actual numeric(14,2),
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id),
  version bigint not null default 0,
  primary key (check_id, rep_id)
);
create table public.debt_check_items (
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null,
  rep_id uuid not null,
  source_doc_id uuid not null, -- снимок сохраняется даже после удаления импортированных документов
  invoice_no text,
  num text not null,
  doc_at timestamp not null,
  base_open numeric(14,2) not null check (base_open >= 0),
  invoice_amount numeric(14,2) not null,
  actual numeric(14,2) check (actual >= 0), -- null = ещё не проверено, в том числе без галочки
  missing_cash numeric(14,2) not null default 0 check (missing_cash >= 0),
  paid_on date,
  reason text check (length(reason) <= 1000),
  updated_by uuid references auth.users(id),
  updated_at timestamptz,
  version bigint not null default 0,
  foreign key (check_id, rep_id) references public.debt_check_suppliers(check_id, rep_id),
  unique (check_id, source_doc_id),
  check (missing_cash = 0 or (actual is not null and paid_on is not null and isfinite(paid_on))),
  check (actual is null or missing_cash <= greatest(base_open - actual, 0))
);
create index debt_items_supplier_idx on public.debt_check_items(check_id, rep_id, doc_at, id);
create table public.debt_check_events (
  id bigint generated always as identity primary key,
  check_id uuid not null references public.debt_checks(id),
  rep_id uuid not null references public.reps(id),
  item_id uuid references public.debt_check_items(id),
  actor uuid not null references auth.users(id),
  happened_at timestamptz not null default now(),
  action text not null,
  details jsonb not null
);
create index debt_events_check_idx on public.debt_check_events(check_id, happened_at);
alter table public.debt_checks enable row level security;
alter table public.debt_check_suppliers enable row level security;
alter table public.debt_check_items enable row level security;
alter table public.debt_check_events enable row level security;
create policy debt_checks_admin_read on public.debt_checks for select to authenticated using ((select private.is_admin()));
create policy debt_suppliers_admin_read on public.debt_check_suppliers for select to authenticated using ((select private.is_admin()));
create policy debt_items_admin_read on public.debt_check_items for select to authenticated using ((select private.is_admin()));
create policy debt_events_admin_read on public.debt_check_events for select to authenticated using ((select private.is_admin()));
revoke all on public.debt_checks, public.debt_check_suppliers, public.debt_check_items, public.debt_check_events from public, anon, authenticated;
grant select on public.debt_checks, public.debt_check_suppliers, public.debt_check_items, public.debt_check_events to authenticated;

create or replace function private.debt_source_hash(p_rep uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select md5(coalesce(string_agg(jsonb_build_array(d.id, d.kind, d.title, d.num, d.doc_at,
    d.rep_id, d.kontr, d.inc, d.dec, d.open_amount, d.deleted, d.in_no, d.basis_id)::text,
    '' order by d.id), '')) from public.docs d where d.rep_id = p_rep
$$;
revoke all on function private.debt_source_hash(uuid) from public, anon;
grant execute on function private.debt_source_hash(uuid) to authenticated;

create or replace function public.start_debt_check(p_id uuid, p_title text, p_as_of date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_existing public.debt_checks;
begin
  if auth.uid() is null or not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if p_id is null or p_as_of is null or not isfinite(p_as_of) or length(btrim(coalesce(p_title,''))) not between 1 and 120 then
    raise exception 'Укажите название и дату сверки' using errcode = '22023';
  end if;
  -- Один и тот же запрос после потери ответа не создаёт второй снимок.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select * into v_existing from public.debt_checks where id = p_id;
  if found then
    if v_existing.created_by = auth.uid() and v_existing.title = btrim(p_title) and v_existing.as_of = p_as_of then return p_id; end if;
    raise exception 'Эта сверка уже существует' using errcode = '40001';
  end if;
  lock table public.docs in share mode;
  if exists(select 1 from public.docs where not deleted and doc_at >= (p_as_of + 1)::timestamp) then
    raise exception 'Есть документы позднее даты сверки. Выберите дату последнего загруженного движения или позже.' using errcode = '22023';
  end if;
  if not exists(select 1 from public.docs where not deleted) then
    raise exception 'Сначала загрузите документы 1С' using errcode = '22023';
  end if;
  if exists(select 1 from public.docs where kind = 'in' and not deleted and open_amount is null) then
    raise exception 'Остатки накладных ещё не рассчитаны. Завершите загрузку документов 1С.' using errcode = '22023';
  end if;
  insert into public.debt_checks(id, title, as_of, created_by) values(p_id, btrim(p_title), p_as_of, auth.uid());
  insert into public.debt_check_suppliers(check_id, rep_id, base_balance, invoice_total, source_hash)
    select p_id, d.rep_id, coalesce(sum(d.dec - d.inc) filter(where not d.deleted),0),
      coalesce(sum(d.open_amount) filter(where d.kind='in' and not d.deleted),0), private.debt_source_hash(d.rep_id)
    from public.docs d group by d.rep_id having bool_or(not d.deleted);
  insert into public.debt_check_items(check_id, rep_id, source_doc_id, invoice_no, num, doc_at, base_open, invoice_amount)
    select p_id, d.rep_id, d.id, d.in_no, d.num, d.doc_at, d.open_amount, d.inc
    from public.docs d where d.kind='in' and not d.deleted;
  return p_id;
end $$;

create or replace function public.review_debt_item(p_item uuid, p_version bigint, p_actual numeric,
  p_cash numeric, p_paid_on date, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.debt_check_items; s public.debt_check_suppliers; v_date date;
begin
  if auth.uid() is null or not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  select * into v from public.debt_check_items where id=p_item;
  if not found then raise exception 'Накладная не найдена' using errcode='22023'; end if;
  select * into s from public.debt_check_suppliers where check_id=v.check_id and rep_id=v.rep_id for update;
  select * into v from public.debt_check_items where id=p_item for update;
  if p_version is null or v.version <> p_version then raise exception 'Накладная уже изменена. Откройте её заново.' using errcode='40001'; end if;
  if s.source_hash <> private.debt_source_hash(v.rep_id) then raise exception 'Документы 1С изменились. Начните новую сверку.' using errcode='40001'; end if;
  select as_of into v_date from public.debt_checks where id=v.check_id;
  if p_cash is null or p_cash::text in ('NaN','Infinity','-Infinity') or p_cash < 0 or p_cash <> round(p_cash,2)
     or (p_actual is not null and (p_actual::text in ('NaN','Infinity','-Infinity') or p_actual < 0 or p_actual <> round(p_actual,2)))
     or length(coalesce(p_reason,'')) > 1000 then raise exception 'Неверная сумма или комментарий' using errcode='22023'; end if;
  if p_actual is null and (p_cash <> 0 or p_paid_on is not null) then raise exception 'Непроверенная накладная не может содержать оплату' using errcode='22023'; end if;
  if p_actual is not null and p_cash > greatest(v.base_open-p_actual,0) then
    raise exception 'Пропущенный расходник превышает подтверждённое уменьшение долга' using errcode='22023'; end if;
  if p_cash > 0 and (p_paid_on is null or not isfinite(p_paid_on) or p_paid_on > v_date) then
    raise exception 'Укажите фактическую дату выдачи денег не позднее даты сверки' using errcode='22023'; end if;
  if p_actual is distinct from v.base_open and p_actual is not null and length(btrim(coalesce(p_reason,'')))=0 then
    raise exception 'Укажите причину изменения долга' using errcode='22023'; end if;
  update public.debt_check_items set actual=p_actual, missing_cash=p_cash,
    paid_on=case when p_cash>0 then p_paid_on end, reason=nullif(btrim(p_reason),''), updated_by=auth.uid(), updated_at=clock_timestamp(), version=version+1
    where id=p_item returning * into v;
  update public.debt_check_suppliers set confirmed_at=null, confirmed_by=null, version=version+1 where check_id=v.check_id and rep_id=v.rep_id;
  insert into public.debt_check_events(check_id, rep_id, item_id, actor, action, details)
    values(v.check_id,v.rep_id,v.id,auth.uid(),'review',jsonb_build_object('actual',v.actual::text,'cash',v.missing_cash::text,'paid_on',v.paid_on,'reason',v.reason,'version',v.version));
  return to_jsonb(v) || jsonb_build_object('actual',v.actual::text,'missing_cash',v.missing_cash::text,'base_open',v.base_open::text,'invoice_amount',v.invoice_amount::text);
end $$;

create or replace function public.confirm_debt_supplier(p_check uuid, p_rep uuid, p_version bigint,
  p_residual numeric, p_base_verified boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.debt_check_suppliers;
begin
  if auth.uid() is null or not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  select * into s from public.debt_check_suppliers where check_id=p_check and rep_id=p_rep for update;
  if not found then raise exception 'Поставщик не найден' using errcode='22023'; end if;
  if p_version is null or s.version<>p_version then raise exception 'Сверка уже изменена. Обновите список.' using errcode='40001'; end if;
  lock table public.docs in share mode;
  if s.source_hash<>private.debt_source_hash(p_rep) then raise exception 'Документы 1С изменились. Начните новую сверку.' using errcode='40001'; end if;
  if p_base_verified is distinct from true then raise exception 'Подтвердите остаток по базе 1С и проверку всех бумажных накладных' using errcode='22023'; end if;
  if p_residual is null or p_residual::text in ('NaN','Infinity','-Infinity') or p_residual<>round(p_residual,2) then
    raise exception 'Укажите фактический остаток вне накладных' using errcode='22023'; end if;
  if exists(select 1 from public.debt_check_items where check_id=p_check and rep_id=p_rep and base_open>0 and actual is null) then
    raise exception 'Остались непроверенные накладные. Отсутствие галочки не означает нулевой долг.' using errcode='22023'; end if;
  update public.debt_check_suppliers set residual_actual=p_residual, confirmed_at=clock_timestamp(), confirmed_by=auth.uid(), version=version+1
    where check_id=p_check and rep_id=p_rep;
  insert into public.debt_check_events(check_id,rep_id,actor,action,details) values(p_check,p_rep,auth.uid(),'confirm',jsonb_build_object('residual',p_residual::text,'version',s.version+1));
end $$;

create or replace function public.get_debt_check(p_check uuid default null, p_rep uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v jsonb;
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  if p_check is null then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v
      from (select * from public.debt_checks order by created_at desc limit 100) x;
    return jsonb_build_object('checks',v);
  end if;
  if not exists(select 1 from public.debt_checks where id=p_check) then raise exception 'Сверка не найдена' using errcode='22023'; end if;
  with totals as (
    select i.rep_id, count(*) filter(where i.base_open>0) as required,
      count(*) filter(where i.base_open>0 and i.actual is null) as unchecked,
      count(*) filter(where i.actual is not null) as reviewed,
      coalesce(sum(i.actual),0) as actual, coalesce(sum(i.missing_cash),0) as cash
    from public.debt_check_items i where i.check_id=p_check group by i.rep_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('rep_id',s.rep_id,'name',r.full_name,'company',r.company,'phone',r.phone,'ext_key',r.ext_key,
    'base',s.base_balance::text,'invoice_total',s.invoice_total::text,'residual_base',(s.base_balance+s.invoice_total)::text,
    'residual_actual',s.residual_actual::text,'required',coalesce(t.required,0),'unchecked',coalesce(t.unchecked,0),'reviewed',coalesce(t.reviewed,0),
    'actual_invoices',coalesce(t.actual,0)::text,'cash',coalesce(t.cash,0)::text,
    'actual_balance',case when s.confirmed_at is not null then (s.residual_actual-coalesce(t.actual,0))::text end,
    'adjustment',case when s.confirmed_at is not null then (s.residual_actual-coalesce(t.actual,0)-s.base_balance-coalesce(t.cash,0))::text end,
    'confirmed_at',s.confirmed_at,'version',s.version,'stale',s.source_hash<>private.debt_source_hash(s.rep_id)) order by r.full_name),'[]'::jsonb)
    into v from public.debt_check_suppliers s join public.reps r on r.id=s.rep_id left join totals t on t.rep_id=s.rep_id
    where s.check_id=p_check and (p_rep is null or s.rep_id=p_rep);
  return jsonb_build_object('check',(select to_jsonb(c) from public.debt_checks c where id=p_check),'suppliers',v,
    'items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('actual',i.actual::text,'missing_cash',i.missing_cash::text,
       'base_open',i.base_open::text,'invoice_amount',i.invoice_amount::text) order by i.base_open desc,i.doc_at,i.id)
      from public.debt_check_items i where i.check_id=p_check and p_rep is not null and i.rep_id=p_rep),'[]'::jsonb));
end $$;

create or replace function public.export_debt_check(p_check uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare j jsonb;
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  j:=public.get_debt_check(p_check,null);
  return j||jsonb_build_object('cash_items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'rep_id',i.rep_id,
    'invoice_no',i.invoice_no,'num',i.num,'doc_at',i.doc_at,'amount',i.missing_cash::text,'paid_on',i.paid_on,'reason',i.reason,'source_doc_id',i.source_doc_id)
    order by i.rep_id,i.paid_on,i.id) from public.debt_check_items i
    join public.debt_check_suppliers s on s.check_id=i.check_id and s.rep_id=i.rep_id
    where i.check_id=p_check and i.missing_cash>0 and s.confirmed_at is not null and s.source_hash=private.debt_source_hash(s.rep_id)),'[]'::jsonb));
end $$;
revoke all on function public.start_debt_check(uuid,text,date), public.review_debt_item(uuid,bigint,numeric,numeric,date,text),
  public.confirm_debt_supplier(uuid,uuid,bigint,numeric,boolean), public.get_debt_check(uuid,uuid), public.export_debt_check(uuid) from public,anon;
grant execute on function public.start_debt_check(uuid,text,date), public.review_debt_item(uuid,bigint,numeric,numeric,date,text),
  public.confirm_debt_supplier(uuid,uuid,bigint,numeric,boolean), public.get_debt_check(uuid,uuid), public.export_debt_check(uuid) to authenticated;
