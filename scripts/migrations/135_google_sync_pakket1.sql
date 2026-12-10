-- 135_google_sync_pakket1.sql
--
-- STATUS: NIET GEDRAAID. Klaargezet 10 december 2026 (stap 3 van het sync-advies, pakket 1: de prio-1-velden in vragen
-- die de sync al stelt, plus de zoekwoordinventaris, de doelgroeplijsten, de productcatalogus en de PMax-zoektermen).
-- Draaien pas met akkoord van de eigenaar, en na de deploy van de code die erin schrijft:
--   node scripts/supabase-sql.mjs --file scripts/migrations/135_google_sync_pakket1.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw) en de vijf tabellen hieronder uit
-- KLAARGEZET in scripts/check-datagrond.mjs halen. Volgt op 134 (NIET GEDRAAID): de kolommen hier staan los van die
-- van 134, en de sync valt per migratie terug (lib/sync/kolom-terugval.ts: eerst zonder de kolommen van 135, dan ook
-- zonder die van 134). Volgorde onderling maakt dus niet uit.
--
-- WAT HET IS. Zie de kop van lib/sync/pakket1.ts. Per tabel:
--   KOLOMMEN in bestaande tabellen (velden in vragen die de sync al stelt, 0 operaties):
--     ads_campaign_metadata         bidding_strategy_system_status, primary_status(_reasons), experiment_type,
--                                   start_date_time, end_date_time, geo_target_positive/negative,
--                                   budget_explicitly_shared, budget_period, budget_recommended, shopping_priority,
--                                   shopping_merchant_id, shopping_feed_label
--     ads_conversion_actions        last_request_at, last_conversion_date (het laatste signaal van de tag)
--     ads_change_history            client_type (wie: web, API, script, regel, Auto-Apply)
--     google_ads_ad_meta            approval_status, review_status, primary_status(_reasons), ad_strength
--     ads_pmax_asset_performance    primary_status, approval_status
--     ads_audience_performance_monthly  user_list_id
--     ads_search_terms_monthly      term_status (al toegevoegd of uitgesloten), match_source (via welk mechanisme)
--   NIEUWE TABELLEN:
--     ads_account_instellingen      per klant de meetinstellingen (auto-tagging, conversiemeting, gespreksrapportage)
--     ads_keyword_inventaris        per klant alle zoekwoorden, ook zonder vertoningen, met status, beoordeling en de
--                                   kwaliteitsscore als stand (wekelijks)
--     ads_user_lists                per klant de doelgroeplijsten: soort, grootte, lidmaatschap (wekelijks; geen leden)
--     ads_shopping_products         per klant de productcatalogus uit Google Ads: prijs, status, issues, custom labels,
--                                   merk, producttype en de cijfers over 30 dagen (wekelijks)
--     ads_pmax_search_terms_monthly per klant de zoektermen van Performance Max met kosten, per maand (elke nacht,
--                                   alleen de vorige en de lopende maand; gesnoeid zoals de andere zoektermrapporten)
--   DE SNOEIREGEL: prune_zoekterm_historie (077) snoeit voortaan ook ads_pmax_search_terms_monthly, met dezelfde regel
--   (de laatste twee maanden met data, gerekend vanaf de nieuwste maand van die klant).
--
-- ZONDER DEZE MIGRATIE (beperkte modus, zoals 124 en 127): de sync leest per run met een SELECT welke tabellen er zijn
-- (lib/sync/pakket1.ts, bestaandeTabellen) en vraagt Google NIETS voor een ontbrekende tabel (0 operaties, geen
-- mislukte dataset, een logregel); de productprijzen gaan dan zoals vóór pakket 1. De nieuwe kolommen schrijft de sync
-- met een terugval: zonder 135 de oude vorm, geen mislukte datasets. De maandanalyse leest een ontbrekende tabel of
-- kolom als "niet gemeten" en valt terug op wat zij vóór pakket 1 deed. Getest in lib/sync/__sync_pakket1_test.ts.
--
-- QUOTUM (de code, niet deze migratie; één verzoek is één operatie, ongeacht velden of rijen): de kolommen 0; de
-- vragen erbij ~6 (inventaris) + ~4 (lijsten) + ~4 (catalogus, wekelijks; de prijsvraag van elke nacht, tot ~25,
-- vervalt) + ~9 (PMax-zoektermen) per nacht; netto ongeveer gelijk (kop van lib/sync/quotum.ts).
--
-- PRIVACY: paragraaf 2.2, 4 en 7 in beide talen (productcatalogus in plaats van "alleen het product-id en de prijs",
-- doelgroeplijsten zonder leden, de PMax-zoektermen met hun bewaartermijn, de meet- en campagne-instellingen, de
-- beoordelingsstatus, wie een wijziging deed); user_list en campaign_search_term_view in BEKEND, het segment
-- search_term_match_source in SEGMENTEN (groep G12 van lib/juridisch/__juridisch_test.ts); de snoeiregel in G7.
--
-- RLS: elke nieuwe tabel zoals 127: lezen volgens de klantgrens (app_zichtbare_klanten), schrijven alleen de
-- service-role (geen insert, update of delete voor anon en authenticated). De kolommen volgen de policies van hun tabel.
--
-- TERUGWEG (de code valt vanzelf terug op de beperkte modus):
--   drop table if exists ads_account_instellingen, ads_keyword_inventaris, ads_user_lists, ads_shopping_products,
--     ads_pmax_search_terms_monthly;
--   en de functie prune_zoekterm_historie opnieuw uit 077;
--   alter table ads_campaign_metadata drop column if exists bidding_strategy_system_status, drop column if exists primary_status,
--     drop column if exists primary_status_reasons, drop column if exists experiment_type, drop column if exists start_date_time,
--     drop column if exists end_date_time, drop column if exists geo_target_positive, drop column if exists geo_target_negative,
--     drop column if exists budget_explicitly_shared, drop column if exists budget_period, drop column if exists budget_recommended,
--     drop column if exists shopping_priority, drop column if exists shopping_merchant_id, drop column if exists shopping_feed_label;
--   alter table ads_conversion_actions drop column if exists last_request_at, drop column if exists last_conversion_date;
--   alter table ads_change_history drop column if exists client_type;
--   alter table google_ads_ad_meta drop column if exists approval_status, drop column if exists review_status,
--     drop column if exists primary_status, drop column if exists primary_status_reasons, drop column if exists ad_strength;
--   alter table ads_pmax_asset_performance drop column if exists primary_status, drop column if exists approval_status;
--   alter table ads_audience_performance_monthly drop column if exists user_list_id;
--   alter table ads_search_terms_monthly drop column if exists term_status, drop column if exists match_source;

