-- schemaHash: 59e80d2856d599ce36d499a4cf2b634ce9c644a55078709d71b2549dc62a7138
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create schema auth;
create table auth.users(id uuid primary key,instance_id uuid,aud text,role text,email text,created_at timestamptz,updated_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
grant usage on schema public,auth,extensions to anon,authenticated,service_role;
grant select on auth.users to authenticated;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;

-- 20261030090000_init.sql
-- Схема «Записи на выплату» (применена к проекту Supabase yxgbfvpxpbsoxnyokmce)
create extension if not exists pgcrypto with schema extensions;

create table public.admins (
  email text primary key check (email = lower(email))
);

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  ) and coalesce(((select auth.jwt()) ->> 'email_verified')::boolean, true)
$$;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

create table public.reps (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) > 0),
  phone text,
  access_token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  address text,
  created_at timestamptz not null default now()
);

create type public.payout_status as enum ('accrued', 'to_pay', 'paid');

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null references public.reps(id) on delete restrict,
  store_id uuid references public.stores(id) on delete restrict,
  payout_date date not null default current_date,
  amount numeric(12,2) not null check (amount > 0),
  status public.payout_status not null default 'accrued',
  basis text,
  comment text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index payouts_rep_date_idx on public.payouts (rep_id, payout_date desc);
create index payouts_store_idx on public.payouts (store_id);

create or replace function public.payouts_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    new.paid_at := coalesce(new.paid_at, now());
  elsif new.status <> 'paid' then
    new.paid_at := null;
  end if;
  return new;
end $$;
create trigger payouts_touch before insert or update on public.payouts
for each row execute function public.payouts_touch();

alter table public.admins enable row level security;
alter table public.reps enable row level security;
alter table public.stores enable row level security;
alter table public.payouts enable row level security;

create policy admins_self_read on public.admins for select to authenticated
  using (email = lower(coalesce((select auth.jwt()) ->> 'email', '')));
create policy reps_admin_all on public.reps for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy stores_admin_all on public.stores for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy payouts_admin_all on public.payouts for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Кабинет представителя: только по секретному токену, прямого доступа к таблицам нет
create or replace function public.get_rep_payouts(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select * into v_rep from public.reps where access_token = p_token and active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name),
    'payouts', coalesce((
      select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json)
  );
end $$;
revoke all on function public.get_rep_payouts(text) from public;
grant execute on function public.get_rep_payouts(text) to anon, authenticated;

insert into public.admins (email) values ('dexauron@gmail.com');


-- 20261030100000_staff_orders.sql
-- v2: сотрудники и роли, заказы, токены ТП в отдельной таблице, кабинет ТП (заказы + выплаты)
create type public.staff_role as enum ('admin', 'employee');
create table public.staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  login text not null unique,
  full_name text not null check (length(trim(full_name)) > 0),
  role public.staff_role not null default 'employee',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.staff enable row level security;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s
    where s.user_id = (select auth.uid()) and s.role = 'admin' and s.active)
$$;
create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s
    where s.user_id = (select auth.uid()) and s.active)
$$;
revoke all on function private.is_staff() from public, anon;
grant execute on function private.is_staff() to authenticated;

create policy staff_read on public.staff for select to authenticated using ((select private.is_staff()));

-- Первый вход владельца: email из admins получает профиль админа
create or replace function public.ensure_profile() returns json
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
begin
  if (select auth.uid()) is null then return null; end if;
  if not exists (select 1 from public.staff where user_id = (select auth.uid()))
     and exists (select 1 from public.admins where email = v_email) then
    insert into public.staff(user_id, login, full_name, role)
    values ((select auth.uid()), v_email, split_part(v_email, '@', 1), 'admin');
  end if;
  return (select row_to_json(s) from (select user_id, login, full_name, role, active
          from public.staff where user_id = (select auth.uid())) s);
end $$;
revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;

-- Представители: компания + токены в закрытой таблице (сотрудники их не видят)
alter table public.reps add column company text;
create table public.rep_access (
  rep_id uuid primary key references public.reps(id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex')
);
insert into public.rep_access(rep_id, token) select id, access_token from public.reps;
alter table public.reps drop column access_token;
alter table public.rep_access enable row level security;
create policy rep_access_admin on public.rep_access for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.rep_access_create() returns trigger
language plpgsql security definer set search_path = '' as $$
begin insert into public.rep_access(rep_id) values (new.id) on conflict do nothing; return new; end $$;
create trigger reps_access_create after insert on public.reps
for each row execute function private.rep_access_create();

drop policy reps_admin_all on public.reps;
create policy reps_read on public.reps for select to authenticated using ((select private.is_staff()));
create policy reps_insert on public.reps for insert to authenticated with check ((select private.is_staff()));
create policy reps_update on public.reps for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy reps_delete on public.reps for delete to authenticated using ((select private.is_admin()));

drop policy stores_admin_all on public.stores;
create policy stores_read on public.stores for select to authenticated using ((select private.is_staff()));
create policy stores_insert on public.stores for insert to authenticated with check ((select private.is_staff()));
create policy stores_update on public.stores for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy stores_delete on public.stores for delete to authenticated using ((select private.is_admin()));

-- Заказы
create type public.order_status as enum ('ordered', 'delivered', 'cancelled');
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null references public.reps(id) on delete restrict,
  store_id uuid references public.stores(id) on delete restrict,
  order_no text,
  order_date date not null default current_date,
  expected_date date,
  amount numeric(12,2) not null check (amount > 0),
  status public.order_status not null default 'ordered',
  delivered_at timestamptz,
  comment text,
  created_by uuid default auth.uid() references public.staff(user_id) on delete set null,
  updated_by uuid references public.staff(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expected_date is null or expected_date >= order_date)
);
create index orders_rep_date_idx on public.orders (rep_id, order_date desc);
create index orders_status_expected_idx on public.orders (status, expected_date);
create index orders_store_idx on public.orders (store_id);
create index orders_created_by_idx on public.orders (created_by);
create index orders_updated_by_idx on public.orders (updated_by);

create or replace function public.orders_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := (select auth.uid());
  end if;
  if new.status = 'delivered' and (tg_op = 'INSERT' or old.status is distinct from 'delivered') then
    new.delivered_at := coalesce(new.delivered_at, now());
  elsif new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  return new;
end $$;
create trigger orders_touch before insert or update on public.orders
for each row execute function public.orders_touch();

alter table public.orders enable row level security;
create policy orders_read on public.orders for select to authenticated using ((select private.is_staff()));
create policy orders_insert on public.orders for insert to authenticated
  with check ((select private.is_staff()) and created_by = (select auth.uid()));
create policy orders_update on public.orders for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));
create policy orders_delete on public.orders for delete to authenticated using ((select private.is_admin()));

-- Кабинет ТП: заказы + выплаты по токену
drop function public.get_rep_payouts(text);
create or replace function public.get_rep_data(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select r.* into v_rep from public.reps r join public.rep_access a on a.rep_id = r.id
   where a.token = p_token and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json)
  );
end $$;
revoke all on function public.get_rep_data(text) from public, authenticated;
grant execute on function public.get_rep_data(text) to anon;


-- 20261030120000_import_reps.sql
-- Загрузка справочника представителей из выгрузки 1С «Контрагенты» (.xls/.xlsx/.csv).
-- ext_key — имя контрагента из файла (нижний регистр), по нему строки сопоставляются при повторной загрузке.
alter table public.reps add column ext_key text unique;

create or replace function public.import_reps(p_rows jsonb, p_deactivate_missing boolean default false)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; v_key text; v_name text; v_company text; v_phone text; v_rep public.reps;
  n_added int := 0; n_updated int := 0; n_same int := 0; n_off int := 0; n_skipped int := 0;
  v_keys text[] := '{}';
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка справочника — только для администратора' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'В файле нет строк';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'Слишком много строк (больше 5000)';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    v_key := left(lower(btrim(r ->> 'key')), 300);
    v_name := left(btrim(r ->> 'full_name'), 200);
    v_company := nullif(left(btrim(r ->> 'company'), 200), '');
    v_phone := nullif(left(btrim(r ->> 'phone'), 200), '');
    if coalesce(v_key, '') = '' or coalesce(v_name, '') = '' or v_key = any(v_keys) then
      n_skipped := n_skipped + 1; continue;
    end if;
    v_keys := v_keys || v_key;

    select * into v_rep from public.reps where ext_key = v_key;
    if not found then
      -- представитель, добавленный вручную до первой загрузки, с тем же именем
      select * into v_rep from public.reps
       where ext_key is null
         and (lower(btrim(full_name)) = v_key or lower(btrim(coalesce(company || ' тп ', '') || full_name)) = v_key)
       limit 1;
    end if;

    if v_rep.id is null then
      insert into public.reps (full_name, company, phone, ext_key) values (v_name, v_company, v_phone, v_key);
      n_added := n_added + 1;
    elsif v_rep.full_name is distinct from v_name or v_rep.company is distinct from v_company
       or v_rep.phone is distinct from v_phone or v_rep.ext_key is distinct from v_key then
      update public.reps set full_name = v_name, company = v_company, phone = v_phone, ext_key = v_key where id = v_rep.id;
      n_updated := n_updated + 1;
    else
      n_same := n_same + 1;
    end if;
    v_rep := null;
  end loop;

  if p_deactivate_missing then
    update public.reps set active = false
     where ext_key is not null and active and not (ext_key = any(v_keys));
    get diagnostics n_off = row_count;
  end if;

  return json_build_object('added', n_added, 'updated', n_updated, 'same', n_same, 'deactivated', n_off, 'skipped', n_skipped);
end $$;
revoke all on function public.import_reps(jsonb, boolean) from public, anon;
grant execute on function public.import_reps(jsonb, boolean) to authenticated;


-- 20261030130000_shared_schedule.sql
-- Общая ссылка для всех торговых представителей: график невыплаченных записей на выплату.
create table private.shared_link (
  id int primary key default 1 check (id = 1),
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  created_at timestamptz not null default now()
);
insert into private.shared_link default values;

-- Админ: получить или заменить общую ссылку
create or replace function public.shared_link_token(p_reset boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if not (select private.is_admin()) then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  if p_reset then
    update private.shared_link set token = encode(extensions.gen_random_bytes(18), 'hex'), created_at = now() where id = 1;
  end if;
  select token into v from private.shared_link where id = 1;
  return v;
end $$;
revoke all on function public.shared_link_token(boolean) from public, anon;
grant execute on function public.shared_link_token(boolean) to authenticated;

-- По общей ссылке: только невыплаченные записи активных представителей, без телефонов и заказов
create or replace function public.get_payout_schedule(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or length(p_token) < 32
     or not exists (select 1 from private.shared_link where token = p_token) then
    return null;
  end if;
  return coalesce((select json_agg(json_build_object(
      'id', p.id, 'rep_id', r.id, 'rep', r.full_name, 'company', r.company, 'date', p.payout_date,
      'amount', p.amount, 'status', p.status, 'basis', p.basis, 'store', s.name)
      order by p.payout_date, r.full_name)
    from public.payouts p
    join public.reps r on r.id = p.rep_id and r.active
    left join public.stores s on s.id = p.store_id
    where p.status <> 'paid'), '[]'::json);
end $$;
revoke all on function public.get_payout_schedule(text) from public, authenticated;
grant execute on function public.get_payout_schedule(text) to anon;


-- 20261030140000_audit_log.sql
-- История изменений: кто, когда и что поменял в заказах, выплатах, представителях и магазинах.
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  entity text not null,            -- orders | payouts | reps | stores | import
  entity_id uuid,
  action text not null,            -- insert | update | delete | import
  rep_id uuid,                     -- для быстрого поиска истории представителя
  data jsonb,                      -- снимок строки (после изменения; для удаления — до)
  changes jsonb                    -- {поле: [было, стало]} для update
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_rep_idx on public.audit_log (rep_id, at desc);
alter table public.audit_log enable row level security;
-- админ видит всё; сотрудник — только историю заказов
create policy audit_read on public.audit_log for select to authenticated
  using ((select private.is_admin()) or (entity = 'orders' and (select private.is_staff())));

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_new jsonb; v_old jsonb; v_changes jsonb; v_rep uuid; k text;
  skip text[] := array['updated_at', 'updated_by', 'created_at', 'created_by', 'delivered_at', 'paid_at'];
begin
  -- массовая загрузка справочника пишет одну строку итога, а не сотни
  if current_setting('app.bulk_import', true) = '1' then return null; end if;
  v_new := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  if tg_op = 'UPDATE' then
    v_changes := '{}'::jsonb;
    for k in select jsonb_object_keys(v_new) loop
      if not (k = any(skip)) and v_new -> k is distinct from v_old -> k then
        v_changes := v_changes || jsonb_build_object(k, jsonb_build_array(v_old -> k, v_new -> k));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then return null; end if;
  end if;
  v_rep := (coalesce(v_new, v_old) ->> case when tg_table_name = 'reps' then 'id' else 'rep_id' end)::uuid;
  insert into public.audit_log (entity, entity_id, action, rep_id, data, changes)
  values (tg_table_name, ((coalesce(v_new, v_old)) ->> 'id')::uuid, lower(tg_op), v_rep, coalesce(v_new, v_old), v_changes);
  return null;
end $$;

create trigger orders_audit after insert or update or delete on public.orders for each row execute function private.audit();
create trigger payouts_audit after insert or update or delete on public.payouts for each row execute function private.audit();
create trigger reps_audit after insert or update or delete on public.reps for each row execute function private.audit();
create trigger stores_audit after insert or update or delete on public.stores for each row execute function private.audit();

-- Загрузка из 1С: без построчной истории, одна запись с итогом
create or replace function public.import_reps(p_rows jsonb, p_deactivate_missing boolean default false)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; v_key text; v_name text; v_company text; v_phone text; v_rep public.reps;
  n_added int := 0; n_updated int := 0; n_same int := 0; n_off int := 0; n_skipped int := 0;
  v_keys text[] := '{}'; v_res json;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка справочника — только для администратора' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'В файле нет строк';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'Слишком много строк (больше 5000)';
  end if;
  perform set_config('app.bulk_import', '1', true);

  for r in select value from jsonb_array_elements(p_rows) loop
    v_key := left(lower(btrim(r ->> 'key')), 300);
    v_name := left(btrim(r ->> 'full_name'), 200);
    v_company := nullif(left(btrim(r ->> 'company'), 200), '');
    v_phone := nullif(left(btrim(r ->> 'phone'), 200), '');
    if coalesce(v_key, '') = '' or coalesce(v_name, '') = '' or v_key = any(v_keys) then
      n_skipped := n_skipped + 1; continue;
    end if;
    v_keys := v_keys || v_key;

    select * into v_rep from public.reps where ext_key = v_key;
    if not found then
      select * into v_rep from public.reps
       where ext_key is null
         and (lower(btrim(full_name)) = v_key or lower(btrim(coalesce(company || ' тп ', '') || full_name)) = v_key)
       limit 1;
    end if;

    if v_rep.id is null then
      insert into public.reps (full_name, company, phone, ext_key) values (v_name, v_company, v_phone, v_key);
      n_added := n_added + 1;
    elsif v_rep.full_name is distinct from v_name or v_rep.company is distinct from v_company
       or v_rep.phone is distinct from v_phone or v_rep.ext_key is distinct from v_key then
      update public.reps set full_name = v_name, company = v_company, phone = v_phone, ext_key = v_key where id = v_rep.id;
      n_updated := n_updated + 1;
    else
      n_same := n_same + 1;
    end if;
    v_rep := null;
  end loop;

  if p_deactivate_missing then
    update public.reps set active = false
     where ext_key is not null and active and not (ext_key = any(v_keys));
    get diagnostics n_off = row_count;
  end if;

  perform set_config('app.bulk_import', '0', true);
  v_res := json_build_object('added', n_added, 'updated', n_updated, 'same', n_same, 'deactivated', n_off, 'skipped', n_skipped);
  insert into public.audit_log (entity, action, data) values ('import', 'import', v_res::jsonb);
  return v_res;
end $$;
revoke all on function public.import_reps(jsonb, boolean) from public, anon;
grant execute on function public.import_reps(jsonb, boolean) to authenticated;


-- 20261030150000_app_bootstrap.sql
-- Запуск приложения одним запросом вместо шести: профиль + все данные, которые пользователю разрешены.
-- SECURITY INVOKER: действуют обычные правила RLS (сотрудник не получит выплаты и токены ссылок).
create or replace function public.app_bootstrap() returns json
language plpgsql security invoker set search_path = '' as $$
declare v_me json;
begin
  v_me := public.ensure_profile();
  if v_me is null or not (v_me ->> 'active')::boolean then
    return json_build_object('me', v_me);
  end if;
  return json_build_object(
    'me', v_me,
    'reps', coalesce((select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'company', r.company, 'phone', r.phone,
              'active', r.active, 'ext_key', r.ext_key) order by r.full_name) from public.reps r), '[]'::json),
    'stores', coalesce((select json_agg(s order by s.name) from public.stores s), '[]'::json),
    'orders', coalesce((select json_agg(o order by o.order_date desc, o.created_at desc) from public.orders o), '[]'::json),
    'staff', coalesce((select json_agg(json_build_object('user_id', s.user_id, 'login', s.login, 'full_name', s.full_name,
              'role', s.role, 'active', s.active) order by s.full_name) from public.staff s), '[]'::json),
    'payouts', coalesce((select json_agg(p order by p.payout_date desc, p.created_at desc) from public.payouts p), '[]'::json),
    'access', coalesce((select json_agg(a) from public.rep_access a), '[]'::json)
  );
