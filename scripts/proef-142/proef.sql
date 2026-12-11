-- De proef van migratie 142 (scripts/proef-142/proef.sh): na de stub van 137, migratie 137 en 142 (twee keer). Elke eis
-- die niet klopt, stopt de proef met "EIS MISLUKT: ...". Wat getoetst wordt (docs/gedeelde-accounts.md):
--   - twee bureaus mogen elk een eigen klant op hetzelfde Meta-, LinkedIn- en Microsoft-account hebben, in de
--     koppeltabellen (de oude weg) en in het grootboek (vastleggen);
--   - binnen één bureau blijft het één klant per account (23505);
--   - accounts: hetzelfde Google-account bij twee bureaus mag, twee keer in één bureau niet;
--   - agency_id in de koppeltabellen komt altijd uit accounts (ook als de aanroeper iets anders meegeeft), en volgt een
--     wijziging van het bureau van de klant;
--   - de oude indexen van 137 zijn weg.
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.eis(ok boolean, wat text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'EIS MISLUKT: %', wat; end if;
  raise notice 'ok  %', wat;
end $$;
-- Een aanroep die moet lukken; een fout wordt een EIS MISLUKT met de melding erbij.
create function pg_temp.lukt(sqltekst text, wat text) returns void language plpgsql as $$
begin
  begin
    execute sqltekst;
  exception when others then
    raise exception 'EIS MISLUKT: % gaf % %', wat, sqlstate, sqlerrm;
  end;
  raise notice 'ok  %', wat;
end $$;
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

-- Twee bureaus. A heeft een oude klant gads-1234567890, B een nieuwe op hetzelfde Google-account.
insert into agencies values ('aaaaaaaa-0000-4000-8000-000000000001'),('bbbbbbbb-0000-4000-8000-000000000002');
insert into accounts (client_id, agency_id, name, source, external_id) values
 ('gads-1234567890','aaaaaaaa-0000-4000-8000-000000000001','Klant van A','google-ads','1234567890'),
 ('gads-1234567890-bbbbbbbb','bbbbbbbb-0000-4000-8000-000000000002','Klant van B','google-ads','1234567890'),
 ('a2','aaaaaaaa-0000-4000-8000-000000000001','Tweede van A','google-ads',null);
insert into kanaal_accountcatalogus (agency_id, platform, account_id, naam, valuta, domeinen, hoofddomein) values
 ('aaaaaaaa-0000-4000-8000-000000000001','meta','act_1001','Gedeeld','EUR','{}',null),
 ('bbbbbbbb-0000-4000-8000-000000000002','meta','act_1001','Gedeeld via B','EUR','{}',null),
 ('aaaaaaaa-0000-4000-8000-000000000001','linkedin','urn:li:sponsoredAccount:5001','Gedeeld LI','EUR','{}',null),
 ('bbbbbbbb-0000-4000-8000-000000000002','linkedin','urn:li:sponsoredAccount:5001','Gedeeld LI via B','EUR','{}',null),
 ('aaaaaaaa-0000-4000-8000-000000000001','microsoft','7001','Gedeeld MS','EUR','{}',null),
 ('bbbbbbbb-0000-4000-8000-000000000002','microsoft','7001','Gedeeld MS via B','EUR','{}',null);

-- ── accounts ─────────────────────────────────────────────────────────────────
select pg_temp.eis((select count(*) from accounts where external_id = '1234567890') = 2, '1 hetzelfde Google-account bij twee bureaus, elk een eigen klant');
select pg_temp.faalt($$insert into accounts (client_id, agency_id, name, source, external_id) values ('gads-1234567890-aaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','Dubbel','google-ads','1234567890')$$, '23505', '2 hetzelfde Google-account twee keer in één bureau');
select pg_temp.eis((select count(*) from pg_indexes where indexname = 'accounts_bureau_bron_extern') = 1, '2 de index accounts_bureau_bron_extern bestaat');

-- ── grootboek: vastleggen bij beide bureaus ─────────────────────────────────
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','gads-1234567890','meta','act_1001','handmatig',null,'{}',null) is not null, '3 A legt act_1001 vast');
select pg_temp.lukt($$select kanaal_koppeling_vastleggen('bbbbbbbb-0000-4000-8000-000000000002','gads-1234567890-bbbbbbbb','meta','act_1001','handmatig',null,'{}',null)$$, '4 B legt hetzelfde account vast bij zijn eigen klant');
select pg_temp.eis((select count(*) from meta_connections where ad_account_id = 'act_1001' and status = 'active') = 2, '4 en beide koppeltabelrijen staan actief');
select pg_temp.eis((select agency_id from meta_connections where client_id = 'gads-1234567890-bbbbbbbb') = 'bbbbbbbb-0000-4000-8000-000000000002'
  and (select agency_id from meta_connections where client_id = 'gads-1234567890') = 'aaaaaaaa-0000-4000-8000-000000000001', '4 de koppeltabel draagt het bureau van de klant (via de trigger)');
select pg_temp.faalt($$select kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','a2','meta','act_1001','handmatig',null,'{}',null)$$, '23505', '5 binnen één bureau: een tweede klant op hetzelfde account botst');
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','gads-1234567890','linkedin','urn:li:sponsoredAccount:5001','voorstel',0.9,'{}',null) is not null
  and kanaal_koppeling_vastleggen('bbbbbbbb-0000-4000-8000-000000000002','gads-1234567890-bbbbbbbb','linkedin','urn:li:sponsoredAccount:5001','voorstel',0.9,'{}',null) is not null, '6 LinkedIn: ook bij beide bureaus');
select pg_temp.eis(kanaal_koppeling_vastleggen('aaaaaaaa-0000-4000-8000-000000000001','gads-1234567890','microsoft','7001','voorstel',0.9,'{}',null) is not null
  and kanaal_koppeling_vastleggen('bbbbbbbb-0000-4000-8000-000000000002','gads-1234567890-bbbbbbbb','microsoft','7001','voorstel',0.9,'{}',null) is not null, '6 Microsoft: ook bij beide bureaus');
select pg_temp.eis(kanaal_koppeling_ongedaan((select id from kanaal_koppelingen where platform='meta' and agency_id='bbbbbbbb-0000-4000-8000-000000000002' and stand='gekoppeld'), 'bbbbbbbb-0000-4000-8000-000000000002', null) = 'ongedaan'
  and (select status from meta_connections where client_id='gads-1234567890') = 'active', '7 B maakt ongedaan; de koppeling van A blijft');

-- ── de oude weg (rechtstreeks in de koppeltabel) ────────────────────────────
select pg_temp.faalt($$insert into meta_connections (client_id, ad_account_id, token_ref) values ('a2','act_1001','bureau')$$, '23505', '8 de oude weg: binnen één bureau blijft het één klant per account');
insert into accounts (client_id, agency_id, name, source, external_id) values ('b2','bbbbbbbb-0000-4000-8000-000000000002','Tweede van B','meta',null);
insert into meta_connections (client_id, ad_account_id, token_ref, agency_id) values ('b2','act_2002','bureau','aaaaaaaa-0000-4000-8000-000000000001');
select pg_temp.eis((select agency_id from meta_connections where client_id='b2') = 'bbbbbbbb-0000-4000-8000-000000000002', '9 een meegegeven agency_id telt niet: accounts is de bron');
select pg_temp.faalt($$insert into microsoft_connections (client_id, account_id) values ('bestaat-niet','9999')$$, 'heeft geen bureau', '10 een koppeling zonder klant in accounts wordt geweigerd');
update accounts set agency_id = 'aaaaaaaa-0000-4000-8000-000000000001' where client_id = 'b2';
select pg_temp.eis((select agency_id from meta_connections where client_id='b2') = 'aaaaaaaa-0000-4000-8000-000000000001', '11 verandert het bureau van de klant, dan volgt de koppeling');

-- ── de indexen ───────────────────────────────────────────────────────────────
select pg_temp.eis((select count(*) from pg_indexes where indexname in ('meta_connections_een_klant_per_account','linkedin_connections_een_klant_per_account','microsoft_connections_een_klant_per_account','kanaal_koppelingen_een_klant_per_account')) = 0, '12 de indexen over alle bureaus (137) zijn weg');
select pg_temp.eis((select count(*) from pg_indexes where indexname like '%een_klant_per_account_per_bureau') = 4, '12 de vier indexen per bureau bestaan');
select pg_temp.eis((select count(*) from information_schema.columns where column_name = 'agency_id' and is_nullable = 'NO'
  and table_name in ('meta_connections','linkedin_connections','microsoft_connections')) = 3, '13 agency_id is NOT NULL in de drie koppeltabellen');

\echo PROEF 142 GESLAAGD
