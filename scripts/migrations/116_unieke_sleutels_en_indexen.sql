-- 116: de unieke sleutels die de upserts nodig hebben, en de leesindexen die bij de overzetting
--      niet zijn meegekomen.
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 6 december 2026 bij punt B1 van het Supabase-
-- veiligheidsonderzoek van 5 december 2026. Draaien pas met akkoord van de eigenaar, in de SQL-
-- editor van Supabase (als postgres), en VOORDAT Google Ads opnieuw gekoppeld wordt (B2): met een
-- werkende koppeling faalt de sync zonder deze sleutels op dertien datasets. Eén transactie; nog een
-- keer draaien verandert niets (de dubbelen zijn dan al weg, elke index bestaat al).
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Een upsert met onConflict wordt ON CONFLICT (kolommen), en Postgres eist daarvoor een unieke index
-- op precies die kolommen (zonder WHERE). Bij de overzetting naar dit project zijn er vijftien niet
-- meegekomen. Gevolg, per doel: fout 42P10 bij elke schrijfactie. Voor dertien Google-datasets
-- (waaronder de account- en campagnemaanden waaruit fact_core geprojecteerd wordt) merkt niemand dat
-- zolang de sync stilstaat; de maandanalyse sloeg zijn voorbereide context al sinds april niet op,
-- omdat de route de fout negeerde (sinds deze ronde gelogd). scripts/check-upsert-sleutels.mjs (poort
-- upsert-sleutels in scripts/gates.sh database) legt elk onConflict uit de code tegen de live indexen;
-- hij vond precies deze vijftien en geen andere.
--
-- NULLS NOT DISTINCT op twee tabellen. In google_ads_product_performance en
-- google_ads_checkout_funnel mogen sleutelkolommen NULL zijn, en in de eerste zijn campaign_id en
-- ad_group_id dat in ELKE rij (de sync zet ze op null als de API ze niet geeft). Een gewone unieke
-- index ziet twee NULLs als verschillend: ON CONFLICT botst dan nooit en elke sync voegt de rijen
-- opnieuw toe. Zo staan er nu 69 groepen dubbele rijen (228 te veel, van 297). De oorspronkelijke
-- definitie (scripts/monthly-pipeline-v2.sql) had die val; hier dus NULLS NOT DISTINCT, zoals de
-- live sleutels van ads_device/geo/network/audience_performance_monthly al hebben. Vereist
-- Postgres 15 of nieuwer (live: 17).
--
-- De identiteit van merchant_product_snapshots.id. Ook die is bij de overzetting verloren: de kolom is
-- bigint NOT NULL zonder default of identity, dus de upsert in lib/api/merchant-products.ts (die
-- geen id meestuurt) zou na de sleutel alsnog falen, nu op NOT NULL. De tabel is leeg. Terug zoals in
-- scripts/merchant-product-snapshots.sql: generated always as identity. Het is de enige tabel in
-- public met een id zonder default (nagekeken 6 december 2026).
--
-- Bij Merchant ontdubbelt lib/api/merchant-products.ts de rijen sinds deze ronde op offer_id vóór de
-- upsert: zonder dat gaf hetzelfde offer_id in twee feeds of talen na deze migratie fout 21000.
--
-- ── GEDRAGSVERANDERING: DE VOORBEREIDE MAANDCONTEXT ──────────────────────────
--
-- Met de sleutel op analysis_prepared_context lukt het opslaan van de voorbereide maandcontext weer.
-- Die opgeslagen rij heeft geen geldigheidsregel (niets wist hem na een sync of een herseede demo).
-- Daarom leest app/api/analysis/monthly/route.ts hem sinds deze ronde niet meer en bouwt elke run
-- de context vers op, zoals in de praktijk al sinds april gebeurde. De rij wordt alleen nog
-- vastgelegd. Zonder die wijziging zou deze migratie een cache zonder verversing stil aanzetten.
--
-- ── DE NAMEN ─────────────────────────────────────────────────────────────────
--
-- Uit de repo: merchant_product_snapshots_client_offer_unique staat er letterlijk. De andere stonden
-- als naamloze inline UNIQUE in het CREATE TABLE (prepared-context.sql, new-tables-yoy.sql,
-- dimensional-tables.sql, monthly-pipeline-v2.sql); hun naam is die Postgres daarvoor kiest,
-- vastgesteld door die definities in een lokale Postgres na te maken. Voor ads_account_monthly,
-- ads_account_weekly, ads_campaign_monthly, ads_adgroup_monthly en ads_campaign_impression_share staat
-- geen CREATE TABLE in de repo (ouder dan de migraties); daar dezelfde standaardnaam onder de
-- OORSPRONKELIJKE tabelnaam, zoals hun primaire sleutel ook nog heet (ads_account_monthly_pkey op
-- ads_account_monthly_legacy, sinds 054).
--
-- ── DUBBELEN: WELKE RIJ BLIJFT ───────────────────────────────────────────────
--
-- Per sleutel blijft de NIEUWSTE rij, gemeten aan de kolom die de sync bij elke schrijfactie zet:
--   synced_at   de dimensietabellen (keyword, zoektermen, creatives, assetgroepen, producten per maand)
--   updated_at  ads_campaign_metadata, merchant_product_snapshots (dan snapshot_at)
--   prepared_at analysis_prepared_context
--   created_at  de rest (geen kolom die bij een update verandert; zonder sleutel was elke schrijfactie
--               een insert, dus de jongste insert is de jongste stand)
-- Bij gelijke tijd de rij met de hoogste ctid: de laatst geschreven versie, als benadering (ctid is
-- geen garantie, maar op een gelijke tijd is er geen beter onderscheid). De vergelijking telt NULL
-- als gelijk aan NULL (partition by), net als de NULLS NOT DISTINCT-index die erna komt.
--
-- Live geteld op 6 december 2026 (alleen lezen): alleen google_ads_product_performance heeft
-- dubbelen, 69 groepen en 228 rijen te veel; in 65 groepen zijn de kopieën gelijk, in 4 verschillen
-- de cijfers (dan wint de jongste, uit de sync van 17 april). De andere veertien: 0.
--
-- ── LOCKS ────────────────────────────────────────────────────────────────────
--
-- Elke tabel krijgt eerst SHARE ROW EXCLUSIVE: lezen gaat door, schrijven wacht tot het einde, zodat
-- er tussen het opruimen en de index geen nieuwe dubbele rij kan komen. Groottes live op 6 december
-- 2026: de grootste is ads_creative_performance (19 MB, 20k rijen), dan
-- ads_keyword_performance_monthly (17 MB, 59k) en ads_search_terms_monthly (9 MB, 38k); de rest is
-- kleiner dan 3 MB. De hele transactie duurt seconden. Geen CONCURRENTLY: dat kan niet in een
-- transactie, en het is op deze groottes niet nodig. lock_timeout 5s: staat er toch een lange
-- schrijver, dan breekt de migratie af in plaats van de app achter zich te laten wachten.
--
-- ── DRAAIEN (pas met akkoord van de eigenaar) ───────────────────────────────
--
--   Vooraf, ter vergelijking met het tellen hieronder:
--     select count(*) from google_ads_product_performance;   -- 297 op 6 december 2026
--   Dan dit bestand in de SQL-editor, of:
--     node scripts/supabase-sql.mjs --file scripts/migrations/116_unieke_sleutels_en_indexen.sql
--   Daarna:
--     node scripts/check-upsert-sleutels.mjs                 -- verwacht: 0 zonder sleutel
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- De indexen (en de identiteit) kunnen weg; de verwijderde dubbelen komen alleen terug uit de
-- back-up van de nacht ervoor (.github/workflows/backup.yml). Het zijn kopieën, en zonder sleutel
-- komen ze er bij de volgende sync vanzelf weer bij.
--
--   drop index if exists ads_account_monthly_client_id_month_key, ads_account_weekly_client_id_week_start_key,
--     ads_campaign_monthly_client_id_campaign_id_month_key, ads_campaign_impression_share_client_id_campaign_id_month_key,
--     ads_adgroup_monthly_client_id_ad_group_id_month_key, ads_campaign_metadata_client_id_campaign_id_key,
--     ads_keyword_performance_monthly_client_id_keyword_id_month_key, ads_search_terms_monthly_client_id_search_term_campaign_nam_key,
--     ads_creative_performance_client_id_ad_id_month_key, ads_asset_group_performance_m_client_id_asset_group_id_mont_key,
--     ads_product_performance_month_client_id_product_title_campa_key, google_ads_product_performanc_client_id_date_campaign_id_ad_key,
--     google_ads_checkout_funnel_client_id_date_campaign_id_devic_key, merchant_product_snapshots_client_offer_unique,
--     analysis_prepared_context_client_id_analysis_date_key,
--     idx_sync_runs_client, idx_generation_jobs_status_updated, idx_sop_recommendations_client_soptype_datum,
--     idx_aay_client, idx_acy_client, idx_country_yoy_client, idx_country_is_client, idx_pmax_asset_client_month,
--     idx_pmax_placements_client_month, idx_pmax_search_cat_client_month, idx_client_reports_client_date,
--     idx_so_runs_client, idx_si_client, idx_si_hypothesis;
--   alter table merchant_product_snapshots alter column id drop identity if exists;
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select tablename, indexname, indexdef from pg_indexes
--    where schemaname = 'public' and (indexname like '%\_key' or indexname like 'idx\_%' or indexname like '%\_unique')
--      and tablename in ('ads_account_monthly_legacy', 'ads_account_weekly', 'ads_campaign_monthly_legacy',
--        'ads_campaign_impression_share', 'ads_adgroup_monthly', 'ads_campaign_metadata',
--        'ads_keyword_performance_monthly', 'ads_search_terms_monthly', 'ads_creative_performance',
--        'ads_asset_group_performance_monthly', 'ads_product_performance_monthly', 'google_ads_product_performance',
--        'google_ads_checkout_funnel', 'merchant_product_snapshots', 'analysis_prepared_context', 'sync_runs')
--    order by 1, 2;
--   -- verwacht: per tabel de unieke index hierboven, de twee google_ads-tabellen met NULLS NOT DISTINCT
--   select count(*) as groepen_dubbel from (select 1 from google_ads_product_performance
--    group by client_id, date, campaign_id, ad_group_id, product_item_id having count(*) > 1) g;
--   -- verwacht: 0
--   select attidentity from pg_attribute
--    where attrelid = 'public.merchant_product_snapshots'::regclass and attname = 'id';
--   -- verwacht: a

