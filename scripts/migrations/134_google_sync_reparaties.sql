-- 134_google_sync_reparaties.sql
--
-- STATUS: GEDRAAID op 10 december 2026 (akkoord eigenaar). Klaargezet 10 december 2026 (pakket 1 van het sync-advies: repareren wat leeg of fout
-- binnenkomt; review verwerkt op dezelfde dag, zie QUOTUM). Draaien pas met akkoord van de eigenaar, en na de deploy van de code die erin
-- schrijft:
--   node scripts/supabase-sql.mjs --file scripts/migrations/134_google_sync_reparaties.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw). Geen nieuwe tabel, dus niets uit
-- KLAARGEZET te halen (de eerdere versie van deze migratie had ads_keyword_quality_stand; zie hieronder).
-- Het nummer: 130 tot en met 132 zijn in het ontwerp van fase 1
-- vergeven (keten, opslag, geheugen), 133 is de inventaris van de uitsluitingen.
--
-- WAT HET IS. Kolommen (geen tabel) voor wat de sync sinds deze reparatie leest maar nergens kwijt kon:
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
--   ads_keyword_performance_monthly.quality_score_bron
--                                                   waar quality_score van die maand vandaan komt: 'historisch'
--                                                   (metrics.historical_quality_score van die maand, METRIC) of 'stand'
--                                                   (alleen de lopende maand: ad_group_criterion.quality_info, de stand
--                                                   van vandaag). Null: een rij van vóór de reparatie, met in elke maand
--                                                   dezelfde stand van de syncdag (geen meetpunt; quality-score-facts.ts,
--                                                   isQsMeetpunt).
--   ads_keyword_performance_monthly.creative_quality, post_click_quality, search_predicted_ctr
--                                                   de drie onderdelen van die maand (historical_creative_quality_score,
--                                                   historical_landing_page_quality_score, historical_search_predicted_ctr;
--                                                   in de lopende maand de stand), BELOW_AVERAGE/AVERAGE/ABOVE_AVERAGE.
--   WAAROM GEEN EIGEN STANDTABEL MEER (review pakket 1, punt 3). De eerste versie bewaarde de QS als stand per maand
--   in ads_keyword_quality_stand, omdat ad_group_criterion.quality_info een ATTRIBUTE is. Maar metrics.historical_*
--   zijn METRIC-velden en mogen in keyword_view naast segments.month
--   (https://developers.google.com/google-ads/api/fields/v23/keyword_view): een echte maandreeks over het hele venster,
--   in de vraag die de sync al stelt, voor 0 operaties. De tabel is daarmee overbodig.
--
-- ZONDER DEZE MIGRATIE (beperkte modus, zoals 124 en 127): de sync schrijft eerst de nieuwe vorm en valt bij een
-- ontbrekende kolom of de oude CHECK terug op de oude vorm (lib/sync/kolom-terugval.ts, schrijfMetTerugval): de
-- datasets slagen, zonder de nieuwe velden. De QS per maand gaat dan wel mee (quality_score bestaat al), maar zonder
-- bron: de QS-analyse en de veilingdetector tellen hem dan niet als meetpunt en zeggen dat er geen trend is. Getest in
-- lib/sync/__sync_reparaties_test.ts, lib/analysis/__signal_section_test.ts.
--
-- QUOTUM (de code, niet deze migratie; één verzoek is één operatie, ongeacht velden of rijen): de kolommen komen uit
-- vragen die de sync al stelt (0). Erbij, alleen waar het nodig is (kop van lib/sync/quotum.ts): accessible_bidding_strategy
-- bij een portfolio (0-1 per nacht), customer_negative_criterion bij een accountlijst (0-29), en de productprijzen
-- (shopping_product) gaan nu ook af voor accounts met PMax-producten met id en voor gepauzeerde campagnes (tot ~25 per
-- nacht in plaats van ~8). ~1.600 per nacht ervoor, hoogstens ~1.655 erna.
--
-- PRIVACY: paragraaf 4 noemt de biedstrategieën met hun doel, ook van portfoliostrategieën, welke uitsluitingslijst op
-- accountniveau geldt, en het merk van een product (beide talen); de rest (wijzigingsgeschiedenis, vertoningsaandeel,
-- assets, zoekwoorden met kwaliteitsscore) stond er al. accessible_bidding_strategy en customer_negative_criterion staan
-- in BEKEND, segments.product_brand in SEGMENTEN, in groep G12 van lib/juridisch/__juridisch_test.ts.
--
-- RLS: alleen nieuwe kolommen; die volgen de bestaande policies van hun tabel (geen nieuwe tabel, dus geen nieuwe
-- policy). ads_keyword_performance_monthly leest al volgens de klantgrens.
--
-- TERUGWEG (de code valt vanzelf terug op de beperkte modus):
--   alter table ads_keyword_performance_monthly drop column if exists quality_score_bron, drop column if exists creative_quality,
--     drop column if exists post_click_quality, drop column if exists search_predicted_ctr;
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

alter table ads_keyword_performance_monthly add column if not exists quality_score_bron text;
alter table ads_keyword_performance_monthly add column if not exists creative_quality text;
alter table ads_keyword_performance_monthly add column if not exists post_click_quality text;
alter table ads_keyword_performance_monthly add column if not exists search_predicted_ctr text;
alter table ads_keyword_performance_monthly drop constraint if exists ads_keyword_performance_monthly_quality_score_bron_check;
alter table ads_keyword_performance_monthly add constraint ads_keyword_performance_monthly_quality_score_bron_check
  check (quality_score_bron is null or quality_score_bron in ('historisch', 'stand'));
comment on column ads_keyword_performance_monthly.quality_score_bron is 'Waar quality_score van die maand vandaan komt: historisch (metrics.historical_quality_score) of stand (lopende maand, de stand van de syncdag). Null: rij van voor migratie 134, geen meetpunt. Migratie 134.';
comment on column ads_keyword_performance_monthly.creative_quality is 'Advertentierelevantie van die maand (historical_creative_quality_score; lopende maand: de stand). Migratie 134.';
comment on column ads_keyword_performance_monthly.post_click_quality is 'Ervaring op de bestemmingspagina van die maand (historical_landing_page_quality_score; lopende maand: de stand). Migratie 134.';
comment on column ads_keyword_performance_monthly.search_predicted_ctr is 'Verwachte CTR van die maand (historical_search_predicted_ctr; lopende maand: de stand). Migratie 134.';

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select table_name, column_name from information_schema.columns where table_schema = 'public' and
--   (table_name, column_name) in (('ads_campaign_metadata','bidding_target_bron'), ('ads_campaign_metadata','bidding_strategy_resource'),
--   ('ads_change_history','changed_fields'), ('ads_campaign_impression_share','search_top_is'),
--   ('ads_campaign_impression_share','search_abs_top_is'), ('google_ads_rsa_assets','performance_label_ruw'),
--   ('ads_keyword_performance_monthly','quality_score_bron'), ('ads_keyword_performance_monthly','creative_quality'),
--   ('ads_keyword_performance_monthly','post_click_quality'), ('ads_keyword_performance_monthly','search_predicted_ctr'));
-- Verwacht: tien rijen.
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'google_ads_rsa_assets_performance_label_check';
-- Verwacht: NOT_APPLICABLE in de lijst.
-- select count(*) from information_schema.tables where table_name = 'ads_keyword_quality_stand'; -- 0 (geen standtabel)
