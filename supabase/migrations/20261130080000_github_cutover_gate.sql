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
