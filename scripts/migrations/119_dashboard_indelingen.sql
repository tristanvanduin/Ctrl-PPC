-- 119: dashboard_indelingen. De indeling van het Overzicht per klant (en straks per bureau), met
--      versies: welk sjabloon, en vanaf fase 4 welke eigen blokken.
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken: RLS aan, een leespolicy, alleen SELECT voor authenticated). Klaargezet op 6 december 2026 bij fase 3 van de dashboard-indelingen.
-- Draaien pas met akkoord van de eigenaar, in de SQL-editor van Supabase (als postgres), of:
--   node scripts/supabase-sql.mjs --file scripts/migrations/119_dashboard_indelingen.sql
-- Eén transactie; nog een keer draaien verandert niets (if not exists, drop policy if exists).
-- De app werkt zonder deze tabel (de keuze staat dan in app_settings, zoals in fase 1 en 2) en mét:
-- lib/indeling/keuze-opslag.ts merkt binnen een minuut dat hij er is, schrijft vanaf dan nieuwe
-- versies hierin en leest bestaande keuzes uit app_settings tot er voor die klant een rij staat.
-- Er hoeft dus niets overgezet te worden, en er is geen volgorde met een deploy.
--
-- ── WAAROM EEN EIGEN TABEL ───────────────────────────────────────────────────
--
-- Fase 1 en 2 bewaarden alleen welk sjabloon er gekozen is, in app_settings. Die tabel is per rij
-- leesbaar voor elke ingelogde gebruiker van elk bureau (migratie 115), en kent geen bureau, geen
-- klantgrens en geen geschiedenis. Een eigen indeling (fase 4) en een bureaustandaard (fase 5) horen
-- daar niet: wat het ene bureau voor zijn klanten bouwt, is voor een ander bureau niet te lezen, en
-- wie wat wanneer opsloeg mag hier wel staan (aangemaakt_door), want alleen het eigen bureau leest het.
--
-- ── ALLEEN TOEVOEGEN ─────────────────────────────────────────────────────────
--
-- Elke keuze is een nieuwe rij; de rij met de hoogste versie per (bureau, klant, tab) geldt. De oude
-- blijven onzichtbaar bewaard, zodat er later een herstelknop bij kan zonder iets te hoeven
-- reconstrueren. `versie` is een identity-kolom (één oplopende reeks voor de hele tabel, niet per
-- klant): twee gelijktijdige keuzes voor dezelfde klant krijgen elk een eigen nummer, de laatste wint,
-- de eerste blijft bewaard. Een "max + 1" per klant zou die twee hetzelfde nummer geven. Er is geen
-- update- of deletepad in de app; ook de service-rol voegt alleen toe.
--
--   client_id null    de bureaustandaard (fase 5)
--   blokken null      het sjabloon volgen: alleen de keuze, geen kopie van de lijst, zodat een
--                     sjabloon dat in de code verandert ook bij deze klant verandert
--   tab               nu alleen 'overzicht' (de kanaaltabbladen blijven vast, ontwerp sectie 5)
--
-- ── LEZEN EN SCHRIJVEN ───────────────────────────────────────────────────────
--
-- Lezen per gebruiker, volgens het patroon van 118: platformbeheer alles; verder alleen rijen van een
-- eigen bureau (app_bureaus()), en daarbinnen een klantrij alleen als hij die klant ziet
-- (app_zichtbare_klanten(), dezelfde klantgrens als accounts en de feitentabellen). De
-- bureaustandaard (client_id null) ziet elk lid van het bureau: die zegt alleen welk sjabloon het
-- bureau gebruikt, en een beperkte gebruiker ziet de pagina's die hem volgen.
--
-- Schrijven ALLEEN de service-rol: geen insert-, update- of deletepolicy en geen schrijfgrant voor
-- anon of authenticated (ook geen TRUNCATE, waar RLS niet voor geldt). De enige schrijver is
-- app/api/indeling/sjabloon, na settings:write, de klantscope, de bureaugrens en, voor eigen blokken,
-- het pakket (magEigenIndeling, lib/chat/toegang.ts). Een policy voor schrijven zou die toetsen
-- omzeilbaar maken voor wie de publieke sleutel en een sessie heeft.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- De app valt zonder de tabel terug op app_settings, maar keuzes die NA deze migratie gemaakt zijn,
-- staan alleen hier. Eerst overzetten als dat nodig is:
--   insert into app_settings (key, value, updated_at)
--   select distinct on (client_id) 'dashboard_sjabloon:' || client_id,
--          jsonb_build_object('sjabloon', sjabloon, 'gekozen_op', created_at), now()
--   from dashboard_indelingen where client_id is not null and tab = 'overzicht'
--   order by client_id, versie desc
--   on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
--   drop table dashboard_indelingen;
-- (Eigen blokken en bureaustandaarden passen niet in app_settings en gaan dan verloren. Staan er nog
-- proefrijen van check-rls-scheiding, met alleen 'rls-proef-...' in blokken, haal die er eerst uit:
-- de app negeert ze, deze overzetquery niet.)
-- Een warme instantie die de tabel al gezien had, valt bij de eerste "bestaat niet" zelf terug op
-- app_settings (lib/indeling/keuze-opslag.ts, tabelVerdwenen); opnieuw deployen hoeft niet.
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select c.relrowsecurity as rls,
--          has_table_privilege('anon', c.oid, 'SELECT')          as anon_leest,
--          has_table_privilege('anon', c.oid, 'INSERT')          as anon_schrijft,
--          has_table_privilege('authenticated', c.oid, 'SELECT') as auth_leest,
--          has_table_privilege('authenticated', c.oid, 'INSERT') as auth_voegt_toe,
--          has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_wijzigt,
--          has_table_privilege('authenticated', c.oid, 'TRUNCATE') as auth_leegt,
--          has_table_privilege('service_role', c.oid, 'INSERT')  as server_schrijft,
--          (select string_agg(policyname || ':' || cmd, ', ') from pg_policies
--            where schemaname = 'public' and tablename = 'dashboard_indelingen') as policies
--   from pg_class c where c.oid = 'public.dashboard_indelingen'::regclass;
--   -- verwacht: true, false, false, true, false, false, false, true, "dashboard_indelingen_zichtbaar:SELECT"
--
--   select indexname from pg_indexes where tablename = 'dashboard_indelingen';
--   -- verwacht: de primaire sleutel en dashboard_indelingen_actief
--
-- Daarna `node scripts/check-rls-aan.mjs` en `node scripts/check-rls-scheiding.mjs`: die laatste zet
-- proefrijen (merkteken rls-proef-...) in deze tabel en eist dat een bureau alleen zijn eigen rijen
-- ziet, een viewer alleen zijn eigen klant en de bureaustandaard, en dat niemand met een sessie kan
-- schrijven. Zolang deze migratie niet gedraaid is, meldt die poort het deel als niet gedraaid (exit 3).