end $$;
revoke all on function public.app_bootstrap() from public, anon;
grant execute on function public.app_bootstrap() to authenticated;


-- 20261030160000_payout_invoice.sql
-- Выплаты: два статуса («Запись» = to_pay, «Оплачено» = paid) и номер накладной.
-- Значение enum 'accrued' остаётся (удалить значение enum нельзя), но больше не хранится:
-- триггер переводит его в 'to_pay' — старые клиенты и офлайн-очереди не получат ошибку.

alter table public.payouts add column invoice_no text
  check (invoice_no is null or length(invoice_no) between 1 and 64);
create index payouts_invoice_idx on public.payouts (invoice_no) where invoice_no is not null;

update public.payouts set status = 'to_pay' where status = 'accrued';
alter table public.payouts alter column status set default 'to_pay';

create or replace function public.payouts_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status = 'accrued' then new.status := 'to_pay'; end if;
  new.invoice_no := nullif(trim(new.invoice_no), '');
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    new.paid_at := coalesce(new.paid_at, now());
  elsif new.status <> 'paid' then
    new.paid_at := null;
  end if;
  return new;
end $$;

-- Кабинет ТП: + номер накладной
create or replace function public.get_rep_data(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select r.* into v_rep from public.reps r join public.rep_access a on a.rep_id = r.id
   where a.token = p_token and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json)
  );
end $$;
revoke all on function public.get_rep_data(text) from public, authenticated;
grant execute on function public.get_rep_data(text) to anon;

-- Общая ссылка: + номер накладной
create or replace function public.get_payout_schedule(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or length(p_token) < 32
     or not exists (select 1 from private.shared_link where token = p_token) then
    return null;
  end if;
  return coalesce((select json_agg(json_build_object(
      'id', p.id, 'rep_id', r.id, 'rep', r.full_name, 'company', r.company, 'date', p.payout_date,
      'amount', p.amount, 'status', p.status, 'invoice_no', p.invoice_no, 'basis', p.basis, 'store', s.name)
      order by p.payout_date, r.full_name)
    from public.payouts p
    join public.reps r on r.id = p.rep_id and r.active
    left join public.stores s on s.id = p.store_id
    where p.status <> 'paid'), '[]'::json);
end $$;
revoke all on function public.get_payout_schedule(text) from public, authenticated;
grant execute on function public.get_payout_schedule(text) to anon;


-- 20261031100000_docs_1c.sql
-- Документы из 1С: приходные накладные, оплаты (РКО), возвраты поставщику и прочие движения взаиморасчётов.
-- Правила:
--  * документ узнаётся по виду + номеру + году: повторная загрузка обновляет, а не копирует;
--  * изменения существующих документов пишутся в историю (было → стало), новые — одной строкой итога;
--  * документ, пропавший из 1С за загруженный период, помечается deleted, а не стирается;
--  * ручные решения (статус заказа, «Оплачено» у выплаты) загрузка не отменяет — только дополняет.

create table public.docs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 100),   -- вид документа, как в 1С
  kind text not null check (kind in ('in', 'pay', 'ret', 'other')), -- приход | оплата | возврат | прочее
  num text not null check (length(num) between 1 and 40),
  year smallint not null,
  doc_at timestamp not null,                    -- дата и время документа в 1С (местное время магазина)
  rep_id uuid not null references public.reps(id) on delete restrict,
  kontr text not null,                          -- контрагент, как записан в 1С
  inc numeric(14,2) not null default 0 check (inc >= 0),   -- увеличение долга магазина перед поставщиком
  dec numeric(14,2) not null default 0 check (dec >= 0),   -- уменьшение долга (оплата, возврат)
  retail numeric(14,2),                         -- сумма в розничных ценах (приходная)
  in_no text,                                   -- входящий номер накладной поставщика
  pay_due date,                                 -- «Дата оплаты» в приходной (отсрочка)
  basis_key text,                               -- «Документ основание»: вид|номер|год
  basis_id uuid references public.docs(id) on delete set null,
  article text,                                 -- статья ДДС: «Оплата Сразу», «Оплата Долга»…
  cash text,                                    -- касса: Наличка, Эквайринг
  comment text,
  open_amount numeric(14,2),                    -- приходная: сколько ещё не оплачено (считается после загрузки)
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (title, num, year)
);
create index docs_rep_at_idx on public.docs (rep_id, doc_at desc);
create index docs_basis_idx on public.docs (basis_id) where basis_id is not null;
create index docs_open_idx on public.docs (rep_id) where kind = 'in' and open_amount > 0 and not deleted;
alter table public.docs enable row level security;
create policy docs_admin_read on public.docs for select to authenticated using ((select private.is_admin()));

-- Связи с ручными записями
alter table public.payouts add column doc_id uuid references public.docs(id) on delete set null;
create index payouts_doc_idx on public.payouts (doc_id) where doc_id is not null;
alter table public.orders add column doc_id uuid references public.docs(id) on delete set null;
alter table public.orders add column actual_amount numeric(14,2);
create index orders_doc_idx on public.orders (doc_id) where doc_id is not null;

-- Связь заказа с накладной ставит только загрузка из 1С
create or replace function public.orders_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := (select auth.uid());
  end if;
  if current_setting('app.import_1c', true) is distinct from '1' then
    if tg_op = 'UPDATE' then new.doc_id := old.doc_id; new.actual_amount := old.actual_amount;
    else new.doc_id := null; new.actual_amount := null; end if;
  end if;
  if new.status = 'delivered' and (tg_op = 'INSERT' or old.status is distinct from 'delivered') then
    new.delivered_at := coalesce(new.delivered_at, now());
  elsif new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  return new;
end $$;

create or replace function public.docs_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger docs_touch before update on public.docs for each row execute function public.docs_touch();

-- История документов: только изменения и пометки «удалён» (новые документы — одной строкой итога загрузки)
create or replace function private.audit_docs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_new jsonb := to_jsonb(new); v_old jsonb := to_jsonb(old); v_changes jsonb := '{}'::jsonb; k text;
  skip text[] := array['updated_at', 'created_at', 'open_amount', 'basis_id'];
begin
  for k in select jsonb_object_keys(v_new) loop
    if not (k = any(skip)) and v_new -> k is distinct from v_old -> k then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_array(v_old -> k, v_new -> k));
    end if;
  end loop;
  if v_changes = '{}'::jsonb then return null; end if;
  insert into public.audit_log (entity, entity_id, action, rep_id, data, changes)
  values ('docs', new.id, 'update', new.rep_id, v_new - 'open_amount', v_changes);
  return null;
end $$;
create trigger docs_audit after update on public.docs for each row execute function private.audit_docs();

