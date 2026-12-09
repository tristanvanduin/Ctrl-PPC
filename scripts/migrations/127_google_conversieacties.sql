-- 127_google_conversieacties.sql
--
-- STATUS: GEDRAAID op 9 december 2026 (akkoord eigenaar; controlequery: een SELECT-policy per tabel, RLS aan).
-- Oorspronkelijk: Klaargezet 9 december 2026 (blok C6/D1 van de maandanalyse, lessen uit de gouden
-- standaard). De eigenaar gaf akkoord om te draaien "zodra het bestand klaar en gereviewd is" (overzicht,
-- hoofdstuk 8, punt 7); dus pas na de review, en na de deploy van de code die erin schrijft:
--   node scripts/supabase-sql.mjs --file scripts/migrations/127_google_conversieacties.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw) en beide tabellen uit
-- KLAARGEZET in scripts/check-datagrond.mjs halen.
--
-- WAT HET IS. De conversieacties van Google Ads, door de nachtsync bewaard (lib/sync/conversieacties.ts):
--   ads_conversion_actions          per klant en actie de instellingen: naam, status, type (GA4-import,
--                                   Google-tag, telefoon, import), herkomst, categorie, primair
--                                   (primary_for_goal), meetellen in Conversies, telling (één of elke),
--                                   waarde (standaard, vast of dynamisch), attributie en
--                                   conversievenster, de GA4-gebeurtenis. first_seen_at: wanneer de sync de
--                                   actie voor het eerst zag (een nieuwe actie, zoals de specialist een
--                                   "form send" zonder waarde zag verschijnen).
--   ads_conversion_action_monthly   de conversies en de waarde (en all_conversions) per actie per campagne
--                                   per maand: "bijna alles uit de telefoonverkopen" en "uit welke actie kwam de
--                                   waarde van juli tot oktober" worden toetsbaar.
--
-- WAAROM. De Second Opinion vroeg de acties live op, kreeg op 8 december een 429 en schreef "geen
-- conversieacties gevonden". De maandanalyse kon de meting alleen uit de waardereeks lezen; de specialist
-- noemde de acties bij naam. Wat de API niet heeft: de trackingstatus uit de interface ("verkeerd
-- ingesteld"); die blijft een vaste vraag (lib/analysis/maand-v3/diagnose.ts, diagnoseMeting).
--
-- ZONDER DEZE MIGRATIE (beperkte modus, zoals 124): de sync leest de stand, ziet dat de tabel ontbreekt en
-- vraagt Google NIETS (geen operaties, geen mislukte dataset, een logregel); de maandanalyse kent de acties
-- dan niet en vraagt ernaar, zoals nu.
--
-- QUOTUM. Met de tabellen twee operaties per account per sync (de lijst en de maandreeks): bij 29 accounts
-- ~58 per nacht, op een Explorer-quotum van 2.880 per dag voor alle bureaus samen (lib/sync/quotum.ts, open
-- vraag A6). De maandreeks vraagt alleen de nieuwe maanden (vanaf twee maanden vóór de laatste opgeslagen
-- maand; CONVERSIEACTIES_NALOOP_MAANDEN); dat maakt het antwoord kleiner, niet het aantal operaties.
--
-- PRIVACY. Paragraaf 4 noemt al "conversies per conversieactie" en "conversieacties"; conversion_action en
-- segments.conversion_action(_name) staan in groep G12 van lib/juridisch/__juridisch_test.ts. Geen wijziging.
--
-- RLS: het 067/111-patroon. Lezen volgens de klantgrens (app_zichtbare_klanten(), migratie 065/118);
-- schrijven alleen de service-role (de sync), dus geen schrijfpolicy en geen schrijfgrant voor anon of
-- authenticated.
--
-- TERUGWEG (alleen deze twee tabellen; de rest van de sync merkt het niet, hij valt terug op de beperkte modus):
--   drop table if exists ads_conversion_action_monthly;
--   drop table if exists ads_conversion_actions;

begin;

create table if not exists ads_conversion_actions (
  client_id                           text        not null,
  conversion_action_id                text        not null,
  name                                text        not null,
  status                              text,
  type                                text,
  origin                              text,
  category                            text,
  primary_for_goal                    boolean,
  include_in_conversions_metric       boolean,
  counting_type                       text,
  default_value                       numeric,
  always_use_default_value            boolean,
  attribution_model                   text,
  click_through_lookback_window_days  integer,
  ga4_event_name                      text,
  first_seen_at                       timestamptz not null default now(),
  synced_at                           timestamptz not null default now(),
  primary key (client_id, conversion_action_id)
);
comment on table ads_conversion_actions is 'Conversieacties van Google Ads per klant met hun instellingen. Gevuld door de sync (lib/sync/conversieacties.ts). Migratie 127.';

create table if not exists ads_conversion_action_monthly (
  client_id               text    not null,
  month                   date    not null,
  campaign_id             text    not null,
  campaign_name           text,
  conversion_action_id    text    not null,
  conversion_action_name  text,
  conversions             numeric not null default 0,
  conversions_value       numeric not null default 0,
  all_conversions         numeric not null default 0,
  all_conversions_value   numeric not null default 0,
  synced_at               timestamptz not null default now(),
  unique (client_id, month, campaign_id, conversion_action_id)
);
comment on table ads_conversion_action_monthly is 'Conversies en conversiewaarde per conversieactie per campagne per maand (Google Ads). Gevuld door de sync. Migratie 127.';
create index if not exists idx_ads_conversion_action_monthly_lookup on ads_conversion_action_monthly (client_id, month);

-- ── RLS: per tabel een _zichtbaar-SELECT-policy (het 067/111-patroon) ────────
do $$
declare t text;
begin
  foreach t in array array['ads_conversion_actions', 'ads_conversion_action_monthly'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_zichtbaar on %I', t, t);
    execute format(
      'create policy %I_zichtbaar on %I for select using (client_id in (select app_zichtbare_klanten()))',
      t, t
    );
    execute format('revoke insert, update, delete, truncate on table %I from anon, authenticated', t);
  end loop;
end $$;

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select tablename, policyname, cmd from pg_policies
--   where tablename in ('ads_conversion_actions', 'ads_conversion_action_monthly');
-- Verwacht: precies een SELECT-policy per tabel.
-- select relname, relrowsecurity from pg_class where relname in ('ads_conversion_actions', 'ads_conversion_action_monthly');
-- Verwacht: relrowsecurity true voor beide.
