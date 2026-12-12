-- De proef van migratie 137 (scripts/proef-137/proef.sh): na stub.sql en de migratie. Elke eis die niet klopt, stopt
-- de proef met "EIS MISLUKT: ..." (ON_ERROR_STOP). Wat getoetst wordt: de functies (vastleggen, ongedaan, de foutcodes),
-- de unieke indexen (ook in de koppeltabellen: de oude weg), de bureaugrens (trigger), en de leesrechten per rol
-- (review 10 december 2026: een gebruiker en een meekijker lazen controle_afwijking en het bewijs).
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.eis(ok boolean, wat text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'EIS MISLUKT: %', wat; end if;
  raise notice 'ok  %', wat;
end $$;
-- Een aanroep die moet falen, met de foutcode of een tekst in de melding.
create function pg_temp.faalt(sqltekst text, verwacht text, wat text) returns void language plpgsql as $$
begin
  begin
    execute sqltekst;
  exception when others then
    if sqlstate = verwacht or sqlerrm like '%' || verwacht || '%' then raise notice 'ok  % (% %)', wat, sqlstate, sqlerrm; return; end if;
    raise exception 'EIS MISLUKT: % gaf % %, verwacht %', wat, sqlstate, sqlerrm, verwacht;
  end;
  raise exception 'EIS MISLUKT: % lukte, verwacht %', wat, verwacht;
end $$;

insert into agencies values ('aaaaaaaa-0000-4000-8000-000000000001'),('bbbbbbbb-0000-4000-8000-000000000002');
insert into accounts values ('a1','aaaaaaaa-0000-4000-8000-000000000001','Acme'),('a2','aaaaaaaa-0000-4000-8000-000000000001','Zenith'),('b1','bbbbbbbb-0000-4000-8000-000000000002','Ander');
insert into kanaal_accountcatalogus (agency_id, platform, account_id, naam, valuta, domeinen, hoofddomein) values
 ('aaaaaaaa-0000-4000-8000-000000000001','meta','act_1001','Acme','EUR','{acme.nl}','acme.nl'),
 ('aaaaaaaa-0000-4000-8000-000000000001','meta','act_1002','Zenith','EUR','{}',null),
 ('bbbbbbbb-0000-4000-8000-000000000002','meta','act_1001','Acme via B','EUR','{}',null),
 ('bbbbbbbb-0000-4000-8000-000000000002','meta','act_9009','Ander','EUR','{}',null),
 ('aaaaaaaa-0000-4000-8000-000000000001','linkedin','urn:li:sponsoredAccount:5001','Acme LI','EUR','{}',null),
 ('aaaaaaaa-0000-4000-8000-000000000001','microsoft','7001','Acme MS','EUR','{}',null);

-- ── Vastleggen en de grenzen ────────────────────────────────────────────────
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a1','meta','act_1001','automatisch',0.97,'{"regels":[],"alternatieven":[{"accountId":"act_1002","kans":0.4}]}',null) is not null, '1 vastleggen: grootboek');
select pg_temp.eis((select status from meta_connections where client_id='a1' and ad_account_id='act_1001') = 'active', '1 en de koppeltabel in dezelfde transactie');
-- Eis 2 en 9 gelden voor 137 alleen. Migratie 142 (gedeelde accounts) maakt dit per bureau: daar MAG een ander bureau
-- hetzelfde account koppelen; dat toetst scripts/proef-142/proef.sh.
select pg_temp.faalt($$select kanaal_koppeling_vastleggen('bbbbbbbb-0000-4000-8000-000000000002','b1','meta','act_1001','handmatig',null,'{}',null)$$, '23505', '2 hetzelfde account bij een klant van een ander bureau');
select pg_temp.faalt($$select kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','b1','meta','act_1002','handmatig',null,'{}',null)$$, 'ander_bureau', '3 klant van een ander bureau');
select pg_temp.faalt($$select kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a2','meta','act_9009','handmatig',null,'{}',null)$$, 'niet_in_catalogus', '4 account uit de catalogus van een ander bureau');
select pg_temp.faalt($$insert into kanaal_koppelingen (agency_id, client_id, platform, account_id, stand, bron) values ('aaaaaaaa-0000-4000-8000-000000000001','b1','meta','act_1002','afgewezen','voorstel')$$, 'hoort niet bij bureau', '5 trigger: direct schrijven met een klant van een ander bureau');
select pg_temp.faalt(format('select kanaal_koppeling_ongedaan(%L, %L, null)', (select id from kanaal_koppelingen limit 1), 'bbbbbbbb-0000-4000-8000-000000000002'), 'niet_gevonden', '6 ongedaan door een ander bureau');
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a1','linkedin','urn:li:sponsoredAccount:5001','voorstel',0.8,'{}',null) is not null
  and kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a1','microsoft','7001','voorstel',0.8,'{}',null) is not null, '7 LinkedIn en Microsoft vastleggen');
select pg_temp.eis((select count(*) from linkedin_connections where client_id='a1' and status='active') = 1 and (select count(*) from microsoft_connections where client_id='a1' and status='active') = 1, '7 en hun koppeltabellen');
select pg_temp.eis(kanaal_koppeling_ongedaan((select id from kanaal_koppelingen where platform='meta' and stand='gekoppeld'), 'aaaaaaaa-0000-4000-8000-000000000001', null) = 'ongedaan', '8 ongedaan maken');
select pg_temp.eis((select status from meta_connections where client_id='a1') = 'disabled' and (select vorige_stand from kanaal_koppelingen where platform='meta' and stand='ongedaan') = 'gekoppeld', '8 koppeltabel disabled, grootboek onthoudt dat het gekoppeld was');
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a1','meta','act_1001','handmatig',null,'{}',null) is not null, '8 en opnieuw koppelen kan (door een mens)');
select pg_temp.faalt($$insert into meta_connections (client_id, ad_account_id, token_ref) values ('a2','act_1001','bureau')$$, '23505', '9 de oude weg: hetzelfde account bij een tweede klant');
select pg_temp.eis((select count(*) from information_schema.columns where table_name='kanaal_accountcatalogus' and column_name in ('hoofddomein','signalen_at','signalen_poging_at','signalen_mislukt')) = 4, '10 de catalogus heeft hoofddomein, signalen_at en de laatste poging (signalen_poging_at, signalen_mislukt)');

-- ── Leesrechten per rol ─────────────────────────────────────────────────────
update kanaal_koppelingen set controle_at = now(), controle_afwijking = array['ander domein: account x.nl; klant acme.nl'] where stand = 'gekoppeld' and platform = 'meta';

-- Een admin van bureau A (ziet het hele bureau).
set role authenticated;
select set_config('t.platform','f',false), set_config('t.bureau','aaaaaaaa-0000-4000-8000-000000000001',false), set_config('t.heel','t',false), set_config('t.klanten','a1,a2',false);
select pg_temp.eis((select count(*) from kanaal_koppelingen) = 0, '11 gebruiker van A leest het grootboek niet (geen controle, geen bewijs)');
select pg_temp.eis((select count(*) from kanaal_koppelingen where controle_afwijking is not null) = 0 and (select count(*) from kanaal_koppelingen where bewijs ? 'alternatieven') = 0, '11 ook niet gefilterd op controle of bewijs');
select pg_temp.eis((select count(*) from kanaal_accountcatalogus) = 4 and (select count(*) from kanaal_accountcatalogus where agency_id <> 'aaaaaaaa-0000-4000-8000-000000000001') = 0, '11 wel de eigen catalogus, niet die van B');
-- Een meekijker van A met klant a1.
select set_config('t.heel','f',false), set_config('t.klanten','a1',false);
select pg_temp.eis((select count(*) from kanaal_koppelingen) = 0, '12 meekijker leest het grootboek niet');
select pg_temp.eis((select count(*) from kanaal_accountcatalogus) = 0, '12 meekijker leest de catalogus niet');
-- Een admin van bureau B.
select set_config('t.bureau','bbbbbbbb-0000-4000-8000-000000000002',false), set_config('t.heel','t',false), set_config('t.klanten','b1',false);
select pg_temp.eis((select count(*) from kanaal_accountcatalogus) = 2 and (select count(*) from kanaal_accountcatalogus where agency_id <> 'bbbbbbbb-0000-4000-8000-000000000002') = 0, '13 bureaugrens: B ziet alleen zijn eigen catalogus');
select pg_temp.eis((select count(*) from kanaal_koppelingen) = 0, '13 en geen grootboek');
-- Schrijven en de functies: nooit als ingelogde gebruiker.
select pg_temp.faalt($$insert into kanaal_koppelingen (agency_id, client_id, platform, account_id, stand, bron) values ('bbbbbbbb-0000-4000-8000-000000000002','b1','meta','act_9009','gekoppeld','handmatig')$$, '42501', '14 gebruiker schrijft niet in het grootboek');
select pg_temp.faalt($$update kanaal_accountcatalogus set naam = 'x'$$, '42501', '14 gebruiker wijzigt de catalogus niet');
select pg_temp.faalt($$select kanaal_koppeling_vastleggen('bbbbbbbb-0000-4000-8000-000000000002','b1','meta','act_9009','handmatig',null,'{}',null)$$, '42501', '14 gebruiker roept vastleggen niet aan');
select pg_temp.faalt($$select kanaal_koppeling_ongedaan(gen_random_uuid(),'bbbbbbbb-0000-4000-8000-000000000002',null)$$, '42501', '14 gebruiker roept ongedaan niet aan');
-- De platformbeheerder.
select set_config('t.platform','t',false), set_config('t.bureau','',false), set_config('t.heel','f',false), set_config('t.klanten','',false);
select pg_temp.eis((select count(*) from kanaal_koppelingen where controle_afwijking is not null) = 1 and (select count(*) from kanaal_koppelingen where bewijs ? 'alternatieven') >= 1, '15 platform leest de domeincontrole en het bewijs');
select pg_temp.eis((select count(*) from kanaal_accountcatalogus) = 6, '15 platform leest elke catalogus');
reset role;
set role anon;
select pg_temp.faalt($$select count(*) from kanaal_koppelingen$$, '42501', '16 anon leest het grootboek niet');
select pg_temp.faalt($$select count(*) from kanaal_accountcatalogus$$, '42501', '16 anon leest de catalogus niet');
reset role;

-- ── Een klant verwijderen (gedocumenteerd: het grootboek gaat mee) ──────────
delete from meta_connections where client_id = 'a2';
delete from accounts where client_id = 'a2';
select pg_temp.eis((select count(*) from kanaal_koppelingen where client_id = 'a2') = 0, '17 klant zonder grootboek verwijderd');
insert into accounts values ('a3','aaaaaaaa-0000-4000-8000-000000000001','Derde');
select kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a3','meta','act_1002','handmatig',null,'{}',null);
delete from meta_connections where client_id = 'a3';
delete from accounts where client_id = 'a3';
select pg_temp.eis((select count(*) from kanaal_koppelingen where client_id = 'a3') = 0, '17 met de klant verdwijnt zijn grootboek (on delete cascade)');

\echo PROEF 137 GESLAAGD