create or replace function private.doc_kind(p_title text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_title = 'Приходная накладная' then 'in'
    when p_title in ('Расходный кассовый ордер', 'Расход со счета', 'Платежное поручение исходящее') then 'pay'
    when p_title = 'Возврат поставщику' then 'ret'
    else 'other' end;
$$;

-- Отметки «документ был в этой загрузке» — для поиска удалённых в 1С
create table private.import_seen (
  import_id uuid not null,
  title text not null, num text not null, year smallint not null,
  at timestamptz not null default now(),
  primary key (import_id, title, num, year)
);

-- Одна пачка строк (до 3000). p_fields — какие поля даёт этот вид файла: остальные не трогаются.
create or replace function public.import_docs(p_import uuid, p_fields text[], p_rows jsonb)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  f_inc boolean := 'inc' = any(p_fields); f_dec boolean := 'dec' = any(p_fields);
  f_retail boolean := 'retail' = any(p_fields); f_in_no boolean := 'in_no' = any(p_fields);
  f_pay_due boolean := 'pay_due' = any(p_fields); f_basis boolean := 'basis' = any(p_fields);
  f_article boolean := 'article' = any(p_fields); f_cash boolean := 'cash' = any(p_fields);
  f_comment boolean := 'comment' = any(p_fields);
  n_rows int; n_add int := 0; n_upd int := 0; n_reps int := 0; n_skip int := 0;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка из 1С — только для администратора' using errcode = '42501';
  end if;
  if p_import is null then raise exception 'Нет номера загрузки'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Неверные данные'; end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 3000 then raise exception 'Слишком большая пачка (больше 3000 строк)'; end if;
  perform set_config('app.bulk_import', '1', true);

  create temp table if not exists _src (
    title text, num text, year smallint, at timestamp, kontr text, k text,
    inc numeric, dec numeric, retail numeric, in_no text, pay_due date, basis text, article text, cash text, comment text,
    rep_id uuid
  ) on commit drop;
  truncate pg_temp._src;
  insert into pg_temp._src (title, num, year, at, kontr, k, inc, dec, retail, in_no, pay_due, basis, article, cash, comment)
  select distinct on (x.title, x.num, extract(year from x.at))
         left(btrim(x.title), 100), left(btrim(x.num), 40), extract(year from x.at)::smallint, x.at,
         left(regexp_replace(btrim(x.kontr), '\s+', ' ', 'g'), 300),
         lower(left(regexp_replace(btrim(x.kontr), '\s+', ' ', 'g'), 300)),
         round(coalesce(x.inc, 0), 2), round(coalesce(x.dec, 0), 2), round(x.retail, 2),
         nullif(left(btrim(x.in_no), 60), ''), x.pay_due, nullif(left(btrim(x.basis), 200), ''),
         nullif(left(btrim(x.article), 100), ''), nullif(left(btrim(x.cash), 100), ''), nullif(left(btrim(x.comment), 500), '')
    from jsonb_to_recordset(p_rows) as x(title text, num text, at timestamp, kontr text, inc numeric, dec numeric, retail numeric,
         in_no text, pay_due date, basis text, article text, cash text, comment text)
   where coalesce(btrim(x.title), '') <> '' and coalesce(btrim(x.num), '') <> '' and x.at is not null
     and coalesce(btrim(x.kontr), '') <> '' and coalesce(x.inc, 0) >= 0 and coalesce(x.dec, 0) >= 0
   order by x.title, x.num, extract(year from x.at), x.at desc;
  n_skip := n_rows - (select count(*) from pg_temp._src);

  -- Представители: по имени контрагента из 1С; введённых вручную — подхватить; новых — добавить
  update public.reps r set ext_key = s.k
    from (select distinct k from pg_temp._src) s
   where r.id = (select r2.id from public.reps r2
                  where r2.ext_key is null
                    and (lower(btrim(r2.full_name)) = s.k or lower(btrim(coalesce(r2.company || ' тп ', '') || r2.full_name)) = s.k)
                  order by r2.created_at limit 1)
     and not exists (select 1 from public.reps x where x.ext_key = s.k);
  insert into public.reps (full_name, company, ext_key)
  select coalesce(substring(s.kontr from '^.*?\s+[Тт][Пп]\s+(.+)$'), s.kontr),
         nullif(substring(s.kontr from '^(.*?)\s+[Тт][Пп]\s+.+$'), ''), s.k
    from (select distinct on (k) k, kontr from pg_temp._src order by k) s
   where not exists (select 1 from public.reps r where r.ext_key = s.k)
  on conflict (ext_key) do nothing;
  get diagnostics n_reps = row_count;
  update pg_temp._src s set rep_id = r.id from public.reps r where r.ext_key = s.k;

  insert into private.import_seen (import_id, title, num, year)
  select p_import, title, num, year from pg_temp._src on conflict do nothing;

  -- Изменённые: только реально отличающиеся строки (без пустых обновлений)
  update public.docs d set
      doc_at = s.at, rep_id = s.rep_id, kontr = s.kontr,
      inc = case when f_inc then s.inc else d.inc end,
      dec = case when f_dec then s.dec else d.dec end,
      retail = case when f_retail then s.retail else d.retail end,
      in_no = case when f_in_no then s.in_no else d.in_no end,
      pay_due = case when f_pay_due then s.pay_due else d.pay_due end,
      basis_key = case when f_basis then s.basis else d.basis_key end,
      article = case when f_article then s.article else d.article end,
      cash = case when f_cash then s.cash else d.cash end,
      comment = case when f_comment then s.comment else d.comment end,
      deleted = false
    from pg_temp._src s
   where d.title = s.title and d.num = s.num and d.year = s.year
     and (d.doc_at is distinct from s.at or d.rep_id is distinct from s.rep_id or d.kontr is distinct from s.kontr or d.deleted
       or (f_inc and d.inc is distinct from s.inc) or (f_dec and d.dec is distinct from s.dec)
       or (f_retail and d.retail is distinct from s.retail) or (f_in_no and d.in_no is distinct from s.in_no)
       or (f_pay_due and d.pay_due is distinct from s.pay_due) or (f_basis and d.basis_key is distinct from s.basis)
       or (f_article and d.article is distinct from s.article) or (f_cash and d.cash is distinct from s.cash)
       or (f_comment and d.comment is distinct from s.comment));
  get diagnostics n_upd = row_count;

  insert into public.docs (title, kind, num, year, doc_at, rep_id, kontr, inc, dec, retail, in_no, pay_due, basis_key, article, cash, comment)
  select s.title, private.doc_kind(s.title), s.num, s.year, s.at, s.rep_id, s.kontr, s.inc, s.dec, s.retail,
         s.in_no, s.pay_due, s.basis, s.article, s.cash, s.comment
    from pg_temp._src s
   where s.rep_id is not null
     and not exists (select 1 from public.docs d where d.title = s.title and d.num = s.num and d.year = s.year);
  get diagnostics n_add = row_count;

  perform set_config('app.bulk_import', '0', true);
  return json_build_object('added', n_add, 'updated', n_upd, 'same', n_rows - n_skip - n_add - n_upd,
    'skipped', n_skip, 'reps_added', n_reps);
end $$;
revoke all on function public.import_docs(uuid, text[], jsonb) from public, anon;
grant execute on function public.import_docs(uuid, text[], jsonb) to authenticated;

-- Сколько не оплачено по каждой приходной: сначала оплаты и возвраты по основанию,
-- остаток оплат без основания — на самые старые накладные (как в 1С при оплате долга).
create or replace function private.recalc_open(p_reps uuid[])
returns void
language sql security definer set search_path = '' as $$
  with inv as (
    select d.id, d.rep_id, d.doc_at, d.inc from public.docs d
     where d.rep_id = any(p_reps) and d.kind = 'in' and not d.deleted
  ), lnk as (
    select p.basis_id as id, sum(p.dec) as s
      from public.docs p join inv on inv.id = p.basis_id
     where not p.deleted and p.kind <> 'in'
     group by p.basis_id
  ), rem as (
    select inv.id, inv.rep_id, inv.doc_at,
           greatest(inv.inc - coalesce(l.s, 0), 0) as rem, greatest(coalesce(l.s, 0) - inv.inc, 0) as over
      from inv left join lnk l using (id)
  ), unl as (   -- оплаты, возвраты и прочее без основания среди этих накладных
    select o.rep_id, sum(o.dec) - sum(o.inc) as s
      from public.docs o left join inv i on i.id = o.basis_id
     where o.rep_id = any(p_reps) and o.kind <> 'in' and not o.deleted and i.id is null
     group by o.rep_id
  ), pool as (
    select r.rep_id, coalesce(max(u.s), 0) + sum(r.over) as pool
      from rem r left join unl u using (rep_id) group by r.rep_id
  ), calc as (
    select rem.id,
           greatest(0, least(rem.rem, sum(rem.rem) over (partition by rem.rep_id order by rem.doc_at, rem.id) - pool.pool))::numeric(14,2) as open
      from rem join pool using (rep_id)
  )
  update public.docs d set open_amount = c.open from calc c
   where d.id = c.id and d.open_amount is distinct from c.open;
$$;

-- Завершение загрузки: удалённые в 1С и связи «оплата → накладная». Возвращает затронутых поставщиков —
-- сверку по ним клиент запускает пачками (reconcile), чтобы каждый запрос укладывался в лимит времени.
-- p_scopes: [{titles: [...], from: 'ГГГГ-ММ-ДД', to: 'ГГГГ-ММ-ДД', by_reps: bool}]
create or replace function public.finish_import(p_import uuid, p_scopes jsonb, p_files jsonb default '[]'::jsonb)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  sc jsonb; v_titles text[]; v_from date; v_to date; v_by_reps boolean;
  v_reps uuid[]; v_del_reps uuid[]; n_scope int; n_miss int; n_del int := 0; v_skipped text[] := '{}'; v_res jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка из 1С — только для администратора' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct d.rep_id), '{}') into v_reps
    from private.import_seen s join public.docs d on d.title = s.title and d.num = s.num and d.year = s.year
   where s.import_id = p_import;

  -- Пропавшие из 1С за загруженный период
  for sc in select value from jsonb_array_elements(coalesce(p_scopes, '[]'::jsonb)) loop
    select coalesce(array_agg(t), '{}') into v_titles from jsonb_array_elements_text(sc -> 'titles') t;
    v_from := (sc ->> 'from')::date; v_to := (sc ->> 'to')::date; v_by_reps := coalesce((sc ->> 'by_reps')::boolean, false);
    continue when v_from is null or v_to is null or cardinality(v_titles) = 0;
    select count(*), count(*) filter (where not exists (select 1 from private.import_seen s
             where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year))
      into n_scope, n_miss
      from public.docs d
     where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
       and (not v_by_reps or d.rep_id = any(v_reps));
    -- защита от неполного файла (выгрузка с отбором): не помечать массово
    if n_miss > 10 and n_miss > n_scope * 0.2 then
      v_skipped := v_skipped || (array_to_string(v_titles, ', ') || ': ' || n_miss);
      continue;
    end if;
    with del as (
      update public.docs d set deleted = true
       where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
         and (not v_by_reps or d.rep_id = any(v_reps))
         and not exists (select 1 from private.import_seen s
               where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year)
      returning d.rep_id)
    select count(*), coalesce(array_agg(distinct rep_id), '{}') into n_miss, v_del_reps from del;
    n_del := n_del + n_miss;
    v_reps := array(select distinct x from unnest(v_reps || v_del_reps) x);
  end loop;

  -- Основания оплат и возвратов
  update public.docs p set basis_id = i.id
    from public.docs i
   where p.rep_id = any(v_reps) and p.basis_key is not null
     and i.title = split_part(p.basis_key, '|', 1) and i.num = split_part(p.basis_key, '|', 2)
     and i.year = nullif(split_part(p.basis_key, '|', 3), '')::smallint
     and p.basis_id is distinct from i.id;

  delete from private.import_seen where import_id = p_import or at < now() - interval '1 day';
  v_res := jsonb_build_object('deleted', n_del, 'not_deleted', v_skipped);
  insert into public.audit_log (entity, action, data)
  values ('import', 'import', jsonb_build_object('kind', 'docs', 'files', p_files, 'reps', cardinality(v_reps)) || v_res);
  return v_res || jsonb_build_object('reps', to_jsonb(v_reps));
end $$;
revoke all on function public.finish_import(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.finish_import(uuid, jsonb, jsonb) to authenticated;

-- Сверка по поставщикам (до 200 за вызов): остатки по накладным, связи с записями и заказами
create or replace function public.reconcile(p_reps uuid[])
returns json
language plpgsql security definer set search_path = '' as $$
declare n_orders int := 0; n_link int := 0; n_link2 int := 0; n_paid int := 0; v_ord record; v_doc public.docs;
begin
  if not (select private.is_admin()) then
    raise exception 'Сверка 1С — только для администратора' using errcode = '42501';
  end if;
  if cardinality(p_reps) > 200 then raise exception 'Слишком много поставщиков за раз'; end if;

  perform private.recalc_open(p_reps);
  perform set_config('app.import_1c', '1', true);

  -- Записи на выплату ↔ приходные: по номеру накладной
  with cand as (
    select distinct on (p.id) p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted
     where p.rep_id = any(p_reps) and p.doc_id is null and p.invoice_no is not null
       and (lower(btrim(d.in_no)) = lower(btrim(p.invoice_no))
         or lower(d.num) = lower(btrim(p.invoice_no))
         or (length(regexp_replace(p.invoice_no, '\D', '', 'g')) >= 3
             and regexp_replace(d.num, '\D', '', 'g') like '%' || regexp_replace(p.invoice_no, '\D', '', 'g')))
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
     order by p.id, abs(extract(epoch from (d.doc_at - p.payout_date::timestamp)))
  )
  update public.payouts p set doc_id = c.did from cand c where p.id = c.pid;
  get diagnostics n_link = row_count;
  -- …иначе по точной сумме — только когда пара однозначна в обе стороны
  with pairs as (
    select p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted and d.inc = p.amount
       and d.doc_at::date between p.created_at::date - 60 and greatest(p.payout_date, p.created_at::date) + 1
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
     where p.rep_id = any(p_reps) and p.doc_id is null
  ), ok as (
    select pid, did from pairs
     where pid in (select pid from pairs group by pid having count(*) = 1)
       and did in (select did from pairs group by did having count(*) = 1)
  )
  update public.payouts p set doc_id = ok.did from ok where p.id = ok.pid;
  get diagnostics n_link2 = row_count;

  -- Запись не отмечена, а в 1С накладная оплачена полностью → «Оплачено» (дата — последняя оплата по накладной)
  update public.payouts p set status = 'paid',
         paid_at = coalesce((select max(x.doc_at) from public.docs x where x.basis_id = d.id and x.kind = 'pay' and not x.deleted)
                            at time zone 'Europe/Moscow', now())
    from public.docs d
   where p.doc_id = d.id and p.status <> 'paid' and not d.deleted and d.open_amount = 0 and p.rep_id = any(p_reps);
  get diagnostics n_paid = row_count;

  -- Заказы ↔ пришедшие накладные: ближайшая накладная того же поставщика не раньше даты заказа
  for v_ord in select * from public.orders
                where rep_id = any(p_reps) and doc_id is null and status in ('ordered', 'delivered')
                  and order_date >= current_date - 180
                order by order_date, created_at loop
    select d.* into v_doc from public.docs d
     where d.rep_id = v_ord.rep_id and d.kind = 'in' and not d.deleted
       and d.doc_at::date between v_ord.order_date and coalesce(v_ord.expected_date, v_ord.order_date) + 14
       and not exists (select 1 from public.orders x where x.doc_id = d.id)
     order by d.doc_at limit 1;
    continue when v_doc.id is null;
    update public.orders set doc_id = v_doc.id, actual_amount = v_doc.inc, status = 'delivered',
           delivered_at = case when status = 'delivered' then delivered_at else v_doc.doc_at at time zone 'Europe/Moscow' end
     where id = v_ord.id;
    n_orders := n_orders + 1; v_doc := null;
  end loop;
  update public.orders o set actual_amount = d.inc from public.docs d
   where o.doc_id = d.id and o.rep_id = any(p_reps) and o.actual_amount is distinct from d.inc;
  perform set_config('app.import_1c', '0', true);
  return json_build_object('orders', n_orders, 'payouts_linked', n_link + n_link2, 'payouts_paid', n_paid);
end $$;
revoke all on function public.reconcile(uuid[]) from public, anon;
grant execute on function public.reconcile(uuid[]) to authenticated;

-- Карточка поставщика: документы 1С, долг и вся история заказов и выплат (стартовая загрузка берёт только свежее)
create or replace function public.rep_history(p_rep uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.is_staff()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return json_build_object(
    'orders', coalesce((select json_agg(o order by o.order_date desc, o.created_at desc) from public.orders o where o.rep_id = p_rep), '[]'::json),
    'payouts', case when (select private.is_admin()) then
      coalesce((select json_agg(p order by p.payout_date desc, p.created_at desc) from public.payouts p where p.rep_id = p_rep), '[]'::json) end,
    'docs', case when (select private.is_admin()) then
      coalesce((select json_agg(json_build_object('id', d.id, 'title', d.title, 'kind', d.kind, 'num', d.num, 'at', d.doc_at,
        'inc', d.inc, 'dec', d.dec, 'retail', d.retail, 'in_no', d.in_no, 'pay_due', d.pay_due, 'basis_id', d.basis_id,
        'article', d.article, 'cash', d.cash, 'comment', d.comment, 'open', d.open_amount, 'deleted', d.deleted)
        order by d.doc_at desc) from public.docs d where d.rep_id = p_rep), '[]'::json) end,
    'debt', case when (select private.is_admin()) then
      (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = p_rep and not d.deleted) end
  );
end $$;
revoke all on function public.rep_history(uuid) from public, anon;
grant execute on function public.rep_history(uuid) to authenticated;

-- Неоплаченные накладные без записи на выплату (для «Сегодня» и сверки)
create or replace function public.unrecorded_invoices() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return coalesce((select json_agg(json_build_object('id', d.id, 'rep_id', d.rep_id, 'num', d.num, 'in_no', d.in_no, 'at', d.doc_at,
      'inc', d.inc, 'open', d.open_amount, 'pay_due', d.pay_due) order by d.doc_at)
    from public.docs d
   where d.kind = 'in' and not d.deleted and d.open_amount > 0
     and not exists (select 1 from public.payouts p where p.doc_id = d.id)), '[]'::json);
end $$;
revoke all on function public.unrecorded_invoices() from public, anon;
grant execute on function public.unrecorded_invoices() to authenticated;

-- Запуск приложения: только живое и свежее (открытые заказы и записи + последние 90 дней).
-- Старое приходит в карточке поставщика (rep_history) — запуск не тяжелеет с годами.
create or replace function public.app_bootstrap() returns json
language plpgsql security invoker set search_path = '' as $$
declare v_me json; v_admin boolean;
begin
  v_me := public.ensure_profile();
  if v_me is null or not (v_me ->> 'active')::boolean then
    return json_build_object('me', v_me);
  end if;
  v_admin := (select private.is_admin());
  return json_build_object(
    'me', v_me,
    'reps', coalesce((select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'company', r.company, 'phone', r.phone,
              'active', r.active, 'ext_key', r.ext_key) order by r.full_name) from public.reps r), '[]'::json),
    'stores', coalesce((select json_agg(s order by s.name) from public.stores s), '[]'::json),
    'orders', coalesce((select json_agg(o order by o.order_date desc, o.created_at desc) from public.orders o
              where o.status = 'ordered' or o.order_date >= current_date - 90 or o.updated_at >= now() - interval '90 days'), '[]'::json),
    'staff', coalesce((select json_agg(json_build_object('user_id', s.user_id, 'login', s.login, 'full_name', s.full_name,
              'role', s.role, 'active', s.active) order by s.full_name) from public.staff s), '[]'::json),
    'payouts', coalesce((select json_agg(p order by p.payout_date desc, p.created_at desc) from public.payouts p
              where p.status <> 'paid' or p.payout_date >= current_date - 90 or p.updated_at >= now() - interval '90 days'), '[]'::json),
    'access', coalesce((select json_agg(a) from public.rep_access a), '[]'::json),
    'unrec', case when v_admin then (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0))
              from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0
               and not exists (select 1 from public.payouts p where p.doc_id = d.id)) end,
    'db_mb', case when v_admin then (select round(pg_database_size(current_database()) / 1048576.0)) end
  );
end $$;
revoke all on function public.app_bootstrap() from public, anon;
grant execute on function public.app_bootstrap() to authenticated;

-- Кабинет ТП: + фактическая сумма заказа и его накладные/возвраты/оплаты за полгода и долг магазина
create or replace function public.get_rep_data(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select r.* into v_rep from public.reps r join public.rep_access a on a.rep_id = r.id
   where a.token = p_token and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'actual', o.actual_amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json),
    'docs', coalesce((select json_agg(json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'num', d.num, 'in_no', d.in_no,
        'at', d.doc_at, 'amount', d.inc + d.dec, 'open', d.open_amount) order by d.doc_at desc)
      from public.docs d where d.rep_id = v_rep.id and not d.deleted and d.kind in ('in', 'ret', 'pay')
       and d.doc_at >= now() - interval '180 days'), '[]'::json),
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = v_rep.id and not d.deleted)
  );
end $$;
revoke all on function public.get_rep_data(text) from public, authenticated;
grant execute on function public.get_rep_data(text) to anon;


-- 20261031110000_import_speed.sql
-- Загрузка 1С: завершение укладывается в лимит времени запроса.
-- Причина сбоя: сразу после пачек import_docs у private.import_seen и public.docs устаревшая статистика,
-- и finish_import выполнялся дольше 8 секунд (statement timeout роли authenticated). Теперь — analyze перед работой.