begin;

set local lock_timeout = '5s';
set local statement_timeout = '300s';

lock table
  public.ads_account_monthly_legacy, public.ads_account_weekly, public.ads_campaign_monthly_legacy,
  public.ads_campaign_impression_share, public.ads_adgroup_monthly, public.ads_campaign_metadata,
  public.ads_keyword_performance_monthly, public.ads_search_terms_monthly, public.ads_creative_performance,
  public.ads_asset_group_performance_monthly, public.ads_product_performance_monthly,
  public.google_ads_product_performance, public.google_ads_checkout_funnel,
  public.merchant_product_snapshots, public.analysis_prepared_context
  in share row exclusive mode;

-- ── 1. Dubbelen weg, de nieuwste blijft ─────────────────────────────────────
--
-- Eén lus over een vaste lijst in plaats van vijftien bijna gelijke deletes: de lijst is wat je wilt
-- nalezen (welke sleutel, wat is nieuwst), de delete zelf is overal hetzelfde.

do $$
declare
  r record;
  n bigint;
begin
  for r in
    select * from (values
      ('ads_account_monthly_legacy',          'client_id, month',                                         'created_at desc nulls last'),
      ('ads_account_weekly',                  'client_id, week_start',                                    'created_at desc nulls last'),
      ('ads_campaign_monthly_legacy',         'client_id, campaign_id, month',                            'created_at desc nulls last'),
      ('ads_campaign_impression_share',       'client_id, campaign_id, month',                            'created_at desc nulls last'),
      ('ads_adgroup_monthly',                 'client_id, ad_group_id, month',                            'created_at desc nulls last'),
      ('ads_campaign_metadata',               'client_id, campaign_id',                                   'updated_at desc nulls last'),
      ('ads_keyword_performance_monthly',     'client_id, keyword_id, month',                             'synced_at desc nulls last'),
      ('ads_search_terms_monthly',            'client_id, search_term, campaign_name, ad_group_name, month', 'synced_at desc nulls last'),
      ('ads_creative_performance',            'client_id, ad_id, month',                                  'synced_at desc nulls last'),
      ('ads_asset_group_performance_monthly', 'client_id, asset_group_id, month',                         'synced_at desc nulls last'),
      ('ads_product_performance_monthly',     'client_id, product_title, campaign_name, month',           'synced_at desc nulls last'),
      ('google_ads_product_performance',      'client_id, date, campaign_id, ad_group_id, product_item_id', 'created_at desc nulls last'),
      ('google_ads_checkout_funnel',          'client_id, date, campaign_id, device',                     'created_at desc nulls last'),
      ('merchant_product_snapshots',          'client_id, account_id, offer_id',                          'updated_at desc nulls last, snapshot_at desc nulls last'),
      ('analysis_prepared_context',           'client_id, analysis_date',                                 'prepared_at desc nulls last')
    ) as v(tabel, sleutel, nieuwste)
  loop
    execute format(
      'delete from public.%I t using (
         select ctid from (
           select ctid, row_number() over (partition by %s order by %s, ctid desc) as volgnummer
           from public.%I
         ) x where x.volgnummer > 1
       ) d where t.ctid = d.ctid',
      r.tabel, r.sleutel, r.nieuwste, r.tabel);
    get diagnostics n = row_count;
    raise notice '%: % dubbele rij(en) verwijderd', r.tabel, n;
  end loop;
