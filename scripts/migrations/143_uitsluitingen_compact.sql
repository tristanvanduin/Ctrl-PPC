-- 143_uitsluitingen_compact.sql
--
-- STATUS: GEDRAAID op 12 december 2026 (akkoord eigenaar). Klaargezet op 11 december 2026. Draaien pas met akkoord van de eigenaar, en pas NA de deploy van
-- de code die hem kent (lib/sync/uitsluitingen-opslag.ts): oude code zou daarna naar de view proberen te schrijven en
-- de dataset ads_negative_keywords laten mislukken (luid, niet stil). De code werkt zonder deze migratie zoals vroeger.
--   node scripts/supabase-sql.mjs --file scripts/migrations/143_uitsluitingen_compact.sql
--
-- WAT HET IS. ads_negative_keywords (migratie 022) wordt een momentopname zonder vermenigvuldiging: de inhoud van een
-- gedeelde uitsluitingslijst staat er één keer in, niet één keer per campagne waaraan hij hangt.
--   ads_negative_keywords_opslag  de fysieke tabel: losse uitsluitingen (campagne, advertentiegroep) ongewijzigd, en elke
--                                 lijstterm één keer met campaign_name '' (dezelfde kolommen en sleutel als 022);
--   ads_negative_list_links       per klant welke lijst aan welke campagne hangt;
--   ads_negative_keywords         een VIEW (security_invoker) die de lijsten per campagne uitvouwt: dezelfde kolommen en
--                                 rijen als de tabel van vroeger. Geen lezer verandert: de maandroute, de Second Opinion,
--                                 lib/analysis/uitsluitingen-telling.ts, de functie uitsluitingen_inventaris (133, een
--                                 SQL-functie die de naam bij het draaien opzoekt) en de terugtest (synced_at) lezen hem.
--
-- WAAROM. Gemeten op 11 december 2026 (alleen SELECT):
--   ads_negative_keywords: 255 MB (139 MB tabel, 117 MB indexen, waarvan 104 MB de primaire sleutel), 496.235 rijen
--   (count(*); n_live_tup schat 491.235), 0 dode rijen. Per klant één synced_at (9 tot en met 11 december, door de
--   wekelijkse laag: 2.636, 2.660 en 490.939 rijen); geen klant heeft er meer dan één, en geen lijstterm verschilt in
--   synced_at tussen campagnes. GEEN historie en GEEN stapeling: elke sync vervangt de klant (replaceBatch) en de sleutel
--   van 022 laat geen dubbelen toe. Wel VERMENIGVULDIGING:
--     lijstrijen (level shared_set)        296.764   (een lijst maal elke gekoppelde campagne)
--     unieke lijsttermen                   53.311    (klant, lijst, tekst, matchtype)
--     koppelingen lijst aan campagne       395
--     losse uitsluitingen                  199.471   (echt per campagne of advertentiegroep: blijven)
--   Eén klant: 174.375 lijstrijen voor 20 lijsten aan 63 campagnes; een andere 81.285 voor 3.596 unieke termen.
--   Tuplegrootte (pg_column_size): alles 69,4 MB, los 25,8 MB, de lijsttermen één keer 5,8 MB.
--
-- TELLING VOORAF EN ACHTERAF (op de stand van 11 december 2026; de echte aantallen meldt de migratie zelf met notices):
--   vooraf   ads_negative_keywords (tabel)        496.235 rijen   255 MB
--   achteraf ads_negative_keywords_opslag         252.782 rijen   (199.471 los + 53.311 lijsttermen)
--            ads_negative_list_links                  395 rijen
--            ads_negative_keywords (view)         496.235 rijen   (moet gelijk zijn aan vooraf; anders breekt hij af)
--   Verwachte omvang van opslag en koppelingen samen:
--     direct na de migratie (vers gevuld, geen lucht)   ~100 MB: tuples ~31 MB, heap ~35 MB, primaire sleutel ~55 MB
--                                                       (de sleutel is breed: zeven tekstkolommen), clientindex ~6 MB;
--     stabiel na een paar weken omloop                  ~125 MB: replaceBatch wist en vult de klant bij elke volledige
--                                                       ophaal opnieuw, dus komt er dezelfde lucht als in de oude tabel
--                                                       (heap 139 MB voor 66 MB tuples, factor ~2,1): heap ~65 MB.
--   Besparing dus ~130 MB stabiel (~155 MB direct); de database van 719 naar ~590 MB. Evenredig met het echte aantal
--   uitsluitingen: er stapelt niets.
--
-- DE ANDERE GROTE TABELLEN (zelfde meting, 11 december 2026): NERGENS STAPELING. Geen dubbele rijen en geen historie
-- per sync; wel LUCHT door omloop. Elke sync doet delete+insert per klant (replaceBatch, vervangMaanden); autovacuum geeft
-- de ruimte vrij voor hergebruik, maar maakt de bestanden niet kleiner. Tuples (pg_column_size) tegen heap + indexen:
--     fact_dimension                 37.073 rijen    tuples  8,5 MB   heap 32 MB   indexen 35 MB   (67 MB)
--     ads_search_terms_monthly       10.437 rijen    tuples  2,4 MB   heap 19 MB   indexen 21 MB   (40 MB)
--     ads_search_terms_wasteful       9.363 rijen    tuples  1,6 MB   heap 15 MB   indexen 12 MB   (27 MB)
--     ads_keyword_inventaris         48.998 rijen    tuples   13 MB   heap 23 MB   indexen  6 MB   (29 MB)
--     google_ads_rsa_assets          40.212 rijen    tuples  9,9 MB   heap 18 MB   indexen  5 MB   (23 MB)
--     ads_shopping_products          31.496 rijen    tuples  8,9 MB   heap 14 MB   indexen  3 MB   (17 MB)
--     ads_pmax_search_terms_monthly 115.501 rijen    tuples   15 MB   heap 19 MB   indexen 14 MB   (33 MB)
--   Bijvoorbeeld ads_negative_keywords zelf: 2.118.041 inserts en 1.621.806 deletes sinds de laatste statistiekreset voor
--   ~496.000 levende rijen; de omvang van de zoektermtabellen komt net zo uit omloop, niet uit dubbele rijen. Daar hoort
--   geen codewijziging bij. Wie de ruimte terug wil: een eenmalige VACUUM FULL (ACCESS EXCLUSIVE, seconden op deze
--   omvang) op fact_dimension, ads_search_terms_monthly en ads_search_terms_wasteful levert ~100 MB op. NIET in dit
--   bestand (VACUUM FULL kan niet in een transactie), NIET GEDRAAID, alleen met akkoord van de eigenaar, buiten een sync
--   (zelfde controle als hieronder), los per tabel:
--     vacuum (full, analyze) fact_dimension;
--     vacuum (full, analyze) ads_search_terms_monthly;
--     vacuum (full, analyze) ads_search_terms_wasteful;
--   Binnen een paar weken groeit de lucht deels terug; dat is het evenwicht van delete+insert, geen lek.
--
-- WANNEER DRAAIEN. Alleen als er geen sync loopt (de nachtsync draait elk uur per accounttijdzone, er is geen rustig
-- venster meer). Controleer vlak ervoor; moet 0 geven:
--   select count(*) from sync_runs where status = 'running' and started_at > now() - interval '2 hours';
-- De migratie neemt daarnaast zelf een lock (lock_timeout 10 s, SHARE ROW EXCLUSIVE op ads_negative_keywords): schrijvers
-- wachten, lezers niet, zodat telling, kopie, vergelijking en drop dezelfde stand zien. Een sync die op dat moment wil
-- schrijven, wacht tot de commit; daarna schrijft hij naar de view en mislukt die dataset luid (oude code) of naar de
-- opslag (nieuwe code). Komt de lock er niet binnen 10 s, dan breekt hij af en is er niets veranderd: opnieuw proberen
-- (geproefd tegen een wegwerp-Postgres 16 met een schrijvende transactie ernaast: afgebroken na 10 s, tabel ongewijzigd).
-- Gemeten: de aggregatie over 296.764 lijstrijen duurt 0,34 s; de hele migratie (~250.000 inserts met sleutel) blijft
-- ruim binnen de statement_timeout van 2 minuten van de Management API.
--
-- IDEMPOTENT. Alles staat in één DO-blok dat alleen iets doet als ads_negative_keywords nog een TABEL is (relkind 'r').
-- Is hij al een view, dan meldt hij dat en doet hij niets. De view wordt met create or replace gezet.
-- Hij controleert vóór het weggooien van de oude tabel dat de view per klant precies evenveel rijen geeft als de tabel
-- had, en breekt anders af (de transactie draait alles terug).
--
-- RECHTEN. Zoals de tabel van 022: RLS aan zonder policies (alleen de service-rol leest en schrijft); de view leest als
-- de aanroeper (security_invoker), en anon en authenticated krijgen er niets op.
--
-- TERUGWEG (de uitgevouwen tabel van 022 terug, met zijn check, not null, defaults, sleutel, index en rechten):
--   begin;
--   set local lock_timeout = '10s';
--   lock table ads_negative_keywords_opslag, ads_negative_list_links in share row exclusive mode;
--   create table ads_negative_keywords_terug (like ads_negative_keywords_opslag including all);
--   insert into ads_negative_keywords_terug select * from ads_negative_keywords;   -- de view: uitgevouwen
--   drop view ads_negative_keywords;
--   alter table ads_negative_keywords_terug rename to ads_negative_keywords;
--   alter index if exists ads_negative_keywords_terug_client_id_idx rename to idx_negative_keywords_client;
--   alter table ads_negative_keywords rename constraint ads_negative_keywords_terug_pkey to ads_negative_keywords_pkey;
--   alter table ads_negative_keywords rename constraint ads_negative_keywords_opslag_level_check to ads_negative_keywords_level_check;
--   alter table ads_negative_keywords enable row level security;
--   revoke all on ads_negative_keywords from anon, authenticated;
--   grant select, insert, update, delete on ads_negative_keywords to service_role;
--   drop table ads_negative_list_links; drop table ads_negative_keywords_opslag;
--   commit;
-- `like ... including all` neemt de check op level, de not null's, de defaults ('' en now()), de primaire sleutel en de
-- clientindex mee: dezelfde vorm als 022 (die tabel had dezelfde kolommen, check en sleutel). De code schrijft dan vanzelf
-- weer uitgevouwen (de koppelingstabel bestaat niet meer). Geproefd tegen een wegwerp-Postgres 16 (11 december 2026): heen,
-- tweede keer (niets te doen), terug; daarna weigert de tabel level 'x' en hebben alleen de eigenaar en service_role rechten.

