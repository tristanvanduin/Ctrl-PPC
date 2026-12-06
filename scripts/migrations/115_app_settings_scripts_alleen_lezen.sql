-- 115: app_settings en scripts alleen nog lezen voor ingelogde gebruikers; schrijven alleen via
--      de service-role (/api/data).
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 6 december 2026 bij punt A4 van het Supabase-
-- veiligheidsonderzoek van 5 december 2026. Draaien pas met akkoord van de eigenaar, in de SQL-
-- editor van Supabase (als postgres). De migratie is idempotent: nog een keer draaien verandert
-- niets.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Beide tabellen hadden een policy `for all` voor elke ingelogde gebruiker (087 op app_settings,
-- 081 op scripts), plus de volledige standaardgrant van Supabase voor anon en authenticated. Elke
-- login, ook een viewer, kon daarmee buiten de app om de gedeelde scriptbibliotheek en de
-- klantenlijst wijzigen of leegmaken. De rechtencontrole van de app (settings:write in
-- lib/data-access/write-policy.ts) gold dan alleen voor wie netjes via de knoppen kwam. Na deze
-- migratie is /api/data de enige schrijfweg, en geldt die controle voor iedereen (zolang
-- O1_AUTH_ENFORCED aan staat, zie A5). Rond is de rechtencontrole daarmee niet: zie hieronder.
--
-- De app schrijft al niet meer met de sessie van de gebruiker. Nagekeken in app/, components/ en
-- lib/ op 6 december 2026:
--   - components/scripts/script-editor.tsx en script-library.tsx: dbInsert/dbUpdate/dbDelete;
--   - lib/clients.ts, lib/visible-clients.ts, lib/migrate-to-supabase.ts: dbUpsert/dbDelete.
-- Die gaan alle via lib/data-access/client-write.ts naar /api/data/[table], dat settings:write
-- controleert en schrijft met getSupabaseAdmin() (service-role, die RLS en deze grants niet nodig
-- heeft). Geen enkele .insert/.update/.upsert/.delete op deze tabellen met de browserclient, en
-- geen databasefunctie of trigger die ze aanraakt. De scripts onder scripts/demo/ en
-- scripts/backfill-google-ads.ts schrijven met de service-role-sleutel; hun terugval op de anon-
-- sleutel werkte al niet (de policy eiste een login).
--
-- Lezen blijft voor authenticated: de zijbalk en de klantenpagina lezen app_settings
-- (lib/clients.ts loadApiClients, lib/visible-clients.ts loadVisibleClientIds) en de
-- scriptbibliotheek leest scripts, alle drie met de browserclient binnen de ingelogde app-shell.
-- Voor anon niets: geen pagina zonder login leest deze tabellen, en de oude policy liet anon al
-- niets zien. Wel anders: een anonieme lezer kreeg eerst een lege uitkomst (RLS filterde) en
-- krijgt nu 'permission denied' (401 van PostgREST). Lokaal werken zonder login en zonder demo
-- (?demo=0) geeft daardoor rode consoleregels bij de zijbalk en /scripts; de app toont hetzelfde
-- (loadApiClients en loadVisibleClientIds negeren de fout). Geen regressie. De browserpoorten
-- draaien op ?demo=1 met de mock-client en raken deze tabellen niet.
--
-- Wat dit NIET oplost, twee dingen:
--
-- 1. De bureaugrens op het SCHRIJVEN. /api/data eist voor deze twee tabellen alleen settings:write,
--    zonder scope (clientColumn null), en die capability hebben admin en performance_marketeer
--    van ELK bureau. De tabellen zijn gedeeld over alle bureaus, dus een admin of marketeer van
--    bureau A kan via die route nog een gedeeld script of de klantenlijst van iedereen wijzigen.
--    Vandaag (6 december 2026) zijn de enige twee gebruikers met een rol platformbeheerder, dus
--    niemand kan het nu misbruiken; het moet dicht voordat een extern bureau een admin of
--    marketeer krijgt, net als A2. De reparatie is code, geen migratie: in /api/data voor deze
--    tabellen ook isPlatform (bepaalScope) eisen, met een test die een gewone admin afwijst. En
--    staat O1_AUTH_ENFORCED uit (A5), dan slaat die route elke controle over.
--
-- 2. Het LEZEN over bureaus heen: elke ingelogde gebruiker, van elk bureau, kan de klantenlijst in
--    app_settings nog LEZEN. Dat lek hoort weg door de klantenlijst uit accounts te lezen (zie de
--    kop van lib/tenancy/klanten.ts en 087), niet door hier lezen te verbieden: dan valt de
--    zijbalk leeg.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   drop policy if exists app_settings_lezen on app_settings;
--   drop policy if exists scripts_lezen on scripts;
--   grant all on app_settings, scripts to anon, authenticated;
--   create policy app_settings_ingelogd on app_settings for all
--     using (auth.uid() is not null) with check (auth.uid() is not null);
--   create policy scripts_ingelogd on scripts for all
--     to authenticated using (true) with check (true);
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relname, relacl::text from pg_class
--    where relnamespace = 'public'::regnamespace and relname in ('app_settings', 'scripts');
--   -- verwacht: authenticated=r, geen anon, service_role en postgres ongewijzigd
--   select tablename, policyname, roles, cmd from pg_policies
--    where tablename in ('app_settings', 'scripts');
--   -- verwacht: alleen app_settings_lezen en scripts_lezen, {authenticated}, SELECT

begin;

-- Eerst alles weg en dan alleen select terug: dat neemt ook de rechten mee die niet in de lijst
-- insert/update/delete/truncate staan (references, trigger, en maintain op Postgres 17), zonder
-- ze bij naam te noemen. Een REVOKE MAINTAIN faalt op een Postgres onder 17.
revoke all on table app_settings, scripts from anon, authenticated;
grant select on table app_settings, scripts to authenticated;

drop policy if exists app_settings_ingelogd on app_settings;
drop policy if exists app_settings_lezen on app_settings;
create policy app_settings_lezen on app_settings for select
  to authenticated using (auth.uid() is not null);

drop policy if exists scripts_ingelogd on scripts;
drop policy if exists scripts_lezen on scripts;
create policy scripts_lezen on scripts for select
  to authenticated using (true);

-- Stonden al aan (081, en app_settings al eerder); hier nog eens zodat de migratie ook op een
-- herstel zonder die stap niet stilletjes open staat.
alter table app_settings enable row level security;
alter table scripts enable row level security;

commit;