create or replace function public.finish_import(p_import uuid, p_scopes jsonb, p_files jsonb default '[]'::jsonb)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  sc jsonb; v_titles text[]; v_from date; v_to date; v_by_reps boolean;
  v_reps uuid[]; v_del_reps uuid[]; n_scope int; n_miss int; n_del int := 0; v_skipped text[] := '{}'; v_res jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка из 1С — только для администратора' using errcode = '42501';
  end if;
  -- свежая статистика: после пачек на десятки тысяч строк без неё планировщик выбирает перебор
  -- «каждый с каждым», и запрос не укладывается в 8 секунд
  analyze private.import_seen;
  analyze public.docs;
  select coalesce(array_agg(distinct d.rep_id), '{}') into v_reps
    from private.import_seen s join public.docs d on d.title = s.title and d.num = s.num and d.year = s.year
   where s.import_id = p_import;

  -- Пропавшие из 1С за загруженный период
  for sc in select value from jsonb_array_elements(coalesce(p_scopes, '[]'::jsonb)) loop
    select coalesce(array_agg(t), '{}') into v_titles from jsonb_array_elements_text(sc -> 'titles') t;
    v_from := (sc ->> 'from')::date; v_to := (sc ->> 'to')::date; v_by_reps := coalesce((sc ->> 'by_reps')::boolean, false);
    continue when v_from is null or v_to is null or cardinality(v_titles) = 0;
    select count(*), count(*) filter (where not exists (select 1 from private.import_seen s
             where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year))
      into n_scope, n_miss
      from public.docs d
     where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
       and (not v_by_reps or d.rep_id = any(v_reps));
    -- защита от неполного файла (выгрузка с отбором): не помечать массово
    if n_miss > 10 and n_miss > n_scope * 0.2 then
      v_skipped := v_skipped || (array_to_string(v_titles, ', ') || ': ' || n_miss);
      continue;
    end if;
    with del as (
      update public.docs d set deleted = true
       where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
         and (not v_by_reps or d.rep_id = any(v_reps))
         and not exists (select 1 from private.import_seen s
               where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year)
      returning d.rep_id)
    select count(*), coalesce(array_agg(distinct rep_id), '{}') into n_miss, v_del_reps from del;
    n_del := n_del + n_miss;
    v_reps := array(select distinct x from unnest(v_reps || v_del_reps) x);
  end loop;

  -- Основания оплат и возвратов
  update public.docs p set basis_id = i.id
    from public.docs i
   where p.rep_id = any(v_reps) and p.basis_key is not null
     and i.title = split_part(p.basis_key, '|', 1) and i.num = split_part(p.basis_key, '|', 2)
     and i.year = nullif(split_part(p.basis_key, '|', 3), '')::smallint
     and p.basis_id is distinct from i.id;

  delete from private.import_seen where import_id = p_import;
  delete from private.import_seen where at < now() - interval '1 day';   -- брошенные загрузки
  v_res := jsonb_build_object('deleted', n_del, 'not_deleted', v_skipped);
  insert into public.audit_log (entity, action, data)
  values ('import', 'import', jsonb_build_object('kind', 'docs', 'files', p_files, 'reps', cardinality(v_reps)) || v_res);
  return v_res || jsonb_build_object('reps', to_jsonb(v_reps));
end $$;
revoke all on function public.finish_import(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.finish_import(uuid, jsonb, jsonb) to authenticated;


-- 20261031120000_open_invoices.sql
-- Долг по накладным: все приходные, не закрытые расходниками (оплатами) в 1С, — с записью на выплату и без.
-- open_amount считает reconcile: оплаты по основанию — на свою накладную, остальное — на самые старые.

create or replace function public.open_invoices() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return coalesce((select json_agg(json_build_object('id', d.id, 'rep_id', d.rep_id, 'in_no', d.in_no, 'at', d.doc_at,
      'inc', d.inc, 'open', d.open_amount, 'pay_due', d.pay_due, 'rec', p.status) order by d.doc_at)
    from public.docs d
    left join lateral (select x.status from public.payouts x where x.doc_id = d.id limit 1) p on true
   where d.kind = 'in' and not d.deleted and d.open_amount > 0), '[]'::json);
end $$;
revoke all on function public.open_invoices() from public, anon;
grant execute on function public.open_invoices() to authenticated;

-- Запуск: + итог долга по накладным для «Сегодня»
create or replace function public.app_bootstrap() returns json
language plpgsql security invoker set search_path = '' as $$
declare v_me json; v_admin boolean;
begin
  v_me := public.ensure_profile();
  if v_me is null or not (v_me ->> 'active')::boolean then
    return json_build_object('me', v_me);
  end if;
  v_admin := (select private.is_admin());
  return json_build_object(
    'me', v_me,
    'reps', coalesce((select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'company', r.company, 'phone', r.phone,
              'active', r.active, 'ext_key', r.ext_key) order by r.full_name) from public.reps r), '[]'::json),
    'stores', coalesce((select json_agg(s order by s.name) from public.stores s), '[]'::json),
    'orders', coalesce((select json_agg(o order by o.order_date desc, o.created_at desc) from public.orders o
              where o.status = 'ordered' or o.order_date >= current_date - 90 or o.updated_at >= now() - interval '90 days'), '[]'::json),
    'staff', coalesce((select json_agg(json_build_object('user_id', s.user_id, 'login', s.login, 'full_name', s.full_name,
              'role', s.role, 'active', s.active) order by s.full_name) from public.staff s), '[]'::json),
    'payouts', coalesce((select json_agg(p order by p.payout_date desc, p.created_at desc) from public.payouts p
              where p.status <> 'paid' or p.payout_date >= current_date - 90 or p.updated_at >= now() - interval '90 days'), '[]'::json),
    'access', coalesce((select json_agg(a) from public.rep_access a), '[]'::json),
    'unrec', case when v_admin then (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0))
              from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0
               and not exists (select 1 from public.payouts p where p.doc_id = d.id)) end,
    'open1c', case when v_admin then (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0),
              'since', min(d.doc_at)::date)
              from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0) end,
    'db_mb', case when v_admin then (select round(pg_database_size(current_database()) / 1048576.0)) end
  );
end $$;
revoke all on function public.app_bootstrap() from public, anon;
grant execute on function public.app_bootstrap() to authenticated;


-- 20261031130000_find_invoices.sql
-- Поиск накладной по номеру: входящий номер поставщика (с начала) или номер 1С (полностью).
-- Возвращает и связанную запись на выплату — чтобы из поиска сразу записать или отметить «Оплачено».
create index if not exists docs_in_no_idx on public.docs (lower(in_no) text_pattern_ops) where kind = 'in' and in_no is not null;

create or replace function public.find_invoices(p_q text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_d text := ltrim(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '0');
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if v_q = '' or length(v_q) > 60 then return '[]'::json; end if;
  return coalesce((select json_agg(x order by x.rank, x.at desc) from (
    select d.id, d.rep_id, d.in_no, d.num, d.doc_at as at, d.inc, d.open_amount as open, p.id as pay_id, p.status as pay_status,
           case when lower(d.in_no) = v_q then 0 when lower(d.in_no) like v_q || '%' then 1
                when v_d <> '' and ltrim(regexp_replace(d.num, '\D', '', 'g'), '0') = v_d then 2 else 3 end as rank
      from public.docs d
      left join lateral (select x.id, x.status from public.payouts x where x.doc_id = d.id order by x.created_at limit 1) p on true
     where d.kind = 'in' and not d.deleted
       and (lower(d.in_no) like v_q || '%'
         -- номер 1С: только если набраны одни цифры (можно с «ПФ»), не короче 5 знаков, совпадение полное
         or (v_q ~ '^(пф)?[0-9]+$' and length(v_d) >= 5 and ltrim(regexp_replace(d.num, '\D', '', 'g'), '0') = v_d))
     order by rank, d.doc_at desc
     limit 40) x), '[]'::json);
end $$;
revoke all on function public.find_invoices(text) from public, anon;
grant execute on function public.find_invoices(text) to authenticated;


-- 20261031140000_receipt.sql
-- Представитель подтверждает получение денег («Получил») в своём кабинете по ссылке.
-- received_at ставит только confirm_receipt; при снятии оплаты отметка сбрасывается.
alter table public.payouts add column received_at timestamptz;

create or replace function public.payouts_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status = 'accrued' then new.status := 'to_pay'; end if;
  new.invoice_no := nullif(trim(new.invoice_no), '');
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    new.paid_at := coalesce(new.paid_at, now());
  elsif new.status <> 'paid' then
    new.paid_at := null;
  end if;
  -- «Получил» — только из кабинета представителя
  if current_setting('app.rep_confirm', true) is distinct from '1' then
    new.received_at := case when tg_op = 'UPDATE' then old.received_at end;
  end if;
  if new.status <> 'paid' then new.received_at := null; end if;
  return new;
end $$;

create or replace function public.confirm_receipt(p_token text, p_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_rep uuid; v_at timestamptz;
begin
  if p_token is null or length(p_token) < 32 or p_id is null then return null; end if;
  select a.rep_id into v_rep from public.rep_access a join public.reps r on r.id = a.rep_id
   where a.token = p_token and r.active;
  if v_rep is null then return null; end if;
  perform set_config('app.rep_confirm', '1', true);
  update public.payouts set received_at = coalesce(received_at, now())
   where id = p_id and rep_id = v_rep and status = 'paid'
  returning received_at into v_at;
  perform set_config('app.rep_confirm', '0', true);
  return v_at;
end $$;
revoke all on function public.confirm_receipt(text, uuid) from public, authenticated;
grant execute on function public.confirm_receipt(text, uuid) to anon;

-- Кабинет ТП: + «Получил»; документы всех видов (для акта сверки) с приходом и расходом отдельно
create or replace function public.get_rep_data(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select r.* into v_rep from public.reps r join public.rep_access a on a.rep_id = r.id
   where a.token = p_token and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'actual', o.actual_amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'received_at', p.received_at, 'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json),
    'docs', coalesce((select json_agg(json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'num', d.num, 'in_no', d.in_no,
        'at', d.doc_at, 'amount', d.inc + d.dec, 'inc', d.inc, 'dec', d.dec, 'open', d.open_amount) order by d.doc_at desc)
      from public.docs d where d.rep_id = v_rep.id and not d.deleted
       and d.doc_at >= now() - interval '180 days'), '[]'::json),
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = v_rep.id and not d.deleted)
  );
end $$;
revoke all on function public.get_rep_data(text) from public, authenticated;
grant execute on function public.get_rep_data(text) to anon;


-- 20261031150000_no_copies.sql
-- База без копий.
-- 1) История документов 1С: только настоящие изменения (было → стало) и короткая подпись документа, без снимка всей строки.
--    Первое заполнение пустого поля подробностями из другого файла (входящий №, основание, статья…) — не изменение.
-- 2) Сумма документа: из «Взаиморасчётов» главнее, чем из списка документов (там «Сумма документа прих.»
--    у части накладных отличается от суммы по договору) — список больше не перезаписывает её.
-- 3) Временные отметки загрузки (private.import_seen) — без журнала (unlogged); брошенные удаляются при следующей загрузке.

alter table public.docs add column money_src char(1) check (money_src in ('v', 'l'));
-- документы из первой загрузки «Взаиморасчётов» (до загрузки списков владельцем)
update public.docs set money_src = case when created_at < '2026-10-31 11:30:00+00' then 'v' else 'l' end;

create or replace function private.audit_docs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_new jsonb := to_jsonb(new); v_old jsonb := to_jsonb(old); v_changes jsonb := '{}'::jsonb; k text; v_real boolean := false;
  skip text[] := array['updated_at', 'created_at', 'open_amount', 'basis_id', 'money_src'];
begin
  for k in select jsonb_object_keys(v_new) loop
    if not (k = any(skip)) and v_new -> k is distinct from v_old -> k then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_array(v_old -> k, v_new -> k));
      -- заполнение пустого подробностями — не изменение; удаление/восстановление и суммы — изменение
      if (v_old -> k) is not null and (v_old -> k) <> 'null'::jsonb then v_real := true; end if;
    end if;
  end loop;
  if v_changes = '{}'::jsonb or not v_real then return null; end if;
  insert into public.audit_log (entity, entity_id, action, rep_id, data, changes)
  values ('docs', new.id, 'update', new.rep_id,
    jsonb_build_object('title', new.title, 'num', new.num, 'in_no', new.in_no, 'kontr', new.kontr, 'doc_at', new.doc_at), v_changes);
  return null;
end $$;

create or replace function public.import_docs(p_import uuid, p_fields text[], p_rows jsonb)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  f_inc boolean := 'inc' = any(p_fields); f_dec boolean := 'dec' = any(p_fields);
  f_retail boolean := 'retail' = any(p_fields); f_in_no boolean := 'in_no' = any(p_fields);
  f_pay_due boolean := 'pay_due' = any(p_fields); f_basis boolean := 'basis' = any(p_fields);
  f_article boolean := 'article' = any(p_fields); f_cash boolean := 'cash' = any(p_fields);
  f_comment boolean := 'comment' = any(p_fields);
  n_rows int; n_add int := 0; n_upd int := 0; n_reps int := 0; n_skip int := 0;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка из 1С — только для администратора' using errcode = '42501';
  end if;
  if p_import is null then raise exception 'Нет номера загрузки'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Неверные данные'; end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 3000 then raise exception 'Слишком большая пачка (больше 3000 строк)'; end if;
  perform set_config('app.bulk_import', '1', true);

  create temp table if not exists _src (
    title text, num text, year smallint, at timestamp, kontr text, k text,
    inc numeric, dec numeric, retail numeric, in_no text, pay_due date, basis text, article text, cash text, comment text,
    rep_id uuid, src char(1)
  ) on commit drop;   -- каждая пачка — своя транзакция: таблица всегда новая
  insert into pg_temp._src (title, num, year, at, kontr, k, inc, dec, retail, in_no, pay_due, basis, article, cash, comment, src)
  select distinct on (x.title, x.num, extract(year from x.at))
         left(btrim(x.title), 100), left(btrim(x.num), 40), extract(year from x.at)::smallint, x.at,
         left(regexp_replace(btrim(x.kontr), '\s+', ' ', 'g'), 300),
         lower(left(regexp_replace(btrim(x.kontr), '\s+', ' ', 'g'), 300)),
         round(coalesce(x.inc, 0), 2), round(coalesce(x.dec, 0), 2), round(x.retail, 2),
         nullif(left(btrim(x.in_no), 60), ''), x.pay_due, nullif(left(btrim(x.basis), 200), ''),
         nullif(left(btrim(x.article), 100), ''), nullif(left(btrim(x.cash), 100), ''), nullif(left(btrim(x.comment), 500), ''),
         case when x.src = 'v' then 'v' else 'l' end
    from jsonb_to_recordset(p_rows) as x(title text, num text, at timestamp, kontr text, inc numeric, dec numeric, retail numeric,
         in_no text, pay_due date, basis text, article text, cash text, comment text, src text)
   where coalesce(btrim(x.title), '') <> '' and coalesce(btrim(x.num), '') <> '' and x.at is not null
     and coalesce(btrim(x.kontr), '') <> '' and coalesce(x.inc, 0) >= 0 and coalesce(x.dec, 0) >= 0
   order by x.title, x.num, extract(year from x.at), x.at desc;
  n_skip := n_rows - (select count(*) from pg_temp._src);

  -- Представители: по имени контрагента из 1С; введённых вручную — подхватить; новых — добавить
  update public.reps r set ext_key = s.k
    from (select distinct k from pg_temp._src) s
   where r.id = (select r2.id from public.reps r2
                  where r2.ext_key is null
                    and (lower(btrim(r2.full_name)) = s.k or lower(btrim(coalesce(r2.company || ' тп ', '') || r2.full_name)) = s.k)
                  order by r2.created_at limit 1)
     and not exists (select 1 from public.reps x where x.ext_key = s.k);
  insert into public.reps (full_name, company, ext_key)
  select coalesce(substring(s.kontr from '^.*?\s+[Тт][Пп]\s+(.+)$'), s.kontr),
         nullif(substring(s.kontr from '^(.*?)\s+[Тт][Пп]\s+.+$'), ''), s.k
    from (select distinct on (k) k, kontr from pg_temp._src order by k) s
   where not exists (select 1 from public.reps r where r.ext_key = s.k)
  on conflict (ext_key) do nothing;
  get diagnostics n_reps = row_count;
  update pg_temp._src s set rep_id = r.id from public.reps r where r.ext_key = s.k;

  insert into private.import_seen (import_id, title, num, year)
  select p_import, title, num, year from pg_temp._src on conflict do nothing;

  -- Изменённые: только реально отличающиеся строки (без пустых обновлений)
  update public.docs d set
      doc_at = s.at, rep_id = s.rep_id, kontr = s.kontr,
      inc = case when f_inc and (s.src = 'v' or d.money_src is distinct from 'v') then s.inc else d.inc end,
      dec = case when f_dec and (s.src = 'v' or d.money_src is distinct from 'v') then s.dec else d.dec end,
      money_src = case when f_inc and s.src = 'v' then 'v' else coalesce(d.money_src, s.src) end,
      retail = case when f_retail then s.retail else d.retail end,
      in_no = case when f_in_no then s.in_no else d.in_no end,
      pay_due = case when f_pay_due then s.pay_due else d.pay_due end,
      basis_key = case when f_basis then s.basis else d.basis_key end,
      article = case when f_article then s.article else d.article end,
      cash = case when f_cash then s.cash else d.cash end,
      comment = case when f_comment then s.comment else d.comment end,
      deleted = false
    from pg_temp._src s
   where d.title = s.title and d.num = s.num and d.year = s.year
     and (d.doc_at is distinct from s.at or d.rep_id is distinct from s.rep_id or d.kontr is distinct from s.kontr or d.deleted
       or (f_inc and (s.src = 'v' or d.money_src is distinct from 'v') and d.inc is distinct from s.inc)
       or (f_dec and (s.src = 'v' or d.money_src is distinct from 'v') and d.dec is distinct from s.dec)
       or (f_inc and s.src = 'v' and d.money_src is distinct from 'v')
       or (f_retail and d.retail is distinct from s.retail) or (f_in_no and d.in_no is distinct from s.in_no)
       or (f_pay_due and d.pay_due is distinct from s.pay_due) or (f_basis and d.basis_key is distinct from s.basis)
       or (f_article and d.article is distinct from s.article) or (f_cash and d.cash is distinct from s.cash)
       or (f_comment and d.comment is distinct from s.comment));
  get diagnostics n_upd = row_count;

  insert into public.docs (title, kind, num, year, doc_at, rep_id, kontr, inc, dec, retail, in_no, pay_due, basis_key, article, cash, comment, money_src)
  select s.title, private.doc_kind(s.title), s.num, s.year, s.at, s.rep_id, s.kontr, s.inc, s.dec, s.retail,
         s.in_no, s.pay_due, s.basis, s.article, s.cash, s.comment, s.src
    from pg_temp._src s
   where s.rep_id is not null
     and not exists (select 1 from public.docs d where d.title = s.title and d.num = s.num and d.year = s.year);
  get diagnostics n_add = row_count;

  perform set_config('app.bulk_import', '0', true);
  return json_build_object('added', n_add, 'updated', n_upd, 'same', n_rows - n_skip - n_add - n_upd,
    'skipped', n_skip, 'reps_added', n_reps);
