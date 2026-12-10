-- 134_google_sync_reparaties.sql
--
-- STATUS: NIET GEDRAAID. Klaargezet 10 december 2026 (pakket 1 van het sync-advies: repareren wat leeg of fout
-- binnenkomt, 0 operaties extra). Draaien pas met akkoord van de eigenaar, en na de deploy van de code die erin
-- schrijft:
--   node scripts/supabase-sql.mjs --file scripts/migrations/134_google_sync_reparaties.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw) en ads_keyword_quality_stand uit
-- KLAARGEZET in scripts/check-datagrond.mjs halen. Het nummer: 130 tot en met 132 zijn in het ontwerp van fase 1
-- vergeven (keten, opslag, geheugen), 133 is de inventaris van de uitsluitingen.
--
-- WAT HET IS. Kolommen en één tabel voor wat de sync sinds deze reparatie leest maar nergens kwijt kon:
--   ads_campaign_metadata.bidding_target_bron       waar het doel-CPA/-ROAS vandaan kwam: campagne, portfolio,
--                                                   portfolio_onbekend of geen (lib/api/google-ads.ts, BiedDoelBron).
--                                                   Zonder deze kolom is een 0 bij Maximaliseren niet te onderscheiden
--                                                   van "niet gelezen" (lib/second-opinion/campagnetypes.ts, doelStand).
--   ads_campaign_metadata.bidding_strategy_resource de portfoliostrategie (campaign.accessible_bidding_strategy).
--   ads_change_history.changed_fields               welke velden een wijziging raakte (change_event.changed_fields);
--                                                   stond al in de vraag, werd weggegooid.
--   ads_campaign_impression_share.search_top_is     top- en absolute-top-vertoningsaandeel (0-1), null als Google
--   ads_campaign_impression_share.search_abs_top_is het niet geeft (geen Search).
--   google_ads_rsa_assets.performance_label_ruw     het label zoals Google het gaf; de CHECK op performance_label
--                                                   kent voortaan ook NOT_APPLICABLE (rsaLabel in
--                                                   lib/api/google-ads-rsa-transform.ts).
--   ads_keyword_quality_stand (nieuw)               de kwaliteitsscore als stand met datum: per zoekwoord en maand de
--                                                   laatste stand die de sync zag, met de drie onderdelen. De QS is een
--                                                   ATTRIBUTE (de stand van vandaag), dus dit is de enige historie die
--                                                   er komt, vanaf de eerste sync na deze migratie
--                                                   (lib/sync/kwaliteitsstand.ts).
--
-- ZONDER DEZE MIGRATIE (beperkte modus, zoals 124 en 127): de sync schrijft eerst de nieuwe vorm en valt bij een
-- ontbrekende kolom of de oude CHECK terug op de oude vorm (lib/sync/kolom-terugval.ts, schrijfMetTerugval): de
-- datasets slagen, zonder de nieuwe velden. De kwaliteitsstand schrijft niets en meldt geen mislukte dataset (één
-- logregel); de QS-analyse zegt dan dat er geen trend is. Getest in lib/sync/__sync_reparaties_test.ts.
--
-- QUOTUM: 0 operaties. Alles komt uit vragen die de sync al stelt; alleen een account met een actieve campagne op
-- een portfoliostrategie vraagt één keer accessible_bidding_strategy (kop van lib/sync/quotum.ts).
--
-- PRIVACY: paragraaf 4 noemt de biedstrategieën met hun doel, ook van portfoliostrategieën (beide talen); de rest
-- (wijzigingsgeschiedenis, vertoningsaandeel, assets, zoekwoorden) stond er al. accessible_bidding_strategy staat
-- in BEKEND in groep G12 van lib/juridisch/__juridisch_test.ts.
--
-- RLS: nieuwe kolommen volgen de bestaande policies van hun tabel. De nieuwe tabel: het 067/111/127-patroon, lezen
-- volgens de klantgrens (app_zichtbare_klanten()), schrijven alleen de service-role.
--
-- TERUGWEG (de code valt vanzelf terug op de beperkte modus):
--   drop table if exists ads_keyword_quality_stand;
--   alter table google_ads_rsa_assets drop constraint if exists google_ads_rsa_assets_performance_label_check;
--   update google_ads_rsa_assets set performance_label = 'UNKNOWN' where performance_label = 'NOT_APPLICABLE';
--   alter table google_ads_rsa_assets add constraint google_ads_rsa_assets_performance_label_check
--     check (performance_label in ('BEST','GOOD','LOW','LEARNING','PENDING','UNKNOWN'));
--   alter table google_ads_rsa_assets drop column if exists performance_label_ruw;
--   alter table ads_campaign_impression_share drop column if exists search_top_is, drop column if exists search_abs_top_is;
--   alter table ads_change_history drop column if exists changed_fields;
--   alter table ads_campaign_metadata drop column if exists bidding_target_bron, drop column if exists bidding_strategy_resource;