begin;

-- ── Kolommen ────────────────────────────────────────────────────────────────

alter table ads_campaign_metadata add column if not exists bidding_strategy_system_status text;
alter table ads_campaign_metadata add column if not exists primary_status text;
alter table ads_campaign_metadata add column if not exists primary_status_reasons text;
alter table ads_campaign_metadata add column if not exists experiment_type text;
alter table ads_campaign_metadata add column if not exists start_date_time text;
alter table ads_campaign_metadata add column if not exists end_date_time text;
alter table ads_campaign_metadata add column if not exists geo_target_positive text;
alter table ads_campaign_metadata add column if not exists geo_target_negative text;
alter table ads_campaign_metadata add column if not exists budget_explicitly_shared boolean;
alter table ads_campaign_metadata add column if not exists budget_period text;
alter table ads_campaign_metadata add column if not exists budget_recommended numeric;
alter table ads_campaign_metadata add column if not exists shopping_priority integer;
alter table ads_campaign_metadata add column if not exists shopping_merchant_id text;
alter table ads_campaign_metadata add column if not exists shopping_feed_label text;
comment on column ads_campaign_metadata.bidding_strategy_system_status is 'campaign.bidding_strategy_system_status (leerfase, beperkt, verkeerd ingesteld). Migratie 135.';
comment on column ads_campaign_metadata.primary_status_reasons is 'campaign.primary_status_reasons, komma-gescheiden. Migratie 135.';
comment on column ads_campaign_metadata.budget_recommended is 'campaign_budget.recommended_budget_amount_micros / 1e6 (alleen met has_recommended_budget): de aanbeveling van Google. Migratie 135.';

alter table ads_conversion_actions add column if not exists last_request_at text;
alter table ads_conversion_actions add column if not exists last_conversion_date date;
comment on column ads_conversion_actions.last_request_at is 'metrics.conversion_last_received_request_date_time ("yyyy-MM-dd HH:mm:ss", accounttijd). Migratie 135.';
comment on column ads_conversion_actions.last_conversion_date is 'metrics.conversion_last_conversion_date. Migratie 135.';

alter table ads_change_history add column if not exists client_type text;
comment on column ads_change_history.client_type is 'change_event.client_type: wie de wijziging deed (GOOGLE_ADS_WEB_CLIENT, GOOGLE_ADS_RECOMMENDATIONS, ...). Migratie 135.';