end $$;
revoke all on function public.import_docs(uuid, text[], jsonb) from public, anon;
grant execute on function public.import_docs(uuid, text[], jsonb) to authenticated;

-- Исправить суммы, которые список перезаписал поверх «Взаиморасчётов» (берём «было» из истории)
update public.docs d set inc = (a.changes -> 'inc' ->> 0)::numeric
  from (select distinct on (entity_id) entity_id, changes from public.audit_log
         where entity = 'docs' and action = 'update' and changes ? 'inc' and at >= '2026-10-31 11:30:00+00'
         order by entity_id, at) a
 where d.id = a.entity_id and d.money_src = 'v' and (a.changes -> 'inc' ->> 0) is not null;

-- Старые записи истории: без снимка строки; записи-заполнения помечаются 'fill' и в истории не показываются
update public.audit_log a
   set data = jsonb_build_object('title', a.data ->> 'title', 'num', a.data ->> 'num', 'in_no', a.data ->> 'in_no',
                                 'kontr', a.data ->> 'kontr', 'doc_at', a.data ->> 'doc_at')
 where a.entity = 'docs' and a.action = 'update' and a.data ? 'inc';

update public.audit_log a set action = 'fill'
 where a.entity = 'docs' and a.action = 'update'
   and not exists (select 1 from jsonb_each(a.changes) e(k, v) where (v -> 0) <> 'null'::jsonb);

-- Остатки по накладным после исправления сумм
select private.recalc_open(array(select id from public.reps));

-- Временные отметки загрузки: без журнала
alter table private.import_seen set unlogged;


-- 20261031160000_rep_accounts.sql
-- Учётные записи представителей (логин и пароль) — по желанию администратора, вместо или вместе с личной ссылкой.
-- Представитель видит только своё: заказы, записи на выплату, накладные, оплаты и возвраты 1С, долг, «Получил».
-- В таблицы напрямую он не ходит: политики пускают только сотрудников, а данные отдаёт my_rep_data().
-- Учётки создаёт и меняет только функция staff-admin (ключ сервиса), браузер админа их только читает.

create table public.rep_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  rep_id uuid not null unique references public.reps(id) on delete cascade,
  login text not null unique check (login ~ '^[a-z0-9._-]{3,32}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.rep_users enable row level security;
create policy rep_users_admin_read on public.rep_users for select to authenticated using ((select private.is_admin()));
revoke all on public.rep_users from anon, authenticated;
grant select on public.rep_users to authenticated;

-- Данные кабинета — одна функция для ссылки и для учётки
create or replace function private.rep_data(p_rep uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  select r.* into v_rep from public.reps r where r.id = p_rep and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'actual', o.actual_amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'received_at', p.received_at, 'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json),
    'docs', coalesce((select json_agg(json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'num', d.num, 'in_no', d.in_no,
        'at', d.doc_at, 'amount', d.inc + d.dec, 'inc', d.inc, 'dec', d.dec, 'open', d.open_amount) order by d.doc_at desc)
      from public.docs d where d.rep_id = v_rep.id and not d.deleted
       and d.doc_at >= now() - interval '180 days'), '[]'::json),
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = v_rep.id and not d.deleted)
  );
end $$;
revoke all on function private.rep_data(uuid) from public, anon, authenticated;

create or replace function private.rep_confirm(p_rep uuid, p_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz;
begin
  if p_rep is null or p_id is null then return null; end if;
  perform set_config('app.rep_confirm', '1', true);
  update public.payouts set received_at = coalesce(received_at, now())
   where id = p_id and rep_id = p_rep and status = 'paid'
  returning received_at into v_at;
  perform set_config('app.rep_confirm', '0', true);
  return v_at;
end $$;
revoke all on function private.rep_confirm(uuid, uuid) from public, anon, authenticated;

-- По ссылке (как раньше)
create or replace function public.get_rep_data(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep uuid;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select a.rep_id into v_rep from public.rep_access a where a.token = p_token;
  return private.rep_data(v_rep);
end $$;
revoke all on function public.get_rep_data(text) from public, authenticated;
grant execute on function public.get_rep_data(text) to anon;

create or replace function public.confirm_receipt(p_token text, p_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_rep uuid;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select a.rep_id into v_rep from public.rep_access a join public.reps r on r.id = a.rep_id
   where a.token = p_token and r.active;
  return private.rep_confirm(v_rep, p_id);
end $$;
revoke all on function public.confirm_receipt(text, uuid) from public, authenticated;
grant execute on function public.confirm_receipt(text, uuid) to anon;

-- По логину и паролю: представитель определяется только по своей учётке
create or replace function private.my_rep() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.rep_id from public.rep_users u join public.reps r on r.id = u.rep_id
   where u.user_id = (select auth.uid()) and u.active and r.active
$$;
revoke all on function private.my_rep() from public, anon, authenticated;

create or replace function public.my_rep_data() returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep uuid := private.my_rep();
begin
  if v_rep is null then return null; end if;
  return (private.rep_data(v_rep)::jsonb || jsonb_build_object('login',
    (select u.login from public.rep_users u where u.user_id = (select auth.uid()))))::json;
end $$;
revoke all on function public.my_rep_data() from public, anon;
grant execute on function public.my_rep_data() to authenticated;

create or replace function public.my_confirm_receipt(p_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  return private.rep_confirm(private.my_rep(), p_id);
end $$;
revoke all on function public.my_confirm_receipt(uuid) from public, anon;
grant execute on function public.my_confirm_receipt(uuid) to authenticated;

-- Админу — список учёток в общих данных
create or replace function public.app_bootstrap() returns json
language plpgsql security invoker set search_path = '' as $$
declare v_me json; v_admin boolean;
begin
  v_me := public.ensure_profile();
  if v_me is null or not (v_me ->> 'active')::boolean then
    return json_build_object('me', v_me);
  end if;
  v_admin := (select private.is_admin());
  return json_build_object(
    'me', v_me,
    'reps', coalesce((select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'company', r.company, 'phone', r.phone,
              'active', r.active, 'ext_key', r.ext_key) order by r.full_name) from public.reps r), '[]'::json),
    'stores', coalesce((select json_agg(s order by s.name) from public.stores s), '[]'::json),
    'orders', coalesce((select json_agg(o order by o.order_date desc, o.created_at desc) from public.orders o
              where o.status = 'ordered' or o.order_date >= current_date - 90 or o.updated_at >= now() - interval '90 days'), '[]'::json),
    'staff', coalesce((select json_agg(json_build_object('user_id', s.user_id, 'login', s.login, 'full_name', s.full_name,
              'role', s.role, 'active', s.active) order by s.full_name) from public.staff s), '[]'::json),
    'payouts', coalesce((select json_agg(p order by p.payout_date desc, p.created_at desc) from public.payouts p
              where p.status <> 'paid' or p.payout_date >= current_date - 90 or p.updated_at >= now() - interval '90 days'), '[]'::json),
    'access', coalesce((select json_agg(a) from public.rep_access a), '[]'::json),
    'rep_users', case when v_admin then coalesce((select json_agg(json_build_object('rep_id', u.rep_id, 'user_id', u.user_id,
              'login', u.login, 'active', u.active)) from public.rep_users u), '[]'::json) end,
    'unrec', case when v_admin then (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0))
              from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0
               and not exists (select 1 from public.payouts p where p.doc_id = d.id)) end,
    'open1c', case when v_admin then (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0),
              'since', min(d.doc_at)::date)
              from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0) end,
    'db_mb', case when v_admin then (select round(pg_database_size(current_database()) / 1048576.0)) end
  );
end $$;
revoke all on function public.app_bootstrap() from public, anon;
grant execute on function public.app_bootstrap() to authenticated;


-- 20261031170000_purge_docs.sql
-- Удаление загруженных документов 1С: период + виды (приходы, расходники/оплаты, возвраты, прочее).
-- Документы стираются полностью (без копий). Ручные записи на выплату и заказы остаются —
-- снимается только их связь с удалёнными документами. Повторная загрузка файла вернёт документы.
-- Пачками (до 5000 за вызов): укладывается в лимит 8 с; после — reconcile по затронутым поставщикам.

create or replace function public.docs_stats(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Только для администратора' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then return '{}'::json; end if;
  return coalesce((select json_object_agg(x.kind, json_build_object('n', x.n, 'sum', x.s, 'reps', x.r)) from (
      select d.kind, count(*) n, sum(d.inc + d.dec) s, count(distinct d.rep_id) r from public.docs d
       where d.doc_at >= p_from and d.doc_at < p_to + 1 group by d.kind) x), '{}'::json);
end $$;
revoke all on function public.docs_stats(date, date) from public, anon;
grant execute on function public.docs_stats(date, date) to authenticated;

create or replace function public.delete_docs(p_from date, p_to date, p_kinds text[],
  p_done int default 0, p_done_sum numeric default 0)
returns json
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_reps uuid[]; n int := 0; v_sum numeric := 0; v_more boolean;
begin
  if not (select private.is_admin()) then
    raise exception 'Удаление документов 1С — только для администратора' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Укажите период'; end if;
  if coalesce(cardinality(p_kinds), 0) = 0 or not (p_kinds <@ array['in', 'pay', 'ret', 'other']) then
    raise exception 'Отметьте, какие документы удалить';
  end if;

  select array_agg(x.id), array_agg(distinct x.rep_id), coalesce(sum(x.inc + x.dec), 0)
    into v_ids, v_reps, v_sum
    from (select d.id, d.rep_id, d.inc, d.dec from public.docs d
           where d.kind = any(p_kinds) and d.doc_at >= p_from and d.doc_at < p_to + 1
           order by d.doc_at limit 5000) x;
  if v_ids is null then
    return json_build_object('deleted', 0, 'sum', 0, 'reps', '[]'::json, 'more', false);
  end if;

  -- связи ручных записей и заказов с удаляемыми документами снимаются, сами записи остаются;
  -- это следствие удаления, а не правка — в историю идёт одна строка итога
  perform set_config('app.import_1c', '1', true);
  perform set_config('app.bulk_import', '1', true);
  update public.orders set doc_id = null, actual_amount = null where doc_id = any(v_ids);
  update public.payouts set doc_id = null where doc_id = any(v_ids);
  delete from public.docs where id = any(v_ids);
  get diagnostics n = row_count;
  perform set_config('app.bulk_import', '0', true);
  perform set_config('app.import_1c', '0', true);

  v_more := exists (select 1 from public.docs d
                     where d.kind = any(p_kinds) and d.doc_at >= p_from and d.doc_at < p_to + 1);
  if not v_more then
    insert into public.audit_log (entity, action, data)
    values ('docs', 'purge', jsonb_build_object('from', p_from, 'to', p_to, 'kinds', to_jsonb(p_kinds),
            'n', coalesce(p_done, 0) + n, 'sum', coalesce(p_done_sum, 0) + v_sum));
  end if;
  return json_build_object('deleted', n, 'sum', v_sum, 'reps', to_json(v_reps), 'more', v_more);
end $$;
revoke all on function public.delete_docs(date, date, text[], int, numeric) from public, anon;
grant execute on function public.delete_docs(date, date, text[], int, numeric) to authenticated;


-- 20261105100000_summary.sql
-- «Сводка» для администратора: долг по 1С и его возраст, приход/оплаты/возвраты по месяцам, кто больше всего ждёт денег.
-- Плюс название магазина в кабинете представителя (если магазин один).

create or replace function public.summary_stats() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Сводка — только для администратора' using errcode = '42501';
  end if;
  return json_build_object(
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where not d.deleted),
    'open', (select json_build_object('n', count(*), 'sum', coalesce(sum(d.open_amount), 0))
               from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0),
    -- возраст неоплаченных накладных по дате накладной: до 30, 31–60, 61–90, больше 90 дней
    'aging', (select coalesce(json_object_agg(x.b, json_build_object('n', x.n, 'sum', x.s)), '{}'::json) from (
        select case when a <= 30 then 'a' when a <= 60 then 'b' when a <= 90 then 'c' else 'd' end b, count(*) n, sum(open_amount) s
          from (select (current_date - d.doc_at::date) a, d.open_amount from public.docs d
                 where d.kind = 'in' and not d.deleted and d.open_amount > 0) y
         group by 1) x),
    'months', (select coalesce(json_agg(json_build_object('m', x.m, 'in', x.i, 'pay', x.p, 'ret', x.r) order by x.m), '[]'::json) from (
        select to_char(date_trunc('month', d.doc_at), 'YYYY-MM') m,
               coalesce(sum(d.inc) filter (where d.kind = 'in'), 0) i,
               coalesce(sum(d.dec) filter (where d.kind = 'pay'), 0) p,
               coalesce(sum(d.dec) filter (where d.kind = 'ret'), 0) r
          from public.docs d
         where not d.deleted and d.doc_at >= date_trunc('month', current_date) - interval '11 months'
         group by 1) x),
    'top', (select coalesce(json_agg(json_build_object('rep_id', x.rep_id, 'sum', x.s, 'n', x.n, 'since', x.since) order by x.s desc), '[]'::json) from (
        select d.rep_id, sum(d.open_amount) s, count(*) n, min(d.doc_at)::date since
          from public.docs d where d.kind = 'in' and not d.deleted and d.open_amount > 0
         group by d.rep_id order by 2 desc limit 10) x)
  );
end $$;
revoke all on function public.summary_stats() from public, anon;
grant execute on function public.summary_stats() to authenticated;

