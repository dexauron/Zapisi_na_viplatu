-- Все данные вымышленные; итоговое исключение откатывает изменения.
do $test$
declare a uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); r uuid; d uuid; c uuid:=gen_random_uuid(); i uuid; j jsonb; report text:=''; v bigint;
begin
  insert into auth.users(id,email,created_at,updated_at) values(a,'factual-admin@test.local',now(),now()),(e,'factual-employee@test.local',now(),now());
  insert into public.staff(user_id,login,full_name,role) values(a,'factual_admin','Тест сверки','admin'),(e,'factual_employee','Тест сверки','employee');
  insert into public.reps(full_name) values('Вымышленный поставщик бумажной сверки') returning id into r;
  insert into public.docs(title,kind,num,year,doc_at,rep_id,kontr,inc,dec,open_amount) values('Приходная накладная','in','FACT-TEST',2119,'2119-01-01',r,'Вымышленный',1000,0,1000) returning id into d;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',e,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  begin perform public.start_debt_check(c,'Тест','2119-01-01'); raise exception 'FAIL employee'; exception when insufficient_privilege then report:=report||E'01 employee denied ok\n'; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
  perform public.start_debt_check(c,'Тест','2119-01-01');
  perform public.start_debt_check(c,'Тест','2119-01-01');
  if (select count(*) from public.debt_checks where id=c)<>1 then raise exception 'FAIL duplicate session'; end if;
  report:=report||E'02 retry is idempotent ok\n';
  select id into i from public.debt_check_items where check_id=c and source_doc_id=d;
  begin perform public.confirm_debt_supplier(c,r,0,0,true); raise exception 'FAIL unchecked'; exception when invalid_parameter_value then report:=report||E'03 unchecked blocks finish ok\n'; end;
  begin perform public.review_debt_item(i,0,0,1001,'2119-01-01','Оплачено'); raise exception 'FAIL excess cash'; exception when invalid_parameter_value then report:=report||E'04 excess cash denied ok\n'; end;
  perform public.review_debt_item(i,0,300,600,'2119-01-01','600 наличными, 100 возврат');
  begin perform public.review_debt_item(i,0,0,0,null,'Повтор'); raise exception 'FAIL stale version'; exception when serialization_failure then report:=report||E'05 version conflict ok\n'; end;
  select version into v from public.debt_check_suppliers where check_id=c and rep_id=r;
  perform public.confirm_debt_supplier(c,r,v,0,true);
  j:=public.export_debt_check(c);
  select value into j from jsonb_array_elements(j->'suppliers') where value->>'rep_id'=r::text;
  if (j->>'actual_balance')::numeric<>-300 or (j->>'cash')::numeric<>600 or (j->>'adjustment')::numeric<>100 then raise exception 'FAIL money %',j; end if;
  report:=report||E'06 base + missing RKO + correction = actual ok\n';
  begin update public.debt_check_items set actual=0 where id=i; raise exception 'FAIL direct write'; exception when insufficient_privilege then report:=report||E'07 direct write denied ok\n'; end;
  perform set_config('role','postgres',true);
  update public.docs set dec=1 where id=d;
  perform set_config('role','authenticated',true);
  begin perform public.review_debt_item(i,1,0,0,null,'Изменение'); raise exception 'FAIL stale docs'; exception when serialization_failure then report:=report||E'08 changed documents block review ok\n'; end;
  j:=public.export_debt_check(c);
  if exists(select 1 from jsonb_array_elements(j->'cash_items') x where x->>'rep_id'=r::text) then raise exception 'FAIL stale export'; end if;
  report:=report||E'09 changed documents excluded from cash export ok\n';
  raise exception E'РЕЗУЛЬТАТ\n%',report;
end $test$;
