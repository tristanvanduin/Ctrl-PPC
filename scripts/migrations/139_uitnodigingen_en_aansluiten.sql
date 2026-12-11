-- 139: uitnodigen en aansluiten bij een bureau; de rol per lidmaatschap.
--
-- STATUS: GEDRAAID op 11 december 2026 (akkoord eigenaar). Klaargezet 10 december 2026 (besluit eigenaar "Uitnodigen en aansluiten", punt 1 t/m 6).
-- Draaien pas met akkoord van de eigenaar, in de SQL-editor van Supabase (als postgres). Idempotent.
--
-- ── WAT ER VERANDERT ─────────────────────────────────────────────────────────
--
-- 1. user_agencies krijgt per lidmaatschap een rol en een herkomst: rol (leeg = de rol uit user_roles, zoals vóór
--    139: elk bestaand lidmaatschap blijft precies wat het was), uitgenodigd_door en via ('uitnodiging',
--    'aansluitverzoek'). created_at bestond al (wanneer). Iemand kan zo lid zijn van bureau A als beheerder en van
--    bureau B als meekijker. De app volgt het ACTIEVE bureau (lib/auth/scope.ts); de database toetst per
--    lidmaatschap (punt 4 hieronder).
-- 2. bureau_uitnodigingen: e-mailadres (kleine letters), rol, klanten (voor een rol per klant), token_hash (sha256;
--    het token zelf staat alleen in de link), wie en wanneer, verloopt_op (7 dagen), ingetrokken_op/door,
--    geaccepteerd_op/door. Eén open uitnodiging per adres per bureau (unieke index); de app trekt een oude in
--    voordat hij een nieuwe maakt.
-- 3. bureau_aansluitverzoeken: wie (user_id, e-mail, domein), bij welk bureau, wanneer, en het besluit
--    (goedgekeurd/afgewezen/ingetrokken) met wie, wanneer en welke rol. Eén open verzoek per gebruiker.
--    Beide tabellen: RLS aan zonder policy, geen rechten voor anon en authenticated. Alleen de service-rol (de
--    routes onder app/api/uitnodiging, app/api/aanmelden en app/api/admin) leest en schrijft; elke route toetst
--    de sessie, het bevestigde adres en het bureau zelf (lib/tenancy/lidmaatschap.ts).
-- 4. De RLS-functies toetsen de rol PER LIDMAATSCHAP. Zonder dit zou een beheerder van bureau A die in bureau B
--    meekijker wordt, in B via de browser (anon-sleutel, RLS) alle klanten zien: app_ziet_hele_bureau() las de
--    rol uit user_roles, één per gebruiker. Nu:
--      app_bureaus_heel()      de bureaus waar de rol (coalesce(user_agencies.rol, app_role())) het hele bureau ziet;
--      app_bureaus_beheer()    de bureaus waar die rol admin is;
--      app_zichtbare_klanten() en app_can_read_client(): het hele bureau alleen in app_bureaus_heel(), anders de
--                              toegewezen klanten (user_clients) binnen een eigen bureau;
--      app_ziet_hele_bureau()  (zonder bureau-argument, gebruikt door policies van 073, 114, 129 en
--                              lidmaatschap_zichtbaar) is alleen nog waar als de rol in ELK eigen bureau het hele
--                              bureau ziet. Bij één bureau (op 10 december 2026 iedereen) precies als voorheen;
--                              bij een gemengd lidmaatschap de strenge kant (die policies geven dan niets).
--      user_roles_read:        de rol van collega's alleen in een bureau waar je admin bent (was: admin in user_roles en
--                              een gedeeld bureau, wat via een tweede bureau te ruim werd). Blijft de rol uit
--                              user_roles tonen; die kan van een ander bureau komen. Klein, en bekend.
--      user_clients_read:      de klanten van collega's alleen in een bureau waar je admin bent, EN alleen de klanten
--                              van zo'n bureau (review 10 december 2026: een collega die ook lid is van bureau B, liet
--                              anders zijn B-klanten zien aan de beheerder van A).
-- 5. app_bureaus_op_beheerdersdomein(domein): voor het aansluitverzoek (lib/tenancy/lidmaatschap.ts). De bureaus met een
--    beheerder (rol admin IN dat bureau, geen platformbeheerder, niet gedeactiveerd of verwijderd) wiens bevestigde
--    adres precies dat domein heeft. Leest
--    auth.users in de database, zodat de app geen lijst van accounts hoeft op te halen (review: de eerste versie las
--    tot 2000 accounts per aanroep en kapte daarboven stil af). Alleen de service-rol mag hem uitvoeren.
--      lidmaatschap_zichtbaar: de leden van een bureau waar je het hele bureau ziet (was: app_ziet_hele_bureau() en
--                              een gedeeld bureau).
--
-- Zonder 139 draait de app in de beperkte modus: uitnodigen gaat zoals vóór 10 december (inviteUserByEmail met
-- meteen rol en bureau, een bestaand account van buiten het bureau geweigerd), geen uitnodigingslink, geen
-- aansluitverzoek, geen rol per bureau (bepaalScope leest user_agencies met select("*"); zonder kolom rol geldt
-- user_roles). De naamvraag na het bevestigen werkt ook zonder 139.
--
-- Persoonsgegevens: e-mailadres van de uitgenodigde en de aanvrager, wie uitnodigde/besliste, tijdstippen.
-- Privacyverklaring 1.3 (NL en EN) noemt ze: paragraaf 2.1 (uitnodigingen met rol en, bij een rol per klant, de
-- klanten; aansluitverzoeken; de vergelijking op e-maildomein), 7 (bewaartermijn) en 10 (het gekozen bureau). Bewaren: een uitnodiging en een verzoek blijven
-- staan als vastlegging van het lidmaatschap (punt 5); on delete cascade met het bureau en (verzoek) de gebruiker.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   begin;
--   drop table if exists bureau_aansluitverzoeken;
--   drop table if exists bureau_uitnodigingen;
--   -- De functies en policies van 057/118 terug (de tekst staat in 118_klantgrens_binnen_bureau.sql en
--   -- 117_bureaugrens_rolbeheer.sql; app_zichtbare_klanten in 065 met de grens van 057):
--   create or replace function app_ziet_hele_bureau() returns boolean language sql stable security definer
--     set search_path = public as $$ select coalesce(app_role() in ('admin','performance_marketeer','it','specialist'), false) $$;
--   create or replace function app_zichtbare_klanten() returns setof text language sql stable security definer
--     set search_path = public as $$ select a.client_id from accounts a where app_is_platform() or (a.agency_id in
--     (select app_bureaus()) and (app_ziet_hele_bureau() or exists (select 1 from user_clients uc
--     where uc.user_id = auth.uid() and uc.client_id = a.client_id))) $$;
--   -- app_can_read_client: de versie uit 057 (zelfde opbouw, met app_ziet_hele_bureau()).
--   -- user_roles_read, user_clients_read: de versie uit 117 (app_role() = 'admin' en een gedeeld bureau).
--   -- lidmaatschap_zichtbaar: app_is_platform() or user_id = auth.uid() or (app_ziet_hele_bureau() and agency_id in (select app_bureaus())).
--   drop function if exists app_bureaus_op_beheerdersdomein(text);
--   drop function if exists app_bureaus_heel();
--   drop function if exists app_bureaus_beheer();
--   alter table user_agencies drop column if exists via, drop column if exists uitgenodigd_door, drop column if exists rol;
--   commit;
--   Eerst nakijken dat niemand in twee bureaus een verschillende rol heeft: na het terugdraaien geldt weer één rol
--   per gebruiker (user_roles) in al zijn bureaus.
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relrowsecurity from pg_class where relname in ('bureau_uitnodigingen', 'bureau_aansluitverzoeken');  -- t, t
--   select count(*) from pg_policies where tablename in ('bureau_uitnodigingen', 'bureau_aansluitverzoeken');   -- 0
--   select count(*) from user_agencies where rol is not null;                                                    -- 0 direct na draaien
--   select app_ziet_hele_bureau();  -- als een ingelogde beheerder met één bureau: true, zoals voorheen
--   select has_function_privilege('authenticated', 'app_bureaus_op_beheerdersdomein(text)', 'execute');  -- f
--   select * from app_bureaus_op_beheerdersdomein('gmail.com');  -- als service_role; geen rij verwacht
--   node scripts/check-rls-aan.mjs; scripts/gates.sh database   (rls-scheiding, bureaugrens)
--
-- Vooraf, zonder de echte database: bash scripts/proef-139/proef.sh (wegwerp-Postgres 16, met zelftest).