begin;

alter table ads_campaign_metadata add column if not exists bidding_target_bron text;
alter table ads_campaign_metadata add column if not exists bidding_strategy_resource text;
alter table ads_campaign_metadata drop constraint if exists ads_campaign_metadata_bidding_target_bron_check;
alter table ads_campaign_metadata add constraint ads_campaign_metadata_bidding_target_bron_check
  check (bidding_target_bron is null or bidding_target_bron in ('campagne', 'portfolio', 'portfolio_onbekend', 'geen'));
comment on column ads_campaign_metadata.bidding_target_bron is 'Waar bidding_strategy_target vandaan kwam: campagne, portfolio, portfolio_onbekend of geen (gelezen, geen doel). Null: rij van voor migratie 134.';
comment on column ads_campaign_metadata.bidding_strategy_resource is 'campaign.accessible_bidding_strategy: de portfoliostrategie, of null. Migratie 134.';

alter table ads_change_history add column if not exists changed_fields text;
comment on column ads_change_history.changed_fields is 'change_event.changed_fields: de gewijzigde velden, komma-gescheiden. Migratie 134.';

alter table ads_campaign_impression_share add column if not exists search_top_is numeric;
alter table ads_campaign_impression_share add column if not exists search_abs_top_is numeric;
comment on column ads_campaign_impression_share.search_top_is is 'metrics.search_top_impression_share (0-1); null als Google het niet geeft. Migratie 134.';
comment on column ads_campaign_impression_share.search_abs_top_is is 'metrics.search_absolute_top_impression_share (0-1); null als Google het niet geeft. Migratie 134.';

alter table google_ads_rsa_assets add column if not exists performance_label_ruw text;
alter table google_ads_rsa_assets drop constraint if exists google_ads_rsa_assets_performance_label_check;
alter table google_ads_rsa_assets add constraint google_ads_rsa_assets_performance_label_check
  check (performance_label in ('BEST', 'GOOD', 'LOW', 'LEARNING', 'PENDING', 'NOT_APPLICABLE', 'UNKNOWN'));
comment on column google_ads_rsa_assets.performance_label_ruw is 'ad_group_ad_asset_view.performance_label zoals Google het gaf (ook een waarde die de mapper niet kent). Migratie 134.';

create table if not exists ads_keyword_quality_stand (
  client_id             text        not null,
  maand                 date        not null,
  peildatum             date        not null,
  campaign_id           text,
  campaign_name         text,
  ad_group_id           text        not null,
  ad_group_name         text,
  keyword_id            text        not null,
  keyword_text          text        not null,
  match_type            text,
  quality_score         integer,
  creative_quality      text,
  post_click_quality    text,
  search_predicted_ctr  text,
  synced_at             timestamptz not null default now(),
  unique (client_id, ad_group_id, keyword_id, maand)
);
comment on table ads_keyword_quality_stand is 'Kwaliteitsscore per zoekwoord als stand met datum: per maand de laatste stand die de sync zag (Google geeft alleen de stand van vandaag). Gevuld door de sync (lib/sync/kwaliteitsstand.ts). Migratie 134.';
create index if not exists idx_ads_keyword_quality_stand_lookup on ads_keyword_quality_stand (client_id, maand);

alter table ads_keyword_quality_stand enable row level security;
drop policy if exists ads_keyword_quality_stand_zichtbaar on ads_keyword_quality_stand;
create policy ads_keyword_quality_stand_zichtbaar on ads_keyword_quality_stand
  for select using (client_id in (select app_zichtbare_klanten()));
revoke insert, update, delete, truncate on table ads_keyword_quality_stand from anon, authenticated;

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select table_name, column_name from information_schema.columns where table_schema = 'public' and
--   (table_name, column_name) in (('ads_campaign_metadata','bidding_target_bron'), ('ads_campaign_metadata','bidding_strategy_resource'),
--   ('ads_change_history','changed_fields'), ('ads_campaign_impression_share','search_top_is'),
--   ('ads_campaign_impression_share','search_abs_top_is'), ('google_ads_rsa_assets','performance_label_ruw'));
-- Verwacht: zes rijen.
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'google_ads_rsa_assets_performance_label_check';
-- Verwacht: NOT_APPLICABLE in de lijst.
-- select policyname, cmd from pg_policies where tablename = 'ads_keyword_quality_stand';
-- Verwacht: precies een SELECT-policy. select relrowsecurity from pg_class where relname = 'ads_keyword_quality_stand'; -- true