begin;

-- Niet eeuwig wachten op een lock (ook de drop vraagt ACCESS EXCLUSIVE): na 10 s afbreken, dan is er niets veranderd.
set local lock_timeout = '10s';

do $$
declare
  vooraf bigint;
  los bigint;
  lijsttermen bigint;
  koppelingen bigint;
  achteraf bigint;
  afwijkend bigint;
begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'public' and c.relname = 'ads_negative_keywords' and c.relkind = 'r') then
    raise notice '143: ads_negative_keywords is geen tabel meer (al gedraaid); niets te doen';
    return;
  end if;

  -- Schrijvers (de sync: replaceBatch) wachten tot de commit, lezers niet: telling vooraf, kopie, vergelijking en drop
  -- zien zo dezelfde stand (READ COMMITTED geeft elke opdracht anders zijn eigen moment).
  lock table ads_negative_keywords in share row exclusive mode;

  select count(*) into vooraf from ads_negative_keywords;
  raise notice '143 vooraf: ads_negative_keywords % rijen (%)', vooraf, pg_size_pretty(pg_total_relation_size('ads_negative_keywords'));

  create table if not exists ads_negative_keywords_opslag (
    client_id      text not null,
    level          text not null check (level in ('campaign', 'ad_group', 'shared_set')),
    campaign_name  text not null default '',
    ad_group_name  text not null default '',
    list_name      text not null default '',
    keyword_text   text not null,
    match_type     text not null,
    synced_at      timestamptz not null default now(),
    primary key (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type)
  );
  create index if not exists idx_negative_keywords_opslag_client on ads_negative_keywords_opslag (client_id);
  comment on table ads_negative_keywords_opslag is
    'Uitsluitingszoekwoorden: los per campagne/advertentiegroep, en elke term van een gedeelde lijst één keer (campaign_name leeg). Gelezen via de view ads_negative_keywords. Migratie 143.';

  create table if not exists ads_negative_list_links (
    client_id      text not null,
    list_name      text not null,
    campaign_name  text not null,
    synced_at      timestamptz not null default now(),
    primary key (client_id, list_name, campaign_name)
  );
  create index if not exists idx_negative_list_links_campagne on ads_negative_list_links (client_id, campaign_name);
  comment on table ads_negative_list_links is
    'Welke gedeelde uitsluitingslijst aan welke campagne hangt (ook de lijst op accountniveau, over de campagnes waarvoor hij geldt). Migratie 143.';

  insert into ads_negative_keywords_opslag (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at)
  select client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at
  from ads_negative_keywords
  where level <> 'shared_set'
  on conflict do nothing;
  get diagnostics los = row_count;

  insert into ads_negative_keywords_opslag (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at)
  select client_id, 'shared_set', '', '', list_name, keyword_text, match_type, max(synced_at)
  from ads_negative_keywords
  where level = 'shared_set'
  group by client_id, list_name, keyword_text, match_type
  on conflict do nothing;
  get diagnostics lijsttermen = row_count;

  insert into ads_negative_list_links (client_id, list_name, campaign_name, synced_at)
  select client_id, list_name, campaign_name, max(synced_at)
  from ads_negative_keywords
  where level = 'shared_set' and campaign_name <> ''
  group by client_id, list_name, campaign_name
  on conflict do nothing;
  get diagnostics koppelingen = row_count;

  -- Eerst vergelijken (de view bestaat nog niet onder de oude naam): de uitvouwing per klant tegen de tabel.
  select count(*) into afwijkend from (
    select coalesce(t.client_id, v.client_id) as client_id
    from (select client_id, count(*) as n from ads_negative_keywords group by client_id) t
    full join (
      select client_id, sum(n) as n from (
        select client_id, count(*) as n from ads_negative_keywords_opslag where not (level = 'shared_set' and campaign_name = '') group by client_id
        union all
        select k.client_id, count(*) from ads_negative_keywords_opslag k
          join ads_negative_list_links l on l.client_id = k.client_id and l.list_name = k.list_name
          where k.level = 'shared_set' and k.campaign_name = '' group by k.client_id
      ) d group by client_id
    ) v on v.client_id = t.client_id
    where t.n is distinct from v.n
  ) x;
  if afwijkend > 0 then
    raise exception '143: de uitvouwing wijkt bij % klant(en) af van de tabel; niets gewijzigd', afwijkend;
  end if;

  drop table ads_negative_keywords;

  create or replace view ads_negative_keywords with (security_invoker = true) as
    select k.client_id, k.level, k.campaign_name, k.ad_group_name, k.list_name, k.keyword_text, k.match_type, k.synced_at
    from ads_negative_keywords_opslag k
    where not (k.level = 'shared_set' and k.campaign_name = '')
    union all
    select k.client_id, k.level, l.campaign_name, k.ad_group_name, k.list_name, k.keyword_text, k.match_type, k.synced_at
    from ads_negative_keywords_opslag k
    join ads_negative_list_links l on l.client_id = k.client_id and l.list_name = k.list_name
    where k.level = 'shared_set' and k.campaign_name = '';
  comment on view ads_negative_keywords is
    'De uitsluitingen per campagne (gedeelde lijsten uitgevouwen over ads_negative_list_links), dezelfde vorm als de tabel van migratie 022. Migratie 143.';

  select count(*) into achteraf from ads_negative_keywords;
  raise notice '143 achteraf: opslag % rijen (% los, % lijsttermen), koppelingen %, view % rijen (vooraf %)',
    los + lijsttermen, los, lijsttermen, koppelingen, achteraf, vooraf;
  if achteraf <> vooraf then
    raise exception '143: de view geeft % rijen, de tabel had er %; teruggedraaid', achteraf, vooraf;
  end if;
end $$;

-- Rechten (ook bij een tweede keer draaien: herhaalbaar).
alter table ads_negative_keywords_opslag enable row level security;
alter table ads_negative_list_links enable row level security;
revoke all on ads_negative_keywords_opslag from anon, authenticated;
revoke all on ads_negative_list_links from anon, authenticated;
revoke all on ads_negative_keywords from anon, authenticated;
grant select, insert, update, delete on ads_negative_keywords_opslag to service_role;
grant select, insert, update, delete on ads_negative_list_links to service_role;
grant select on ads_negative_keywords to service_role;

commit;

-- Na het draaien (los, buiten de transactie): node scripts/check-datagrond.mjs --vernieuw, en de twee tabellen uit
-- KLAARGEZET in scripts/check-datagrond.mjs halen.