-- Кабинет ТП: + название магазина (когда магазин один)
create or replace function private.rep_data(p_rep uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  select r.* into v_rep from public.reps r where r.id = p_rep and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'shop', (select case when count(*) = 1 then max(s.name) end from public.stores s),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'actual', o.actual_amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'received_at', p.received_at, 'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json),
    'docs', coalesce((select json_agg(json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'num', d.num, 'in_no', d.in_no,
        'at', d.doc_at, 'amount', d.inc + d.dec, 'inc', d.inc, 'dec', d.dec, 'open', d.open_amount) order by d.doc_at desc)
      from public.docs d where d.rep_id = v_rep.id and not d.deleted
       and d.doc_at >= now() - interval '180 days'), '[]'::json),
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = v_rep.id and not d.deleted)
  );
end $$;
revoke all on function private.rep_data(uuid) from public, anon, authenticated;


-- 20261116074108_audit_import_and_payout_links.sql
-- Проверяем новые связи. Исторические дубли остаются доступными для ручной сверки.
create or replace function private.check_payout_doc() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  doc public.docs;
begin
  if new.doc_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.doc_id is not distinct from old.doc_id
    and new.rep_id is not distinct from old.rep_id then return new; end if;
  select * into doc from public.docs where id = new.doc_id for no key update;
  if not found or doc.rep_id <> new.rep_id or doc.kind <> 'in' or doc.deleted then
    raise exception 'Выберите действующую приходную накладную этого поставщика' using errcode = '23514';
  end if;
  if exists (select 1 from public.payouts p where p.doc_id = new.doc_id and p.id <> new.id) then
    raise exception 'По этой накладной уже есть запись на выплату' using errcode = '23505';
  end if;
  return new;
end $$;
revoke all on function private.check_payout_doc() from public, anon, authenticated;
create trigger payouts_check_doc before insert or update of doc_id, rep_id on public.payouts
  for each row execute function private.check_payout_doc();

create or replace function public.finish_import(p_import uuid, p_scopes jsonb, p_files jsonb default '[]'::jsonb)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  sc jsonb; v_titles text[]; v_from date; v_to date; v_by_reps boolean;
  v_reps uuid[]; v_scope_reps uuid[]; v_del_reps uuid[]; n_scope int; n_miss int; n_del int := 0; v_skipped text[] := '{}'; v_res jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Загрузка из 1С — только для администратора' using errcode = '42501';
  end if;
  -- Повтор завершённого или пустого импорта не меняет документы и историю.
  perform pg_advisory_xact_lock(hashtextextended(p_import::text, 0));
  if not exists (select 1 from private.import_seen where import_id = p_import) then
    return jsonb_build_object('deleted', 0, 'not_deleted', '[]'::jsonb, 'reps', '[]'::jsonb);
  end if;
  -- свежая статистика: после пачек на десятки тысяч строк без неё планировщик выбирает перебор
  -- «каждый с каждым», и запрос не укладывается в 8 секунд
  analyze private.import_seen;
  analyze public.docs;
  select coalesce(array_agg(distinct d.rep_id), '{}') into v_reps
    from private.import_seen s join public.docs d on d.title = s.title and d.num = s.num and d.year = s.year
   where s.import_id = p_import;
  v_scope_reps := v_reps;

  -- Пропавшие из 1С за загруженный период
  for sc in select value from jsonb_array_elements(coalesce(p_scopes, '[]'::jsonb)) loop
    select coalesce(array_agg(t), '{}') into v_titles from jsonb_array_elements_text(sc -> 'titles') t;
    v_from := (sc ->> 'from')::date; v_to := (sc ->> 'to')::date; v_by_reps := coalesce((sc ->> 'by_reps')::boolean, false);
    continue when v_from is null or v_to is null or cardinality(v_titles) = 0;
    -- В области поиска должна быть хотя бы одна строка этого импорта.
    continue when not exists (
      select 1 from private.import_seen s
      join public.docs d on (d.title, d.num, d.year) = (s.title, s.num, s.year)
      where s.import_id = p_import and d.title = any(v_titles) and d.doc_at::date between v_from and v_to
    );
    select count(*), count(*) filter (where not exists (select 1 from private.import_seen s
             where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year))
      into n_scope, n_miss
      from public.docs d
     where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
       and (not v_by_reps or d.rep_id = any(v_scope_reps));
    -- защита от неполного файла (выгрузка с отбором): не помечать массово
    if n_miss > n_scope * 0.2 then
      v_skipped := v_skipped || (array_to_string(v_titles, ', ') || ': ' || n_miss);
      continue;
    end if;
    with del as (
      update public.docs d set deleted = true
       where d.title = any(v_titles) and d.doc_at::date between v_from and v_to and not d.deleted
         and (not v_by_reps or d.rep_id = any(v_scope_reps))
         and not exists (select 1 from private.import_seen s
               where s.import_id = p_import and s.title = d.title and s.num = d.num and s.year = d.year)
      returning d.rep_id)
    select count(*), coalesce(array_agg(distinct rep_id), '{}') into n_miss, v_del_reps from del;
    n_del := n_del + n_miss;
    v_reps := array(select distinct x from unnest(v_reps || v_del_reps) x);
  end loop;

  -- Если основание убрали или заменили, старая связь должна исчезнуть.
  with links as (
    select p.id, i.id as basis_id
    from public.docs p
    left join public.docs i on i.title = split_part(p.basis_key, '|', 1)
      and i.num = split_part(p.basis_key, '|', 2)
      and i.year = case when split_part(p.basis_key, '|', 3) ~ '^[0-9]{4}$'
                        then split_part(p.basis_key, '|', 3)::smallint end
      and i.rep_id = p.rep_id and i.kind = 'in' and not i.deleted
    where p.rep_id = any(v_reps) and p.kind <> 'in'
      and (p.basis_key is not null or p.basis_id is not null)
  )
  update public.docs p set basis_id = links.basis_id from links
   where p.id = links.id and p.basis_id is distinct from links.basis_id;

  delete from private.import_seen where import_id = p_import;
  delete from private.import_seen where at < now() - interval '1 day';   -- брошенные загрузки
  v_res := jsonb_build_object('deleted', n_del, 'not_deleted', v_skipped);
  insert into public.audit_log (entity, action, data)
  values ('import', 'import', jsonb_build_object('kind', 'docs', 'files', p_files, 'reps', cardinality(v_reps)) || v_res);
  return v_res || jsonb_build_object('reps', to_jsonb(v_reps));
end $$;
revoke all on function public.finish_import(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.finish_import(uuid, jsonb, jsonb) to authenticated;

create or replace function public.reconcile(p_reps uuid[])
returns json
language plpgsql security definer set search_path = '' as $$
declare n_orders int := 0; n_link int := 0; n_link2 int := 0; n_paid int := 0; v_ord record; v_doc public.docs;
begin
  if not (select private.is_admin()) then
    raise exception 'Сверка 1С — только для администратора' using errcode = '42501';
  end if;
  if cardinality(p_reps) > 200 then raise exception 'Слишком много поставщиков за раз'; end if;

  perform private.recalc_open(p_reps);
  perform set_config('app.import_1c', '1', true);

  -- Записи на выплату ↔ приходные: по номеру накладной
  with cand as (
    select p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted
     where p.rep_id = any(p_reps) and p.doc_id is null and p.invoice_no is not null
       and (lower(btrim(d.in_no)) = lower(btrim(p.invoice_no))
         or lower(d.num) = lower(btrim(p.invoice_no))
         or (length(regexp_replace(p.invoice_no, '\D', '', 'g')) >= 3
             and regexp_replace(d.num, '\D', '', 'g') like '%' || regexp_replace(p.invoice_no, '\D', '', 'g')))
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
  ), unique_links as (
    select pid, did from cand
     where pid in (select pid from cand group by pid having count(*) = 1)
       and did in (select did from cand group by did having count(*) = 1)
  )
  update public.payouts p set doc_id = c.did from unique_links c where p.id = c.pid;
  get diagnostics n_link = row_count;
  -- …иначе по точной сумме — только когда пара однозначна в обе стороны
  with pairs as (
    select p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted and d.inc = p.amount
       and d.doc_at::date between p.created_at::date - 60 and greatest(p.payout_date, p.created_at::date) + 1
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
     where p.rep_id = any(p_reps) and p.doc_id is null
  ), ok as (
    select pid, did from pairs
     where pid in (select pid from pairs group by pid having count(*) = 1)
       and did in (select did from pairs group by did having count(*) = 1)
  )
  update public.payouts p set doc_id = ok.did from ok where p.id = ok.pid;
  get diagnostics n_link2 = row_count;

  -- Запись не отмечена, а в 1С накладная оплачена полностью → «Оплачено» (дата — последняя оплата по накладной)
  update public.payouts p set status = 'paid',
         paid_at = coalesce((select max(x.doc_at) from public.docs x where x.basis_id = d.id and x.kind = 'pay' and not x.deleted)
                            at time zone 'Europe/Moscow', now())
    from public.docs d
   where p.doc_id = d.id and p.status <> 'paid' and not d.deleted and d.open_amount = 0
     and p.rep_id = d.rep_id and p.rep_id = any(p_reps)
     and not exists (select 1 from public.payouts duplicate where duplicate.doc_id = d.id and duplicate.id <> p.id);
  get diagnostics n_paid = row_count;

  -- Заказы ↔ пришедшие накладные: ближайшая накладная того же поставщика не раньше даты заказа
  for v_ord in select * from public.orders
                where rep_id = any(p_reps) and doc_id is null and status in ('ordered', 'delivered')
                  and order_date >= current_date - 180
                order by order_date, created_at loop
    select d.* into v_doc from public.docs d
     where d.rep_id = v_ord.rep_id and d.kind = 'in' and not d.deleted
       and d.doc_at::date between v_ord.order_date and coalesce(v_ord.expected_date, v_ord.order_date) + 14
       and not exists (select 1 from public.orders x where x.doc_id = d.id)
     order by d.doc_at limit 1;
    continue when v_doc.id is null;
    update public.orders set doc_id = v_doc.id, actual_amount = v_doc.inc, status = 'delivered',
           delivered_at = case when status = 'delivered' then delivered_at else v_doc.doc_at at time zone 'Europe/Moscow' end
     where id = v_ord.id;
    n_orders := n_orders + 1; v_doc := null;
  end loop;
  update public.orders o set actual_amount = d.inc from public.docs d
   where o.doc_id = d.id and o.rep_id = any(p_reps) and o.actual_amount is distinct from d.inc;
  perform set_config('app.import_1c', '0', true);
  return json_build_object('orders', n_orders, 'payouts_linked', n_link + n_link2, 'payouts_paid', n_paid);
end $$;
revoke all on function public.reconcile(uuid[]) from public, anon;
grant execute on function public.reconcile(uuid[]) to authenticated;


-- 20261116151118_one_c_register_reports.sql
-- Снимки регистров 1С за период. Финансовые движения остаются в таблице docs.
create table public.one_c_register_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('returns_by_reason', 'writeoff_reasons')),
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  imported_at timestamptz not null default now(),
  row_count integer not null check (row_count between 0 and 100000),
  summary jsonb not null check (
    coalesce(jsonb_typeof(summary -> 'total' -> 'cost') = 'number'
      and jsonb_typeof(summary -> 'reasons') = 'array', false)
  ),
  -- Денежные значения внутри JSON хранятся в копейках, количество — в тысячных долях.
  rows jsonb not null check (
    case when jsonb_typeof(rows) = 'array' then jsonb_array_length(rows) = row_count else false end
  ),
  unique (kind, period_start, period_end)
);

alter table public.one_c_register_reports enable row level security;
revoke all on public.one_c_register_reports from public, anon, authenticated, service_role;
grant select, insert, update on public.one_c_register_reports to authenticated;
grant select on public.one_c_register_reports to service_role;

create policy register_reports_select on public.one_c_register_reports
  for select to authenticated using ((select private.is_admin()));
create policy register_reports_insert on public.one_c_register_reports
  for insert to authenticated with check ((select private.is_admin()));
create policy register_reports_update on public.one_c_register_reports
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));


-- 20261118112516_payout_reserved_status.sql
-- Новое значение enum фиксируется отдельной транзакцией до использующей его миграции.
alter type public.payout_status add value if not exists 'reserved' before 'paid';


-- 20261118112643_payout_handover_and_audit.sql
-- Документ 1С и передача наличных — разные события. Старые оплаты не переоткрываем:
-- по прежним данным невозможно достоверно отличить ручную отметку от автосверки.
alter table public.payouts
  add column reserved_at timestamptz,
  add column reserved_amount numeric(12,2) not null default 0 check (reserved_amount >= 0),
  add column paid_by uuid,
  add column link_review_required boolean not null default false;

-- PostgreSQL numeric допускает NaN; прежнее amount > 0 его не отклоняет.
-- NOT VALID сохраняет исторические строки, но защищает все новые записи и изменения.
alter table public.payouts add constraint payouts_finite_amount
  check (amount between 0.01 and 9999999999.99) not valid;
alter table public.orders add constraint orders_finite_amount
  check (amount between 0.01 and 9999999999.99 and (actual_amount is null or actual_amount between 0 and 999999999999.99)) not valid;
alter table public.docs add constraint docs_finite_movements
  check (inc between 0 and 999999999999.99 and dec between 0 and 999999999999.99) not valid;

-- Автор выдачи сохраняется и после удаления учётки; его нельзя подменить из браузера.
create or replace function public.payouts_touch() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_transition boolean := current_setting('app.payout_transition', true) = '1';
  v_reserved numeric := 0; v_reserved_at timestamptz;