end $$;

-- ── 2. De identiteit van merchant_product_snapshots.id ──────────────────────

do $$
begin
  if (select attidentity from pg_attribute
      where attrelid = 'public.merchant_product_snapshots'::regclass and attname = 'id') = '' then
    alter table public.merchant_product_snapshots alter column id add generated always as identity;
    -- Na eventuele bestaande rijen verder tellen (de tabel is nu leeg, maar dat hoeft niet zo te blijven).
    perform setval(pg_get_serial_sequence('public.merchant_product_snapshots', 'id'),
                   coalesce((select max(id) from public.merchant_product_snapshots), 0) + 1, false);
  end if;
end $$;

-- ── 3. De vijftien unieke sleutels ──────────────────────────────────────────

create unique index if not exists ads_account_monthly_client_id_month_key
  on public.ads_account_monthly_legacy (client_id, month);
create unique index if not exists ads_account_weekly_client_id_week_start_key
  on public.ads_account_weekly (client_id, week_start);
create unique index if not exists ads_campaign_monthly_client_id_campaign_id_month_key
  on public.ads_campaign_monthly_legacy (client_id, campaign_id, month);
create unique index if not exists ads_campaign_impression_share_client_id_campaign_id_month_key
  on public.ads_campaign_impression_share (client_id, campaign_id, month);