alter table google_ads_ad_meta add column if not exists approval_status text;
alter table google_ads_ad_meta add column if not exists review_status text;
alter table google_ads_ad_meta add column if not exists primary_status text;
alter table google_ads_ad_meta add column if not exists primary_status_reasons text;
alter table google_ads_ad_meta add column if not exists ad_strength text;

alter table ads_pmax_asset_performance add column if not exists primary_status text;
alter table ads_pmax_asset_performance add column if not exists approval_status text;

alter table ads_audience_performance_monthly add column if not exists user_list_id text;

alter table ads_search_terms_monthly add column if not exists term_status text;
alter table ads_search_terms_monthly add column if not exists match_source text;
comment on column ads_search_terms_monthly.term_status is 'search_term_view.status: ADDED, EXCLUDED, ADDED_EXCLUDED, NONE. Migratie 135.';
comment on column ads_search_terms_monthly.match_source is 'segments.search_term_match_source, de gesorteerde set (komma-gescheiden). Migratie 135.';

-- ── Nieuwe tabellen ─────────────────────────────────────────────────────────

create table if not exists ads_account_instellingen (
  client_id                          text        not null primary key,
  auto_tagging_enabled               boolean,
  conversion_tracking_status         text,
  conversion_tracking_via_manager    boolean,
  accepted_customer_data_terms       boolean,
  call_reporting_enabled             boolean,
  call_conversion_reporting_enabled  boolean,
  call_conversion_action             text,
  opgehaald_op                       timestamptz not null default now()
);
comment on table ads_account_instellingen is 'De meetinstellingen van het Google Ads-account (stand van nu). Gevuld door de sync (lib/sync/pakket1.ts). Migratie 135.';

create table if not exists ads_keyword_inventaris (
  client_id               text        not null,
  campaign_id             text,
  campaign_name           text,
  campaign_status         text,
  ad_group_id             text,
  ad_group_name           text,
  ad_group_status         text,
  keyword_id              text        not null,
  keyword_text            text,
  match_type              text,
  status                  text,
  serving_status          text,
  approval_status         text,
  primary_status          text,
  primary_status_reasons  text,
  quality_score           integer,
  creative_quality        text,
  post_click_quality      text,
  search_predicted_ctr    text,
  first_page_cpc          numeric,
  effective_cpc_bid       numeric,
  opgehaald_op            timestamptz not null default now(),
  unique (client_id, ad_group_id, keyword_id)
);
comment on table ads_keyword_inventaris is 'Alle zoekwoorden van een klant, ook zonder vertoningen (stand van de laatste wekelijkse ophaal). Migratie 135.';
create index if not exists idx_ads_keyword_inventaris_client on ads_keyword_inventaris (client_id);

create table if not exists ads_user_lists (
  client_id                 text        not null,
  user_list_id              text        not null,
  name                      text,
  type                      text,
  size_for_search           bigint,
  size_for_display          bigint,
  size_range_for_search     text,
  membership_status         text,
  membership_life_span      integer,
  eligible_for_search       boolean,
  eligible_for_display      boolean,
  closing_reason            text,
  account_user_list_status  text,
  opgehaald_op              timestamptz not null default now(),
  primary key (client_id, user_list_id)
);
comment on table ads_user_lists is 'De doelgroeplijsten van een klant: soort, geschatte grootte, lidmaatschap. Geen leden. Migratie 135.';

create table if not exists ads_shopping_products (
  client_id           text        not null,
  item_id             text        not null,
  title               text,
  brand               text,
  price               numeric,
  currency_code       text,
  status              text,
  issues              text,
  issue_severity      text,
  custom_label_0      text,
  custom_label_1      text,
  custom_label_2      text,
  custom_label_3      text,
  custom_label_4      text,
  product_type_l1     text,
  product_type_l2     text,
  availability        text,
  channel             text,
  feed_label          text,
  merchant_center_id  text,
  impressions         numeric not null default 0,
  clicks              numeric not null default 0,
  cost                numeric not null default 0,
  conversions         numeric not null default 0,
  conversions_value   numeric not null default 0,
  metrics_van         date,
  metrics_tot         date,
  opgehaald_op        timestamptz not null default now(),
  primary key (client_id, item_id)
);
comment on table ads_shopping_products is 'De productcatalogus uit Google Ads (shopping_product, account scope): prijs, status, issues, labels, merk; cijfers van metrics_van t/m metrics_tot. Migratie 135.';

