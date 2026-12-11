-- De proef van migratie 139 (scripts/proef-139/proef.sh): na stub.sql, data.sql en de migratie. Elke eis die niet
-- klopt, stopt de proef met "EIS MISLUKT: ..." (ON_ERROR_STOP). Wat getoetst wordt: de rechten op de nieuwe tabellen
-- en de domeinfunctie, de RLS per lidmaatschap (gemengd: admin in A en meekijker in B), de zichtbaarheid van
-- collega's over bureaus heen, en de domeinfunctie (bevestigd, geen platform, niet gedeactiveerd of verwijderd).
\set ON_ERROR_STOP 1
\set QUIET 1
create function public.proef_eis(ok boolean, wat text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'EIS MISLUKT: %', wat; end if;
  raise notice 'ok  %', wat;
end $$;
-- (In public en niet in pg_temp: de proef roept ze ook aan als authenticated.)
-- Een opdracht die moet falen, met de foutcode of een tekst in de melding.
create function public.proef_faalt(sqltekst text, verwacht text, wat text) returns void language plpgsql as $$
begin
  begin
    execute sqltekst;
  exception when others then
    if sqlstate = verwacht or sqlerrm like '%' || verwacht || '%' then raise notice 'ok  % (%)', wat, sqlstate; return; end if;
    raise exception 'EIS MISLUKT: % gaf % %, verwacht %', wat, sqlstate, sqlerrm, verwacht;
  end;
  raise exception 'EIS MISLUKT: % lukte, verwacht %', wat, verwacht;
end $$;
grant execute on function public.proef_eis(boolean, text), public.proef_faalt(text, text, text) to public;

-- Gemengde lidmaatschappen erbij: 5 admin in A (rol leeg) en meekijker in B; 6 viewer in user_roles maar admin in C;
-- 8 pm in A (leeg) en pm in B.
insert into user_agencies (user_id, agency_id, rol, via) values
 ('50000000-0000-0000-0000-000000000005','b0000000-0000-0000-0000-00000000000b','viewer','uitnodiging'),
 ('60000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-00000000000c','admin','uitnodiging'),
 ('80000000-0000-0000-0000-000000000008','b0000000-0000-0000-0000-00000000000b','performance_marketeer','uitnodiging');
insert into bureau_uitnodigingen (agency_id, email, rol, token_hash, verloopt_op) values
 ('b0000000-0000-0000-0000-00000000000b','x@y.nl','viewer', repeat('a',64), now()+interval '7 day');
insert into bureau_aansluitverzoeken (agency_id, user_id, email, domein) values
 ('b0000000-0000-0000-0000-00000000000b','90000000-0000-0000-0000-000000000009','los@x.nl','x.nl');

-- ── 1. Rechten: de nieuwe tabellen en de domeinfunctie zijn alleen van de service-rol ──
select proef_eis(not has_table_privilege('authenticated','bureau_uitnodigingen','select') and not has_table_privilege('authenticated','bureau_uitnodigingen','insert')
  and not has_table_privilege('authenticated','bureau_aansluitverzoeken','select') and not has_table_privilege('authenticated','bureau_aansluitverzoeken','update')
  and not has_table_privilege('anon','bureau_uitnodigingen','select') and not has_table_privilege('anon','bureau_aansluitverzoeken','select'),
  '1a anon en authenticated: geen rechten op beide nieuwe tabellen');
select proef_eis(not has_function_privilege('authenticated','app_bureaus_op_beheerdersdomein(text)','execute')
  and not has_function_privilege('anon','app_bureaus_op_beheerdersdomein(text)','execute'), '1b anon en authenticated: de domeinfunctie niet uitvoerbaar');
select proef_eis((select relrowsecurity from pg_class where relname='bureau_uitnodigingen') and (select relrowsecurity from pg_class where relname='bureau_aansluitverzoeken')
  and (select count(*) from pg_policies where tablename in ('bureau_uitnodigingen','bureau_aansluitverzoeken')) = 0, '1c RLS aan op beide, zonder policy');
select proef_eis(not has_table_privilege('authenticated','user_agencies','update') and not has_table_privilege('authenticated','user_agencies','insert'),
  '1d authenticated kan user_agencies (en dus de rol per bureau) niet zelf schrijven');
set request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
set role authenticated;
select proef_faalt($$select count(*) from bureau_uitnodigingen$$, '42501', '1e een admin leest bureau_uitnodigingen niet');
select proef_faalt($$select * from app_bureaus_op_beheerdersdomein('bureau-a.nl')$$, '42501', '1f een admin voert de domeinfunctie niet uit');
select proef_faalt($$update user_agencies set rol = 'admin' where user_id = auth.uid()$$, '42501', '1g een gebruiker zet zijn eigen rol per bureau niet');
reset role;

-- ── 2. Admin van A (1) leest niets van B ──
set request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
set role authenticated;
select proef_eis(not exists (select 1 from user_clients where client_id in ('cB1','cB2')), '2a admin A: geen user_clients met B-klanten (ook niet van collega 8 en mix 5)');
select proef_eis(exists (select 1 from user_clients where user_id='80000000-0000-0000-0000-000000000008' and client_id='cA2'), '2b admin A: wel de A-klant van collega 8');
select proef_eis(not exists (select 1 from user_roles where user_id='20000000-0000-0000-0000-000000000002'), '2c admin A: de rol van admin B niet');
select proef_eis(not exists (select 1 from user_agencies where agency_id <> 'a0000000-0000-0000-0000-00000000000a'), '2d admin A: geen lidmaatschappen van andere bureaus');
select proef_eis(not exists (select 1 from app_zichtbare_klanten() k where k not like 'cA%') and not exists (select 1 from accounts where client_id not like 'cA%'), '2e admin A: klanten en accounts alleen van A');
reset role;

-- ── 3. Gemengd (5): admin in A, meekijker in B met cB1 ──
set request.jwt.claim.sub = '50000000-0000-0000-0000-000000000005';
set role authenticated;
select proef_eis((select app_ziet_hele_bureau()) = false, '3a gemengd: app_ziet_hele_bureau() is de strenge kant (false)');
select proef_eis((select string_agg(k, ',' order by k) from app_zichtbare_klanten() k) = 'cA1,cA2,cB1', '3b gemengd: heel A, en in B alleen cB1');
select proef_eis(app_can_read_client('cB1') and not app_can_read_client('cB2') and app_can_read_client('cA2'), '3c gemengd: can_read cB1 ja, cB2 nee, cA2 ja');
select proef_eis(not exists (select 1 from user_roles where user_id='20000000-0000-0000-0000-000000000002'), '3d gemengd: de rol van admin B niet');
select proef_eis(not exists (select 1 from user_clients where client_id = 'cB2'), '3e gemengd: de klant van een B-collega niet');
select proef_eis(not exists (select 1 from user_agencies where agency_id='b0000000-0000-0000-0000-00000000000b' and user_id <> auth.uid())
  and exists (select 1 from user_agencies where agency_id='a0000000-0000-0000-0000-00000000000a' and user_id <> auth.uid()), '3f gemengd: leden van A wel, van B niet');
select proef_eis(not exists (select 1 from code_rood), '3g gemengd: een policy op app_ziet_hele_bureau() geeft niets (streng)');
reset role;

-- ── 4. Rol per bureau tegenover user_roles ──
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000006';
set role authenticated;
select proef_eis((select app_ziet_hele_bureau()) and (select string_agg(k, ',' order by k) from app_zichtbare_klanten() k) = 'cC1',
  '4a viewer in user_roles maar admin in C (enige bureau): heel C');
select proef_eis(exists (select 1 from user_roles where user_id='bb000000-0000-0000-0000-0000000000bb'), '4b admin in C: leest de rol van een C-collega');
reset role;
set request.jwt.claim.sub = '80000000-0000-0000-0000-000000000008';
set role authenticated;
select proef_eis((select string_agg(k, ',' order by k) from app_zichtbare_klanten() k) = 'cA1,cA2,cB1,cB2'
  and not exists (select 1 from user_roles where user_id <> auth.uid()), '4c pm in A en B: alle klanten van beide, geen rollen van anderen');
reset role;
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
set role authenticated;
select proef_eis(not exists (select 1 from user_clients where client_id like 'cA%')
  and exists (select 1 from user_clients where user_id='80000000-0000-0000-0000-000000000008' and client_id='cB2'), '4d admin B: van gedeelde collega''s alleen de B-klanten');
select proef_eis(not exists (select 1 from user_agencies where agency_id='a0000000-0000-0000-0000-00000000000a'), '4e admin B: geen A-lidmaatschappen van gedeelde collega''s');
reset role;
set request.jwt.claim.sub = '70000000-0000-0000-0000-000000000007';
set role authenticated;
select proef_eis((select count(*) from app_zichtbare_klanten()) = 5 and (select count(*) from user_agencies) = 15, '4f platform: alles');
reset role;

-- ── 5. De domeinfunctie (als service-rol) ──
set role service_role;
select proef_eis((select string_agg(name, ',') from app_bureaus_op_beheerdersdomein('bureau-a.nl')) = 'Bureau A', '5a bureau-a.nl: Bureau A');
select proef_eis(not exists (select 1 from app_bureaus_op_beheerdersdomein('bureau-d.nl')), '5b een onbevestigde beheerder telt niet');
select proef_eis(not exists (select 1 from app_bureaus_op_beheerdersdomein('bureau-p.nl')), '5c een platformbeheerder telt niet');
select proef_eis((select string_agg(name, ',') from app_bureaus_op_beheerdersdomein('bureau-c.nl')) = 'Bureau C', '5d de rol per bureau telt (viewer in user_roles, admin in C)');
select proef_eis(exists (select 1 from app_bureaus_op_beheerdersdomein('BUREAU-B.NL')), '5e hoofdletterongevoelig');
select proef_eis(not exists (select 1 from app_bureaus_op_beheerdersdomein('')) and not exists (select 1 from app_bureaus_op_beheerdersdomein('%')), '5f leeg en % geven niets');
select proef_eis(not exists (select 1 from app_bureaus_op_beheerdersdomein('bureau-e.nl')), '5g een gedeactiveerde (gebande) beheerder telt niet');
select proef_eis(not exists (select 1 from app_bureaus_op_beheerdersdomein('bureau-f.nl')), '5h een verwijderde beheerder telt niet');
select proef_eis((select string_agg(name, ',') from app_bureaus_op_beheerdersdomein('bureau-g.nl')) = 'Bureau G', '5i een verlopen ban telt weer');
reset role;

select 'PROEF 139 GESLAAGD';
