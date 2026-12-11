-- 141: de Auto-Apply-abonnementen per klant (automatisch toegepaste aanbevelingen van Google).
--
-- STATUS: GEDRAAID op 11 december 2026 (akkoord eigenaar). Klaargezet 11 december 2026 (besluit eigenaar: bijna alle Auto-Apply hoort uit; alleen
-- geoptimaliseerde advertentierotatie en conflicterende uitsluitingszoekwoorden verwijderen mogen aan blijven).
-- Draaien pas met akkoord van de eigenaar, in de SQL-editor van Supabase (als postgres). Idempotent.
--
-- ── WAT ──────────────────────────────────────────────────────────────────────
--
-- Eén tabel, ads_auto_apply_abonnementen: per klant één rij met wat Google in recommendation_subscription teruggaf
-- (type en status per abonnement, als jsonb), de actieve typen (status ENABLED) en wanneer het werd opgehaald. De sync
-- vult hem wekelijks (lib/sync/pakket1.ts, eenheid ads_auto_apply_abonnementen van de wekelijkse laag; één verzoek per
-- account per week, ~4 per nacht bij 29 accounts). De lezers: de Second Opinion (#41, "Staan er AAR's aan?") en de
-- maandanalyse (diagnose "Auto-Apply"), via lib/analysis/auto-apply.ts.
--
-- Een rij met een lege lijst is GEMETEN en niets aan; geen rij (of een rij ouder dan twee weken) is NIET GEMETEN.
-- Daarom één rij per klant en geen rij per abonnement: met nul abonnementen zou die vorm leeg en ongemeten gelijk maken.
--
-- ZONDER DEZE MIGRATIE (beperkte modus, zoals 135): de sync ziet de tabel niet (bestaandeTabellen) en vraagt Google
-- niets (0 operaties, geen mislukte dataset, een logregel); #41 en de maandanalyse zeggen "niet beoordeeld".
--
-- PRIVACY: paragraaf 4 in beide talen noemt de Auto-Apply-instellingen; recommendation_subscription staat in BEKEND
-- (groep G12 van lib/juridisch/__juridisch_test.ts). Geen persoonsgegevens: alleen type en status.
--
-- RLS zoals de tabellen van 135: lezen voor wie de klant ziet (app_zichtbare_klanten), schrijven alleen de service-rol.
-- Klant verwijderd: de rij blijft niet hangen (on delete cascade op accounts.client_id, zoals de bedoeling van een stand).
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   drop table if exists ads_auto_apply_abonnementen;
--
-- De code valt dan vanzelf terug op de beperkte modus (geen Google-vraag, "niet beoordeeld").
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relrowsecurity, relacl::text from pg_class where relnamespace = 'public'::regnamespace and relname = 'ads_auto_apply_abonnementen';
--   -- verwacht: true; anon en authenticated hoogstens select (r)
--   select policyname, cmd from pg_policies where tablename = 'ads_auto_apply_abonnementen';
--   -- verwacht: ads_auto_apply_abonnementen_zichtbaar, SELECT

begin;

create table if not exists ads_auto_apply_abonnementen (
  client_id      text        not null primary key references accounts (client_id) on delete cascade,
  abonnementen   jsonb       not null default '[]'::jsonb,
  actieve_types  text[]      not null default '{}',
  opgehaald_op   timestamptz not null default now()
);
comment on table ads_auto_apply_abonnementen is 'De Auto-Apply-abonnementen van het Google Ads-account (recommendation_subscription: type en status), stand van de laatste wekelijkse ophaal. Gevuld door de sync (lib/sync/pakket1.ts). Migratie 141.';

alter table ads_auto_apply_abonnementen enable row level security;
drop policy if exists ads_auto_apply_abonnementen_zichtbaar on ads_auto_apply_abonnementen;
create policy ads_auto_apply_abonnementen_zichtbaar on ads_auto_apply_abonnementen
  for select using (client_id in (select app_zichtbare_klanten()));
revoke insert, update, delete, truncate on table ads_auto_apply_abonnementen from anon, authenticated;

commit;