create unique index if not exists ads_adgroup_monthly_client_id_ad_group_id_month_key
  on public.ads_adgroup_monthly (client_id, ad_group_id, month);
create unique index if not exists ads_campaign_metadata_client_id_campaign_id_key
  on public.ads_campaign_metadata (client_id, campaign_id);
create unique index if not exists ads_keyword_performance_monthly_client_id_keyword_id_month_key
  on public.ads_keyword_performance_monthly (client_id, keyword_id, month);
create unique index if not exists ads_search_terms_monthly_client_id_search_term_campaign_nam_key
  on public.ads_search_terms_monthly (client_id, search_term, campaign_name, ad_group_name, month);
create unique index if not exists ads_creative_performance_client_id_ad_id_month_key
  on public.ads_creative_performance (client_id, ad_id, month);
create unique index if not exists ads_asset_group_performance_m_client_id_asset_group_id_mont_key
  on public.ads_asset_group_performance_monthly (client_id, asset_group_id, month);
create unique index if not exists ads_product_performance_month_client_id_product_title_campa_key
  on public.ads_product_performance_monthly (client_id, product_title, campaign_name, month);
create unique index if not exists google_ads_product_performanc_client_id_date_campaign_id_ad_key
  on public.google_ads_product_performance (client_id, date, campaign_id, ad_group_id, product_item_id)
  nulls not distinct;