begin;

-- ── 1. De rol en herkomst per lidmaatschap ──────────────────────────────────

alter table user_agencies add column if not exists rol text
  check (rol is null or rol in ('admin', 'performance_marketeer', 'beurs_manager', 'brand_strateeg', 'it', 'viewer', 'specialist'));
alter table user_agencies add column if not exists uitgenodigd_door uuid references auth.users(id) on delete set null;
alter table user_agencies add column if not exists via text check (via is null or via in ('uitnodiging', 'aansluitverzoek'));

comment on column user_agencies.rol is
  'De rol in DIT bureau. Leeg: de rol uit user_roles (zoals vóór migratie 139). Gezet bij een uitnodiging of goedgekeurd aansluitverzoek.';

-- ── 2. Uitnodigingen ─────────────────────────────────────────────────────────

create table if not exists bureau_uitnodigingen (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' and length(email) <= 254),
  rol text not null check (rol in ('admin', 'performance_marketeer', 'beurs_manager', 'brand_strateeg', 'it', 'viewer')),
  klanten text[] not null default '{}',
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  uitgenodigd_door uuid references auth.users(id) on delete set null,
  aangemaakt_op timestamptz not null default now(),
  verloopt_op timestamptz not null,
  ingetrokken_op timestamptz,
  ingetrokken_door uuid references auth.users(id) on delete set null,
  geaccepteerd_op timestamptz,
  geaccepteerd_door uuid references auth.users(id) on delete set null,
  check (verloopt_op > aangemaakt_op)
);

