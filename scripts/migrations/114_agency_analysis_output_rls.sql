-- 114: agency_analysis_output achter RLS. Lezen alleen het eigen bureau (en platformbeheer),
--      schrijven alleen de service-role.
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 6 december 2026 bij punt A1 van het Supabase-
-- veiligheidsonderzoek van 5 december 2026 (kritiek). Draaien pas met akkoord van de eigenaar, in
-- de SQL-editor van Supabase (als postgres), of:
--   node scripts/supabase-sql.mjs --file scripts/migrations/114_agency_analysis_output_rls.sql
-- Idempotent: nog een keer draaien verandert niets.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Migratie 098 maakte de tabel en zette RLS bewust "nog niet" aan, met als reden dat alle paden
-- via de service-role lopen. Dat klopte voor de app, maar Supabase gaf anon en authenticated
-- intussen de volledige standaardgrant (lezen, schrijven, legen), en zonder RLS houdt niets die
-- tegen. De portfolio-synthese van elk bureau, met klantnamen en cijfers, was zo buiten de app om
-- te lezen en te wijzigen; gewijzigde tekst komt daarna in de decision brief en de PDF terecht.
-- Het was op 5 december 2026 de enige tabel in public zonder RLS; de poort rls-aan
-- (scripts/check-rls-aan.mjs) faalt sindsdien op elke volgende.
--
-- Wie leest en schrijft deze tabel (nagekeken in app/, lib/, components/ en scripts/ op
-- 6 december 2026), allemaal met de service-role-sleutel, die RLS en deze grants niet nodig heeft:
--   - schrijven: lib/analysis/portfolio-synthesis.ts (upsert), aangeroepen vanuit
--     app/api/analysis/portfolio-synthesis/route.ts (getSupabaseAdmin) en via
--     lib/analysis/auto-portfolio-synthesis-trigger.ts vanuit app/api/analysis/monthly/route.ts
--     (getSupabase uit lib/analysis/helpers.ts: de service-role-sleutel);
--   - lezen: dezelfde route en module, lib/analysis/decision-brief.ts (vanuit
--     app/api/analysis/decision-brief/*/route.ts, getSupabase) en app/api/analysis/pdf/route.ts
--     (getSupabase).
-- Geen browserclient, geen /api/data-tabel (staat niet in lib/data-access/read-policy.ts), geen
-- databasefunctie of trigger. Er gaat dus niets kapot.
--
-- Lezen voor authenticated blijft wel mogelijk, per bureau, met exact het patroon van llm_usage
-- (065) en credit_ledger (070): mocht er later een schermpje direct met de sessie lezen, dan ziet
-- het alleen het eigen bureau. Schrijven heeft geen policy en geen grant: alleen de server schrijft.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- Liever niet: dat zet de tabel weer open voor de publieke sleutel. Als het moet:
--   drop policy if exists agency_analysis_output_zichtbaar on agency_analysis_output;
--   alter table agency_analysis_output disable row level security;
--   grant all on table agency_analysis_output to anon, authenticated;
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select c.relrowsecurity as rls,
--          has_table_privilege('anon', c.oid, 'SELECT') as anon_leest,
--          has_table_privilege('anon', c.oid, 'INSERT') as anon_schrijft,
--          has_table_privilege('authenticated', c.oid, 'SELECT') as auth_leest,
--          has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_schrijft,
--          has_table_privilege('service_role', c.oid, 'INSERT') as server_schrijft,
--          (select string_agg(policyname || ':' || cmd, ', ') from pg_policies
--            where schemaname = 'public' and tablename = 'agency_analysis_output') as policies
--   from pg_class c where c.oid = 'public.agency_analysis_output'::regclass;
--
-- Verwacht: rls true, anon_leest false, anon_schrijft false, auth_leest true, auth_schrijft
-- false, server_schrijft true, policies "agency_analysis_output_zichtbaar:SELECT". Daarna moet
-- `node scripts/check-rls-aan.mjs` groen zijn.

begin;

alter table agency_analysis_output enable row level security;

-- Eerst alles weg, dan alleen lezen terug: een revoke van losse rechten laat er een staan die
-- later door Supabase is toegevoegd (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN). PUBLIC hoort erbij,
-- anders erven anon en authenticated alsnog via die pseudorol.
revoke all on table agency_analysis_output from public, anon, authenticated;
grant select on table agency_analysis_output to authenticated;
-- De server schrijft met de service-role; die had alles al, maar zo staat het er na deze
-- migratie aantoonbaar, ook als iemand de standaardgrant van Supabase ooit aanpast.
grant all on table agency_analysis_output to service_role;

drop policy if exists agency_analysis_output_zichtbaar on agency_analysis_output;
create policy agency_analysis_output_zichtbaar on agency_analysis_output for select
  using (app_is_platform() or agency_id in (select app_bureaus()));

commit;