create unique index if not exists google_ads_checkout_funnel_client_id_date_campaign_id_devic_key
  on public.google_ads_checkout_funnel (client_id, date, campaign_id, device)
  nulls not distinct;
create unique index if not exists merchant_product_snapshots_client_offer_unique
  on public.merchant_product_snapshots (client_id, account_id, offer_id);
create unique index if not exists analysis_prepared_context_client_id_analysis_date_key
  on public.analysis_prepared_context (client_id, analysis_date);

-- ── 4. Leesindexen ──────────────────────────────────────────────────────────
--
-- Alleen waar een query in de code hem gebruikt en geen bestaande index met dezelfde voorste
-- kolommen het al doet. Naam en definitie uit de repo waar hij daar staat. Niet hier, met reden:
-- de *_client_month-varianten uit dimensional-tables.sql en country-tables.sql (027 en latere
-- migraties hebben dezelfde kolommen onder een andere naam live), die van de vijftien tabellen
-- hierboven (hun nieuwe unieke sleutel begint met dezelfde kolommen), merchant_product_snapshots
-- (leeg, niets leest hem op label), en merken/meta_app_gebruikers (tabellen bestaan live niet).

-- app/api/sync/route.ts: de laatste runs van een klant (.eq client_id, .order started_at desc).
-- Ook punt B8 van het onderzoek. Uit scripts/sync-tracking.sql.
create index if not exists idx_sync_runs_client
  on public.sync_runs (client_id, started_at desc);

-- lib/scheduler/vastgelopen-runs.ts: status = 'running' en updated_at < grens, elke cronrun.
-- Uit scripts/generation-progress.sql.
create index if not exists idx_generation_jobs_status_updated
  on public.generation_jobs (status, updated_at desc);

-- app/api/analysis/weekly/route.ts: .eq client_id, .eq sop_type, .order analysis_date desc, drie keer
-- per run. Geen definitie in de repo; naam naar idx_sop_tasks_client_soptype_datum, die dezelfde
-- vorm heeft op sop_tasks.
create index if not exists idx_sop_recommendations_client_soptype_datum
  on public.sop_recommendations (client_id, sop_type, analysis_date desc);

-- lib/analysis/monthly-prepared-context.ts en app/api/analysis/monthly/route.ts: .eq client_id,
-- .lte month. Uit scripts/new-tables-yoy.sql (alleen client_id: een paar tientallen rijen per klant).
create index if not exists idx_aay_client on public.ads_account_yoy (client_id);
create index if not exists idx_acy_client on public.ads_campaign_yoy (client_id);

-- app/api/analysis/monthly/route.ts, lib/analysis/expert-layers.ts, app/api/client-reports/route.ts:
-- .eq client_id met een maandvenster. Uit scripts/country-tables.sql.
create index if not exists idx_country_yoy_client on public.ads_country_yoy (client_id, month);
-- app/api/analysis/impression-share/route.ts: .eq client_id, .gte month. Uit scripts/country-tables.sql.
create index if not exists idx_country_is_client on public.ads_country_impression_share (client_id, month);

-- app/api/analysis/pmax-scorecard/route.ts, lib/analysis/pmax-expert-layer.ts en
-- app/api/analysis/monthly/route.ts (zoekcategorieën): .eq client_id, .gte month. Uit
-- scripts/pmax-tables.sql.
create index if not exists idx_pmax_asset_client_month on public.ads_pmax_asset_performance (client_id, month);
create index if not exists idx_pmax_placements_client_month on public.ads_pmax_placements (client_id, month);
create index if not exists idx_pmax_search_cat_client_month on public.ads_pmax_search_categories (client_id, month);

-- app/api/client-reports/route.ts: de rapporten van een klant, .order report_date desc. Uit
-- scripts/client-reports-table.sql.
create index if not exists idx_client_reports_client_date on public.client_reports (client_id, report_date desc);

-- app/api/second-opinion/route.ts: de laatste tien runs van een klant. Uit scripts/second-opinion.sql.
create index if not exists idx_so_runs_client on public.second_opinion_runs (client_id, created_at desc);