create unique index if not exists bureau_uitnodigingen_een_open
  on bureau_uitnodigingen (agency_id, email) where ingetrokken_op is null and geaccepteerd_op is null;
create index if not exists bureau_uitnodigingen_email on bureau_uitnodigingen (email);
create index if not exists bureau_uitnodigingen_bureau on bureau_uitnodigingen (agency_id, aangemaakt_op desc);

alter table bureau_uitnodigingen enable row level security;
revoke all on table bureau_uitnodigingen from anon, authenticated;
grant select, insert, update, delete on table bureau_uitnodigingen to service_role;

-- ── 3. Aansluitverzoeken op e-maildomein ────────────────────────────────────

create table if not exists bureau_aansluitverzoeken (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null check (email = lower(email)),
  domein text not null check (domein = lower(domein)),
  aangevraagd_op timestamptz not null default now(),
  besluit text check (besluit is null or besluit in ('goedgekeurd', 'afgewezen', 'ingetrokken')),
  rol text check (rol is null or rol in ('performance_marketeer', 'beurs_manager', 'brand_strateeg', 'it')),
  besloten_op timestamptz,
  besloten_door uuid references auth.users(id) on delete set null
);

create unique index if not exists bureau_aansluitverzoeken_een_open
  on bureau_aansluitverzoeken (user_id) where besluit is null;
create index if not exists bureau_aansluitverzoeken_bureau on bureau_aansluitverzoeken (agency_id) where besluit is null;

alter table bureau_aansluitverzoeken enable row level security;
revoke all on table bureau_aansluitverzoeken from anon, authenticated;
grant select, insert, update, delete on table bureau_aansluitverzoeken to service_role;

-- ── 4. De RLS-functies per lidmaatschap ─────────────────────────────────────

/** De bureaus waar de rol van de huidige gebruiker het hele bureau ziet (rol per lidmaatschap, anders user_roles). */
create or replace function app_bureaus_heel()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select ua.agency_id from user_agencies ua
  where ua.user_id = auth.uid()
    and coalesce(ua.rol, app_role()) in ('admin', 'performance_marketeer', 'it', 'specialist')
$$;

/** De bureaus waar de huidige gebruiker admin is. */
create or replace function app_bureaus_beheer()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select ua.agency_id from user_agencies ua
  where ua.user_id = auth.uid() and coalesce(ua.rol, app_role()) = 'admin'