begin;

create table if not exists dashboard_indelingen (
  id              uuid primary key default gen_random_uuid(),
  agency_id       uuid not null references agencies(id) on delete cascade,
  -- Geen verwijzing naar accounts: client_id is daar geen sleutel (een klant heeft er een rij per
  -- account). Een klant die verdwijnt, laat hier een rij achter die niemand meer leest.
  client_id       text,
  tab             text not null default 'overzicht' check (tab in ('overzicht')),
  versie          integer generated always as identity,
  sjabloon        text not null check (sjabloon in ('standaard', 'ecommerce', 'leadgen_b2b', 'lokaal', 'beurs', 'management')),
  -- Een lijst blok-ids, of null. De vorm bewaakt de app (lib/indeling/valideer.ts: hooguit twaalf,
  -- alleen ids uit de catalogus); hier alleen dat het een lijst is.
  blokken         jsonb check (blokken is null or jsonb_typeof(blokken) = 'array'),
  aangemaakt_door uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now()
);

comment on table dashboard_indelingen is
  'Indeling van het Overzicht per klant (client_id null = bureaustandaard). Alleen toevoegen; de hoogste versie per (agency_id, client_id, tab) geldt. Schrijven alleen via de service-rol (app/api/indeling/sjabloon). Migratie 119.';

-- De lezing van de app: per klant (of per bureau, client_id null) de hoogste versie.
create index if not exists dashboard_indelingen_actief
  on dashboard_indelingen (agency_id, client_id, tab, versie desc);

alter table dashboard_indelingen enable row level security;

-- Eerst alles weg, dan alleen lezen terug (zoals 114): een revoke van losse rechten laat er een
-- staan die je vergat, en Supabase geeft een nieuwe tabel in public alle rechten aan anon en
-- authenticated.
revoke all on table dashboard_indelingen from public, anon, authenticated;
grant select on table dashboard_indelingen to authenticated;
grant all on table dashboard_indelingen to service_role;

drop policy if exists dashboard_indelingen_zichtbaar on dashboard_indelingen;
create policy dashboard_indelingen_zichtbaar on dashboard_indelingen for select to authenticated
  using (
    (select app_is_platform())
    or (
      agency_id in (select app_bureaus())
      and (client_id is null or client_id in (select app_zichtbare_klanten()))
    )
  );

commit;
