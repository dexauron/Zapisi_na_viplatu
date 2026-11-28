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
