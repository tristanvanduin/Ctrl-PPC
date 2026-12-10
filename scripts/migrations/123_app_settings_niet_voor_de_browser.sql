-- 123: app_settings niet meer leesbaar voor de browser (authenticated).
--
-- STATUS: GEDRAAID op 10 december 2026 (met akkoord eigenaar; nagekeken: RLS aan, 0 policies, authenticated
-- heeft geen SELECT meer; anon heeft nog een tabelgrant maar zonder policy levert dat geen rij). api_clients
-- bevat alleen nog de vier demo-klanten en blijft staan (besluit eigenaar: de demoseeds houden hem bij, niets
-- in de app leest hem). Klaargezet 8 december 2026, bij de klantenlijst per bureau
-- (docs/klantenlijst-per-bureau.md). Draaien pas NA de deploy van die bouw, en met akkoord van de
-- eigenaar. Vóór de deploy draaien maakt de zijbalk van de OUDE code leeg: die las app_settings.api_clients
-- en visible_client_ids met de browsersessie (lib/clients.ts loadApiClients, lib/visible-clients.ts
-- loadVisibleClientIds).
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Na de klantenlijst per bureau leest geen browsercode app_settings nog. Nagekeken op 8 december 2026,
-- alle lezers van deze tabel, en allemaal met de service-role (getSupabaseAdmin, omzeilt RLS):
--
--   - GET /api/klanten (lib/tenancy/klanten.ts, klantenlijstVoor): visible_client_ids, alleen voor het platform.
--   - lib/indeling/keuze-opslag.ts leesKeuzes/schrijfKeuzes (indeling_keuze:*), aangeroepen vanuit
--       app/api/indeling/sjabloon/route.ts en app/api/indeling/bureau/route.ts (getSupabaseAdmin),
--       lib/indeling/indeling-server.ts:120 (de db van :244, getSupabaseAdmin),
--       lib/indeling/kijker-toegang.ts (via app/api/overzicht/logboek/route.ts, getSupabaseAdmin),
--       lib/indeling/voorstel-bronnen.ts (via app/api/indeling/bureau/route.ts, getSupabaseAdmin).
--   - /api/data (lib/data-access/write-policy.ts, alleenPlatform) schrijft visible_client_ids met de
--       service-role, na de controle op platform.
--   - scripts/demo/* en scripts/meet-sjabloonvoorstel.ts: service-role of de Management API.
--
-- Het leesrecht van authenticated (migratie 115, policy app_settings_lezen) gaf elke login, van elk
-- bureau, buiten de app om de platformklantenlijst (api_clients, nog door de demoseeds bijgehouden), de
-- zichtbaarheidsselectie van het platform en de indelingskeuzes per klant (indeling_keuze:*). Dit lost
-- punt 2 van 115 op ("het LEZEN over bureaus heen").
--
-- ── WAT ER VOOR WIE VERANDERT ────────────────────────────────────────────────
--
--   authenticated: niets meer lezen of schrijven op app_settings (schrijven kon al niet sinds 115).
--   anon:          niets (zoals nu).
--   service_role:  niets (omzeilt RLS en heeft eigen grants).
--   De tabel `scripts` blijft zoals 115 hem achterliet.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   grant select on table app_settings to authenticated;
--   create policy app_settings_lezen on app_settings for select to authenticated using (auth.uid() is not null);
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relacl::text from pg_class where relname = 'app_settings' and relnamespace = 'public'::regnamespace;
--     verwacht: geen authenticated= en geen anon= (live vóór 123: authenticated=r/postgres)
--   select policyname from pg_policies where tablename = 'app_settings';
--     verwacht: geen rijen (live vóór 123: app_settings_lezen)
--   node scripts/check-rls-aan.mjs   (RLS blijft aan: groen)
--   en de zijbalk van het platform blijft gevuld (hij leest via /api/klanten, niet via de sessie).

begin;
revoke all on table app_settings from anon, authenticated;
drop policy if exists app_settings_lezen on app_settings;
drop policy if exists app_settings_ingelogd on app_settings;
alter table app_settings enable row level security;
commit;
