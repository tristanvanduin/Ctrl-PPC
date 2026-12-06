-- 117: user_roles en user_clients alleen nog lezen binnen de bureaugrens; schrijven op
--      user_roles, user_clients en user_agencies alleen via de service-rol (/api/admin/users).
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 6 december 2026 bij punt A2 van het Supabase-
-- veiligheidsonderzoek van 5 december 2026. Draaien pas met akkoord van de eigenaar, in de SQL-
-- editor van Supabase (als postgres). Idempotent: nog een keer draaien verandert niets. Lokaal
-- getest op Postgres 16 met de functies en policies zoals ze live staan (6 december 2026).
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- De leespolicies op user_roles en user_clients (001 en 032) lieten elke gebruiker met rol admin
-- ALLE rijen lezen: de rollen en klanttoewijzingen van de gebruikers van elk bureau. Een admin
-- van bureau A zag zo wie er bij bureau B werkt en welke klanten die mogen zien. Dat is dezelfde
-- platformbrede blik die /api/admin gaf en die in de code nu is dichtgezet (lib/auth/bureaugrens.ts);
-- de database hoort niet ruimer te staan dan de route.
--
-- Lezen na deze migratie:
--   - je eigen rij (bepaalScope in lib/auth/scope.ts leest precies die, met de sessie);
--   - de platformbeheerder alles (app_is_platform, migratie 057);
--   - een admin de rijen van gebruikers die een bureau met hem delen (user_agencies, via
--     app_bureaus). Die subquery leest user_agencies onder de policy lidmaatschap_zichtbaar,
--     die een admin de leden van zijn eigen bureaus al laat zien.
--
-- Schrijven: de tabellen hadden geen schrijfpolicy (RLS weigerde dus al), maar wel de volledige
-- standaardgrant van Supabase voor anon en authenticated, ook TRUNCATE (dat RLS niet tegenhoudt).
-- Die grants gaan weg; alleen select voor authenticated blijft. Zelfde voor user_agencies: daar
-- blijft de leespolicy ongewijzigd, alleen de schrijfgrants verdwijnen.
--
-- Het weghalen van die schrijfgrants is extra verdediging, niet het dringende deel. Met de anon-
-- of authenticated-sleutel kom je alleen via PostgREST bij de database, en PostgREST kent geen
-- TRUNCATE; live is er geen RPC die vrije SQL draait en pg_graphql staat niet aan (nagekeken
-- 6 december 2026). Het recht telt alleen bij een directe databaseverbinding als die rol. Dezelfde
-- standaardgrant staat live op 145 van de 149 tabellen in public; dat is een apart, niet-dringend
-- opruimpunt en deze migratie dekt alleen deze drie. Het eigenlijke effect van 117 is het lezen:
-- een bureau-admin leest de rollen en klanttoewijzingen van andere bureaus niet meer.
--
-- De browser schrijft nergens rechtstreeks naar deze tabellen. Nagekeken in app/, components/,
-- lib/ en middleware.ts op 6 december 2026: alleen app/api/admin/users/route.ts schrijft
-- (getSupabaseAdmin, de service-rol, die RLS en deze grants niet nodig heeft), en
-- scripts/seed-first-admin.mjs met de service-rolsleutel. Gelezen wordt met de sessie alleen in
-- lib/auth/scope.ts, en alleen de eigen rij. Geen view en geen policy op een andere tabel leest
-- user_roles of user_clients; de SECURITY DEFINER-functies (app_role, app_can_read_client,
-- app_zichtbare_klanten) lezen als eigenaar en merken hier niets van.
--
-- Wat verandert er vandaag: niets. Beide gebruikers zijn platformbeheerder en lezen dus alles,
-- zoals voorheen, en user_clients is leeg.
--
-- Niet in deze migratie: platform_beheerders laat elke admin nog alle platformbeheerders zien
-- (policy platform_beheerders_zelf_lezen, alleen user_id's). Klein, maar dezelfde soort ruimte.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   drop policy if exists user_roles_read on user_roles;
--   create policy user_roles_read on user_roles for select to authenticated
--     using (auth.uid() = user_id or app_role() = 'admin');
--   drop policy if exists user_clients_read on user_clients;
--   create policy user_clients_read on user_clients for select to authenticated
--     using (auth.uid() = user_id or app_role() = 'admin');
--   grant all on table user_roles, user_clients, user_agencies to anon, authenticated;
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relname, relacl::text from pg_class
--    where relnamespace = 'public'::regnamespace
--      and relname in ('user_roles', 'user_clients', 'user_agencies');
--   -- verwacht: authenticated=r, geen anon, postgres en service_role ongewijzigd
--   select tablename, policyname, cmd, qual from pg_policies
--    where tablename in ('user_roles', 'user_clients', 'user_agencies');
--   -- verwacht: user_roles_read en user_clients_read met app_is_platform() en app_bureaus(),
--   --           lidmaatschap_zichtbaar ongewijzigd; alle drie SELECT

begin;

-- Eerst alles weg en dan alleen select terug: dat neemt ook references, trigger, truncate (en
-- maintain op Postgres 17) mee zonder ze bij naam te noemen. Zelfde patroon als 115.
revoke all on table user_roles, user_clients, user_agencies from anon, authenticated;
grant select on table user_roles, user_clients, user_agencies to authenticated;

drop policy if exists user_roles_read on user_roles;
create policy user_roles_read on user_roles for select to authenticated using (
  user_id = auth.uid()
  or app_is_platform()
  or (
    app_role() = 'admin'
    and user_id in (
      select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus())
    )
  )
);

drop policy if exists user_clients_read on user_clients;
create policy user_clients_read on user_clients for select to authenticated using (
  user_id = auth.uid()
  or app_is_platform()
  or (
    app_role() = 'admin'
    and user_id in (
      select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus())
    )
  )
);

-- Stonden al aan (001, 032, 057); hier nog eens zodat een herstel zonder die stap niet stilletjes
-- open staat.
alter table user_roles enable row level security;
alter table user_clients enable row level security;
alter table user_agencies enable row level security;

commit;