begin
  if new.status = 'accrued' then new.status := 'to_pay'; end if;
  new.invoice_no := nullif(trim(new.invoice_no), '');
  if tg_op = 'INSERT' then
    if new.status = 'paid' then
      raise exception 'Сначала создайте запись, затем подтвердите фактическую выдачу денег' using errcode = '23514';
    end if;
    new.paid_by := null;
    new.link_review_required := false;
  else
    if new.doc_id is not null and new.doc_id is distinct from old.doc_id then
      new.link_review_required := false;
    elsif old.doc_id is not null and new.doc_id is null and not exists (
      select 1 from public.docs where id = old.doc_id and rep_id = old.rep_id and not deleted
    ) then
      new.link_review_required := true;
    else
      new.link_review_required := old.link_review_required;
    end if;
    if (new.status = 'paid') is distinct from (old.status = 'paid') and not coalesce(v_transition, false) then
      raise exception 'Подтвердите выдачу отдельным действием администратора' using errcode = '23514';
    end if;
    if old.status = 'paid' and new.status = 'paid' then
      if row(new.rep_id, new.amount, new.store_id) is distinct from row(old.rep_id, old.amount, old.store_id)
         or (new.doc_id is distinct from old.doc_id and not (old.doc_id is null and new.doc_id is not null) and not (new.doc_id is null
             and not exists (select 1 from public.docs where id = old.doc_id and rep_id = old.rep_id and not deleted))) then
        raise exception 'Сначала отмените отметку о выдаче, затем измените получателя или сумму' using errcode = '23514';
      end if;
      new.paid_at := old.paid_at;
      new.paid_by := old.paid_by;
      new.reserved_at := old.reserved_at;
      new.reserved_amount := old.reserved_amount;
    elsif new.status = 'paid' then
      new.paid_at := clock_timestamp();
      new.paid_by := auth.uid();
      new.reserved_at := old.reserved_at;
      new.reserved_amount := old.reserved_amount;
    end if;
  end if;
  if new.status <> 'paid' then
    -- Только положительный связанный РКО. Возврат, зачёт и банковский платёж
    -- не подтверждают наличие наличных в конверте. Частичный РКО виден отдельной суммой.
    select least(new.amount, greatest(coalesce(sum(r.dec - r.inc), 0), 0)),
           max(r.doc_at) at time zone 'Europe/Moscow'
      into v_reserved, v_reserved_at
      from public.docs i join public.docs r on r.basis_id = i.id and r.rep_id = i.rep_id
     where i.id = new.doc_id and i.rep_id = new.rep_id and i.kind = 'in' and not i.deleted
       and r.title = 'Расходный кассовый ордер' and r.kind = 'pay' and not r.deleted;
    new.reserved_amount := v_reserved;
    new.reserved_at := case when v_reserved > 0 then v_reserved_at end;
    new.status := case when v_reserved > 0 then 'reserved'::public.payout_status else 'to_pay'::public.payout_status end;
    new.paid_at := null;
    new.paid_by := null;
  end if;
  if current_setting('app.rep_confirm', true) is distinct from '1' then
    new.received_at := case when tg_op = 'UPDATE' then old.received_at end;
  end if;
  if new.status <> 'paid' then new.received_at := null; end if;
  if tg_op = 'INSERT' then
    new.updated_at := clock_timestamp();
  elsif (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;

-- Блокировка строки и ожидаемая версия защищают от двух администраторов и устаревшей вкладки.
create or replace function public.set_payout_paid(p_id uuid, p_paid boolean, p_expected_updated_at timestamptz)
returns json
language plpgsql security definer set search_path = '' as $$
declare v_row public.payouts; v_previous text := current_setting('app.payout_transition', true);
begin
  if auth.uid() is null or not (select private.is_admin()) then
    raise exception 'Выдачу подтверждает только активный администратор' using errcode = '42501';
  end if;
  if p_paid is null or p_expected_updated_at is null then
    raise exception 'Обновите запись перед подтверждением выдачи' using errcode = '22023';
  end if;
  select * into v_row from public.payouts where id = p_id for update;
  if not found then raise exception 'Запись больше недоступна' using errcode = 'P0002'; end if;
  -- Повтор того же действия после потери ответа безопасен; никаких новых отметок/дат.
  if (v_row.status = 'paid') = p_paid then return row_to_json(v_row); end if;
  if v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'Запись уже изменилась. Обновите список и проверьте сумму' using errcode = '40001';
  end if;
  perform set_config('app.payout_transition', '1', true);
  update public.payouts set status = case when p_paid then 'paid'::public.payout_status else 'to_pay'::public.payout_status end
   where id = p_id returning * into v_row;
  perform set_config('app.payout_transition', coalesce(v_previous, ''), true);
  return row_to_json(v_row);
end $$;
revoke all on function public.set_payout_paid(uuid, boolean, timestamptz) from public, anon;
grant execute on function public.set_payout_paid(uuid, boolean, timestamptz) to authenticated;

create or replace function private.guard_paid_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'paid' then
    raise exception 'Сначала отмените отметку о выдаче. История выплаты должна сохраниться' using errcode = '23514';
  end if;
  return old;
end $$;
revoke all on function private.guard_paid_delete() from public, anon, authenticated;
create trigger payouts_guard_delete before delete on public.payouts
for each row execute function private.guard_paid_delete();

-- Смена контрагента или отмена накладной не должна оставлять чужие связи.
create or replace function private.detach_invalid_doc_links() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_previous text := current_setting('app.import_1c', true);
begin
  if new.kind <> 'in' then return null; end if;
  perform set_config('app.import_1c', '1', true);
  update public.payouts set doc_id = null
   where doc_id = new.id and (new.deleted or rep_id <> new.rep_id);
  update public.orders set doc_id = null, actual_amount = null
   where doc_id = new.id and (new.deleted or rep_id <> new.rep_id);
  perform set_config('app.import_1c', coalesce(v_previous, ''), true);
  return null;
end $$;
revoke all on function private.detach_invalid_doc_links() from public, anon, authenticated;
create trigger docs_detach_invalid_links after update of rep_id, deleted on public.docs
for each row when (old.rep_id is distinct from new.rep_id or (not old.deleted and new.deleted))
execute function private.detach_invalid_doc_links();

create or replace function private.recalc_open(p_reps uuid[])
returns void
language sql security definer set search_path = '' as $$
  with inv as (
    select d.id, d.rep_id, d.doc_at, d.inc from public.docs d
     where d.rep_id = any(p_reps) and d.kind = 'in' and not d.deleted
  ), lnk as (
    select p.basis_id as id, sum(p.dec - p.inc) as s
      from public.docs p join inv on inv.id = p.basis_id and inv.rep_id = p.rep_id
     where not p.deleted and p.kind <> 'in'
     group by p.basis_id
  ), rem as (
    select inv.id, inv.rep_id, inv.doc_at,
           greatest(inv.inc - coalesce(l.s, 0), 0) as rem, greatest(coalesce(l.s, 0) - inv.inc, 0) as over
      from inv left join lnk l using (id)
  ), unl as (   -- оплаты, возвраты и прочее без основания среди этих накладных
    select o.rep_id, sum(o.dec) - sum(o.inc) as s
      from public.docs o left join inv i on i.id = o.basis_id and i.rep_id = o.rep_id
     where o.rep_id = any(p_reps) and o.kind <> 'in' and not o.deleted and i.id is null
     group by o.rep_id
  ), pool as (
    select r.rep_id, coalesce(max(u.s), 0) + sum(r.over) as pool
      from rem r left join unl u using (rep_id) group by r.rep_id
  ), calc as (
    select rem.id,
           greatest(0, least(rem.rem, sum(rem.rem) over (partition by rem.rep_id order by rem.doc_at, rem.id) - pool.pool))::numeric(14,2) as open
      from rem join pool using (rep_id)
  )
  update public.docs d set open_amount = c.open from calc c
   where d.id = c.id and d.open_amount is distinct from c.open;
$$;

revoke all on function private.recalc_open(uuid[]) from public, anon, authenticated;

-- Невыданные записи пересчитываются по связанным РКО; вручную подтверждённые — неизменны.
update public.payouts set reserved_amount = 0 where status <> 'paid' and amount between 0.01 and 9999999999.99;

create or replace function public.reconcile(p_reps uuid[])
returns json
language plpgsql security definer set search_path = '' as $$
declare n_orders int := 0; n_link int := 0; n_link2 int := 0; n_reserved int := 0; v_reserved_before uuid[];
begin
  if not (select private.is_admin()) then
    raise exception 'Сверка 1С — только для администратора' using errcode = '42501';
  end if;
  if cardinality(p_reps) > 200 then raise exception 'Слишком много поставщиков за раз'; end if;

  -- Один поставщик не сверяется параллельно в двух вкладках; порядок блокировок общий.
  perform pg_advisory_xact_lock(hashtextextended('sverka-reconcile:' || x::text, 0))
    from (select distinct unnest(p_reps) x order by 1) locked;
  select coalesce(array_agg(id), '{}') into v_reserved_before from public.payouts
   where rep_id = any(p_reps) and status = 'reserved';
  perform private.recalc_open(p_reps);
  perform set_config('app.import_1c', '1', true);

  -- Записи на выплату ↔ приходные: по номеру накладной
  with cand as (
    select p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted
     where p.rep_id = any(p_reps) and p.doc_id is null and not p.link_review_required and p.invoice_no is not null
       and (lower(btrim(d.in_no)) = lower(btrim(p.invoice_no))
         or lower(d.num) = lower(btrim(p.invoice_no))
         or (length(regexp_replace(p.invoice_no, '\D', '', 'g')) >= 3
             and regexp_replace(d.num, '\D', '', 'g') like '%' || regexp_replace(p.invoice_no, '\D', '', 'g')))
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
  ), unique_links as (
    select pid, did from cand
     where pid in (select pid from cand group by pid having count(*) = 1)
       and did in (select did from cand group by did having count(*) = 1)
  )
  update public.payouts p set doc_id = c.did from unique_links c where p.id = c.pid;
  get diagnostics n_link = row_count;
  -- …иначе по точной сумме — только когда пара однозначна в обе стороны
  with pairs as (
    select p.id pid, d.id did
      from public.payouts p
      join public.docs d on d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted and d.inc = p.amount
       and d.doc_at::date between p.created_at::date - 60 and greatest(p.payout_date, p.created_at::date) + 1
       and not exists (select 1 from public.payouts x where x.doc_id = d.id)
     where p.rep_id = any(p_reps) and p.doc_id is null and not p.link_review_required and p.invoice_no is null
  ), ok as (
    select pid, did from pairs
     where pid in (select pid from pairs group by pid having count(*) = 1)
       and did in (select did from pairs group by did having count(*) = 1)
  )
  update public.payouts p set doc_id = ok.did from ok where p.id = ok.pid;
  get diagnostics n_link2 = row_count;

  -- Нулевой остаток по накладной не означает выдачу наличных.
  -- Триггер вычисляет резерв только из связанных РКО; подтверждённую выдачу не трогаем.
  with changed as (
    select p.id, least(p.amount, greatest(coalesce(sum(r.dec - r.inc), 0), 0)) reserved,
           case when sum(r.dec - r.inc) > 0 then max(r.doc_at) at time zone 'Europe/Moscow' end at
      from public.payouts p
      left join public.docs i on i.id = p.doc_id and i.rep_id = p.rep_id and i.kind = 'in' and not i.deleted
      left join public.docs r on r.basis_id = i.id and r.rep_id = i.rep_id and r.kind = 'pay'
        and r.title = 'Расходный кассовый ордер' and not r.deleted
     where p.rep_id = any(p_reps) and p.status <> 'paid'
     group by p.id
  )
  update public.payouts p set reserved_amount = c.reserved from changed c
   where p.id = c.id and (p.reserved_amount is distinct from c.reserved or p.reserved_at is distinct from c.at
     or (p.status = 'reserved') is distinct from (c.reserved > 0));
  select count(*) into n_reserved from public.payouts
   where rep_id = any(p_reps) and status = 'reserved' and not (id = any(v_reserved_before));

  -- Заказ и приход связываются только при единственной паре в обе стороны.
  with pairs as (
    select o.id oid, d.id did
      from public.orders o join public.docs d on d.rep_id = o.rep_id and d.kind = 'in' and not d.deleted
       and d.doc_at::date between o.order_date and coalesce(o.expected_date, o.order_date) + 14
     where o.rep_id = any(p_reps) and o.doc_id is null and o.status in ('ordered', 'delivered')
       and o.order_date >= current_date - 180
       and not exists (select 1 from public.orders x where x.doc_id = d.id)
  ), unique_links as (
    select oid, did from pairs
     where oid in (select oid from pairs group by oid having count(*) = 1)
       and did in (select did from pairs group by did having count(*) = 1)
  )
  update public.orders o set doc_id = d.id, actual_amount = d.inc, status = 'delivered',
         delivered_at = case when o.status = 'delivered' then o.delivered_at else d.doc_at at time zone 'Europe/Moscow' end
    from unique_links c join public.docs d on d.id = c.did where o.id = c.oid;
  get diagnostics n_orders = row_count;
  update public.orders o set actual_amount = d.inc from public.docs d
   where o.doc_id = d.id and o.rep_id = any(p_reps) and o.actual_amount is distinct from d.inc;
  perform set_config('app.import_1c', '0', true);
  return json_build_object('orders', n_orders, 'payouts_linked', n_link + n_link2, 'payouts_reserved', n_reserved, 'payouts_paid', 0);
end $$;
revoke all on function public.reconcile(uuid[]) from public, anon;
grant execute on function public.reconcile(uuid[]) to authenticated;

create or replace function private.rep_data(p_rep uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_rep public.reps;
begin
  select r.* into v_rep from public.reps r where r.id = p_rep and r.active;
  if not found then return null; end if;
  return json_build_object(
    'rep', json_build_object('full_name', v_rep.full_name, 'company', v_rep.company),
    'shop', (select case when count(*) = 1 then max(s.name) end from public.stores s),
    'orders', coalesce((select json_agg(json_build_object(
        'id', o.id, 'order_no', o.order_no, 'date', o.order_date, 'expected', o.expected_date,
        'amount', o.amount, 'actual', o.actual_amount, 'status', o.status, 'delivered_at', o.delivered_at,
        'comment', o.comment, 'store', s.name) order by o.order_date desc, o.created_at desc)
      from public.orders o left join public.stores s on s.id = o.store_id
      where o.rep_id = v_rep.id), '[]'::json),
    'payouts', coalesce((select json_agg(json_build_object(
        'id', p.id, 'date', p.payout_date, 'amount', p.amount, 'status', p.status,
        'invoice_no', p.invoice_no, 'basis', p.basis, 'comment', p.comment, 'paid_at', p.paid_at,
        'received_at', p.received_at, 'reserved_at', p.reserved_at, 'reserved_amount', p.reserved_amount, 'store', s.name) order by p.payout_date desc, p.created_at desc)
      from public.payouts p left join public.stores s on s.id = p.store_id
      where p.rep_id = v_rep.id), '[]'::json),
    'docs', coalesce((select json_agg(json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'num', d.num, 'in_no', d.in_no,
        'at', d.doc_at, 'amount', d.inc + d.dec, 'inc', d.inc, 'dec', d.dec, 'open', d.open_amount) order by d.doc_at desc)
      from public.docs d where d.rep_id = v_rep.id and not d.deleted
       and d.doc_at >= now() - interval '180 days'), '[]'::json),
    'debt', (select sum(d.inc) - sum(d.dec) from public.docs d where d.rep_id = v_rep.id and not d.deleted)
  );
end $$;
revoke all on function private.rep_data(uuid) from public, anon, authenticated;

create or replace function public.get_payout_schedule(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or length(p_token) < 32
     or not exists (select 1 from private.shared_link where token = p_token) then
    return null;
  end if;
  return coalesce((select json_agg(json_build_object(
      'id', p.id, 'rep_id', r.id, 'rep', r.full_name, 'company', r.company, 'date', p.payout_date,
      'amount', p.amount, 'status', p.status, 'reserved_amount', p.reserved_amount, 'invoice_no', p.invoice_no, 'basis', p.basis, 'store', s.name)
      order by p.payout_date, r.full_name)
    from public.payouts p
    join public.reps r on r.id = p.rep_id and r.active
    left join public.stores s on s.id = p.store_id
    where p.status <> 'paid'), '[]'::json);
end $$;
revoke all on function public.get_payout_schedule(text) from public, authenticated;
grant execute on function public.get_payout_schedule(text) to anon;



-- 20261120081500_repair_existing_invoice_links.sql
-- Исправляем связи, созданные до защиты от смены контрагента накладной.
-- Триггер сохраняет фактическую выдачу и помечает связь для ручной проверки;
-- номер накладной и сама запись остаются, автоматический подбор блокируется.
update public.payouts p set doc_id = null
where p.doc_id is not null and not exists (
  select 1 from public.docs d
  where d.id = p.doc_id and d.rep_id = p.rep_id and d.kind = 'in' and not d.deleted
);

update public.orders o set doc_id = null, actual_amount = null
where o.doc_id is not null and not exists (
  select 1 from public.docs d
  where d.id = o.doc_id and d.rep_id = o.rep_id and d.kind = 'in' and not d.deleted
);


-- 20261123120000_smart_invoice_search.sql
-- Единый контракт с assets/search.js: номера без опечаток, деньги строго до копейки.
-- Имена распознаёт общий клиентский поиск и передаёт упорядоченный список поставщиков.
create or replace function private.search_compact(p_text text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select regexp_replace(translate(replace(replace(replace(replace(lower(normalize(coalesce(p_text, ''), NFKC)),
    'ё', 'е'), 'ӏ', 'i'), 'Ӏ', 'i'), 'і', 'i'), 'авекмнорстху', 'abekmhopctxy'), '[^a-zа-я0-9]', '', 'g')
$$;

create or replace function private.search_alternate(p_text text) returns text
language plpgsql immutable parallel safe set search_path = '' as $$
declare v text := lower(normalize(coalesce(p_text, ''), NFKC));
begin
  v := replace(replace(replace(replace(v, 'ё', 'е'), 'ӏ', 'i'), 'Ӏ', 'i'), 'і', 'i');
  v := replace(replace(replace(replace(replace(replace(replace(v,
    'ж', 'zh'), 'ц', 'ts'), 'ч', 'ch'), 'ш', 'sh'), 'щ', 'sh'), 'ю', 'yu'), 'я', 'ya');
  v := translate(replace(replace(v, 'ъ', ''), 'ь', ''), 'абвгдезийклмнопрстуфхыэ', 'abvgdeziiklmnoprstufhye');
  v := regexp_replace(regexp_replace(regexp_replace(regexp_replace(v, 'shch|sch', 'sh', 'g'),
    'kh', 'h', 'g'), 'dzh|dj', 'zh', 'g'), 'iy|yi|ii', 'i', 'g');
  v := regexp_replace(v, '[^a-z0-9]', '', 'g');
  return regexp_replace(v, '(^|\D)0+(?=\d)', '\1', 'g');
end $$;

create or replace function private.search_invoice_number_score(p_term jsonb, p_in_no text, p_num text, p_inc numeric)
returns integer language plpgsql immutable parallel safe set search_path = '' as $$
declare
  v_score integer := case when p_inc * 100 = (p_term->>'amount_cents')::numeric then 220 else 0 end;
  v_q text; v_alt text; v_digits text;
  v_num text; v_compact text; v_nd text;
begin
  if (p_term->>'amount_only')::boolean then return v_score; end if;
  v_q := private.search_compact(p_term->>'raw');
  v_alt := private.search_alternate(p_term->>'raw');
  v_digits := regexp_replace(regexp_replace(p_term->>'raw', '\D', '', 'g'), '^0+(?=\d)', '');
  foreach v_num in array array[p_in_no, p_num] loop
    if v_num is null or v_num = '' then continue; end if;
    v_compact := private.search_compact(v_num);
    v_nd := regexp_replace(regexp_replace(v_num, '\D', '', 'g'), '^0+(?=\d)', '');
    if v_compact = v_q then v_score := greatest(v_score, 220);
    elsif private.search_alternate(v_num) = v_alt then v_score := greatest(v_score, 212);
    elsif (p_term->>'digit_only')::boolean and v_nd = v_digits then v_score := greatest(v_score, 210);
    elsif starts_with(v_compact, v_q) or ((p_term->>'digit_only')::boolean and starts_with(v_nd, v_digits)) then v_score := greatest(v_score, 170);
    elsif strpos(v_compact, v_q) > 0 or ((p_term->>'digit_only')::boolean and length(v_digits) >= 2 and strpos(v_nd, v_digits) > 0) then v_score := greatest(v_score, 130);
    end if;
  end loop;
  return v_score;
end $$;

revoke all on function private.search_compact(text), private.search_alternate(text),
  private.search_invoice_number_score(jsonb, text, text, numeric) from public, anon, authenticated;

create index if not exists docs_search_amount_idx on public.docs (inc, doc_at desc, id) where kind = 'in' and not deleted;

create or replace function public.search_invoices(p_filter jsonb, p_limit integer default 40) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_reps uuid[]; v_exclude uuid[]; v_terms jsonb; v_text boolean; v_term jsonb; v_money numeric;
  v_limit integer := greatest(1, least(coalesce(p_limit, 40), 200));
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if jsonb_typeof(p_filter) is distinct from 'object'
     or length(btrim(coalesce(p_filter->>'query', ''))) not between 1 and 160
     or jsonb_typeof(p_filter->'has_text') is distinct from 'boolean'
     or jsonb_typeof(p_filter->'rep_ids') is distinct from 'array'
     or jsonb_typeof(p_filter->'exclude_ids') is distinct from 'array'
     or jsonb_typeof(p_filter->'terms') is distinct from 'array' then
    raise exception 'Некорректный поисковый запрос' using errcode = '22023';
  end if;
  if jsonb_array_length(p_filter->'rep_ids') > 5000 or jsonb_array_length(p_filter->'exclude_ids') > 5000
     or jsonb_array_length(p_filter->'terms') > 8 then
    raise exception 'Слишком большой поисковый запрос' using errcode = '22023';
  end if;
  begin
    select coalesce(array_agg(x::uuid), '{}'::uuid[]) into v_reps from jsonb_array_elements_text(p_filter->'rep_ids') x;
    select coalesce(array_agg(x::uuid), '{}'::uuid[]) into v_exclude from jsonb_array_elements_text(p_filter->'exclude_ids') x;
  exception when invalid_text_representation then
    raise exception 'Некорректный поставщик или документ' using errcode = '22023';
  end;
  v_terms := p_filter->'terms'; v_text := (p_filter->>'has_text')::boolean;
  for v_term in select value from jsonb_array_elements(v_terms) loop
    if jsonb_typeof(v_term) is distinct from 'object' or length(coalesce(v_term->>'raw', '')) not between 1 and 64
       or (v_term->>'raw') !~ '[0-9]' or private.search_compact(v_term->>'raw') = ''
       or jsonb_typeof(v_term->'amount_only') is distinct from 'boolean'
       or jsonb_typeof(v_term->'digit_only') is distinct from 'boolean'
       or not (v_term ? 'amount_cents') then
      raise exception 'Некорректный номер или сумма' using errcode = '22023';
    end if;
    if v_term->'amount_cents' <> 'null'::jsonb then
      if jsonb_typeof(v_term->'amount_cents') is distinct from 'number' or (v_term->>'amount_cents') !~ '^[0-9]{1,16}$'
         or (v_term->>'amount_cents')::numeric > 9007199254740991 then
        raise exception 'Некорректная сумма' using errcode = '22023';
      end if;
    end if;
  end loop;
  select coalesce(jsonb_agg(term || jsonb_build_object('digits', regexp_replace(regexp_replace(term->>'raw', '\D', '', 'g'), '^0+(?=\d)', ''))), '[]')
    into v_terms from jsonb_array_elements(v_terms) term;
  select (term->>'amount_cents')::numeric / 100 into v_money from jsonb_array_elements(v_terms) term
    where (term->>'amount_only')::boolean limit 1;
  if (v_text and cardinality(v_reps) = 0) or (not v_text and jsonb_array_length(v_terms) = 0) then
    return json_build_object('items', '[]'::json, 'total', 0);
  end if;
  return (
    -- Дешёвый числовой отбор до транслитерации: одинаковые цифры или точная сумма.
    -- Он может оставить лишнего кандидата, но никогда не подтверждает совпадение сам.
    with candidates as materialized (
      select d.* from public.docs d
      where d.kind = 'in' and not d.deleted and (v_money is null or d.inc = v_money)
        and (not v_text or d.rep_id = any(v_reps)) and not (d.id = any(v_exclude))
        and not exists (
          select 1 from jsonb_array_elements(v_terms) term
          where not (coalesce(d.inc * 100 = (term->>'amount_cents')::numeric, false)
            or (not (term->>'amount_only')::boolean and strpos(regexp_replace(coalesce(d.in_no, '') || ' ' || d.num, '\D', '', 'g'), term->>'digits') > 0))
        )
    ), found as materialized (
      select d.*, s.rank
      from candidates d
      cross join lateral (
        select coalesce(sum(score), 0) as rank, coalesce(bool_and(score > 0), true) as matched
        from (select private.search_invoice_number_score(term, d.in_no, d.num, d.inc) as score
          from jsonb_array_elements(v_terms) term) t
      ) s
      where s.matched
    ), limited as (
      select d.id, d.rep_id, d.in_no, d.num, d.doc_at as at, d.inc, d.open_amount as open,
        p.id as pay_id, p.status as pay_status, d.rank, array_position(v_reps, d.rep_id) as rep_rank
      from found d
      left join lateral (select x.id, x.status from public.payouts x where x.doc_id = d.id order by x.created_at, x.id limit 1) p on true
      order by d.rank desc, array_position(v_reps, d.rep_id), d.doc_at desc, d.id
      limit v_limit
    )
    select json_build_object('items', coalesce((select json_agg(to_jsonb(l) - 'rank' - 'rep_rank'
      order by rank desc, rep_rank, at desc, id) from limited l), '[]'::json), 'total', (select count(*) from found))
  );
end $$;
revoke all on function public.search_invoices(jsonb, integer) from public, anon;
grant execute on function public.search_invoices(jsonb, integer) to authenticated;
comment on function public.search_invoices(jsonb, integer) is 'Поиск накладных по всем датам: поставщики из общего поиска, строгие суммы и номера. Только администратор; никаких изменений выплат.';


-- 20261128144859_supplier_balance_check.sql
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


-- 20261128150804_factual_debt_review.sql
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


-- 20261128172258_debt_check_lifecycle.sql
-- Удаление сверки обратимо; все решения и история сохраняются.
alter table public.debt_checks add column version bigint not null default 0;
alter table public.debt_checks add column note text not null default '' check(length(note)<=2000);
alter table public.debt_checks add column deleted_at timestamptz;
alter table public.debt_checks add column deleted_by uuid references auth.users(id);
alter table public.debt_check_events alter column rep_id drop not null;
create or replace function public.update_debt_check(p_id uuid,p_version bigint,p_title text,p_note text,p_deleted boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare oldrow public.debt_checks; newrow public.debt_checks;
begin
 if auth.uid() is null or not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
 select * into oldrow from public.debt_checks where id=p_id for update;
 if not found then raise exception 'Сверка не найдена' using errcode='22023'; end if;
 if p_version is null or oldrow.version<>p_version then raise exception 'Сверка уже изменена. Откройте её заново.' using errcode='40001'; end if;
 if length(btrim(coalesce(p_title,''))) not between 1 and 120 or p_note is null or length(p_note)>2000 or p_deleted is null then raise exception 'Проверьте название и комментарий' using errcode='22023'; end if;
 update public.debt_checks set title=btrim(p_title),note=p_note,deleted_at=case when p_deleted then coalesce(oldrow.deleted_at,clock_timestamp()) end,
 deleted_by=case when p_deleted then coalesce(oldrow.deleted_by,auth.uid()) end,version=version+1 where id=p_id returning * into newrow;
 insert into public.debt_check_events(check_id,actor,action,details) values(p_id,auth.uid(),case when p_deleted and oldrow.deleted_at is null then 'delete' when not p_deleted and oldrow.deleted_at is not null then 'restore' else 'edit' end,jsonb_build_object('before',to_jsonb(oldrow),'after',to_jsonb(newrow)));
 return to_jsonb(newrow);
end $$;
revoke all on function public.update_debt_check(uuid,bigint,text,text,boolean) from public,anon;
grant execute on function public.update_debt_check(uuid,bigint,text,text,boolean) to authenticated;
create or replace function public.debt_check_history(p_check uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare j jsonb;
begin
 if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',s.full_name,'invoice_no',coalesce(i.invoice_no,i.num),'supplier_name',r.full_name) order by e.happened_at desc,e.id desc),'[]'::jsonb) into j
 from public.debt_check_events e left join public.staff s on s.user_id=e.actor left join public.debt_check_items i on i.id=e.item_id left join public.reps r on r.id=e.rep_id where e.check_id=p_check;
 return j;
end $$;
revoke all on function public.debt_check_history(uuid) from public,anon;
grant execute on function public.debt_check_history(uuid) to authenticated;
-- Общая история в «Ещё», в дополнение к журналу внутри самой сверки.
create or replace function private.audit_debt_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.audit_log(at,user_id,entity,entity_id,action,rep_id,data)
 select new.happened_at,new.actor,'debt_checks',new.check_id,new.action,new.rep_id,
   jsonb_build_object('title',c.title,'event_id',new.id,'item_id',new.item_id,'details',new.details)
 from public.debt_checks c where c.id=new.check_id;
 return new;
end $$;
revoke all on function private.audit_debt_event() from public,anon,authenticated;
create trigger debt_event_audit after insert on public.debt_check_events for each row execute function private.audit_debt_event();
insert into public.audit_log(at,user_id,entity,entity_id,action,rep_id,data)
 select e.happened_at,e.actor,'debt_checks',e.check_id,e.action,e.rep_id,
 jsonb_build_object('title',c.title,'event_id',e.id,'item_id',e.item_id,'details',e.details)
 from public.debt_check_events e join public.debt_checks c on c.id=e.check_id;

create or replace function public.review_debt_item(p_item uuid, p_version bigint, p_actual numeric,
  p_cash numeric, p_paid_on date, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.debt_check_items; s public.debt_check_suppliers; v_date date;
begin
  if auth.uid() is null or not (select private.is_admin()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  select * into v from public.debt_check_items where id=p_item;
  if not found then raise exception 'Накладная не найдена' using errcode='22023'; end if;
  perform 1 from public.debt_checks where id=v.check_id and deleted_at is null for share;
  if not found then raise exception 'Сверка удалена. Восстановите её для изменения.' using errcode='22023'; end if;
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
  perform 1 from public.debt_checks where id=p_check and deleted_at is null for share;
  if not found then raise exception 'Сверка удалена. Восстановите её для изменения.' using errcode='22023'; end if;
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

create or replace function public.export_debt_check(p_check uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare j jsonb;
begin
  if not (select private.is_admin()) then raise exception 'Нет доступа' using errcode='42501'; end if;
  if not exists(select 1 from public.debt_checks where id=p_check and deleted_at is null) then raise exception 'Сверка удалена. Экспорт недоступен.' using errcode='22023'; end if;
  j:=public.get_debt_check(p_check,null);
  return j||jsonb_build_object('cash_items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'rep_id',i.rep_id,
    'invoice_no',i.invoice_no,'num',i.num,'doc_at',i.doc_at,'amount',i.missing_cash::text,'paid_on',i.paid_on,'reason',i.reason,'source_doc_id',i.source_doc_id)
    order by i.rep_id,i.paid_on,i.id) from public.debt_check_items i
    join public.debt_check_suppliers s on s.check_id=i.check_id and s.rep_id=i.rep_id
    where i.check_id=p_check and i.missing_cash>0 and s.confirmed_at is not null and s.source_hash=private.debt_source_hash(s.rep_id)),'[]'::jsonb));
end $$;


-- 20261130080000_github_cutover_gate.sql
-- Применяется к исходному проекту ТОЛЬКО после готовности GitHub и финальной сверки.
-- Останавливает старые клиенты; временный обработчик отмечает свою БД отдельно.
-- Данные, UUID, суммы и поля записей не меняются. Auth остаётся доступен для чтения/восстановления.
create or replace function private.github_write_gate() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if current_setting('sverka.github_ephemeral',true) is distinct from 'yes'
    and current_setting('sverka.github_write_allowed',true) is distinct from 'test-only' then
  raise exception 'Хранилище перенесено. Обновите страницу «Сверки» перед сохранением.' using errcode='42501';
 end if;
 return null;
end $$;
revoke all on function private.github_write_gate() from public,anon,authenticated;

do $$
declare t record;
begin
 -- Один порядок блокировок: начатые записи заканчиваются до переключения.
 for t in select schemaname,tablename from pg_tables
  where schemaname='public' or schemaname='private' and tablename in ('shared_link','import_seen')
  order by schemaname,tablename loop
  execute format('lock table %I.%I in share row exclusive mode',t.schemaname,t.tablename);
 end loop;
 for t in select schemaname,tablename from pg_tables
  where schemaname='public' or schemaname='private' and tablename in ('shared_link','import_seen')
  order by schemaname,tablename loop
  execute format('create trigger sverka_github_write_gate before insert or update or delete or truncate on %I.%I for each statement execute function private.github_write_gate()',t.schemaname,t.tablename);
 end loop;
end $$;