create table if not exists ads_pmax_search_terms_monthly (
  client_id          text        not null,
  month              date        not null,
  campaign_id        text        not null,
  campaign_name      text,
  search_term        text        not null,
  impressions        numeric not null default 0,
  clicks             numeric not null default 0,
  cost               numeric not null default 0,
  conversions        numeric not null default 0,
  conversions_value  numeric not null default 0,
  synced_at          timestamptz not null default now(),
  unique (client_id, month, campaign_id, search_term)
);
comment on table ads_pmax_search_terms_monthly is 'Zoektermen van Performance Max met kosten (campaign_search_term_view), per maand; gesnoeid door prune_zoekterm_historie. Migratie 135.';
create index if not exists idx_ads_pmax_search_terms_monthly_lookup on ads_pmax_search_terms_monthly (client_id, month);

do $$
declare t text;
begin
  foreach t in array array['ads_account_instellingen', 'ads_keyword_inventaris', 'ads_user_lists', 'ads_shopping_products', 'ads_pmax_search_terms_monthly'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_zichtbaar on %I', t, t);
    execute format(
      'create policy %I_zichtbaar on %I for select using (client_id in (select app_zichtbare_klanten()))',
      t, t
    );
    execute format('revoke insert, update, delete, truncate on table %I from anon, authenticated', t);
  end loop;
end $$;

-- ── De snoeiregel (077), uitgebreid met de PMax-zoektermen ───────────────────

create or replace function prune_zoekterm_historie(p_client_id text default null)
returns table (onderdeel text, rijen bigint)
language plpgsql
as $$
declare
  n bigint;
begin
  with grenzen as (
    select client_id, date_trunc('month', max(month)) - interval '1 month' as grens
    from ads_search_terms_monthly
    where p_client_id is null or client_id = p_client_id
    group by client_id
  )
  delete from ads_search_terms_monthly s
  using grenzen g
  where s.client_id = g.client_id and s.month < g.grens;
  get diagnostics n = row_count; onderdeel := 'ads_search_terms_monthly'; rijen := n; return next;

  with grenzen as (
    select client_id, date_trunc('month', max(week_start)) - interval '1 month' as grens
    from ads_search_terms_wasteful
    where p_client_id is null or client_id = p_client_id
    group by client_id
  )
  delete from ads_search_terms_wasteful s
  using grenzen g
  where s.client_id = g.client_id and s.week_start < g.grens;
  get diagnostics n = row_count; onderdeel := 'ads_search_terms_wasteful'; rijen := n; return next;

  with grenzen as (
    select client_id, date_trunc('month', max(period_start)) - interval '1 month' as grens
    from fact_dimension
    where dimension = 'search_term' and (p_client_id is null or client_id = p_client_id)
    group by client_id
  )
  delete from fact_dimension f
  using grenzen g
  where f.dimension = 'search_term' and f.client_id = g.client_id and f.period_start < g.grens;
  get diagnostics n = row_count; onderdeel := 'fact_dimension search_term'; rijen := n; return next;

  -- Migratie 135: dezelfde regel voor de zoektermen van Performance Max.
  with grenzen as (
    select client_id, date_trunc('month', max(month)) - interval '1 month' as grens
    from ads_pmax_search_terms_monthly
    where p_client_id is null or client_id = p_client_id
    group by client_id
  )
  delete from ads_pmax_search_terms_monthly s
  using grenzen g
  where s.client_id = g.client_id and s.month < g.grens;
  get diagnostics n = row_count; onderdeel := 'ads_pmax_search_terms_monthly'; rijen := n; return next;
end;
$$;

revoke execute on function prune_zoekterm_historie(text) from public, anon, authenticated;
grant execute on function prune_zoekterm_historie(text) to service_role;

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('ads_account_instellingen',
--   'ads_keyword_inventaris', 'ads_user_lists', 'ads_shopping_products', 'ads_pmax_search_terms_monthly');
-- Verwacht: vijf rijen, rowsecurity true.
-- select count(*) from information_schema.columns where table_schema = 'public' and (table_name, column_name) in
--   (('ads_campaign_metadata','bidding_strategy_system_status'), ('ads_conversion_actions','last_request_at'),
--    ('ads_change_history','client_type'), ('google_ads_ad_meta','approval_status'), ('ads_pmax_asset_performance','primary_status'),
--    ('ads_audience_performance_monthly','user_list_id'), ('ads_search_terms_monthly','term_status'));
-- Verwacht: 7.
-- select * from prune_zoekterm_historie('<een client_id>'); -- vier rijen, waarvan de laatste ads_pmax_search_terms_monthly
