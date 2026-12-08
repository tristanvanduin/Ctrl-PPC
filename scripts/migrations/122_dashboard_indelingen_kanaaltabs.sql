-- 122: dashboard_indelingen voor de kanaaltabbladen (dashboard-indelingen fase 7).
--
-- STATUS: GEDRAAID 8 december 2026 (akkoord eigenaar; nagekeken: de check staat overzicht, google, meta, linkedin en microsoft toe). Klaargezet op 7 december 2026 (fase 7). Draaien pas met akkoord van de
-- eigenaar, in de SQL-editor van Supabase (als postgres), of:
--   node scripts/supabase-sql.mjs --file scripts/migrations/122_dashboard_indelingen_kanaaltabs.sql
-- Eén transactie; nog een keer draaien verandert niets (drop constraint if exists, dan dezelfde check).
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Een eigen indeling per kanaaltabblad (Google, Meta, LinkedIn, Microsoft) staat in dezelfde tabel als
-- die van het Overzicht: één rij per (bureau, klant, kanaal) per versie, met `tab` = het kanaal. Geen
-- nieuwe tabel, geen nieuwe policy, geen nieuwe index en geen nieuwe lezer voor het Overzicht; de
-- versies per kanaal geven een latere herstelknop per kanaal zonder iets te reconstrueren. De enige
-- wijziging: de check op `tab` stond in 119 alleen 'overzicht' toe.
--
-- ── ZONDER DEZE MIGRATIE ─────────────────────────────────────────────────────
--
-- Werkt de app precies zoals nu (lib/indeling/keuze-opslag.ts, sectie Kanaaltabbladen):
--   - lezen: er staan geen kanaalrijen, dus elk kanaaltabblad toont zijn standaard (de JSX van vandaag);
--   - een eigen kanaalindeling of een bureaustandaard per kanaal opslaan: de insert faalt op
--     dashboard_indelingen_tab_check, de route geeft een 409 met de reden, er is niets geschreven;
--   - "Terug naar standaard" zonder bestaande kanaalkeuze: niets te schrijven, een 200.
-- Het Overzicht, de bulklijst, de proefmeting en het klantrapport lezen met tab = 'overzicht' en zien
-- een kanaalrij nooit, ook niet na deze migratie.
--
-- RLS, grants en indexen veranderen niet: de leespolicy van 119 kijkt naar bureau en klant, niet naar
-- `tab`, en schrijven blijft alleen de service-rol.
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select pg_get_constraintdef(oid) from pg_constraint where conname = 'dashboard_indelingen_tab_check';
-- verwacht: CHECK ((tab = ANY (ARRAY['overzicht'::text, 'google'::text, 'meta'::text, 'linkedin'::text, 'microsoft'::text])))
-- Daarna `node scripts/check-rls-scheiding.mjs` (de leespolicy is ongewijzigd en moet dat blijven).
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- Eerst de kanaalrijen weg (de eigen kanaalindelingen en de bureaustandaarden per kanaal gaan dan
-- verloren; de app valt terug op de standaard per kanaal), dan de check terug:
--   begin;
--   delete from dashboard_indelingen where tab <> 'overzicht';
--   alter table dashboard_indelingen drop constraint if exists dashboard_indelingen_tab_check;
--   alter table dashboard_indelingen add constraint dashboard_indelingen_tab_check check (tab in ('overzicht'));
--   commit;

begin;

alter table dashboard_indelingen drop constraint if exists dashboard_indelingen_tab_check;
alter table dashboard_indelingen add constraint dashboard_indelingen_tab_check
  check (tab in ('overzicht', 'google', 'meta', 'linkedin', 'microsoft'));

comment on column dashboard_indelingen.tab is
  'overzicht, of het kanaaltabblad (google, meta, linkedin, microsoft; fase 7). Migratie 122.';

commit;
