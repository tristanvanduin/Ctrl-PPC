-- 140: de scriptbibliotheek dicht: geen leesrecht meer op `scripts` voor anon en authenticated.
--
-- STATUS: GEDRAAID op 11 december 2026 (akkoord eigenaar). Klaargezet 11 december 2026 (besluit eigenaar: "Disable scriptbibliotheek voor nu").
-- Draaien pas met akkoord van de eigenaar, in de SQL-editor van Supabase (als postgres). Idempotent.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Sinds 115 kon elke ingelogde gebruiker de tabel scripts LEZEN (policy scripts_lezen, to authenticated using
-- (true)), ook een vers aangemeld account zonder bureau. Dat was een open vraag bij "Zelf een account aanmaken"
-- (AGENTS.md). Het besluit: de bibliotheek gaat uit. In de code staat hij al uit (lib/scripts/beschikbaar.ts: geen
-- ingang in zijbalk of palet, /scripts geeft 404, POST /api/data/scripts geeft 404); deze migratie haalt ook de
-- weg buiten de app om weg (PostgREST met de sessie van de gebruiker).
--
-- WIE DE TABEL NOG NODIG HEEFT: niemand. Nagekeken op 11 december 2026: in app/, lib/ en components/ lezen alleen
-- components/scripts/script-library.tsx (browserclient) en schrijven script-editor.tsx en script-library.tsx (via
-- /api/data, service-rol); beide alleen bereikbaar vanaf /scripts, dat nu een 404 geeft. Geen view, functie of
-- trigger noemt scripts (pg_views, pg_proc). De tabel heeft 0 rijen (SELECT count(*), 11 december 2026).
--
-- WAT BLIJFT: de tabel en zijn rijen (er zijn er geen), RLS aan, de service-rol (die RLS en grants niet nodig heeft).
-- Zonder policy en zonder grant krijgt een ingelogde lezer 'permission denied' (42501), geen lege lijst.
--
-- ── TERUGDRAAIEN (de stand van 115) ──────────────────────────────────────────
--
--   grant select on table scripts to authenticated;
--   drop policy if exists scripts_lezen on scripts;
--   create policy scripts_lezen on scripts for select to authenticated using (true);
--
-- En in de code SCRIPTBIBLIOTHEEK_AAN op true (lib/scripts/beschikbaar.ts), met lib/scripts/__scriptbibliotheek_uit_test.ts.
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relacl::text from pg_class where relnamespace = 'public'::regnamespace and relname = 'scripts';
--   -- verwacht: alleen postgres en service_role, geen anon en geen authenticated
--   select policyname from pg_policies where tablename = 'scripts';
--   -- verwacht: geen rijen
--   select relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = 'scripts';
--   -- verwacht: true

begin;

revoke all on table scripts from anon, authenticated;
drop policy if exists scripts_lezen on scripts;
drop policy if exists scripts_ingelogd on scripts;
alter table scripts enable row level security;

commit;