-- app/api/insights/monthly-hypotheses/route.ts en lib/decision/master-synthesis-storage.ts:
-- .eq client_id; en .eq hypothesis_id bij het laten verlopen van sprintpunten. Uit
-- scripts/sprint-planning.sql.
create index if not exists idx_si_client on public.sprint_items (client_id, status);
create index if not exists idx_si_hypothesis on public.sprint_items (hypothesis_id);

-- ── 5. Controle ─────────────────────────────────────────────────────────────
--
-- "if not exists" kijkt alleen naar de NAAM. Bestaat die al op een andere tabel of met andere
-- kolommen (met de hand aangemaakt, zonder NULLS NOT DISTINCT), dan slaat hij stil over en blijft
-- de upsert falen. Daarom hier per sleutel de echte definitie; klopt er een niet, dan gaat de hele
-- transactie terug.

do $$
declare
  r record;
  gevonden int;
begin
  for r in
    select * from (values
      ('ads_account_monthly_legacy',          'ads_account_monthly_client_id_month_key',                         'client_id,month',                                          false),
      ('ads_account_weekly',                  'ads_account_weekly_client_id_week_start_key',                     'client_id,week_start',                                     false),
      ('ads_campaign_monthly_legacy',         'ads_campaign_monthly_client_id_campaign_id_month_key',            'client_id,campaign_id,month',                              false),
      ('ads_campaign_impression_share',       'ads_campaign_impression_share_client_id_campaign_id_month_key',   'client_id,campaign_id,month',                              false),
      ('ads_adgroup_monthly',                 'ads_adgroup_monthly_client_id_ad_group_id_month_key',             'client_id,ad_group_id,month',                              false),
      ('ads_campaign_metadata',               'ads_campaign_metadata_client_id_campaign_id_key',                 'client_id,campaign_id',                                    false),
      ('ads_keyword_performance_monthly',     'ads_keyword_performance_monthly_client_id_keyword_id_month_key',  'client_id,keyword_id,month',                               false),
      ('ads_search_terms_monthly',            'ads_search_terms_monthly_client_id_search_term_campaign_nam_key', 'client_id,search_term,campaign_name,ad_group_name,month',  false),
      ('ads_creative_performance',            'ads_creative_performance_client_id_ad_id_month_key',              'client_id,ad_id,month',                                    false),
      ('ads_asset_group_performance_monthly', 'ads_asset_group_performance_m_client_id_asset_group_id_mont_key', 'client_id,asset_group_id,month',                           false),
      ('ads_product_performance_monthly',     'ads_product_performance_month_client_id_product_title_campa_key', 'client_id,product_title,campaign_name,month',              false),
      ('google_ads_product_performance',      'google_ads_product_performanc_client_id_date_campaign_id_ad_key', 'client_id,date,campaign_id,ad_group_id,product_item_id',   true),
      ('google_ads_checkout_funnel',          'google_ads_checkout_funnel_client_id_date_campaign_id_devic_key', 'client_id,date,campaign_id,device',                        true),
      ('merchant_product_snapshots',          'merchant_product_snapshots_client_offer_unique',                  'client_id,account_id,offer_id',                            false),
      ('analysis_prepared_context',           'analysis_prepared_context_client_id_analysis_date_key',           'client_id,analysis_date',                                  false)
    ) as v(tabel, naam, kolommen, nnd)
  loop
    select count(*) into gevonden
      from pg_index ix
      join pg_class i on i.oid = ix.indexrelid
      join pg_class c on c.oid = ix.indrelid
     where c.relnamespace = 'public'::regnamespace
       and i.relname = r.naam and c.relname = r.tabel
       and ix.indisunique and ix.indisvalid and ix.indimmediate
       and ix.indpred is null and ix.indexprs is null
       and (not r.nnd or ix.indnullsnotdistinct)
       and (select string_agg(a.attname, ',' order by k.ord)
              from unnest(ix.indkey) with ordinality k(attnum, ord)
              join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum) = r.kolommen;
    if gevonden <> 1 then
      raise exception '116: sleutel % op % klopt niet (verwacht unieke index op (%)%); niets doorgevoerd',
        r.naam, r.tabel, r.kolommen, case when r.nnd then ' nulls not distinct' else '' end;
    end if;
  end loop;
end $$;

commit;