$$;

-- Zonder bureau: zoals voorheen (de rol uit user_roles). Met bureaus: alleen als elk lidmaatschap het hele bureau ziet.
create or replace function app_ziet_hele_bureau()
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when not exists (select 1 from user_agencies where user_id = auth.uid())
      then coalesce(app_role() in ('admin', 'performance_marketeer', 'it', 'specialist'), false)
    else not exists (
      select 1 from user_agencies ua
      where ua.user_id = auth.uid()
        and not coalesce(coalesce(ua.rol, app_role()) in ('admin', 'performance_marketeer', 'it', 'specialist'), false)
    )
  end
$$;

create or replace function app_zichtbare_klanten()
returns setof text
language sql stable security definer set search_path = public
as $$
  select a.client_id
  from accounts a
  where app_is_platform()
     or a.agency_id in (select app_bureaus_heel())
     or (
       a.agency_id in (select app_bureaus())
       and exists (select 1 from user_clients uc where uc.user_id = auth.uid() and uc.client_id = a.client_id)
     )
$$;

create or replace function app_can_read_client(target text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when app_is_platform() then true
    else exists (
      select 1 from accounts a
      where a.client_id = target
        and (
          a.agency_id in (select app_bureaus_heel())
          or (
            a.agency_id in (select app_bureaus())
            and exists (select 1 from user_clients uc where uc.user_id = auth.uid() and uc.client_id = target)
          )
        )
    )
  end
$$;

grant execute on function app_bureaus_heel()          to anon, authenticated, service_role;
grant execute on function app_bureaus_beheer()        to anon, authenticated, service_role;
grant execute on function app_ziet_hele_bureau()      to anon, authenticated, service_role;
grant execute on function app_zichtbare_klanten()     to anon, authenticated, service_role;
grant execute on function app_can_read_client(text)   to anon, authenticated, service_role;

-- ── 5. Rollen, klanten en leden van collega's: per bureau ────────────────────

drop policy if exists user_roles_read on user_roles;
create policy user_roles_read on user_roles for select to authenticated
  using (
    user_id = auth.uid() or app_is_platform()
    or user_id in (select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus_beheer()))
  );

drop policy if exists user_clients_read on user_clients;
create policy user_clients_read on user_clients for select to authenticated
  using (
    user_id = auth.uid() or app_is_platform()
    or (
      user_id in (select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus_beheer()))
      and client_id in (select a.client_id from accounts a where a.agency_id in (select app_bureaus_beheer()))
    )
  );

drop policy if exists lidmaatschap_zichtbaar on user_agencies;
create policy lidmaatschap_zichtbaar on user_agencies for select
  using (app_is_platform() or user_id = auth.uid() or agency_id in (select app_bureaus_heel()));

-- ── 6. Bureaus op het domein van een beheerder (aansluitverzoek) ─────────────

create or replace function app_bureaus_op_beheerdersdomein(p_domein text)
returns table (id uuid, name text)
language sql stable security definer set search_path = public, auth
as $$
  select distinct ag.id, ag.name
  from user_agencies ua
  join auth.users u on u.id = ua.user_id
  join agencies ag on ag.id = ua.agency_id
  left join user_roles ur on ur.user_id = ua.user_id
  where p_domein is not null and p_domein <> ''
    and lower(split_part(u.email, '@', 2)) = lower(p_domein)
    and u.email_confirmed_at is not null
    -- Een gedeactiveerde (Beheer: een lange ban) of verwijderde beheerder telt niet (tweede controle): anders bleef een
    -- bureau "Hoor je bij ...?" tonen voor een domein waarvan de enige beheerder weg is.
    and (u.banned_until is null or u.banned_until <= now())
    and u.deleted_at is null
    and coalesce(ua.rol, ur.role) = 'admin'
    and not exists (select 1 from platform_beheerders pb where pb.user_id = ua.user_id)
$$;

revoke all on function app_bureaus_op_beheerdersdomein(text) from public, anon, authenticated;
grant execute on function app_bureaus_op_beheerdersdomein(text) to service_role;

commit;
